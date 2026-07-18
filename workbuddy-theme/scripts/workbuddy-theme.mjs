#!/usr/bin/env node

import { execFile, execFileSync, spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const APP_PATH = "/Applications/WorkBuddy.app";
const APP_ID = "com.workbuddy.workbuddy";
const RENDERER_FRAGMENT = "/Resources/app.asar/renderer/index.html";
const DEFAULT_PORT = 9339;
const STYLE_ID = "workbuddy-theme-runtime";
const STATE_DIR = path.join(homedir(), ".workbuddy", "themes", "state");
const STATE_FILE = path.join(STATE_DIR, "runtime.json");
const LOG_FILE = path.join(STATE_DIR, "guard.log");
const SCRIPT_PATH = fileURLToPath(import.meta.url);

function print(payload) {
  process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
}

function fail(message, details = {}) {
  print({ status: "error", message, ...details });
  process.exitCode = 1;
}

function sleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function option(name, fallback) {
  const index = process.argv.indexOf(name);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}

function hasFlag(name) {
  return process.argv.includes(name);
}

function readState() {
  if (!existsSync(STATE_FILE)) return null;
  try {
    return JSON.parse(readFileSync(STATE_FILE, "utf8"));
  } catch {
    return null;
  }
}

function stopGuard(state) {
  if (!state?.guardPid || state.guardPid === process.pid) return false;
  try {
    process.kill(state.guardPid, "SIGTERM");
    return true;
  } catch {
    return false;
  }
}

function readTheme(themeDirectory) {
  const resolved = path.resolve(themeDirectory);
  const manifestPath = path.join(resolved, "theme.json");
  if (!existsSync(manifestPath)) throw new Error(`Missing theme.json in ${resolved}`);
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const cssPath = path.join(resolved, manifest.css || "theme.css");
  if (!existsSync(cssPath)) throw new Error(`Missing CSS file: ${cssPath}`);
  let css = readFileSync(cssPath, "utf8");
  if (manifest.art) {
    const artPath = path.resolve(resolved, manifest.art);
    if (!artPath.startsWith(`${resolved}${path.sep}`)) throw new Error("Artwork path must stay inside the theme directory");
    if (!existsSync(artPath)) throw new Error(`Missing artwork file: ${artPath}`);
    const mimeTypes = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp" };
    const mimeType = mimeTypes[path.extname(artPath).toLowerCase()];
    if (!mimeType) throw new Error("Artwork must be PNG, JPEG, or WebP");
    const dataUrl = `data:${mimeType};base64,${readFileSync(artPath).toString("base64")}`;
    if (!css.includes("__WORKBUDDY_THEME_ART__")) throw new Error("Theme declares artwork but CSS has no __WORKBUDDY_THEME_ART__ placeholder");
    css = css.replaceAll("__WORKBUDDY_THEME_ART__", dataUrl);
  }
  return { directory: resolved, manifest, css };
}

async function targets(port) {
  const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(1000) });
  if (!response.ok) throw new Error(`CDP endpoint returned HTTP ${response.status}`);
  return response.json();
}

async function rendererTarget(port) {
  const list = await targets(port);
  return list.find((item) => item.type === "page" && item.url?.includes(RENDERER_FRAGMENT));
}

class Cdp {
  constructor(url) {
    this.url = url;
    this.sequence = 0;
    this.pending = new Map();
    this.socket = null;
  }

  async connect() {
    this.socket = new WebSocket(this.url);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Timed out connecting to renderer")), 2000);
      this.socket.addEventListener("open", () => {
        clearTimeout(timer);
        resolve();
      }, { once: true });
      this.socket.addEventListener("error", () => {
        clearTimeout(timer);
        reject(new Error("Failed to connect to renderer"));
      }, { once: true });
    });
    this.socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data));
      if (!message.id || !this.pending.has(message.id)) return;
      const { resolve, reject } = this.pending.get(message.id);
      this.pending.delete(message.id);
      if (message.error) reject(new Error(message.error.message));
      else resolve(message.result);
    });
  }

  send(method, params = {}) {
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.socket.send(JSON.stringify({ id, method, params }));
      setTimeout(() => {
        if (!this.pending.has(id)) return;
        this.pending.delete(id);
        reject(new Error(`CDP command timed out: ${method}`));
      }, 2500);
    });
  }

  close() {
    this.socket?.close();
  }
}

async function evaluate(port, expression) {
  const target = await rendererTarget(port);
  if (!target?.webSocketDebuggerUrl) throw new Error("WorkBuddy renderer target not found");
  const cdp = new Cdp(target.webSocketDebuggerUrl);
  await cdp.connect();
  try {
    const result = await cdp.send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true
    });
    if (result.exceptionDetails) {
      const description = result.exceptionDetails.exception?.description;
      throw new Error(description || JSON.stringify(result.exceptionDetails));
    }
    return result.result?.value;
  } finally {
    cdp.close();
  }
}

function injectionExpression(theme) {
  return `(async () => {
    const started = Date.now();
    while ((!document.head || !document.body) && Date.now() - started < 10000) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    if (!document.head || !document.body) throw new Error("WorkBuddy DOM did not become ready");
    const id = ${JSON.stringify(STYLE_ID)};
    const css = ${JSON.stringify(theme.css)};
    const themeId = ${JSON.stringify(theme.manifest.id)};
    const version = ${JSON.stringify(theme.manifest.version)};
    let style = document.getElementById(id);
    if (!style) {
      style = document.createElement("style");
      style.id = id;
      document.head.appendChild(style);
    }
    if (style.textContent !== css) style.textContent = css;
    document.body.dataset.workbuddyTheme = themeId;
    document.body.dataset.workbuddyThemeVersion = version;
    return { id: themeId, version, styleBytes: css.length };
  })()`;
}

function statusExpression() {
  return `(() => {
    const style = document.getElementById(${JSON.stringify(STYLE_ID)});
    return {
      active: Boolean(style),
      id: document.body.dataset.workbuddyTheme || null,
      version: document.body.dataset.workbuddyThemeVersion || null,
      styleBytes: style?.textContent?.length || 0,
      url: location.href
    };
  })()`;
}

function restoreExpression() {
  return `(() => {
    document.getElementById(${JSON.stringify(STYLE_ID)})?.remove();
    delete document.body.dataset.workbuddyTheme;
    delete document.body.dataset.workbuddyThemeVersion;
    return { active: false, url: location.href };
  })()`;
}

async function waitForEndpoint(port, timeoutMs = 20000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const target = await rendererTarget(port);
      if (target) return target;
    } catch {
      // App is still starting.
    }
    await sleep(500);
  }
  throw new Error(`WorkBuddy did not expose 127.0.0.1:${port} within ${timeoutMs}ms`);
}

async function quitAndLaunch(port) {
  await new Promise((resolve) => {
    execFile("osascript", ["-e", `tell application id "${APP_ID}" to quit`], () => resolve());
  });
  await sleep(1500);
  await new Promise((resolve, reject) => {
    execFile("open", ["-na", APP_PATH, "--args", "--remote-debugging-address=127.0.0.1", `--remote-debugging-port=${port}`], (error) => {
      if (error) reject(error);
      else resolve();
    });
  });
  return waitForEndpoint(port);
}

function startGuard(themeDirectory, port) {
  mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
  const previous = readState();
  stopGuard(previous);
  const logFd = openSync(LOG_FILE, "a", 0o600);
  const child = spawn(process.execPath, [SCRIPT_PATH, "__guard", themeDirectory, "--port", String(port)], {
    detached: true,
    stdio: ["ignore", logFd, logFd]
  });
  child.unref();
  closeSync(logFd);
  return child.pid;
}

async function inspect() {
  let version = null;
  try {
    version = execFileSync("plutil", ["-extract", "CFBundleShortVersionString", "raw", path.join(APP_PATH, "Contents", "Info.plist")], { encoding: "utf8" }).trim();
  } catch {
    // Report an absent or unreadable bundle below.
  }
  const port = Number(option("--port", DEFAULT_PORT));
  let endpoint = false;
  let target = null;
  try {
    target = await rendererTarget(port);
    endpoint = Boolean(target);
  } catch {
    endpoint = false;
  }
  print({
    status: existsSync(APP_PATH) ? "ok" : "not-installed",
    appPath: APP_PATH,
    bundleId: APP_ID,
    version,
    rendererContract: RENDERER_FRAGMENT,
    debugging: { port, endpoint, rendererUrl: target?.url || null },
    runtimeState: readState()
  });
}

async function dryRun(themeDirectory) {
  const theme = readTheme(themeDirectory);
  print({
    status: "ready",
    themeId: theme.manifest.id,
    themeVersion: theme.manifest.version,
    mode: theme.manifest.mode,
    artwork: theme.manifest.art || null,
    runtimeCssBytes: Buffer.byteLength(theme.css, "utf8"),
    artworkEmbedded: theme.manifest.art ? theme.css.includes("data:image/") : false,
    themeDirectory: theme.directory
  });
}

async function applyTheme(themeDirectory) {
  const theme = readTheme(themeDirectory);
  const port = Number(option("--port", DEFAULT_PORT));
  let target = null;
  try {
    target = await rendererTarget(port);
  } catch {
    target = null;
  }
  if (!target) {
    if (!hasFlag("--launch")) {
      fail("WorkBuddy is not exposing the local debugging endpoint. Ask for permission before restarting, then rerun with --launch.", { port });
      return;
    }
    await quitAndLaunch(port);
  }
  const injected = await evaluate(port, injectionExpression(theme));
  const guardPid = startGuard(theme.directory, port);
  const state = {
    schemaVersion: 1,
    themeId: theme.manifest.id,
    themeVersion: theme.manifest.version,
    themeDirectory: theme.directory,
    port,
    guardPid,
    appliedAt: new Date().toISOString()
  };
  writeFileSync(STATE_FILE, `${JSON.stringify(state, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  print({ status: "active", ...injected, port, guardPid, note: "Theme is session-only; the debugging port closes after WorkBuddy is relaunched normally." });
}

async function status() {
  const state = readState();
  const port = Number(option("--port", state?.port || DEFAULT_PORT));
  try {
    const live = await evaluate(port, statusExpression());
    print({ status: live.active ? "active" : "inactive", ...live, port, runtimeState: state });
  } catch (error) {
    print({ status: "inactive", port, message: error.message, runtimeState: state });
  }
}

async function probe() {
  const state = readState();
  const port = Number(option("--port", state?.port || DEFAULT_PORT));
  const expression = `(() => {
    const bodyStyle = getComputedStyle(document.body);
    const variables = [
      "--vscode-editor-background",
      "--vscode-sideBar-background",
      "--vscode-list-activeSelectionBackground",
      "--vscode-input-background",
      "--wb-accent"
    ];
    const candidates = [...document.querySelectorAll("#root *")]
      .filter((element) => {
        const style = getComputedStyle(element);
        return element.children.length > 1 && (
          style.backgroundColor !== "rgba(0, 0, 0, 0)" ||
          style.backgroundImage !== "none" ||
          style.borderLeftWidth !== "0px" ||
          style.borderRightWidth !== "0px"
        );
      })
      .slice(0, 180)
      .map((element) => {
        const style = getComputedStyle(element);
        const rect = element.getBoundingClientRect();
        return {
          tag: element.tagName.toLowerCase(),
          className: String(element.className).slice(0, 260),
          role: element.getAttribute("role"),
          background: style.backgroundColor,
          backgroundImage: style.backgroundImage,
          color: style.color,
          border: [style.borderTopColor, style.borderRightColor, style.borderBottomColor, style.borderLeftColor],
          rect: [Math.round(rect.x), Math.round(rect.y), Math.round(rect.width), Math.round(rect.height)]
        };
      });
    const composerRoot = document.querySelector('[class*="_mainArea_"]');
    const composerTree = composerRoot ? [composerRoot, ...composerRoot.querySelectorAll("*")]
      .slice(0, 120)
      .map((element) => {
        const style = getComputedStyle(element);
        const rect = element.getBoundingClientRect();
        return {
          tag: element.tagName.toLowerCase(),
          className: String(element.className).slice(0, 240),
          role: element.getAttribute("role"),
          background: style.backgroundColor,
          color: style.color,
          borderRadius: style.borderRadius,
          boxShadow: style.boxShadow,
          rect: [Math.round(rect.x), Math.round(rect.y), Math.round(rect.width), Math.round(rect.height)]
        };
      }) : [];
    const composerAncestors = [];
    for (let element = composerRoot; element && element !== document.body; element = element.parentElement) {
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      composerAncestors.push({
        tag: element.tagName.toLowerCase(),
        className: String(element.className).slice(0, 240),
        background: style.backgroundColor,
        color: style.color,
        rect: [Math.round(rect.x), Math.round(rect.y), Math.round(rect.width), Math.round(rect.height)]
      });
    }
    const sidebarText = [...document.querySelectorAll('.conversation-list button, .conversation-list [role="button"], .conversation-list span, .conversation-list [class*="title"], .conversation-list [class*="Title"]')]
      .filter((element) => element.textContent?.trim())
      .slice(0, 180)
      .map((element) => {
        const style = getComputedStyle(element);
        const rect = element.getBoundingClientRect();
        return {
          tag: element.tagName.toLowerCase(),
          className: String(element.className).slice(0, 240),
          color: style.color,
          opacity: style.opacity,
          rect: [Math.round(rect.x), Math.round(rect.y), Math.round(rect.width), Math.round(rect.height)],
          text: element.textContent.trim().slice(0, 80)
        };
      });
    const themeSheet = document.getElementById(${JSON.stringify(STYLE_ID)})?.sheet;
    const titleElement = [...document.querySelectorAll('.conversation-list span[class*="_title_"]')]
      .find((element) => !element.classList.contains("collapsible-section-label")) || null;
    const themeDebug = {
      titleElementClass: titleElement ? String(titleElement.className) : null,
      titleSelectorMatches: titleElement?.matches('body[data-workbuddy-theme="honor-of-kings"] .conversation-list span[class*="_title_"]') || false,
      titleRules: themeSheet ? [...themeSheet.cssRules]
        .filter((rule) => rule.selectorText?.includes('_title_'))
        .map((rule) => ({ selector: rule.selectorText, cssText: rule.style?.cssText || "", matches: titleElement?.matches(rule.selectorText) || false })) : []
    };
    return {
      bodyAttributes: [...document.body.attributes].map((attribute) => [attribute.name, attribute.value]),
      variables: Object.fromEntries(variables.map((name) => [name, bodyStyle.getPropertyValue(name).trim()])),
      stableRoots: Object.fromEntries([
        ".conversation-sidebar", ".teams-container", ".teams-main-content", ".detail-panel-container",
        ".cbChat", ".claw-agent-chat-pane", ".codebuddy-menu-container"
      ].map((selector) => [selector, document.querySelectorAll(selector).length])),
      viewport: [innerWidth, innerHeight],
      overflow: [document.documentElement.scrollWidth - innerWidth, document.documentElement.scrollHeight - innerHeight],
      hitPoints: [[30, 10], [600, 380], [600, 520]].map(([x, y]) => {
        const element = document.elementFromPoint(x, y);
        return {
          point: [x, y],
          element: element ? {
            tag: element.tagName.toLowerCase(),
            className: String(element.className).slice(0, 300),
            outerHTML: element.outerHTML.slice(0, 700)
          } : null
        };
      }),
      composerTree,
      composerAncestors,
      sidebarText,
      themeDebug,
      candidates
    };
  })()`;
  print({ status: "ok", port, probe: await evaluate(port, expression) });
}

async function verifyGuard() {
  const state = readState();
  if (!state) throw new Error("No active runtime state found");
  const port = Number(option("--port", state.port || DEFAULT_PORT));
  await evaluate(port, restoreExpression());
  const started = Date.now();
  while (Date.now() - started < 8000) {
    await sleep(400);
    try {
      const live = await evaluate(port, statusExpression());
      if (live.active && live.id === state.themeId && live.version === state.themeVersion) {
        print({ status: "passed", restoredByGuardInMs: Date.now() - started, ...live, port });
        return;
      }
    } catch {
      // Allow the renderer and guard to reconnect.
    }
  }
  throw new Error("Theme guard did not restore the owned style within 8000ms");
}

async function restore() {
  const state = readState();
  const port = Number(option("--port", state?.port || DEFAULT_PORT));
  const guardStopped = stopGuard(state);
  let renderer = null;
  let message = null;
  try {
    renderer = await evaluate(port, restoreExpression());
  } catch (error) {
    message = error.message;
  }
  if (existsSync(STATE_FILE)) unlinkSync(STATE_FILE);
  print({
    status: "restored",
    guardStopped,
    renderer,
    message,
    note: "Relaunch WorkBuddy normally if you also want to close the local debugging endpoint."
  });
}

async function guard(themeDirectory) {
  const port = Number(option("--port", DEFAULT_PORT));
  const theme = readTheme(themeDirectory);
  let failures = 0;
  process.on("SIGTERM", () => process.exit(0));
  process.on("SIGINT", () => process.exit(0));
  while (true) {
    try {
      await evaluate(port, injectionExpression(theme));
      failures = 0;
    } catch (error) {
      failures += 1;
      if (failures === 1 || failures % 20 === 0) {
        process.stderr.write(`${new Date().toISOString()} ${error.message}\n`);
      }
    }
    await sleep(2500);
  }
}

async function main() {
  const command = process.argv[2] || "inspect";
  if (command === "inspect") return inspect();
  if (command === "dry-run") {
    const themeDirectory = process.argv[3];
    if (!themeDirectory) return fail("Usage: workbuddy-theme.mjs dry-run /absolute/theme-directory");
    return dryRun(themeDirectory);
  }
  if (command === "apply") {
    const themeDirectory = process.argv[3];
    if (!themeDirectory) return fail("Usage: workbuddy-theme.mjs apply /absolute/theme-directory [--launch] [--port 9339]");
    return applyTheme(themeDirectory);
  }
  if (command === "status") return status();
  if (command === "probe") return probe();
  if (command === "verify-guard") return verifyGuard();
  if (command === "restore") return restore();
  if (command === "__guard") return guard(process.argv[3]);
  return fail(`Unknown command: ${command}`);
}

main().catch((error) => fail(error.message));

import { execFile, execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

export const DEFAULT_PORT = 9339;
const STYLE_ID = "workbuddy-theme-runtime";
const RENDERER_FRAGMENT = "/resources/app.asar/renderer/index.html";
const MAC_BUNDLE_ID = "com.workbuddy.workbuddy";
const LEGACY_STATE_FILE = path.join(homedir(), ".workbuddy", "themes", "state", "runtime.json");

function sleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function commandForPid(pid) {
  if (process.platform === "win32") {
    return execFileSync("powershell.exe", ["-NoProfile", "-Command", `(Get-CimInstance Win32_Process -Filter \"ProcessId = ${pid}\").CommandLine`], { encoding: "utf8" }).trim();
  }
  return execFileSync("ps", ["-p", String(pid), "-o", "command="], { encoding: "utf8" }).trim();
}

export function stopLegacyThemeGuard({
  stateFile = LEGACY_STATE_FILE,
  readProcessCommand = commandForPid,
  killProcess = (pid) => process.kill(pid, "SIGTERM")
} = {}) {
  if (!existsSync(stateFile)) return { found: false, stopped: false };
  let state = null;
  try { state = JSON.parse(readFileSync(stateFile, "utf8")); } catch { /* Clear an unreadable stale state below. */ }
  const pid = Number(state?.guardPid);
  let stopped = false;
  if (Number.isSafeInteger(pid) && pid > 1 && pid !== process.pid) {
    try {
      const command = readProcessCommand(pid);
      if (/workbuddy-theme\.mjs\s+__guard(?:\s|$)/.test(command)) {
        killProcess(pid);
        stopped = true;
      }
    } catch { /* Missing, stale, or inaccessible process. */ }
  }
  try { unlinkSync(stateFile); } catch { /* Another process may already have cleared it. */ }
  return { found: true, stopped, pid: Number.isSafeInteger(pid) ? pid : null };
}

function windowsCandidates() {
  const roots = [
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Programs", "WorkBuddy", "WorkBuddy.exe"),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "WorkBuddy", "WorkBuddy.exe"),
    process.env.ProgramFiles && path.join(process.env.ProgramFiles, "WorkBuddy", "WorkBuddy.exe"),
    process.env["ProgramFiles(x86)"] && path.join(process.env["ProgramFiles(x86)"], "WorkBuddy", "WorkBuddy.exe")
  ];
  // Scan all drive letters for custom / portable installs such as
  // G:\WKBD\WorkBuddy\WorkBuddy.exe or D:\WorkBuddy\WorkBuddy.exe.
  for (let code = 67; code <= 90; code += 1) {
    const letter = `${String.fromCharCode(code)}:`;
    roots.push(
      path.join(letter, "WKBD", "WorkBuddy", "WorkBuddy.exe"),
      path.join(letter, "WorkBuddy", "WorkBuddy.exe")
    );
  }
  return roots.filter(Boolean);
}

export function resolveWorkBuddyPath(explicitPath) {
  if (explicitPath && existsSync(explicitPath)) return path.resolve(explicitPath);
  const candidates = process.platform === "darwin"
    ? ["/Applications/WorkBuddy.app", path.join(process.env.HOME || "", "Applications", "WorkBuddy.app")]
    : process.platform === "win32"
      ? windowsCandidates()
      : [];
  return candidates.find((candidate) => existsSync(candidate)) || null;
}

function readVersion(appPath) {
  if (!appPath) return null;
  try {
    if (process.platform === "darwin") {
      return execFileSync("plutil", ["-extract", "CFBundleShortVersionString", "raw", path.join(appPath, "Contents", "Info.plist")], { encoding: "utf8" }).trim();
    }
    if (process.platform === "win32") {
      const escaped = appPath.replaceAll("'", "''");
      return execFileSync("powershell.exe", ["-NoProfile", "-Command", `(Get-Item -LiteralPath '${escaped}').VersionInfo.ProductVersion`], { encoding: "utf8" }).trim();
    }
  } catch {
    return null;
  }
  return null;
}

export function readTheme(themeDirectory) {
  const resolved = path.resolve(themeDirectory);
  const manifestPath = path.join(resolved, "theme.json");
  if (!existsSync(manifestPath)) throw new Error(`主题缺少 theme.json：${resolved}`);
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const cssPath = path.resolve(resolved, manifest.css || "theme.css");
  if (!cssPath.startsWith(`${resolved}${path.sep}`) || !existsSync(cssPath)) throw new Error("主题 CSS 路径无效");
  let css = readFileSync(cssPath, "utf8");
  if (manifest.art) {
    const artPath = path.resolve(resolved, manifest.art);
    if (!artPath.startsWith(`${resolved}${path.sep}`) || !existsSync(artPath)) throw new Error("主题背景图路径无效");
    const mimeTypes = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp" };
    const mimeType = mimeTypes[path.extname(artPath).toLowerCase()];
    if (!mimeType) throw new Error("主题背景图只支持 PNG、JPEG 或 WebP");
    if (!css.includes("__WORKBUDDY_THEME_ART__")) throw new Error("主题声明了背景图，但 CSS 缺少背景图占位符");
    const dataUrl = `data:${mimeType};base64,${readFileSync(artPath).toString("base64")}`;
    css = css.replaceAll("__WORKBUDDY_THEME_ART__", dataUrl);
  }
  return { directory: resolved, manifest, css };
}

async function targets(port) {
  const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(1200) });
  if (!response.ok) throw new Error(`WorkBuddy 调试端口返回 HTTP ${response.status}`);
  return response.json();
}

async function rendererTarget(port) {
  const list = await targets(port);
  return list.find((item) => item.type === "page" && item.url?.toLowerCase().includes(RENDERER_FRAGMENT)) || null;
}

class Cdp {
  constructor(url) {
    this.url = url;
    this.sequence = 0;
    this.pending = new Map();
  }

  async connect() {
    this.socket = new WebSocket(this.url);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("连接 WorkBuddy 渲染器超时")), 2500);
      this.socket.addEventListener("open", () => { clearTimeout(timer); resolve(); }, { once: true });
      this.socket.addEventListener("error", () => { clearTimeout(timer); reject(new Error("无法连接 WorkBuddy 渲染器")); }, { once: true });
    });
    this.socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data));
      if (!message.id || !this.pending.has(message.id)) return;
      const pending = this.pending.get(message.id);
      this.pending.delete(message.id);
      if (message.error) pending.reject(new Error(message.error.message));
      else pending.resolve(message.result);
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
        reject(new Error(`CDP 命令超时：${method}`));
      }, 3000);
    });
  }

  close() { this.socket?.close(); }
}

async function evaluate(port, expression) {
  const target = await rendererTarget(port);
  if (!target?.webSocketDebuggerUrl) throw new Error("没有找到 WorkBuddy 渲染页面");
  const cdp = new Cdp(target.webSocketDebuggerUrl);
  await cdp.connect();
  try {
    const result = await cdp.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || "WorkBuddy 样式执行失败");
    return result.result?.value;
  } finally {
    cdp.close();
  }
}

function injectionExpression(theme) {
  return `(async () => {
    const started = Date.now();
    while ((!document.head || !document.body) && Date.now() - started < 10000) await new Promise((resolve) => setTimeout(resolve, 50));
    if (!document.head || !document.body) throw new Error("WorkBuddy DOM did not become ready");
    const id = ${JSON.stringify(STYLE_ID)};
    const css = ${JSON.stringify(theme.css)};
    let style = document.getElementById(id);
    if (!style) { style = document.createElement("style"); style.id = id; document.head.appendChild(style); }
    if (style.textContent !== css) style.textContent = css;
    document.body.dataset.workbuddyTheme = ${JSON.stringify(theme.manifest.id)};
    document.body.dataset.workbuddyThemeVersion = ${JSON.stringify(theme.manifest.version)};
    return { active: true, id: document.body.dataset.workbuddyTheme, version: document.body.dataset.workbuddyThemeVersion, styleBytes: css.length };
  })()`;
}

const statusExpression = `(() => {
  const style = document.getElementById(${JSON.stringify(STYLE_ID)});
  return { active: Boolean(style), id: document.body.dataset.workbuddyTheme || null, version: document.body.dataset.workbuddyThemeVersion || null, styleBytes: style?.textContent?.length || 0 };
})()`;

const restoreExpression = `(() => {
  document.getElementById(${JSON.stringify(STYLE_ID)})?.remove();
  delete document.body.dataset.workbuddyTheme;
  delete document.body.dataset.workbuddyThemeVersion;
  return { active: false };
})()`;

async function waitForEndpoint(port, timeoutMs = 25000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try { if (await rendererTarget(port)) return; } catch { /* starting */ }
    await sleep(500);
  }
  throw new Error(`WorkBuddy 未在 ${timeoutMs / 1000} 秒内启动主题端口`);
}

async function quitAndLaunch(appPath, port) {
  if (!appPath) throw new Error("找不到 WorkBuddy，请先选择安装位置");
  const args = ["--remote-debugging-address=127.0.0.1", `--remote-debugging-port=${port}`];
  if (process.platform === "darwin") {
    await new Promise((resolve) => execFile("osascript", ["-e", `tell application id "${MAC_BUNDLE_ID}" to quit`], () => resolve()));
    await sleep(1300);
    await new Promise((resolve, reject) => execFile("open", ["-na", appPath, "--args", ...args], (error) => error ? reject(error) : resolve()));
  } else if (process.platform === "win32") {
    const executableName = path.basename(appPath);
    await new Promise((resolve) => execFile("taskkill.exe", ["/IM", executableName, "/T"], () => resolve()));
    await sleep(1300);
    const child = spawn(appPath, args, { detached: true, stdio: "ignore", windowsHide: false });
    child.unref();
  } else {
    throw new Error("当前只支持 macOS 和 Windows");
  }
  await waitForEndpoint(port);
}

export async function inspectWorkBuddy({ appPath, port = DEFAULT_PORT } = {}) {
  const resolvedPath = resolveWorkBuddyPath(appPath);
  let endpoint = false;
  try { endpoint = Boolean(await rendererTarget(port)); } catch { endpoint = false; }
  let live = null;
  if (endpoint) {
    try { live = await evaluate(port, statusExpression); } catch { live = null; }
  }
  return { installed: Boolean(resolvedPath), appPath: resolvedPath, version: readVersion(resolvedPath), endpoint, live, port, platform: process.platform };
}

export async function applyTheme(themeDirectory, { appPath, port = DEFAULT_PORT, allowRestart = false } = {}) {
  stopLegacyThemeGuard();
  const theme = readTheme(themeDirectory);
  let endpoint = false;
  try { endpoint = Boolean(await rendererTarget(port)); } catch { endpoint = false; }
  if (!endpoint && !allowRestart) return { requiresRestart: true, themeId: theme.manifest.id };
  if (!endpoint) await quitAndLaunch(resolveWorkBuddyPath(appPath), port);
  return { ...(await evaluate(port, injectionExpression(theme))), port, requiresRestart: false };
}

export async function reapplyTheme(themeDirectory, { port = DEFAULT_PORT } = {}) {
  stopLegacyThemeGuard();
  const theme = readTheme(themeDirectory);
  return evaluate(port, injectionExpression(theme));
}

export async function getThemeStatus({ port = DEFAULT_PORT } = {}) {
  try { return await evaluate(port, statusExpression); }
  catch { return { active: false, id: null, version: null, endpoint: false }; }
}

export async function restoreTheme({ port = DEFAULT_PORT } = {}) {
  stopLegacyThemeGuard();
  try { return await evaluate(port, restoreExpression); }
  catch { return { active: false, endpoint: false }; }
}

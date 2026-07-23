import { app, BrowserWindow, dialog, ipcMain, net, shell } from "electron";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { applyTheme, getThemeStatus, inspectWorkBuddy, reapplyTheme, resolveWorkBuddyPath, restoreTheme, stopLegacyThemeGuard } from "./runtime.mjs";
import { importThemeArchive, mergeThemeCollections, removeUserThemeDirectory, scanThemeDirectory, syncThemesFromGitHub } from "./theme-library.mjs";

const sourceDirectory = path.dirname(fileURLToPath(import.meta.url));
// Resolve the renderer directory defensively: main.mjs may live inside app.asar
// while the renderer is unpacked outside it (asarUnpack), or vice versa.
function resolveRendererDirectory() {
  const candidates = [
    path.resolve(sourceDirectory, "../renderer"),
    path.resolve(process.resourcesPath, "app/src/renderer"),
    path.resolve(process.resourcesPath, "src/renderer")
  ];
  for (const candidate of candidates) {
    try { if (candidate && existsSync(path.join(candidate, "index.html"))) return candidate; } catch { /* keep looking */ }
  }
  return candidates[0];
}
const rendererDirectory = resolveRendererDirectory();
const REPOSITORY_URL = "https://github.com/comeonzhj/WorkBuddy-theme-skill";
let mainWindow = null;
let themeIndex = new Map();
let allThemeIndex = new Map();
let bundledThemeIds = new Set();
let guardTimer = null;
let config = {};

function configPath() { return path.join(app.getPath("userData"), "config.json"); }
function userThemesDirectory() { return path.join(app.getPath("userData"), "themes"); }
function bundledThemesDirectory() {
  return app.isPackaged
    ? path.join(process.resourcesPath, "themes")
    : path.resolve(sourceDirectory, "../../../workbuddy-theme/assets");
}

async function loadConfig() {
  try { config = JSON.parse(await readFile(configPath(), "utf8")); }
  catch { config = {}; }
}

async function saveConfig() {
  await mkdir(path.dirname(configPath()), { recursive: true });
  await writeFile(configPath(), `${JSON.stringify(config, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
}

async function loadThemes() {
  await mkdir(userThemesDirectory(), { recursive: true });
  const bundled = await scanThemeDirectory(bundledThemesDirectory(), "bundled");
  const user = await scanThemeDirectory(userThemesDirectory(), "user");
  bundledThemeIds = new Set(bundled.map((theme) => theme.id));
  const hiddenIds = Array.isArray(config.hiddenThemeIds) ? config.hiddenThemeIds : [];
  const merged = mergeThemeCollections(bundled, user, hiddenIds);
  allThemeIndex = new Map(merged.all.map((theme) => [theme.id, theme]));
  themeIndex = new Map(merged.visible.map((theme) => [theme.id, theme]));
  return merged.visible.sort((left, right) => left.name.localeCompare(right.name, "zh-CN"));
}

function hiddenThemeIds() {
  return [...new Set((Array.isArray(config.hiddenThemeIds) ? config.hiddenThemeIds : []).filter((id) => typeof id === "string"))];
}

async function unhideTheme(id) {
  const next = hiddenThemeIds().filter((hiddenId) => hiddenId !== id);
  if (next.length === hiddenThemeIds().length) return;
  config.hiddenThemeIds = next;
  await saveConfig();
}

function publicTheme(theme) {
  return {
    id: theme.id,
    name: theme.name,
    description: theme.description,
    version: theme.version,
    mode: theme.mode,
    source: theme.source,
    preview: theme.preview
  };
}

// Normalize a file:// URL for comparison: decode percent-encoding (e.g. %3A),
// normalize path separators, lowercase, and drop a trailing slash.
function normalizeFileUrl(value) {
  let text = String(value || "");
  try { text = decodeURIComponent(text); } catch { /* keep raw */ }
  return text.replace(/\\/g, "/").toLowerCase().replace(/\/+$/, "");
}

function registerTrustedHandler(channel, handler) {
  ipcMain.handle(channel, (event, ...args) => {
    // Primary, robust check: the IPC must come from our own renderer window.
    const senderIsOwnWindow = Boolean(mainWindow) && event.sender === mainWindow.webContents;
    // Fallback check: the caller's URL points at our own local index.html
    // (compared after normalization so drive-letter case / %-encoding differences don't matter).
    const trustedUrl = pathToFileURL(path.join(rendererDirectory, "index.html")).href;
    const senderUrl =
      (event.senderFrame && event.senderFrame.url) ||
      (event.sender && typeof event.sender.getURL === "function" && event.sender.getURL()) ||
      "";
    const urlMatches = normalizeFileUrl(senderUrl) === normalizeFileUrl(trustedUrl);
    if (!senderIsOwnWindow && !urlMatches) throw new Error("拒绝来自非本地页面的请求");
    return handler(...args);
  });
}

function stopGuard() {
  if (guardTimer) clearInterval(guardTimer);
  guardTimer = null;
}

function startGuard(theme) {
  stopGuard();
  guardTimer = setInterval(async () => {
    try { await reapplyTheme(theme.directory); } catch { /* WorkBuddy may be restarting or closed. */ }
  }, 2500);
}

async function snapshot() {
  const themes = await loadThemes();
  const workbuddy = await inspectWorkBuddy({ appPath: config.workbuddyPath });
  if (workbuddy.appPath && workbuddy.appPath !== config.workbuddyPath) {
    config.workbuddyPath = workbuddy.appPath;
    await saveConfig();
  }
  const live = workbuddy.live || await getThemeStatus();
  return {
    themes: themes.map(publicTheme),
    workbuddy,
    activeThemeId: live.active ? live.id : null,
    repositoryUrl: REPOSITORY_URL,
    platform: process.platform,
    managerVersion: app.getVersion(),
    hiddenThemeCount: hiddenThemeIds().length
  };
}

function registerHandlers() {
  registerTrustedHandler("manager:bootstrap", () => snapshot());
  registerTrustedHandler("manager:refresh", () => snapshot());
  registerTrustedHandler("theme:apply", async (payload) => {
    const theme = themeIndex.get(payload?.id);
    if (!theme) throw new Error("找不到这个主题，请刷新主题列表");
    const result = await applyTheme(theme.directory, {
      appPath: config.workbuddyPath,
      allowRestart: Boolean(payload?.allowRestart)
    });
    if (result.requiresRestart) return result;
    config.activeThemeId = theme.id;
    await saveConfig();
    startGuard(theme);
    return { ...result, snapshot: await snapshot() };
  });
  registerTrustedHandler("theme:restore", async () => {
    stopGuard();
    const result = await restoreTheme();
    delete config.activeThemeId;
    await saveConfig();
    return { ...result, snapshot: await snapshot() };
  });
  registerTrustedHandler("theme:remove", async (payload) => {
    const id = payload?.id;
    const theme = allThemeIndex.get(id);
    if (!theme) throw new Error("找不到这个主题，请刷新主题列表");
    const live = await getThemeStatus();
    if (live.active && live.id === id) throw new Error("请先恢复原生主题或切换到其他主题，再移除当前主题");
    if (theme.source === "user") await removeUserThemeDirectory(userThemesDirectory(), id);
    if (config.activeThemeId === id) delete config.activeThemeId;
    if (bundledThemeIds.has(id)) config.hiddenThemeIds = [...new Set([...hiddenThemeIds(), id])];
    await saveConfig();
    return { removed: true, id, source: theme.source, snapshot: await snapshot() };
  });
  registerTrustedHandler("theme:restore-hidden", async () => {
    config.hiddenThemeIds = [];
    await saveConfig();
    return { restored: true, snapshot: await snapshot() };
  });
  registerTrustedHandler("theme:import", async () => {
    const selection = await dialog.showOpenDialog(mainWindow, {
      title: "选择 WorkBuddy 主题压缩包",
      properties: ["openFile"],
      filters: [{ name: "WorkBuddy Theme ZIP", extensions: ["zip"] }]
    });
    if (selection.canceled || !selection.filePaths[0]) return { canceled: true };
    const result = await importThemeArchive(selection.filePaths[0], userThemesDirectory());
    if (result.id) await unhideTheme(result.id);
    return { ...result, snapshot: await snapshot() };
  });
  registerTrustedHandler("theme:sync", async () => {
    const knownVersions = Object.fromEntries([...allThemeIndex].map(([id, theme]) => [id, theme.version]));
    const result = await syncThemesFromGitHub(userThemesDirectory(), {
      knownVersions,
      fetchImpl: (url, options) => net.fetch(url, options)
    });
    return { ...result, snapshot: await snapshot() };
  });
  registerTrustedHandler("workbuddy:choose", async () => {
    const filters = process.platform === "win32" ? [{ name: "WorkBuddy", extensions: ["exe"] }] : [];
    const selection = await dialog.showOpenDialog(mainWindow, {
      title: "选择 WorkBuddy 应用",
      properties: ["openFile"],
      filters
    });
    if (selection.canceled || !selection.filePaths[0]) return { canceled: true };
    const resolved = resolveWorkBuddyPath(selection.filePaths[0]);
    if (!resolved) throw new Error("选择的路径不是可用的 WorkBuddy 应用");
    config.workbuddyPath = resolved;
    await saveConfig();
    return { appPath: resolved, snapshot: await snapshot() };
  });
  registerTrustedHandler("repository:open", () => shell.openExternal(REPOSITORY_URL));
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 860,
    minHeight: 620,
    title: "WorkBuddy Theme Manager",
    backgroundColor: "#f7f1e8",
    icon: path.join(rendererDirectory, "icon.png"),
    webPreferences: {
      preload: path.resolve(sourceDirectory, "../preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  mainWindow.webContents.on("will-navigate", (event, targetUrl) => {
    const trustedUrl = pathToFileURL(path.join(rendererDirectory, "index.html")).href;
    if (targetUrl !== trustedUrl) event.preventDefault();
  });
  mainWindow.loadFile(path.join(rendererDirectory, "index.html"));
  mainWindow.on("closed", () => { mainWindow = null; });
}

app.setName("WorkBuddy Theme Manager");
const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });
  app.whenReady().then(async () => {
    app.on("web-contents-created", (_event, contents) => {
      contents.session.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
    });
    stopLegacyThemeGuard();
    await loadConfig();
    registerHandlers();
    createWindow();
    app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  });
}

app.on("window-all-closed", () => {
  stopGuard();
  if (process.platform !== "darwin") app.quit();
});

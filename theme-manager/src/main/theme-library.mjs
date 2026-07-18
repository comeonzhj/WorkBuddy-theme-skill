import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { cp, mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import AdmZip from "adm-zip";

const MAX_ARCHIVE_BYTES = 30 * 1024 * 1024;
const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MAX_FILES = 80;
const MAX_REGISTRY_BYTES = 2 * 1024 * 1024;
const ALLOWED_EXTENSIONS = new Set([".json", ".css", ".png", ".jpg", ".jpeg", ".webp", ".html", ".md"]);
const DEFAULT_REGISTRY_URL = "https://raw.githubusercontent.com/comeonzhj/WorkBuddy-theme-skill/main/workbuddy-theme/registry.json";
const DEFAULT_RAW_BASE = "https://raw.githubusercontent.com/comeonzhj/WorkBuddy-theme-skill/main/";

function isInside(parent, child) {
  const relative = path.relative(parent, child);
  return relative && !relative.startsWith("..") && !path.isAbsolute(relative);
}

function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

export function compareVersions(left = "0.0.0", right = "0.0.0") {
  const a = left.split(".").map(Number);
  const b = right.split(".").map(Number);
  for (let index = 0; index < 3; index += 1) {
    if ((a[index] || 0) !== (b[index] || 0)) return (a[index] || 0) - (b[index] || 0);
  }
  return 0;
}

export function mergeThemeCollections(bundled = [], user = [], hiddenIds = []) {
  const merged = new Map();
  for (const theme of [...bundled, ...user]) {
    const existing = merged.get(theme.id);
    const comparison = existing ? compareVersions(theme.version, existing.version) : 1;
    if (!existing || comparison > 0 || (comparison === 0 && theme.source === "user")) merged.set(theme.id, theme);
  }
  const hidden = new Set(hiddenIds);
  return {
    all: [...merged.values()],
    visible: [...merged.values()].filter((theme) => !hidden.has(theme.id))
  };
}

export async function removeUserThemeDirectory(parentDirectory, id) {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id || "")) throw new Error("主题 ID 无效");
  const root = path.resolve(parentDirectory);
  const destination = path.resolve(root, id);
  if (!isInside(root, destination) || path.dirname(destination) !== root) throw new Error("主题目录越界");
  await rm(destination, { recursive: true, force: true });
}

export async function validateThemeDirectory(themeDirectory) {
  const directory = path.resolve(themeDirectory);
  const errors = [];
  let manifest = null;
  try { manifest = JSON.parse(await readFile(path.join(directory, "theme.json"), "utf8")); }
  catch (error) { errors.push(`theme.json 无效：${error.message}`); }
  if (!manifest) return { valid: false, errors, manifest: null };
  for (const key of ["schemaVersion", "id", "displayName", "version", "mode", "css", "design", "palette"]) {
    if (manifest[key] === undefined) errors.push(`缺少字段：${key}`);
  }
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(manifest.id || "")) errors.push("主题 ID 必须是 kebab-case");
  if (!/^\d+\.\d+\.\d+$/.test(manifest.version || "")) errors.push("主题版本必须是 semver");
  const cssPath = path.resolve(directory, manifest.css || "theme.css");
  if (!isInside(directory, cssPath) || !existsSync(cssPath)) errors.push("主题 CSS 路径无效");
  else {
    const css = await readFile(cssPath, "utf8");
    if (!css.includes(`body[data-workbuddy-theme="${manifest.id}"]`)) errors.push("CSS 缺少主题作用域");
    if (/@import\b/i.test(css)) errors.push("主题不能使用 @import");
    const urls = [...css.matchAll(/url\(\s*(["']?)(.*?)\1\s*\)/gi)].map((match) => match[2].trim());
    if (urls.some((url) => url !== "__WORKBUDDY_THEME_ART__")) errors.push("主题 CSS 只能引用声明的本地背景图占位符");
    if (manifest.art && !css.includes("__WORKBUDDY_THEME_ART__")) errors.push("CSS 缺少背景图占位符");
  }
  if (manifest.art) {
    const artPath = path.resolve(directory, manifest.art);
    if (!isInside(directory, artPath) || !existsSync(artPath)) errors.push("背景图路径无效");
  }
  return { valid: errors.length === 0, errors, manifest };
}

async function previewData(directory) {
  for (const filename of ["preview.png", "preview.jpg", "preview.jpeg", "preview.webp"]) {
    const filePath = path.join(directory, filename);
    if (!existsSync(filePath)) continue;
    const extension = path.extname(filename).toLowerCase();
    const mime = extension === ".png" ? "image/png" : extension === ".webp" ? "image/webp" : "image/jpeg";
    return `data:${mime};base64,${(await readFile(filePath)).toString("base64")}`;
  }
  const manifest = JSON.parse(await readFile(path.join(directory, "theme.json"), "utf8"));
  if (manifest.art) {
    const artPath = path.join(directory, manifest.art);
    if (existsSync(artPath)) {
      const extension = path.extname(artPath).toLowerCase();
      const mime = extension === ".png" ? "image/png" : extension === ".webp" ? "image/webp" : "image/jpeg";
      return `data:${mime};base64,${(await readFile(artPath)).toString("base64")}`;
    }
  }
  return null;
}

export async function scanThemeDirectory(parentDirectory, source) {
  if (!existsSync(parentDirectory)) return [];
  const entries = await readdir(parentDirectory, { withFileTypes: true });
  const themes = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    const directory = path.join(parentDirectory, entry.name);
    const validation = await validateThemeDirectory(directory);
    if (!validation.valid) continue;
    themes.push({
      id: validation.manifest.id,
      name: validation.manifest.displayName,
      description: validation.manifest.description || "",
      version: validation.manifest.version,
      mode: validation.manifest.mode,
      directory,
      source,
      preview: await previewData(directory)
    });
  }
  return themes;
}

async function atomicInstall(stagedDirectory, destination) {
  await mkdir(path.dirname(destination), { recursive: true });
  const backup = `${destination}.backup-${randomUUID()}`;
  const hadDestination = existsSync(destination);
  if (hadDestination) await rename(destination, backup);
  try {
    await rename(stagedDirectory, destination);
    if (hadDestination) await rm(backup, { recursive: true, force: true });
  } catch (error) {
    if (hadDestination && existsSync(backup)) await rename(backup, destination);
    throw error;
  }
}

function safeArchiveName(name) {
  const normalized = name.replaceAll("\\", "/");
  return normalized && !normalized.startsWith("/") && !normalized.split("/").includes("..") && !normalized.includes("\0");
}

export async function importThemeArchive(archivePath, userThemesDirectory, { replace = false } = {}) {
  const archiveStats = await stat(archivePath);
  if (archiveStats.size > MAX_ARCHIVE_BYTES) throw new Error("主题包不能超过 30 MB");
  const zip = new AdmZip(archivePath);
  const entries = zip.getEntries().filter((entry) => !entry.isDirectory && !entry.entryName.startsWith("__MACOSX/"));
  if (!entries.length || entries.length > MAX_FILES) throw new Error("主题包文件数量异常");
  let totalSize = 0;
  for (const entry of entries) {
    if (!safeArchiveName(entry.entryName)) throw new Error("主题包包含不安全路径");
    const extension = path.extname(entry.entryName).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(extension)) throw new Error(`主题包包含不支持的文件：${entry.entryName}`);
    totalSize += entry.header.size;
    if (entry.header.size > MAX_FILE_BYTES || totalSize > MAX_ARCHIVE_BYTES) throw new Error("主题包解压后过大");
  }
  const manifests = entries.filter((entry) => path.posix.basename(entry.entryName) === "theme.json");
  if (manifests.length !== 1) throw new Error("主题包必须且只能包含一个 theme.json");
  const base = path.posix.dirname(manifests[0].entryName);
  if (entries.some((entry) => base !== "." && !entry.entryName.startsWith(`${base}/`))) throw new Error("主题包包含主题目录之外的文件");
  const stagingRoot = path.join(userThemesDirectory, `.import-${randomUUID()}`);
  const stagedTheme = path.join(stagingRoot, "theme");
  await mkdir(stagedTheme, { recursive: true });
  try {
    for (const entry of entries) {
      const relative = base === "." ? entry.entryName : entry.entryName.slice(base.length + 1);
      const output = path.resolve(stagedTheme, relative);
      if (!isInside(stagedTheme, output)) throw new Error("主题包路径越界");
      await mkdir(path.dirname(output), { recursive: true });
      await writeFile(output, entry.getData(), { mode: 0o600 });
    }
    const validation = await validateThemeDirectory(stagedTheme);
    if (!validation.valid) throw new Error(validation.errors.join("；"));
    const destination = path.join(userThemesDirectory, validation.manifest.id);
    if (existsSync(destination) && !replace) {
      const current = JSON.parse(await readFile(path.join(destination, "theme.json"), "utf8"));
      if (compareVersions(validation.manifest.version, current.version) <= 0) {
        return { conflict: true, id: validation.manifest.id, incomingVersion: validation.manifest.version, currentVersion: current.version };
      }
    }
    await atomicInstall(stagedTheme, destination);
    return { installed: true, id: validation.manifest.id, version: validation.manifest.version };
  } finally {
    await rm(stagingRoot, { recursive: true, force: true });
  }
}

async function fetchBuffer(url, expectedSize, fetchImpl) {
  const response = await fetchImpl(url, { headers: { "User-Agent": "WorkBuddy-Theme-Manager" }, signal: AbortSignal.timeout(60000) });
  if (!response.ok) throw new Error(`下载失败：HTTP ${response.status}`);
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length > MAX_FILE_BYTES || (expectedSize !== undefined && buffer.length !== expectedSize)) throw new Error("下载文件大小校验失败");
  return buffer;
}

export async function syncThemesFromGitHub(userThemesDirectory, { registryUrl = DEFAULT_REGISTRY_URL, knownVersions = {}, fetchImpl = fetch } = {}) {
  const registryResponse = await fetchImpl(registryUrl, { headers: { "User-Agent": "WorkBuddy-Theme-Manager" }, signal: AbortSignal.timeout(30000) });
  if (!registryResponse.ok) throw new Error(`主题索引同步失败：HTTP ${registryResponse.status}`);
  const registryText = await registryResponse.text();
  if (Buffer.byteLength(registryText) > MAX_REGISTRY_BYTES) throw new Error("远端主题索引过大");
  const registry = JSON.parse(registryText);
  if (registry.schemaVersion !== 1 || !Array.isArray(registry.themes) || !registry.repository?.rawBaseUrl) throw new Error("远端主题索引格式无效");
  const rawBase = new URL(registry.repository.rawBaseUrl);
  if (rawBase.href !== DEFAULT_RAW_BASE) throw new Error("远端主题源不受信任");
  const installed = [];
  const skipped = [];
  for (const remoteTheme of registry.themes) {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(remoteTheme.id || "") || !/^\d+\.\d+\.\d+$/.test(remoteTheme.version || "") || !Array.isArray(remoteTheme.files) || remoteTheme.files.length < 1 || remoteTheme.files.length > MAX_FILES) throw new Error("远端主题条目无效");
    const remotePaths = new Set(remoteTheme.files.map((file) => file.path));
    const declaredSize = remoteTheme.files.reduce((total, file) => total + Number(file.size), 0);
    if (remotePaths.size !== remoteTheme.files.length || !Number.isSafeInteger(declaredSize) || declaredSize > MAX_ARCHIVE_BYTES) throw new Error("远端主题文件清单无效");
    if (knownVersions[remoteTheme.id] && compareVersions(remoteTheme.version, knownVersions[remoteTheme.id]) <= 0) {
      skipped.push(remoteTheme.id);
      continue;
    }
    const destination = path.join(userThemesDirectory, remoteTheme.id);
    if (existsSync(destination)) {
      const current = JSON.parse(await readFile(path.join(destination, "theme.json"), "utf8"));
      if (compareVersions(remoteTheme.version, current.version) <= 0) { skipped.push(remoteTheme.id); continue; }
    }
    const staging = path.join(userThemesDirectory, `.sync-${remoteTheme.id}-${randomUUID()}`);
    await mkdir(staging, { recursive: true });
    try {
      for (const file of remoteTheme.files) {
        if (!safeArchiveName(file.path) || !ALLOWED_EXTENSIONS.has(path.extname(file.path).toLowerCase())) throw new Error("远端主题包含不安全文件");
        const url = new URL(`${remoteTheme.path}/${file.path}`, `${rawBase.toString().replace(/\/$/, "")}/`);
        if (url.hostname !== rawBase.hostname || !url.pathname.startsWith(rawBase.pathname)) throw new Error("远端主题 URL 越界");
        const buffer = await fetchBuffer(url, file.size, fetchImpl);
        if (sha256(buffer) !== file.sha256) throw new Error(`文件哈希校验失败：${remoteTheme.id}/${file.path}`);
        const output = path.resolve(staging, file.path);
        if (!isInside(staging, output)) throw new Error("远端主题路径越界");
        await mkdir(path.dirname(output), { recursive: true });
        await writeFile(output, buffer, { mode: 0o600 });
      }
      const validation = await validateThemeDirectory(staging);
      if (!validation.valid || validation.manifest.id !== remoteTheme.id || validation.manifest.version !== remoteTheme.version) throw new Error(`远端主题校验失败：${remoteTheme.id}`);
      await atomicInstall(staging, destination);
      installed.push({ id: remoteTheme.id, version: remoteTheme.version });
    } finally {
      if (existsSync(staging)) await rm(staging, { recursive: true, force: true });
    }
  }
  return { installed, skipped, total: registry.themes.length };
}

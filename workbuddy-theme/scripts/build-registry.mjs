#!/usr/bin/env node

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, readdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptsDirectory = path.dirname(fileURLToPath(import.meta.url));
const packageDirectory = path.resolve(scriptsDirectory, "..");
const themesDirectory = path.join(packageDirectory, "assets");
const registryPath = path.join(packageDirectory, "registry.json");
const allowedExtensions = new Set([".json", ".css", ".png", ".jpg", ".jpeg", ".webp", ".html", ".md"]);
const ignoredFiles = new Set([".DS_Store"]);

function hash(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

async function collectFiles(directory, prefix = "") {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
    if (entry.name.startsWith(".") || ignoredFiles.has(entry.name)) continue;
    const relative = path.posix.join(prefix, entry.name);
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...await collectFiles(absolute, relative));
      continue;
    }
    if (!entry.isFile() || !allowedExtensions.has(path.extname(entry.name).toLowerCase())) continue;
    const buffer = await readFile(absolute);
    files.push({ path: relative, size: buffer.length, sha256: hash(buffer) });
  }
  return files;
}

async function buildRegistry() {
  const entries = await readdir(themesDirectory, { withFileTypes: true });
  const themes = [];
  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    const directory = path.join(themesDirectory, entry.name);
    const manifestPath = path.join(directory, "theme.json");
    if (!existsSync(manifestPath)) continue;
    const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
    if (manifest.schemaVersion !== 1 || manifest.id !== entry.name || !/^\d+\.\d+\.\d+$/.test(manifest.version || "")) {
      throw new Error(`${entry.name}/theme.json 的 ID、版本或 schemaVersion 无效`);
    }
    const preview = ["preview.png", "preview.jpg", "preview.jpeg", "preview.webp"].find((name) => existsSync(path.join(directory, name)));
    if (!preview) throw new Error(`${entry.name} 缺少 preview.png/jpg/webp`);
    const files = await collectFiles(directory);
    if (!files.some((file) => file.path === "theme.json") || !files.some((file) => file.path === manifest.css)) {
      throw new Error(`${entry.name} 缺少主题清单声明的核心文件`);
    }
    themes.push({
      id: manifest.id,
      displayName: manifest.displayName,
      description: manifest.description || "",
      version: manifest.version,
      mode: manifest.mode,
      path: `workbuddy-theme/assets/${entry.name}`,
      preview,
      files
    });
  }
  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    repository: {
      owner: "comeonzhj",
      name: "WorkBuddy-theme-skill",
      branch: "main",
      rawBaseUrl: "https://raw.githubusercontent.com/comeonzhj/WorkBuddy-theme-skill/main/"
    },
    themes
  };
}

const registry = await buildRegistry();
const serialized = `${JSON.stringify(registry, null, 2)}\n`;
if (process.argv.includes("--check")) {
  if (!existsSync(registryPath)) throw new Error("registry.json 不存在，请先运行 build-registry.mjs");
  const current = JSON.parse(await readFile(registryPath, "utf8"));
  delete current.generatedAt;
  const expected = structuredClone(registry);
  delete expected.generatedAt;
  if (JSON.stringify(current) !== JSON.stringify(expected)) throw new Error("registry.json 已过期，请重新生成并提交");
  console.log(`registry.json 有效，共 ${registry.themes.length} 个主题`);
} else {
  await writeFile(registryPath, serialized, "utf8");
  const bytes = (await stat(registryPath)).size;
  console.log(`已生成 ${registryPath}（${registry.themes.length} 个主题，${bytes} bytes）`);
}

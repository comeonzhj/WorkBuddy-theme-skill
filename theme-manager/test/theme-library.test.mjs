import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import AdmZip from "adm-zip";
import { importThemeArchive, mergeThemeCollections, removeUserThemeDirectory, scanThemeDirectory, syncThemesFromGitHub, validateThemeDirectory } from "../src/main/theme-library.mjs";

const repositoryRoot = path.resolve(import.meta.dirname, "../..");
const canonicalThemes = path.join(repositoryRoot, "workbuddy-theme", "assets");

test("canonical themes are valid and discoverable", async () => {
  const themes = await scanThemeDirectory(canonicalThemes, "bundled");
  assert.deepEqual(themes.map((theme) => theme.id).sort(), [
    "a-ke", "ai-product-conference-2026", "angle", "fushu", "honor-of-kings", "wukong", "xiaoqiao", "yao"
  ]);
  for (const theme of themes) {
    assert.equal((await validateThemeDirectory(theme.directory)).valid, true);
    assert.match(theme.preview, /^data:image\/png;base64,/);
  }
});

test("hides bundled themes without modifying their signed files", () => {
  const bundled = [{ id: "built-in", version: "1.0.0", source: "bundled", name: "Built in" }];
  const user = [{ id: "built-in", version: "1.1.0", source: "user", name: "Updated" }];
  const merged = mergeThemeCollections(bundled, user, ["built-in"]);
  assert.equal(merged.all[0].source, "user");
  assert.deepEqual(merged.visible, []);
  assert.deepEqual(mergeThemeCollections(bundled, user).visible, user);
});

test("removes only an exact user theme directory", async () => {
  const temporary = await mkdtemp(path.join(os.tmpdir(), "workbuddy-theme-remove-test-"));
  try {
    const themes = path.join(temporary, "themes");
    const theme = path.join(themes, "removable-theme");
    await mkdir(theme, { recursive: true });
    await writeFile(path.join(theme, "theme.json"), "{}");
    await removeUserThemeDirectory(themes, "removable-theme");
    await assert.rejects(readFile(path.join(theme, "theme.json")));
    await assert.rejects(removeUserThemeDirectory(themes, "../outside"), /主题 ID 无效/);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});

test("imports a valid theme archive and rejects an older duplicate", async () => {
  const temporary = await mkdtemp(path.join(os.tmpdir(), "workbuddy-theme-test-"));
  try {
    const userThemes = path.join(temporary, "themes");
    const archivePath = path.join(temporary, "theme.zip");
    const source = path.join(canonicalThemes, "honor-of-kings");
    const zip = new AdmZip();
    for (const filename of ["theme.json", "theme.css", "honor-of-kings-bg.png", "preview.png"]) {
      zip.addFile(`honor-of-kings/${filename}`, await readFile(path.join(source, filename)));
    }
    zip.writeZip(archivePath);
    const installed = await importThemeArchive(archivePath, userThemes);
    assert.equal(installed.installed, true);
    assert.equal(installed.id, "honor-of-kings");
    const duplicate = await importThemeArchive(archivePath, userThemes);
    assert.equal(duplicate.conflict, true);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});

test("rejects executable files in an archive", async () => {
  const temporary = await mkdtemp(path.join(os.tmpdir(), "workbuddy-theme-test-"));
  try {
    const archivePath = path.join(temporary, "unsafe.zip");
    const zip = new AdmZip();
    zip.addFile("unsafe/theme.json", Buffer.from("{}"));
    zip.addFile("unsafe/payload.exe", Buffer.from("not executable"));
    zip.writeZip(archivePath);
    await assert.rejects(importThemeArchive(archivePath, path.join(temporary, "themes")), /不支持的文件/);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});

test("rejects arbitrary CSS URLs", async () => {
  const temporary = await mkdtemp(path.join(os.tmpdir(), "workbuddy-theme-test-"));
  try {
    await mkdir(path.join(temporary, "unsafe"));
    await writeFile(path.join(temporary, "unsafe", "theme.json"), JSON.stringify({
      schemaVersion: 1, id: "unsafe", displayName: "Unsafe", version: "1.0.0", mode: "light",
      css: "theme.css", design: {}, palette: {}
    }));
    await writeFile(path.join(temporary, "unsafe", "theme.css"), 'body[data-workbuddy-theme="unsafe"] { background: url("file:///etc/passwd"); }');
    const result = await validateThemeDirectory(path.join(temporary, "unsafe"));
    assert.equal(result.valid, false);
    assert.match(result.errors.join(" "), /只能引用声明的本地背景图占位符/);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});

test("syncs a hash-verified theme and skips an installed version", async () => {
  const temporary = await mkdtemp(path.join(os.tmpdir(), "workbuddy-theme-test-"));
  try {
    const manifest = Buffer.from(JSON.stringify({
      schemaVersion: 1, id: "community-test", displayName: "Community", version: "1.2.3", mode: "light",
      css: "theme.css", design: {}, palette: {}
    }));
    const css = Buffer.from('body[data-workbuddy-theme="community-test"] { color: #111; }');
    const files = new Map([["theme.json", manifest], ["theme.css", css]]);
    const registry = {
      schemaVersion: 1,
      repository: { rawBaseUrl: "https://raw.githubusercontent.com/comeonzhj/WorkBuddy-theme-skill/main/" },
      themes: [{
        id: "community-test", version: "1.2.3", path: "workbuddy-theme/assets/community-test",
        files: [...files].map(([filePath, buffer]) => ({
          path: filePath, size: buffer.length, sha256: createHash("sha256").update(buffer).digest("hex")
        }))
      }]
    };
    const fetchImpl = async (url) => {
      if (String(url).endsWith("registry.json")) return new Response(JSON.stringify(registry));
      const filename = String(url).split("/").at(-1);
      return files.has(filename) ? new Response(files.get(filename)) : new Response("missing", { status: 404 });
    };
    const installed = await syncThemesFromGitHub(path.join(temporary, "themes"), { fetchImpl });
    assert.deepEqual(installed.installed, [{ id: "community-test", version: "1.2.3" }]);
    const skipped = await syncThemesFromGitHub(path.join(temporary, "themes"), {
      fetchImpl, knownVersions: { "community-test": "1.2.3" }
    });
    assert.deepEqual(skipped.skipped, ["community-test"]);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});

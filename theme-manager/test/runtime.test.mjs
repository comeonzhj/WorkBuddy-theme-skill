import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { applyTheme, readTheme, resolveWorkBuddyPath, stopLegacyThemeGuard } from "../src/main/runtime.mjs";

const themes = path.resolve(import.meta.dirname, "../../workbuddy-theme/assets");

test("embeds local artwork into canonical themes", () => {
  for (const id of ["ai-product-conference-2026", "honor-of-kings"]) {
    const theme = readTheme(path.join(themes, id));
    assert.equal(theme.manifest.id, id);
    assert.match(theme.css, /data:image\/png;base64,/);
    assert.doesNotMatch(theme.css, /__WORKBUDDY_THEME_ART__/);
  }
});

test("accepts an explicitly selected existing application path", () => {
  assert.equal(resolveWorkBuddyPath(import.meta.filename), import.meta.filename);
});

test("requires confirmation before restarting WorkBuddy", async () => {
  const result = await applyTheme(path.join(themes, "honor-of-kings"), { port: 65500, allowRestart: false });
  assert.equal(result.requiresRestart, true);
  assert.equal(result.themeId, "honor-of-kings");
});

test("stops a verified legacy CLI guard and clears its state", async () => {
  const temporary = await mkdtemp(path.join(os.tmpdir(), "workbuddy-legacy-guard-test-"));
  try {
    const stateFile = path.join(temporary, "state", "runtime.json");
    await mkdir(path.dirname(stateFile), { recursive: true });
    await writeFile(stateFile, JSON.stringify({ guardPid: 4242 }));
    const killed = [];
    const result = stopLegacyThemeGuard({
      stateFile,
      readProcessCommand: () => "/usr/bin/node /tmp/workbuddy-theme.mjs __guard /tmp/theme --port 9339",
      killProcess: (pid) => killed.push(pid)
    });
    assert.deepEqual(killed, [4242]);
    assert.equal(result.stopped, true);
    assert.equal(stopLegacyThemeGuard({ stateFile }).found, false);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});

test("does not kill an unrelated process referenced by stale state", async () => {
  const temporary = await mkdtemp(path.join(os.tmpdir(), "workbuddy-stale-guard-test-"));
  try {
    const stateFile = path.join(temporary, "runtime.json");
    await writeFile(stateFile, JSON.stringify({ guardPid: 4242 }));
    let killed = false;
    const result = stopLegacyThemeGuard({
      stateFile,
      readProcessCommand: () => "/Applications/Some Other App.app/Contents/MacOS/App",
      killProcess: () => { killed = true; }
    });
    assert.equal(killed, false);
    assert.equal(result.stopped, false);
    assert.equal(stopLegacyThemeGuard({ stateFile }).found, false);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});

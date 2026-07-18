import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { applyTheme, readTheme, resolveWorkBuddyPath } from "../src/main/runtime.mjs";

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

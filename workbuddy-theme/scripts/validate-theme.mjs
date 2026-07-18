#!/usr/bin/env node

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const themeDirectory = path.resolve(process.argv[2] || "");
const errors = [];
const warnings = [];

if (!process.argv[2]) {
  errors.push("Pass an absolute or relative theme directory.");
}

const manifestPath = path.join(themeDirectory, "theme.json");
let manifest = null;
let css = "";

if (!existsSync(manifestPath)) {
  errors.push(`Missing ${manifestPath}`);
} else {
  try {
    manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  } catch (error) {
    errors.push(`theme.json is not valid JSON: ${error.message}`);
  }
}

if (manifest) {
  for (const field of ["schemaVersion", "id", "displayName", "version", "mode", "css", "design", "palette"]) {
    if (manifest[field] === undefined) errors.push(`Missing manifest field: ${field}`);
  }
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(manifest.id || "")) errors.push("Theme id must be kebab-case.");
  if (!/^\d+\.\d+\.\d+$/.test(manifest.version || "")) errors.push("Theme version must use semver, for example 0.1.0.");
  if (!['light', 'dark'].includes(manifest.mode)) errors.push("Theme mode must be light or dark.");
  const cssPath = path.resolve(themeDirectory, manifest.css || "theme.css");
  if (!cssPath.startsWith(`${themeDirectory}${path.sep}`)) errors.push("CSS path must stay inside the theme directory.");
  else if (!existsSync(cssPath)) errors.push(`Missing CSS file: ${cssPath}`);
  else css = readFileSync(cssPath, "utf8");
  if (manifest.art) {
    const artPath = path.resolve(themeDirectory, manifest.art);
    if (!artPath.startsWith(`${themeDirectory}${path.sep}`)) errors.push("Artwork path must stay inside the theme directory.");
    else if (!existsSync(artPath)) errors.push(`Missing artwork file: ${artPath}`);
    else if (!/\.(?:png|jpe?g|webp)$/i.test(artPath)) errors.push("Artwork must be PNG, JPEG, or WebP.");
  }
}

if (css) {
  const scope = `body[data-workbuddy-theme="${manifest.id}"]`;
  if (!css.includes(scope)) errors.push(`CSS must be scoped under ${scope}.`);
  if (manifest.art && !css.includes("__WORKBUDDY_THEME_ART__")) errors.push("Theme declares artwork but CSS has no __WORKBUDDY_THEME_ART__ placeholder.");
  if (/\@import\b/i.test(css)) errors.push("Remote or local @import rules are not allowed.");
  const urls = [...css.matchAll(/url\(\s*(["']?)(.*?)\1\s*\)/gi)].map((match) => match[2].trim());
  if (urls.some((url) => url !== "__WORKBUDDY_THEME_ART__")) errors.push("CSS URLs may only use the declared __WORKBUDDY_THEME_ART__ placeholder.");
  if (/(?:aside|main)\s+\*/i.test(css)) errors.push("Broad aside * or main * selectors are not allowed.");
  if (/\b(?:display\s*:\s*none|visibility\s*:\s*hidden)\s*!important/i.test(css)) errors.push("Do not force native controls hidden.");
  if (/\b(?:display|visibility|overflow|opacity)\s*:/i.test(css.replace(/@media\s*\(prefers-reduced-motion:[\s\S]+$/i, ""))) {
    warnings.push("Review state-changing CSS properties and confirm they do not affect native geometry or visibility.");
  }
  const opens = (css.match(/\{/g) || []).length;
  const closes = (css.match(/\}/g) || []).length;
  if (opens !== closes) errors.push(`Unbalanced CSS braces: ${opens} opening, ${closes} closing.`);
  const hasGeneratedDecoration = /::(?:before|after)\s*\{[^}]*content\s*:\s*(?!none\b)[^;}]+/is.test(css);
  if (hasGeneratedDecoration && !/pointer-events\s*:\s*none/.test(css)) {
    warnings.push("Generated decoration must be pointer-transparent.");
  }
  if (!/@media\s*\(max-width:/.test(css)) warnings.push("No narrow-viewport rule found.");
  if (!/@media\s*\(prefers-reduced-motion:\s*reduce\)/.test(css)) warnings.push("No reduced-motion rule found.");
}

const result = {
  status: errors.length ? "invalid" : "valid",
  themeDirectory,
  themeId: manifest?.id || null,
  version: manifest?.version || null,
  errors,
  warnings
};

process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
if (errors.length) process.exitCode = 1;

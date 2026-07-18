#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

function signingIdentity() {
  if (process.env.CSC_NAME) return process.env.CSC_NAME;
  const identities = execFileSync("security", ["find-identity", "-v", "-p", "codesigning"], { encoding: "utf8" });
  const match = identities.match(/"(Developer ID Application:[^"]+)"/);
  if (!match) throw new Error("找不到 Developer ID Application 签名身份");
  return match[1];
}

function notaryCredentials() {
  if (process.env.APPLE_KEYCHAIN_PROFILE) {
    const args = ["--keychain-profile", process.env.APPLE_KEYCHAIN_PROFILE];
    if (process.env.APPLE_KEYCHAIN) args.push("--keychain", process.env.APPLE_KEYCHAIN);
    return args;
  }
  if (process.env.APPLE_ID && process.env.APPLE_APP_SPECIFIC_PASSWORD && process.env.APPLE_TEAM_ID) {
    return [
      "--apple-id", process.env.APPLE_ID,
      "--password", process.env.APPLE_APP_SPECIFIC_PASSWORD,
      "--team-id", process.env.APPLE_TEAM_ID
    ];
  }
  return null;
}

export function notarizeDmg(dmgPath) {
  const absolutePath = path.resolve(dmgPath);
  if (!existsSync(absolutePath)) throw new Error(`DMG 不存在：${absolutePath}`);
  const credentials = notaryCredentials();
  if (!credentials) {
    console.log(`跳过 DMG 签名与公证（未配置 Apple 公证凭据）：${path.basename(absolutePath)}`);
    return;
  }
  console.log(`签名 DMG：${path.basename(absolutePath)}`);
  execFileSync("codesign", ["--force", "--sign", signingIdentity(), "--timestamp", absolutePath], { stdio: "inherit" });
  console.log(`提交 DMG 公证：${path.basename(absolutePath)}`);
  execFileSync("xcrun", ["notarytool", "submit", absolutePath, ...credentials, "--wait", "--output-format", "json"], { stdio: "inherit" });
  execFileSync("xcrun", ["stapler", "staple", absolutePath], { stdio: "inherit" });
  execFileSync("xcrun", ["stapler", "validate", absolutePath], { stdio: "inherit" });
}

export default async function afterAllArtifactBuild(buildResult) {
  for (const artifactPath of buildResult.artifactPaths.filter((item) => item.toLowerCase().endsWith(".dmg"))) {
    notarizeDmg(artifactPath);
  }
  return [];
}

const invokedDirectly = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (invokedDirectly) {
  const paths = process.argv.slice(2);
  if (!paths.length) throw new Error("请传入至少一个 DMG 路径");
  for (const dmgPath of paths) notarizeDmg(dmgPath);
}

#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import readline from "node:readline/promises";
import { fileURLToPath } from "node:url";

const scriptsDirectory = path.dirname(fileURLToPath(import.meta.url));
const packageDirectory = path.dirname(scriptsDirectory);
const themesDirectory = path.join(packageDirectory, "assets");
const runtime = path.join(scriptsDirectory, "workbuddy-theme.mjs");

function themes() {
  return readdirSync(themesDirectory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => {
      const directory = path.join(themesDirectory, entry.name);
      const manifestPath = path.join(directory, "theme.json");
      if (!existsSync(manifestPath)) return null;
      const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
      return { id: manifest.id, name: manifest.displayName, version: manifest.version, directory };
    })
    .filter(Boolean)
    .sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
}

function run(args) {
  const result = spawnSync(process.execPath, [runtime, ...args], { stdio: "inherit" });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}

async function endpointIsLive() {
  try {
    const response = await fetch("http://127.0.0.1:9339/json/list", { signal: AbortSignal.timeout(900) });
    return response.ok;
  } catch {
    return false;
  }
}

async function apply(theme) {
  const args = ["apply", theme.directory];
  if (!(await endpointIsLive())) {
    if (process.platform !== "darwin") {
      throw new Error("当前自动启动适配器仅支持 macOS；请先让 WorkBuddy 以 9339 调试端口运行。 ");
    }
    process.stdout.write("WorkBuddy 需要重启一次才能开启安全主题会话。\n");
    args.push("--launch");
  }
  run(args);
}

async function interactive() {
  const list = themes();
  process.stdout.write("\n可用 WorkBuddy 主题：\n\n");
  list.forEach((theme, index) => process.stdout.write(`  ${index + 1}. ${theme.name}  (${theme.id} · v${theme.version})\n`));
  process.stdout.write(`  ${list.length + 1}. 恢复原生主题\n  0. 取消\n\n`);
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = Number(await rl.question("请选择编号："));
  rl.close();
  if (answer === 0 || Number.isNaN(answer)) return;
  if (answer === list.length + 1) return run(["restore"]);
  const theme = list[answer - 1];
  if (!theme) throw new Error("无效编号");
  await apply(theme);
}

async function main() {
  const argument = process.argv[2];
  if (!argument) return interactive();
  if (argument === "--list" || argument === "list") {
    themes().forEach((theme) => process.stdout.write(`${theme.id}\t${theme.name}\tv${theme.version}\n`));
    return;
  }
  if (argument === "--status" || argument === "status") return run(["status"]);
  if (argument === "--restore" || argument === "restore") return run(["restore"]);
  const theme = themes().find((item) => item.id === argument || item.name === argument);
  if (!theme) throw new Error(`找不到主题：${argument}。运行 --list 查看可用主题。`);
  await apply(theme);
}

main().catch((error) => {
  process.stderr.write(`切换失败：${error.message}\n`);
  process.exitCode = 1;
});


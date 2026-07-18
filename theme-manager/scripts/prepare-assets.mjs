import { cp, mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const appDirectory = path.dirname(scriptDirectory);
const repositoryDirectory = path.dirname(appDirectory);
const sourceIcon = path.join(repositoryDirectory, "assets", "icon.png");
const buildDirectory = path.join(appDirectory, "build");
const buildThemes = path.join(buildDirectory, "themes");
const rendererIcon = path.join(appDirectory, "src", "renderer", "icon.png");

await mkdir(buildDirectory, { recursive: true });
await mkdir(path.dirname(rendererIcon), { recursive: true });
await cp(sourceIcon, path.join(buildDirectory, "icon.png"));
await cp(sourceIcon, rendererIcon);
await rm(buildThemes, { recursive: true, force: true });
await cp(path.join(repositoryDirectory, "workbuddy-theme", "assets"), buildThemes, { recursive: true });

process.stdout.write("Prepared application icon and bundled themes.\n");

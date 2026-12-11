#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { distDir, projectRoot, REVISION, runtimeDir, sourceDir, VERSION } from "../lib/runtime-paths.mjs";

import { cacheDefaultFonts } from "../lib/runtime-fonts.mjs";

const usage = "node scripts/setup-runtime.mjs [--source /path/to/Fantasy-Map-Generator] [--force] [--skip-fonts]";
const { values } = parseArgs({ options: { source: { type: "string" }, force: { type: "boolean" }, help: { type: "boolean" }, "skip-fonts": { type: "boolean" } } });
if (values.help) {
  console.log(usage);
} else {
  try {
    setup();
    if (!values["skip-fonts"]) await cacheDefaultFonts();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

function setup() {
  mkdirSync(runtimeDir, { recursive: true });
  if (!existsSync(join(sourceDir, ".git"))) {
    const remote = values.source ? resolve(values.source) : "https://github.com/Azgaar/Fantasy-Map-Generator.git";
    execFileSync("git", ["clone", "--quiet", "--depth", "1", "--branch", "v" + VERSION, remote, sourceDir], { stdio: "inherit" });
  }
  const git = args => execFileSync("git", ["-C", sourceDir, ...args], { encoding: "utf8" });
  const head = git(["rev-parse", "HEAD"]).trim();
  if (head !== REVISION) throw new Error("The cached Azgaar checkout must be at " + REVISION + "; found " + head);

  const markerPath = join(runtimeDir, "build.json");
  const bridgesDir = join(projectRoot, "lib/bridges");
  const bridges = readdirSync(bridgesDir).filter(file => file.endsWith(".ts")).sort();
  const digest = createHash("sha256").update(REVISION).update(readFileSync(new URL(import.meta.url)));
  for (const name of bridges) digest.update(name).update(readFileSync(join(bridgesDir, name)));
  const signature = digest.digest("hex");
  if (!values.force && existsSync(markerPath) && existsSync(join(distDir, "index.html")) &&
      JSON.parse(readFileSync(markerPath, "utf8")).signature === signature) {
    console.log("Azgaar " + VERSION + " is ready in " + distDir);
    return;
  }

  const rendererPath = "src/renderers/view-3d-renderer.ts";
  const renderer = git(["show", REVISION + ":" + rendererPath]);
  writeFileSync(join(sourceDir, rendererPath), renderer + "\nexport const getCliOrbitControls = () => controls;\n");

  const upstreamEntry = git(["show", REVISION + ":src/app/index.ts"]);
  const targetDir = join(sourceDir, "src/app/cli-bridges");
  mkdirSync(targetDir, { recursive: true });
  for (const name of bridges) writeFileSync(join(targetDir, name), readFileSync(join(bridgesDir, name)));
  const originalBoot = 'export { boot } from "./lifecycle";';
  if (!upstreamEntry.includes(originalBoot)) throw new Error("Pinned Azgaar boot entry could not be located");
  // A rejected old or damaged file can leave the app on screen with a dialog and no registered map.
  const boot = [
    'import { boot as startApp } from "./lifecycle";',
    'export async function boot() {',
    '  try { window.FMGSettings.validate(window.fmgCliRequestedSettings || {}); await startApp(); window.fmgCliBoot = { ready: true }; }',
    '  catch (error) { window.fmgCliBoot = { error: String(error) }; }',
    '}'
  ].join("\n");
  const imports = bridges.map(name => 'import "./cli-bridges/' + basename(name, ".ts") + '";').join("\n");
  writeFileSync(join(sourceDir, "src/app/index.ts"), upstreamEntry.replace(originalBoot, boot) + "\n" + imports + "\n");

  const vite = join(sourceDir, "node_modules/vite/bin/vite.js");
  if (!existsSync(vite) || !existsSync(join(sourceDir, "node_modules/.package-lock.json"))) {
    const command = process.platform === "win32" ? "npm.cmd" : "npm";
    execFileSync(command, ["ci", "--ignore-scripts", "--no-fund", "--no-audit"], {
      cwd: sourceDir, stdio: "inherit", shell: process.platform === "win32"
    });
  }
  rmSync(markerPath, { force: true });
  execFileSync(process.execPath, [vite, "build", "--logLevel", "warn"], { cwd: sourceDir, stdio: "inherit" });
  writeFileSync(markerPath, JSON.stringify({ version: VERSION, revision: REVISION, signature }) + "\n");
  console.log("Azgaar " + VERSION + " is ready in " + distDir);
}

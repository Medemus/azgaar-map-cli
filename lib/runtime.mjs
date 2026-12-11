import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { link, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve, sep } from "node:path";
import { chromium } from "playwright-core";
import { distDir, runtimeDir, VERSION } from "./runtime-paths.mjs";

import { fontPath } from "./runtime-fonts.mjs";

export { VERSION };
const origin = "http://fmg.localhost";
const base = "/Fantasy-Map-Generator/";
const inputUrl = origin + "/input.map";

export async function withMap(options, callback) {
  if (!existsSync(join(runtimeDir, "build.json")) || !existsSync(join(distDir, "index.html"))) {
    throw new Error("Install the pinned Azgaar runtime first: npm run setup");
  }
  const input = options.input ? await readMapInput(options.input) : null;
  const context = await chromium.launchPersistentContext(options.profile ? resolve(options.profile) : "", {
    executablePath: findChromium(),
    headless: !options.headed,
    viewport: { width: 1280, height: 800 },
    serviceWorkers: "block",
    args: ["--enable-unsafe-swiftshader"]
  });
  try {
    await context.route(origin + "/**/*", route => serveLocalAsset(route, input));
    await context.route(/^https:\/\/(www\.googletagmanager\.com|www\.google-analytics\.com)\//, route => route.abort());
    await context.route("https://fonts.gstatic.com/**", async route => {
      const file = fontPath(route.request().url());
      if (!existsSync(file)) return route.continue();
      await route.fulfill({ path: file, contentType: "font/woff2", headers: { "Access-Control-Allow-Origin": "*" } });
    });
    const settings = options.settings || {};
    await context.addInitScript(setInitialOptions, { origin, version: VERSION, template: options.template, settings });
    const page = context.pages()[0] ?? await context.newPage();
    const url = new URL(base, origin);
    if (input) {
      url.searchParams.set("maplink", inputUrl);
    } else {
      for (const key of ["seed", "width", "height"]) {
        if (options[key] !== undefined) url.searchParams.set(key, String(options[key]));
      }
      if (options.seed === undefined) url.searchParams.set("seed", String(Math.floor(Math.random() * 1e9)));
    }
    await page.goto(url.href, { waitUntil: "domcontentloaded", timeout: 120000 });
    await page.waitForFunction(() => Boolean(window.fmgCliBoot), null, { timeout: 120000 });
    const problem = await page.evaluate(({ expectedVersion, input }) => {
      if (window.fmgCliBoot.error) return window.fmgCliBoot.error;
      if (window.FMG?.VERSION !== expectedVersion) return "Unexpected engine version: " + window.FMG?.VERSION;
      if (!window.FMG.mapHistory.length || (input && performance.getEntriesByName("Generation Pipeline").length)) {
        const message = document.querySelector("#errorBox")?.textContent || document.querySelector("dialog[open]")?.textContent;
        return message?.trim() || (input ? "Azgaar could not open the requested map" : "Azgaar could not generate the map");
      }
      return null;
    }, { expectedVersion: VERSION, input: Boolean(input) });
    if (problem) throw new Error(problem);
    if (process.env.FMG_DROPBOX_TOKEN) await connectDropbox(page, process.env.FMG_DROPBOX_TOKEN);
    return await callback(page);
  } finally {
    await context.close();
  }
}

export async function saveMap(page, destination, { force = false, viewOnly = false } = {}) {
  const data = await page.evaluate(viewOnly => {
    if (FMG.options.app.mode) throw new Error("Finish the active " + FMG.options.app.mode + " edit before saving");
    if (FMG.options.map.viewOnly) throw new Error("This is a view-only map");
    return FMG.Services.Save.prepareMapData(viewOnly);
  }, viewOnly);
  const path = resolve(destination);
  const temporary = join(dirname(path), "." + basename(path) + "." + randomUUID() + ".tmp");
  await writeFile(temporary, data, { flag: "wx" });
  try {
    if (force) await rename(temporary, path);
    else await link(temporary, path);
  } finally {
    await unlink(temporary).catch(error => { if (error.code !== "ENOENT") throw error; });
  }
  return path;
}

function findChromium() {
  if (process.env.FMG_CHROMIUM) return process.env.FMG_CHROMIUM;
  const candidates = [
    chromium.executablePath(),
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser",
    ...[process.env.PROGRAMFILES, process.env["PROGRAMFILES(X86)"], process.env.LOCALAPPDATA]
      .filter(Boolean).map(base => join(base, "Google", "Chrome", "Application", "chrome.exe"))
  ];
  const path = candidates.find(item => existsSync(item));
  if (!path) throw new Error("Set FMG_CHROMIUM to Chrome or Chromium, or run npx playwright-core install chromium");
  return path;
}

async function readMapInput(input) {
  if (!/^https?:\/\//i.test(input)) return readFile(input);
  const response = await fetch(input);
  if (!response.ok) throw new Error("Cannot open map URL (HTTP " + response.status + ")");
  return Buffer.from(await response.arrayBuffer());
}

async function serveLocalAsset(route, input) {
  const url = new URL(route.request().url());
  if (url.href === inputUrl && input) return route.fulfill({ body: input, contentType: "application/octet-stream" });
  if (!url.pathname.startsWith(base)) return route.fulfill({ status: 404 });
  const file = resolve(distDir, decodeURIComponent(url.pathname.slice(base.length)) || "index.html");
  if (!file.startsWith(distDir + sep)) return route.fulfill({ status: 404 });
  try {
    await route.fulfill({ path: file });
  } catch (error) {
    if (error.code !== "ENOENT" && !error.message.includes("ENOENT")) throw error;
    await route.fulfill({ status: 404 });
  }
}

function setInitialOptions({ origin, version, template, settings }) {
  if (location.origin !== origin) return;
  localStorage.setItem("version", version);
  window.fmgCliRequestedSettings = settings;
  const { pins, ...preferences } = settings;
  const storedPins = JSON.parse(localStorage.getItem("fmg-locks") || "{}");
  Object.assign(storedPins, pins);
  if (template) storedPins.template = template;
  localStorage.setItem("fmg-locks", JSON.stringify(storedPins));
  if (!Object.keys(preferences).length) return;

  function merge(target, patch) {
    for (const [key, value] of Object.entries(patch)) {
      if (["__proto__", "prototype", "constructor"].includes(key)) continue;
      if (value && typeof value === "object" && !Array.isArray(value)) target[key] = merge(target[key] || {}, value);
      else target[key] = value;
    }
    return target;
  }
  const storedOptions = JSON.parse(localStorage.getItem("fmg-options") || "{}");
  localStorage.setItem("fmg-options", JSON.stringify(merge(storedOptions, preferences)));
}

async function connectDropbox(page, token) {
  await page.evaluate(async accessToken => {
    // Initialize the official SDK, then restore the profile's previous auth state.
    const previous = ["auth-dropbox", "auth-dropbox-refresh", "auth-dropbox-expires"].map(key => [key, localStorage.getItem(key)]);
    try {
      localStorage.removeItem("auth-dropbox-refresh");
      localStorage.removeItem("auth-dropbox-expires");
      localStorage.setItem("auth-dropbox", accessToken);
      await FMG.Services.Cloud.connect();
    } finally {
      for (const [key, value] of previous) {
        if (value === null) localStorage.removeItem(key);
        else localStorage.setItem(key, value);
      }
    }
  }, token);
}

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { runtimeDir, sourceDir } from "./runtime-paths.mjs";

const cache = join(runtimeDir, "fonts");

export function fontPath(url) {
  return join(cache, createHash("sha256").update(url).digest("hex") + ".woff2");
}

export async function cacheDefaultFonts() {
  const source = readFileSync(join(sourceDir, "src/services/fonts.ts"), "utf8");
  const urls = [...new Set(source.match(/https:\/\/fonts\.gstatic\.com\/[^)\s"']+\.woff2/g))];
  const missing = urls.filter(url => !existsSync(fontPath(url)));
  if (!missing.length) return;
  mkdirSync(cache, { recursive: true });
  const failed = [];
  const fetchNext = async () => {
    for (let url = missing.pop(); url; url = missing.pop()) {
      try {
        const response = await fetch(url, { signal: AbortSignal.timeout(12000) });
        if (!response.ok) throw new Error("HTTP " + response.status);
        const data = Buffer.from(await response.arrayBuffer());
        if (data.toString("ascii", 0, 4) !== "wOF2") throw new Error("Response is not a WOFF2 font");
        await writeFile(fontPath(url), data);
      } catch (error) {
        failed.push(url + " (" + error.message + ")");
      }
    }
  };
  await Promise.all(Array.from({ length: 8 }, fetchNext));
  console.log("Cached default fonts: " + (urls.length - failed.length) + "/" + urls.length);
  for (const error of failed) console.error("Font available from its original URL when online: " + error);
}

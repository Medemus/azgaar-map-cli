import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const VERSION = "1.161.0";
export const REVISION = "3b2435b730cc2b8aba381cf331e845b0067b3251";
export const projectRoot = dirname(dirname(fileURLToPath(import.meta.url)));
export const runtimeDir = join(resolve(process.env.FMG_RUNTIME_DIR || join(projectRoot, ".runtime")), VERSION);
export const sourceDir = join(runtimeDir, "source");
export const distDir = join(sourceDir, "dist");

import { readFile } from "node:fs/promises";

const literalFlags = new Set([
  "seed",
  "input",
  "out",
  "file",
  "params",
  "ops",
  "settings",
  "template",
  "profile",
  "search",
  "fields",
  "format",
  "layer",
  "variant",
  "name",
  "group",
  "collection",
]);
const switches = new Set([
  "force",
  "viewOnly",
  "port",
  "json",
  "help",
  "headed",
  "preview",
  "skipFonts",
  "version",
]);

export function parseArgs(argv) {
  const positional = [],
    flags = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "-h") {
      flags.help = true;
      continue;
    }
    if (!token.startsWith("--")) {
      positional.push(token);
      continue;
    }
    const [flag, ...rest] = token.slice(2).split("=");
    const key = flag.replace(/-([a-z])/g, (_, v) => v.toUpperCase());
    let raw = rest.length ? rest.join("=") : undefined;
    if (raw === undefined && switches.has(key)) raw = "true";
    else if (raw === undefined && argv[i + 1] !== undefined && !argv[i + 1].startsWith("--")) raw = argv[++i];
    if (raw === undefined) throw new Error("Missing value for --" + flag);
    flags[key] = literalFlags.has(key) ? raw : scalar(raw);
  }
  return { positional, flags };
}

function scalar(raw) {
  if (/^(true|false|null|-?\d+(\.\d+)?([eE][+-]?\d+)?|[[{])/.test(raw)) {
    try {
      return JSON.parse(raw);
    } catch {
      /* A name can start with a digit. */
    }
  }
  return raw;
}

export async function jsonInput(value, description) {
  if (value === undefined) throw new Error(description + " is required");
  if (typeof value !== "string") return value;
  if (value === "-") {
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  }
  if (/^[\s]*[[{]/.test(value)) return JSON.parse(value);
  return JSON.parse(await readFile(value.replace(/^@/, ""), "utf8"));
}

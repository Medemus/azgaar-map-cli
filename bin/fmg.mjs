#!/usr/bin/env node
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { parseArgs, jsonInput } from "../lib/arguments.mjs";
import { withMap, saveMap, VERSION } from "../lib/runtime.mjs";
import { editorCommands, runEditor, mapInfo, nativeDownload } from "../lib/editor.mjs";
import { modelCommands, runModel, queryMap } from "../lib/model.mjs";
import { formatCommands, exportMap, importIntoMap, runFormat, captureFile } from "../lib/formats.mjs";
import { toolCommands, runTool } from "../lib/map-tools.mjs";

const help = `Usage: fmg <command>

  setup [--source <upstream checkout>]           Install the pinned engine
  commands [--search <text>] [--group <prefix>]  Discover operations
  describe <operation>                          Get its input parameters
  generate --out <map> [--seed S --template T --width W --height H --settings JSON]
  query <map> [collection] [--fields a,b] [--where JSON] [--limit N]
  run <map> <operation> [--params JSON] [--out <map>]
  apply <map> --ops <JSON file or -> --out <map>
  export <map> --format <format> --out <file> [format options]
  import <map> --format <format> --file <file> --out <map> [format options]
  session [map] [--profile <dir>]                JSON Lines on stdin/stdout
  version

JSON arguments accept an inline value, a filename or '-' (stdin).
Use --force to replace output files. Use --profile <dir> for persistent browser saves.
Examples:
  fmg commands --search river
  fmg describe States.rename
Session input: {"id":1,"op":"map.info","params":{}}
Batch input: [{"op":"States.rename","params":{"args":[1,"Avalon"]}}]
`;

const localCommands = [
  {
    name: "query",
    description: "Query a collection in the loaded map",
    parameters: {
      collection: "summary, collections, burgs, states, cells, ...",
      fields: "comma-separated fields",
      where: "field equality filters",
      limit: "row count",
    },
  },
  {
    name: "save",
    description: "Write an editable Azgaar project file",
    parameters: { out: "path", force: "boolean", viewOnly: "boolean" },
  },
  { name: "session.close", description: "Close the current session" },
];
const catalog = [...localCommands, ...modelCommands, ...formatCommands, ...editorCommands, ...toolCommands];
const definitions = new Map(catalog.map((c) => [c.name, c]));
const modelNames = new Set(modelCommands.map((c) => c.name));
const formatNames = new Set(formatCommands.map((c) => c.name));
const toolNames = new Set(toolCommands.map((c) => c.name));
const saves = new Set(["save", "web.saveToMachine", "web.overwriteMapFile", "service.Save.toMachine"]);
const output = (v) => process.stdout.write(JSON.stringify(v) + "\n");
const required = (value, message) => {
  if (value === undefined || value === "") throw new Error(message);
  return value;
};

async function main() {
  const {
    positional: [command, ...args],
    flags,
  } = parseArgs(process.argv.slice(2));
  if (command === "version" || flags.version) return output({ cli: "0.1.0", engine: VERSION });
  if (!command || flags.help || command === "help") {
    process.stdout.write(help);
    return;
  }
  if (command === "setup") {
    const script = fileURLToPath(new URL("../scripts/setup-runtime.mjs", import.meta.url));
    const child = spawn(process.execPath, [script, ...process.argv.slice(3)], { stdio: "inherit" });
    const [status, signal] = await once(child, "exit");
    if (status !== 0) throw new Error("Runtime setup failed: " + (status ?? signal));
    return;
  }
  if (command === "commands") {
    const query = String(flags.search ?? args[0] ?? "").toLowerCase();
    return output(
      catalog
        .filter(
          (c) =>
            (!flags.group || c.name === flags.group || c.name.startsWith(flags.group + ".")) &&
            [c.name, c.description, c.aliases].some((field) => field?.toLowerCase().includes(query)),
        )
        .map(({ name, description }) => ({ name, description })),
    );
  }
  if (command === "describe") return output(describe(args[0]));
  if (!["generate", "query", "run", "apply", "export", "import", "session"].includes(command))
    throw new Error("Unknown command: " + command);
  const input = command === "generate" ? undefined : args[0];
  if (!input && !["generate", "session"].includes(command))
    throw new Error(command + " needs an input .map path or URL");
  if (["generate", "apply", "export"].includes(command) || (command === "import" && !flags.preview))
    required(flags.out, "--out is required");
  if (command === "run") definition(args[1]);
  const settings = flags.settings ? await jsonInput(flags.settings, "settings") : undefined;
  const options = {
    input,
    seed: flags.seed,
    width: flags.width,
    height: flags.height,
    template: flags.template,
    profile: flags.profile,
    headed: flags.headed,
    settings,
  };
  const result = await withMap(options, (page) => executeCommand(page, command, args, flags));
  if (command !== "session") output(result ?? null);
}

async function executeCommand(page, command, args, flags) {
  if (command === "session") return session(page);
  if (command === "generate")
    return { file: await saveMap(page, flags.out, flags), ...(await mapInfo(page)) };
  if (command === "query") return queryMap(page, args[1], flags);
  if (command === "export") return exportMap(page, flags);
  if (command === "import") {
    const result = await importIntoMap(page, flags);
    if (flags.preview) return result;
    return { result, file: await saveMap(page, flags.out, flags) };
  }
  if (command === "run") return runOne(page, args[1], flags);
  return applyBatch(page, flags);
}

async function runOne(page, operation, flags) {
  const { out, force, params, profile, headed, json, viewOnly, settings, ...other } = flags;
  const operationParams = { ...other, ...(params ? await jsonInput(params, "params") : {}) };
  const writesArtifact =
    (formatNames.has(operation) && operation.startsWith("export.")) ||
    nativeDownload(operation) ||
    operation === "ui.download" ||
    saves.has(operation);
  if (writesArtifact)
    return invoke(page, operation, {
      ...operationParams,
      out: out ?? operationParams.out,
      force: force ?? operationParams.force,
      viewOnly: viewOnly ?? operationParams.viewOnly,
    });
  const value = await invoke(page, operation, operationParams);
  if (out && value?.pending)
    throw new Error("Answer the open dialog in a session before saving: " + value.dialogs.join(", "));
  return out ? { result: value, file: await saveMap(page, out, { force, viewOnly: flags.viewOnly }) } : value;
}

async function applyBatch(page, flags) {
  const ops = await jsonInput(flags.ops, "--ops");
  if (!Array.isArray(ops)) throw new Error("--ops must contain a JSON array");
  const results = [];
  for (const [index, step] of ops.entries()) {
    try {
      results.push(await invoke(page, step.op, step.params ?? {}));
    } catch (error) {
      throw new Error("Step " + (index + 1) + " (" + step?.op + "): " + error.message);
    }
  }
  return { steps: results, file: await saveMap(page, flags.out, flags) };
}

function definition(name) {
  return required(definitions.get(name), "Unknown operation: " + name + ". Use fmg commands.");
}

function describe(name) {
  const entry = definition(name);
  if (saves.has(name))
    return {
      ...entry,
      parameters: {
        out: "required local .map path",
        force: "optional boolean",
        viewOnly: "optional boolean",
      },
    };
  if (name === "web.loadFromFile")
    return { ...entry, parameters: { file: "required path to a .map or .gz file" } };
  if (nativeDownload(name))
    return { ...entry, output: { out: "required file path", force: "optional boolean" } };
  if (!name.startsWith("editor.")) return entry;
  const contextArgs = entry.parameters.filter((p) => /Element|Event|=>/.test(p.type));
  if (!contextArgs.length) return entry;
  return {
    ...entry,
    context: contextArgs.map((p) => ({
      parameter: p.name,
      input: p.type.includes("=>")
        ? { $on: "picked" }
        : p.type.includes("Event")
          ? { $event: { type: "contextmenu", target: "element-id" } }
          : { $element: { ref: "from map.elements or ui.inspect" } },
    })),
    workflow: "Use the parent editor in a session for its built-in completion and apply callbacks.",
  };
}

async function invoke(page, name, params) {
  definition(name);
  if (!params || typeof params !== "object" || Array.isArray(params))
    throw new Error("params must be a JSON object");
  if (name === "query") return queryMap(page, params.collection, params);
  if (saves.has(name))
    return { file: await saveMap(page, required(params.out, "save requires out"), params) };
  if (name === "web.loadFromFile") {
    return runEditor(page, "service.Load.uploadMap", {
      file: { $file: required(params.file, "Specify the .map file to open") },
    });
  }
  if (nativeDownload(name)) {
    required(params.out, "Specify the output file with out or use fmg export");
    if (["web.exportTiles", "service.ExportMap.exportToPngTiles"].includes(name))
      return exportMap(page, { ...params, format: "png-tiles" });
    return captureFile(page, () => runEditor(page, name, params), params);
  }
  if (toolNames.has(name)) return runTool(page, name, params);
  if (modelNames.has(name)) return runModel(page, name, params);
  if (formatNames.has(name)) return runFormat(page, name, params);
  if (name === "session.close") throw new Error("session.close is available in session mode");
  return runEditor(page, name, params);
}

async function session(page) {
  output({ event: "ready", map: await mapInfo(page) });
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  try {
    for await (const line of lines) {
      if (!line.trim()) continue;
      let request;
      try {
        request = JSON.parse(line);
        if (request.op === "session.close") {
          output({ id: request.id, result: "closed" });
          break;
        }
        const result = await invoke(page, request.op, request.params ?? {});
        output({ id: request.id, result: result ?? null });
      } catch (error) {
        output({ id: request?.id, error: error.message });
      }
    }
  } finally {
    lines.close();
  }
}

main().catch((error) => {
  process.stderr.write(JSON.stringify({ error: error.message }) + "\n");
  process.exitCode = 1;
});

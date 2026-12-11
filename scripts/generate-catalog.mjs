import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const root = process.argv[2];
if (!root) throw new Error("Usage: node scripts/generate-catalog.mjs <Azgaar v1.161.0 source>");
const context = await readFile(resolve(root, "src/services/assistant/provider/context.generated.ts"), "utf8");
const manifest = JSON.parse(await readFile(resolve(root, "package.json"), "utf8"));
if (manifest.version !== "1.161.0") throw new Error("Expected Azgaar v1.161.0");
const declarations = JSON.parse(context.match(/^export const OPERATIONS = (.+);$/m)[1]);
const models = declarations.split("\n").map(declaration => {
  const [call, description] = declaration.split(" // ");
  const [, name, signature] = call.match(/^([\w.]+)\((.*)\)$/);
  const parameters = splitParameters(signature).map(text => {
    const parameter = text.match(/^(\.\.\.)?(\w+)(\?)?(?:: (.*?))?(?: = (.+))?$/);
    if (!parameter) throw new Error(`Unrecognized parameter in ${call}: ${text}`);
    const [, rest, name, optional, type, value] = parameter;
    return {
      name, type: type ?? (value === "false" ? "boolean" : "number"),
      required: !optional && value === undefined,
      ...(rest ? { rest: true } : {}),
      ...(value !== undefined ? { defaultExpression: value } : {})
    };
  });
  return { name, signature: name + "(" + signature + ")", description, parameters };
});
await writeFile(new URL("../data/model-commands.json", import.meta.url), JSON.stringify(models, null, 2) + "\n");

function splitParameters(signature) {
  if (!signature) return [];
  const parameters = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < signature.length; index++) {
    const character = signature[index];
    if ("([{<".includes(character)) depth++;
    if (")]}>".includes(character)) depth--;
    if (character === "," && !depth) {
      parameters.push(signature.slice(start, index).trim());
      start = index + 1;
    }
  }
  parameters.push(signature.slice(start).trim());
  return parameters;
}

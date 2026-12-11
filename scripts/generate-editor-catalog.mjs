import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import ts from "typescript";
import { sourceDir, REVISION } from "../lib/runtime-paths.mjs";

const root = path.resolve(process.argv[2] ?? sourceDir);
const revision = execFileSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
if (revision !== REVISION) throw new Error("Expected Azgaar v1.161.0");
const config = ts.readConfigFile(path.join(root, "tsconfig.json"), ts.sys.readFile);
const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, root);
const program = ts.createProgram(parsed.fileNames, parsed.options);
const checker = program.getTypeChecker();
const source = (file) => program.getSourceFile(path.join(root, "src", file));
const text = (file) => source(file).getFullText();

function exported(file, name) {
  const module = checker.getSymbolAtLocation(source(file));
  return checker.getExportsOfModule(module).find((symbol) => symbol.name === name);
}

function registry(file, name, prefix) {
  const decl = exported(file, name);
  const entries = decl.valueDeclaration.initializer.arguments[0].properties;
  const commands = [];
  for (const entry of entries) {
    const group = entry.name.getText();
    const expression = entry.initializer;
    const binding = ts.isCallExpression(expression)
      ? expression.arguments[0]
      : expression.body.arguments[0].body;
    const groupType = checker.getTypeAtLocation(binding);
    for (const method of groupType.getProperties()) {
      const declaration = method.valueDeclaration;
      if (
        declaration &&
        ts.getCombinedModifierFlags(declaration) & (ts.ModifierFlags.Private | ts.ModifierFlags.Protected)
      )
        continue;
      if (method.name.startsWith("#")) continue;
      const methodType = checker.getTypeOfSymbolAtLocation(method, source(file));
      const signature = methodType.getCallSignatures()[0];
      if (!signature) continue;
      const parameters = signature.parameters.map((param) => {
        const node = param.valueDeclaration ?? param.declarations?.[0];
        const valueType = checker.getTypeOfSymbolAtLocation(param, node ?? source(file));
        return {
          name: /^__\d+$/.test(param.name) ? "options" : param.name,
          type: checker.typeToString(valueType),
          required: !(param.flags & ts.SymbolFlags.Optional || node?.questionToken || node?.initializer),
        };
      });
      const description =
        ts.displayPartsToString(method.getDocumentationComment(checker)) || group + " " + method.name;
      commands.push({ name: [prefix, group, method.name].join("."), description, parameters });
    }
  }
  return commands;
}

const native = [];
const mapCommands = exported("app/map-commands.ts", "MAP_COMMANDS").valueDeclaration.initializer;
for (const node of mapCommands.elements) {
  if (!ts.isObjectLiteralExpression(node)) continue;
  const prop = (name) => node.properties.find((p) => p.name?.getText() === name)?.initializer;
  const id = prop("id").text;
  const label = prop("name")
    .getText()
    .replace(/t\("([^"]+)"\)/g, "$1")
    .replace(/\$\{([^}]+)\}/g, "$1")
    .replace(/^`|`$/g, "");
  native.push({ name: "web." + id, description: label, aliases: prop("aliases")?.text });
}
for (const match of text("data/layer-labels.ts").matchAll(/\["(\w+)", \{ label: t\("([^"]+)"\)/g)) {
  native.push({ name: "web.layer:" + match[1], description: "Toggle " + match[2] });
}
const presets = exported("app/chrome/tabs/layers-tab.ts", "LAYER_PRESETS").valueDeclaration.initializer
  .properties;
for (const p of presets)
  native.push({
    name: "web.preset:" + p.name.getText().replaceAll('"', ""),
    description: "Apply layer preset " + p.name.getText(),
  });
const catalog = [
  ...native,
  ...registry("controllers/index.ts", "Controllers", "editor"),
  ...registry("services/index.ts", "Services", "service"),
];
const out = new URL("../data/editor.json", import.meta.url);
fs.mkdirSync(new URL(".", out), { recursive: true });
fs.writeFileSync(out, JSON.stringify(catalog, null, 2) + "\n");
console.log(catalog.length + " command definitions");

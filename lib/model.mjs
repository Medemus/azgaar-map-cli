import nativeCommands from "../data/model-commands.json" with { type: "json" };
import { editHeightmap } from "./model-heightmap.mjs";
import { editorModels, editNative } from "./model-editors.mjs";
import { worldOperations, editWorld } from "./model-world.mjs";
export { queryCollections, queryMap } from "./model-query.mjs";

const selections = {
  cells: "number[]?", polygon: "[x,y][]?", center: "[x,y]?", radius: "number?", surface: "land|water|all?"
};
const extra = [
  ["model.batch", "Apply native editor operations together. Earlier operation results can be referenced by {result: index}.", { operations: "{op, args}[]" }],
  ["model.types", "Read upstream declarations for compound operation arguments.", { name: "string?" }],
  ["cells.select", "Select cell centres by ID, polygon or circle in map coordinates.", { grid: "pack|grid?", ...selections }],
  ["territory.paint", "Assign selected packed cells with the native setCells operation. Zones replace their membership.", {
    target: "state|province|culture|religion|biome|zone|development", id: "number", ...selections
  }],
  ["heightmap.brush", "Paint a stroke on the base grid and finish the native editor. Erase regenerates settlements and borders.", {
    brush: "raise|lower|elevate|depress|align|smooth|disrupt|fill|line", points: "[x,y][]", mode: "keep|risk|erase?",
    radius: "number?", power: "number?", filter: "land|water|all?", randomness: "number?", erosion: "boolean?"
  }],
  ["heightmap.move", "Move or copy selected terrain, using a rectangle (two corners) or a lasso, then finish the native editor.", {
    selection: "[x,y][]", from: "[x,y]", to: "[x,y]", mode: "keep|erase?", feather: "number?", copy: "boolean?", erosion: "boolean?"
  }],
  ["heightmap.template", "Regenerate terrain and derived world data in erase mode with a named template or native template file lines.", {
    template: "string?", steps: "string[]?", seed: "number?", erosion: "boolean?"
  }],
  ["layers.show", "Show the listed layers.", { ids: "string[]" }],
  ["layers.hide", "Hide the listed layers.", { ids: "string[]" }],
  ["layers.set", "Set the visible layer IDs.", { ids: "string[]" }],
  ["layers.move", "Move a layer before a sibling, or to the end of its parent.", { id: "string", before: "string?" }],
  ["layers.resetOrder", "Restore the original layer order.", {}],
  ["layers.preset", "Apply a native or user-defined layer preset.", { name: "string" }],
  ["layers.presets", "List the layer presets available in the current profile.", {}],
  ["styles.reference", "List native style controls and legal values, optionally for named style elements.", { elements: "string[]?" }],
  ["graph.moveVertices", "Place packed vertices at new map coordinates and redraw the map.", { vertices: "[vertexId,[x,y]][]" }],
  ["graph.revertVertices", "Restore the map's original packed vertices.", {}],
  ...editorModels,
  ...worldOperations
].map(([name, description, params]) => ({
  name, description,
  parameters: Object.entries(params).map(([key, spec]) => ({ name: key, type: spec.replace(/\?$/, ""), required: !spec.endsWith("?") }))
}));
const readonly = new Set(["model.types", "cells.select", "layers.presets", "styles.reference", "relief.catalog",
  "battle.regiments", "battle.status", "battle.replay", "battle.step", "battle.play"]);
export const modelCommands = [...nativeCommands, ...extra].map(entry => ({ ...entry, mutates: !readonly.has(entry.name) }));
const byName = new Map(modelCommands.map(command => [command.name, command]));
const native = new Set(nativeCommands.map(command => command.name));
const editorNames = new Set(editorModels.map(([name]) => name));
const worldNames = new Set(worldOperations.map(([name]) => name));
const owners = { state: "States", province: "Provinces", culture: "Cultures", religion: "Religions", biome: "Biomes", zone: "Zones", development: "Development" };

export async function runModel(page, name, params = {}) {
  const command = byName.get(name);
  if (!command) throw new Error("Unknown model command: " + name);
  const args = argumentsFor(command, params);
  if (native.has(name)) return applyNative(page, [{ op: name, args }]);
  const values = Object.fromEntries(command.parameters.map(({ name }, index) => [name, args[index]]));
  const editsMap = command.mutates && (name !== "battle.close" || values.apply);
  if (editsMap && await page.evaluate(() => FMG.options.map.viewOnly)) throw new Error("This map is view-only");
  if (editorNames.has(name)) return editNative(page, name, values);
  if (worldNames.has(name)) return editWorld(page, name, values);
  if (name === "model.batch") return applyNative(page, values.operations);
  if (name === "model.types") return page.evaluate(name => window.FMGModel.types(name), values.name);
  if (name === "cells.select") return selectCells(page, values);
  if (name === "territory.paint") {
    const model = owners[values.target];
    if (!model) throw new Error("Unknown territory target: " + values.target);
    const ids = await selectCells(page, { ...values, grid: "pack" });
    const changes = await applyNative(page, [{ op: model + ".setCells", args: [values.id, ids] }]);
    return { selected: ids, changes };
  }
  if (name.startsWith("heightmap.")) return editHeightmap(page, name, values);
  if (name === "styles.reference") return page.evaluate(elements => window.FMGModel.styleReference(elements), values.elements);
  return page.evaluate(({ name, values }) => {
    const { Layers } = FMG;
    if (name.startsWith("graph.")) {
      if (name === "graph.revertVertices") FMG.GraphOverride.revert();
      else {
        const { width, height } = FMG.options.map.graph;
        for (const [id, point] of values.vertices) {
          if (!Number.isInteger(id) || !FMG.pack.vertices.p[id] || !Array.isArray(point) || point.length !== 2
            || !point.every(Number.isFinite) || point[0] < 0 || point[0] > width || point[1] < 0 || point[1] > height) {
            throw new Error("Expected [existing vertex ID,[map x,map y]]");
          }
        }
        for (const [id, destination] of values.vertices) {
          window.FMGModel.wrap([FMG.pack.vertices.p[id], destination], Number.EPSILON);
        }
      }
      Layers.drawAll();
      return FMG.GraphOverride.state;
    }
    const options = [...document.getElementById("layersPreset").options].map(({ value }) => value).filter(v => v !== "custom");
    if (name === "layers.presets") return options;
    if (name === "layers.preset") {
      if (!options.includes(values.name)) throw new Error("Unknown layer preset: " + values.name);
      FMG.applyURLLayers(new URLSearchParams({ preset: values.name }));
    } else if (name === "layers.move") {
      Layers.move(values.id, values.before);
    } else if (name === "layers.resetOrder") {
      Layers.resetOrder();
    } else {
      for (const id of values.ids) Layers.get(id);
      if (name === "layers.show") Layers.show(...values.ids);
      if (name === "layers.hide") Layers.hide(...values.ids);
      if (name === "layers.set") Layers.set(values.ids);
    }
    return Layers.state;
  }, { name, values });
}

function argumentsFor(command, params) {
  const positional = Array.isArray(params) ? params : params.args;
  if (positional !== undefined) {
    if (!Array.isArray(positional)) throw new Error(command.name + ": args must be an array");
    const required = command.parameters.filter(p => p.required && !p.rest).length;
    if (positional.length < required || (!command.parameters.at(-1)?.rest && positional.length > command.parameters.length)) {
      throw new Error("Arguments do not match " + (command.signature ?? command.name));
    }
    return positional;
  }
  for (const key of Object.keys(params)) {
    if (!command.parameters.some(p => p.name === key)) throw new Error(command.name + ": unknown parameter " + key);
  }
  const args = [];
  for (const p of command.parameters) {
    const value = params[p.name];
    if (value === undefined && p.required) throw new Error(command.name + " requires " + p.name);
    if (p.rest) {
      if (!Array.isArray(value)) throw new Error(p.name + " must be an array");
      args.push(...value);
    } else args.push(value);
  }
  while (args.length && args.at(-1) === undefined) args.pop();
  return args;
}

function applyNative(page, operations) {
  return page.evaluate(operations => window.FMGModel.apply(operations), operations);
}

function selectCells(page, params) {
  return page.evaluate(({ grid = "pack", cells, center, radius, polygon, surface = "all" }) => {
    if (!["pack", "grid"].includes(grid) || !["all", "land", "water"].includes(surface)) throw new Error("Unknown cell grid or surface");
    if ([cells, center, polygon].filter(v => v !== undefined).length !== 1) throw new Error("Choose cells, a polygon, or a center and radius");
    const data = FMG[grid];
    const points = grid === "pack" ? data.cells.p : data.points;
    const point = v => Array.isArray(v) && v.length === 2 && v.every(Number.isFinite);
    let ids;
    if (center !== undefined) {
      if (!point(center) || !(Number.isFinite(radius) && radius > 0)) throw new Error("A circle needs center [x,y] and a positive radius");
      ids = (grid === "pack" ? FMG.Pack : FMG.Grid).findAll(...center, radius);
    } else if (polygon !== undefined) {
      if (!Array.isArray(polygon) || polygon.length < 3 || !polygon.every(point)) throw new Error("A polygon needs at least three [x,y] points");
      ids = Array.from(data.cells.i).filter(id => window.FMGModel.polygonContains(polygon, points[id]));
    } else {
      if (!Array.isArray(cells) || cells.some(i => !Number.isInteger(i) || i < 0 || i >= points.length)) throw new Error("Invalid cell selection");
      ids = [...new Set(cells)];
    }
    return ids.filter(id => surface === "all" || (data.cells.h[id] >= 20) === (surface === "land"));
  }, params);
}

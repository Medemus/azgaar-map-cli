import { drawOnMap } from "./model-pointer.mjs";

const brushes = ["raise", "elevate", "lower", "depress", "align", "smooth", "disrupt", "fill", "line"];

export async function editHeightmap(page, name, params) {
  const template = name === "heightmap.template";
  const move = name === "heightmap.move";
  const mode = template ? "erase" : params.mode ?? "keep";
  if (!["keep", "risk", "erase"].includes(mode)) throw new Error("mode must be keep, risk or erase");
  if (move && mode === "risk") throw new Error("Moving terrain uses keep or erase mode");
  if (!template && !move && !brushes.includes(params.brush)) throw new Error("brush must be one of " + brushes.join(", "));
  if (template && Boolean(params.steps) === Boolean(params.template)) throw new Error("Provide a template name or five-column template steps");
  if (params.steps && (!Array.isArray(params.steps) || !params.steps.length || params.steps.some(s => typeof s !== "string" || s.trim().split(/\s+/).length !== 5))) {
    throw new Error("Each template step must be a line with the five fields used in Azgaar heightmap template files");
  }
  const previous = await page.evaluate(async ({ mode, template, erosion }) => {
    const heights = Array.from(FMG.grid.cells.h);
    await FMG.Controllers.HeightmapEditor.open({ mode, tool: template ? "templateEditor" : undefined });
    if (erosion !== undefined) {
      const input = document.getElementById("allowErosion");
      input.checked = erosion;
      input.dispatchEvent(new Event("change"));
    }
    return heights;
  }, { mode, template, erosion: params.erosion });
  if (template) await executeTemplate(page, params);
  else {
    const gestures = await page.evaluate(prepareBrush, { ...params, move, mode });
    for (const gesture of gestures) await page.evaluate(drawOnMap, gesture);
  }
  const edited = await finishHeightmap(page);
  const cells = [];
  for (let i = 0; i < previous.length; i++) if (previous[i] !== edited[i]) cells.push(i);
  return { mode, grid: "grid", count: cells.length, cells };
}

async function finishHeightmap(page) {
  // The native finalizer catches restoration errors, logs the exception and closes the editor.
  const errors = [];
  function capture(message) {
    if (message.type() === "error" && message.args().length === 1) {
      errors.push(message.args()[0].evaluate(value => value instanceof Error ? value.message : undefined));
    }
  }
  page.on("console", capture);
  try {
    await page.evaluate(() => {
      document.getElementById("finalizeHeightmap").click();
      if (FMG.options.app.mode === "heightmap") throw new Error(document.getElementById("tooltip").textContent);
    });
    await page.waitForFunction(() => !document.getElementById("heights"), undefined, { timeout: 120_000 });
    const failure = (await Promise.all(errors)).find(Boolean);
    if (failure) throw new Error(failure);
    return page.evaluate(() => Array.from(FMG.grid.cells.h));
  } finally {
    page.off("console", capture);
  }
}

async function executeTemplate(page, { template, steps, seed }) {
  if (steps) {
    const chooser = page.waitForEvent("filechooser");
    await page.evaluate(() => document.getElementById("templateLoad").click());
    const content = steps.map(s => s.trim().split(/\s+/).join(" ")).join("\n");
    await (await chooser).setFiles({ name: "terrain.txt", mimeType: "text/plain", buffer: Buffer.from(content) });
    await page.waitForFunction(count => document.querySelectorAll("#templateBody > div").length === count, steps.length);
  } else {
    await page.evaluate(template => {
      const select = document.getElementById("templateSelect");
      select.value = template;
      if (select.value !== template || !FMG.heightmapTemplates[template]) throw new Error("Unknown terrain template: " + template);
      select.dispatchEvent(new Event("change"));
    }, template);
  }
  await page.evaluate(seed => {
    if (seed !== undefined) document.getElementById("templateSeed").value = seed;
    document.getElementById("templateRun").click();
  }, seed);
}

function prepareBrush(params) {
  const { move, brush, selection, points, filter } = params;
  const tool = move ? "move" : brush;
  document.getElementById("brush" + tool[0].toUpperCase() + tool.slice(1)).click();

  function setSlider(id, value) {
    if (value === undefined) return;
    const slider = document.getElementById(id);
    if (!Number.isFinite(value) || value < Number(slider.getAttribute("min")) || value > Number(slider.getAttribute("max"))) {
      throw new Error(id + " is outside the editor range");
    }
    slider.value = String(value);
  }
  if (filter) {
    const selector = document.getElementById("cellTypeFilter");
    if (!["land", "water", "all"].includes(filter)) throw new Error("filter must be land, water or all");
    if (params.mode === "keep" && filter !== "land") throw new Error("Keep mode preserves the coastline and paints land cells");
    selector.value = filter;
    if (selector.value !== filter) throw new Error("Unknown heightmap filter: " + filter);
  }
  setSlider("heightmapBrushRadius", params.radius);
  setSlider(tool === "line" ? "heightmapLinePower" : "heightmapBrushPower", params.power);
  setSlider("heightmapLineRandomness", params.randomness);
  setSlider("heightmapMoveFeather", params.feather);
  if (move) {
    if (!Array.isArray(selection) || selection.length < 2) throw new Error("selection needs two rectangle corners or a lasso polygon");
    return [{ points: selection, modifiers: { shiftKey: selection.length > 2 } }, { points: [params.from, params.to], modifiers: { altKey: params.copy ?? false } }];
  } else if (tool === "fill" || tool === "line") {
    const count = tool === "fill" ? 1 : 2;
    if (!Array.isArray(points) || points.length !== count) throw new Error(tool + " requires " + count + " map point(s)");
    return [{ points, clicks: true }];
  }
  return [{ points }];
}

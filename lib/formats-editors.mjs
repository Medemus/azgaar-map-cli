import path from "node:path";
import { prepareScene } from "./formats-camera.mjs";
export function enumValue(value, choices, name) {
  const key = String(value ?? "")
    .replace(/[-_]/g, "")
    .toLowerCase();
  const selected = choices.find((item) => item.toLowerCase().replace(/[-_]/g, "") === key);
  if (!selected) throw new Error(name + " must be one of " + choices.join(", "));
  return selected;
}

export function numberValue(value, name, min, max = Infinity, integer = false) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < min || number > max || (integer && !Number.isInteger(number))) {
    throw new Error("Invalid " + name + ": " + String(value));
  }
  return number;
}

const press = (page, selector) => page.locator(selector).dispatchEvent("click");
const open = (page, controller, ...args) =>
  page.evaluate(({ controller, args }) => FMG.Controllers[controller].open(...args), { controller, args });

async function chooseFile(page, activate, file) {
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), activate()]);
  await chooser.setFiles(file);
}

async function selectValue(page, selector, value) {
  const selected = await page.locator(selector).evaluate((input, value) => {
    const match = [...input.options].find((option) => option.value === String(value));
    if (!match) throw new Error(input.id + " accepts: " + [...input.options].map((option) => option.value).join(", "));
    input.value = match.value;
    input.dispatchEvent(new Event("change", { bubbles: true }));
    return input.value;
  }, value);
  return selected;
}

async function openEmblem(page, options) {
  if (options.id === undefined) {
    if (options.kind !== undefined) throw new Error("Emblem --kind requires --id");
    await page.evaluate(() => FMG.Controllers.EmblemsEditor.openDefault());
  } else {
    const kind = enumValue(options.kind ?? "state", ["state", "burg", "province"], "kind");
    const id = numberValue(options.id, "id", 1, Infinity, true);
    await page.evaluate(({ kind, id }) => window.__fmgFormats.openEmblem(kind, id), { kind, id });
  }
  if (!(await page.locator("#emblemEditor").count())) throw new Error("This map has no editable emblems");
}

export async function exportEditorFile(page, format, options) {
  switch (format) {
    case "3d-jpeg":
    case "obj": {
      const view = format === "obj" ? enumValue(options.view ?? "mesh", ["mesh"], "view") : options.view;
      await prepareScene(page, { ...options, view });
      if (!(await page.locator("#options3d").count()))
        await page.evaluate(() => FMG.Controllers.View3d.toggleOptions());
      return press(page, format === "obj" ? "#options3dOBJSave" : "#options3dSave");
    }
    case "namesbase":
      await open(page, "NamesbasesOverview");
      return press(page, "#namesbasesDownload");
    case "style":
      await page.evaluate(() => FMG.Controllers.StylePresetsEditor.openSaver());
      return press(page, "#styleSaverDownload");
    case "custom-icons":
      return page.evaluate(() => window.__fmgFormats.exportIcons());
    case "emblem": {
      const variant = enumValue(options.variant ?? "svg", ["svg", "png", "jpeg", "gallery"], "variant");
      await openEmblem(page, options);
      if (variant === "gallery") return press(page, "#emblemsGallery");
      if (options.size != null) {
        const size = numberValue(options.size, "size", 100, 10000, true);
        await page.locator("#emblemsDownloadSize").evaluate((input, value) => {
          input.value = String(value);
        }, size);
      }
      await press(page, "#emblemsDownload");
      return press(page, "#emblemsDownload" + (variant === "jpeg" ? "JPG" : variant.toUpperCase()));
    }
    case "heightmap": {
      await page.evaluate(() => window.__fmgFormats.loadHeightmapTools());
      if (!(await page.locator("#preview").count())) await press(page, "#heightmapPreview");
      return press(page, "#preview");
    }
    case "heightmap-template": {
      await page.evaluate(() => window.__fmgFormats.loadHeightmapTools());
      const editing = await page.locator("#templateEditor").count();
      if (!editing) await press(page, "#applyTemplate");
      const current = options.template ?? (!editing && (await page.evaluate(() => FMG.options.generation.template)));
      if (current) await selectValue(page, "#templateSelect", current);
      if (!(await page.locator("#templateBody > div").count()))
        throw new Error("Select an available heightmap --template to export");
      return press(page, "#templateSave");
    }
    case "chart":
      return exportChart(page, options);
    case "elevation-profile": {
      const variant = enumValue(options.variant ?? "csv", ["csv", "svg", "png"], "variant");
      const cells = options.cells;
      if (!Array.isArray(cells) || cells.length < 2)
        throw new Error("--cells needs at least two ordered pack cell ids");
      await page.evaluate(
        async ({ cells, length, isRiver }) => {
          const points = FMG.pack.cells.p;
          if (!cells.every((id) => Number.isInteger(id) && points[id]))
            throw new Error("Unknown pack cell in elevation profile");
          const distance =
            length ??
            cells.slice(1).reduce((total, id, index) => {
              const [x, y] = points[id],
                [x0, y0] = points[cells[index]];
              return total + Math.hypot(x - x0, y - y0);
            }, 0);
          await FMG.Controllers.ElevationProfile.open(cells, distance, isRiver);
        },
        { cells, length: options.length, isRiver: options.isRiver === true },
      );
      return press(page, { csv: "#epSave", svg: "#epSaveSVG", png: "#epSavePNG" }[variant]);
    }
    case "battle":
      return exportBattle(page, options);
  }
}

async function exportChart(page, options) {
  const variant = enumValue(options.variant ?? "csv", ["csv", "svg", "png"], "variant");
  await open(page, "ChartsOverview");
  const controls = {
    entity: "entitiesSelect",
    plotBy: "plotBySelect",
    groupBy: "groupBySelect",
    sorting: "sortingSelect",
    chartType: "chartType",
  };
  const changed = Object.entries(controls).filter(([name]) => options[name] != null);
  for (const [name, id] of changed) await selectValue(page, "#chartsOverview__" + id, options[name]);
  if (options.excludeNeutral != null)
    await page.locator("#chartsOverview__excludeNeutral").evaluate((input, v) => {
      input.checked = v;
    }, options.excludeNeutral === true);
  if (changed.length || options.excludeNeutral != null)
    await page.locator("#chartsOverview__form").evaluate((form) => form.requestSubmit());
  const selector = { csv: "button.icon-download", svg: "button.icon-chart-bar", png: "button.icon-export" }[variant];
  return page.locator("#chartsOverview__charts figure").last().locator(selector).dispatchEvent("click");
}

async function exportBattle(page, options) {
  const variant = enumValue(options.variant ?? "gif", ["gif", "svg", "report"], "variant");
  await page.evaluate(
    async ({ event, attacker, defender }) => {
      if (FMG.options.app.mode === "battle") return;
      if (event != null) {
        await FMG.Controllers.BattleScreen.watch(Number(event));
      } else {
        const regiment = (pair) =>
          Array.isArray(pair) && FMG.pack.states[pair[0]]?.military?.find((unit) => unit.i === pair[1]);
        const a = regiment(attacker),
          b = regiment(defender);
        if (!a || !b || a === b)
          throw new Error(
            "Pass a battle replay --event or two different --attacker / --defender [stateId,regimentId] pairs",
          );
        await FMG.Controllers.BattleScreen.open(a, b);
      }
      if (FMG.options.app.mode !== "battle") throw new Error("No replay for the requested battle event");
    },
    { event: options.event, attacker: options.attacker, defender: options.defender },
  );
  await press(page, "#battleConfigureOpen");
  for (const [name, value] of Object.entries({
    format: variant,
    quality: options.quality,
    speed: options.speed,
    camera: options.camera,
  })) {
    if (value != null) await selectValue(page, "#battleConfigure_export_" + name, value);
  }
  return press(page, "#battleConfigureSave");
}

export async function importEditorFile(page, format, options, file, data) {
  if (format === "namesbase") {
    return page.evaluate(({ text, replace }) => window.__fmgFormats.importNames(text, replace), {
      text: data.toString("utf8"),
      replace: options.replace === true,
    });
  }
  if (format === "custom-icons" || format === "icon") {
    const name = path.basename(file);
    const mime = {
      ".svg": "image/svg+xml",
      ".png": "image/png",
      ".jpeg": "image/jpeg",
      ".jpg": "image/jpeg",
      ".webp": "image/webp",
      ".zip": "application/zip",
    }[path.extname(name).toLowerCase()];
    return page.evaluate(
      ({ format, base64, name, mime, replace, id }) => {
        const file = new File([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], name, { type: mime });
        return format === "icon"
          ? window.__fmgFormats.importIcon(file, id)
          : window.__fmgFormats.importIcons(file, replace);
      },
      { format, base64: data.toString("base64"), name, mime, replace: options.replace === true, id: options.iconId },
    );
  }
  if (format === "style") {
    const preset = options.presetName ?? path.basename(file, path.extname(file));
    await page.evaluate(() => FMG.Controllers.StylePresetsEditor.openSaver());
    await page.locator("#styleSaverJSON").fill(data.toString("utf8"));
    await page.locator("#styleSaverName").fill(preset);
    await press(page, "#styleSaverSave");
    if (await page.locator("#styleSaver").count()) throw new Error(await page.locator("#tooltip").innerText());
    return { preset };
  }
  if (format === "emblem") {
    const part = enumValue(options.part ?? "whole", ["whole", "charge"], "part");
    await openEmblem(page, options);
    await press(page, part === "whole" ? "#emblemsUpload" : "#emblemsCharge");
    const oldIds = await page.evaluate(() => FMG.options.map.customIcons.map((icon) => icon.id));
    await chooseFile(page, () => press(page, '#iconPicker [data-action="upload"]'), file);
    await page.locator("#iconPicker.busy").waitFor({ state: "detached" });
    const added = await page.evaluate(
      (ids) => FMG.options.map.customIcons.find((icon) => !ids.includes(icon.id))?.id,
      oldIds,
    );
    if (!added) throw new Error(await page.locator("#tooltip").innerText());
    await press(page, ".dialog-window:has(#iconPicker) .dialog-buttonset button:first-child");
    return { id: options.id, kind: options.kind ?? "state", part };
  }
  return importTerrain(page, format, options, file, data);
}

async function importTerrain(page, format, options, file, data) {
  if (format === "heightmap-template") {
    const steps = data.toString("utf8").split(/\r?\n/).filter(Boolean);
    const valid = new Set(["Hill", "Pit", "Range", "Trough", "Strait", "Mask", "Invert", "Add", "Multiply", "Smooth"]);
    if (!steps.length || !steps.every((line) => line.split(" ").length === 5 && valid.has(line.split(" ")[0])))
      throw new Error("Invalid native heightmap template step");
    const { editHeightmap } = await import("./model-heightmap.mjs");
    const result = await editHeightmap(page, "heightmap.template", { steps, seed: options.seed });
    return { count: result.count, grid: result.grid };
  } else {
    const colors = options.colors == null ? 100 : numberValue(options.colors, "colors", 3, 255, true);
    const palette = enumValue(options.palette ?? "lum", ["lum", "hue", "scheme"], "palette");
    const [chooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      open(page, "HeightmapEditor", { mode: "erase", tool: "imageConverter" }),
    ]);
    await page.locator("#convertColors").evaluate((input, n) => {
      input.value = String(n);
    }, colors);
    await chooser.setFiles(file);
    const placement = page.locator("#imagePlacement");
    await placement.waitFor({ state: "visible" });
    if (options.fit != null) await selectValue(page, "#imagePlacement .fit", options.fit);
    if (options.zoom != null) {
      const zoom = numberValue(options.zoom, "zoom", 10, 400);
      await placement.locator("slider-input").evaluate((slider, value) => {
        slider.value = String(value);
        slider.dispatchEvent(new Event("input", { bubbles: true }));
      }, zoom);
    }
    if (options.offset != null) {
      if (!Array.isArray(options.offset) || options.offset.length !== 2 || !options.offset.every(Number.isFinite))
        throw new Error("--offset needs [x,y] in fractions of map size");
      const box = await placement.locator("canvas").boundingBox();
      const x = box.x + box.width / 2,
        y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + options.offset[0] * box.width, y + options.offset[1] * box.height);
      await page.mouse.up();
    }
    await press(page, ".dialog-window:has(#imagePlacement) .dialog-buttonset button:first-child");
    await page.locator("#colorsUnassignedContainer .color-div").first().waitFor({ state: "attached" });
    if (options.heights) {
      await page.evaluate((mapping) => {
        const choices = [...document.querySelectorAll("#colorsUnassignedContainer [data-color]")];
        for (const [key, height] of Object.entries(mapping)) {
          const choice = choices.find((el) => el.dataset.color.replaceAll(" ", "") === key.replaceAll(" ", ""));
          const target = document.querySelector('#imageConverterPalette [data-color="' + Number(height) + '"]');
          if (!choice || !target) throw new Error("Unknown quantized color or height: " + key + " = " + height);
          choice.click();
          target.click();
        }
      }, options.heights);
    } else {
      await press(page, { lum: "#convertAutoLum", hue: "#convertAutoHue", scheme: "#convertAutoFMG" }[palette]);
    }
    await press(page, "#convertComplete");
    if (await page.locator("#imageConverter").count()) throw new Error(await page.locator("#tooltip").innerText());
  }
  await press(page, "#finalizeHeightmap");
  if (await page.evaluate(() => FMG.options.app.mode === "heightmap"))
    throw new Error(await page.locator("#tooltip").innerText());
  await page.locator("#heights").waitFor({ state: "detached", timeout: 120000 });
  return page.evaluate(() => {
    const message = document.querySelector("#tooltip")?.textContent ?? "";
    const translated = window.__fmgFormats.text("Failed to apply the edited heightmap: {{error}}", {
      error: "__error__",
    });
    if (message.includes(translated.split("__error__")[0])) throw new Error(message);
    return { landCells: FMG.grid.cells.h.reduce((sum, h) => sum + Number(h >= 20), 0) };
  });
}

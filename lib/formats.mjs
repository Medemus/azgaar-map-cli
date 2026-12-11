import { readFile } from "node:fs/promises";
import { captureFile } from "./formats-download.mjs";
export { captureFile };
import path from "node:path";
import { cameraCommands, runCamera, sceneParameters } from "./formats-camera.mjs";
import { csvTables, openTable, readableCsvTables } from "./formats-tables.mjs";
import { enumValue, numberValue, exportEditorFile, importEditorFile } from "./formats-editors.mjs";

const variants = ["Full", "Minimal", "PackCells", "GridCells"];
const geoLayers = ["cells", "routes", "rivers", "markers", "zones"];
const descriptors = {
  svg: ["export", "整张地图的矢量图", { showLabels: "boolean" }],
  png: ["export", "当前视口的无损图片", { scale: "1..8", showLabels: "boolean" }],
  jpeg: ["export", "当前视口的 JPEG 图片", { scale: "1..8", showLabels: "boolean" }],
  "png-tiles": [
    "export",
    "原生 PNG 分块 ZIP，含 schema.png",
    { cols: "integer >= 2", rows: "integer >= 2", scale: "number >= 1" },
  ],
  json: ["export", "原版地图数据导出", { variant: variants }],
  geojson: ["export", "地理坐标图层", { layer: geoLayers }],
  csv: [
    "both",
    "编辑器表格。实体表导入可预览并按 ID 更新",
    {
      table: Object.keys(csvTables),
      id: "integer for entity-specific tables",
    },
  ],
  "3d-jpeg": ["export", "地形或球体的三维截图", sceneParameters],
  obj: ["export", "三维地形模型", { threeD: "object of native threeD options" }],
  style: ["both", "图层样式预设 JSON", {}],
  namesbase: ["both", "名称库 JSON，支持导入早期 TXT", {}],
  "custom-icons": ["both", "自定义图标 ZIP", {}],
  icon: ["import", "导入自定义 SVG 或栅格图标", { iconId: "optional existing custom icon id" }],
  emblem: [
    "both",
    "纹章图像或 HTML 图册",
    {
      kind: ["state", "province", "burg"],
      id: "entity id",
      variant: ["svg", "png", "jpeg", "gallery"],
      size: "100..10000",
    },
  ],
  heightmap: ["both", "高度图图片，导入按颜色设置高度并重新生成依赖地形的世界数据", {}],
  "heightmap-template": [
    "both",
    "高程模板步骤 TXT，导入执行模板并重新生成世界数据",
    { template: "built-in template id" },
  ],
  chart: [
    "export",
    "按实体及统计量绘制图表",
    {
      variant: ["csv", "svg", "png"],
      entity: "string",
      plotBy: "string",
      groupBy: "string",
      sorting: "string",
      chartType: "string",
      excludeNeutral: "boolean",
    },
  ],
  "elevation-profile": [
    "export",
    "沿途海拔剖面图与数据",
    { variant: ["csv", "svg", "png"], cells: "ordered pack cell ids", length: "map length", isRiver: "boolean" },
  ],
  battle: [
    "export",
    "战斗录像与离线报告",
    {
      event: "replay event id",
      attacker: "[state id, regiment id]",
      defender: "[state id, regiment id]",
      variant: ["gif", "svg", "report"],
      quality: ["low", "medium", "high"],
      camera: "native camera mode",
      speed: "native playback speed",
    },
  ],
};

const importParameters = {
  csv: { table: readableCsvTables, preview: "boolean for entity tables (notes apply directly)" },
  style: { presetName: "string; defaults to input filename stem" },
  namesbase: { replace: "boolean to replace custom name bases" },
  "custom-icons": { replace: "boolean to replace conflicting icons" },
  emblem: { kind: ["state", "province", "burg"], id: "entity id", part: ["whole", "charge"] },
  heightmap: {
    fit: ["contain", "cover", "stretch"],
    zoom: "10..400 percent",
    offset: "[x, y] shift as map fractions",
    palette: ["lum", "hue", "scheme"],
    colors: "integer 3..255",
    heights: 'optional {"rgb(0, 0, 0)":0,...}',
  },
  "heightmap-template": { seed: "optional template seed" },
};

export const formatCommands = cameraCommands.concat(
  Object.entries(descriptors).flatMap(([format, [direction, description, parameters]]) => {
    const verbs = direction === "both" ? ["export", "import"] : [direction];
    return verbs.map((verb) => ({
      name: verb + "." + format,
      description,
      parameters: {
        [verb === "export" ? "out" : "file"]: "path",
        ...(verb === "import" ? (importParameters[format] ?? parameters) : parameters),
      },
    }));
  }),
);

function normalize(format) {
  const name = String(format ?? "").toLowerCase();
  return (
    {
      jpg: "jpeg",
      tiles: "png-tiles",
      zip: "png-tiles",
      "3d-obj": "obj",
      "style-preset": "style",
      namesbases: "namesbase",
    }[name] ?? name
  );
}

export async function exportMap(page, options) {
  const format = normalize(options.format);
  if (!Object.hasOwn(descriptors, format) || descriptors[format][0] === "import")
    throw new Error("Unsupported export format: " + format);
  if (!options.out) throw new Error("Export requires --out");
  const start = async () => {
    if (format === "csv") return page.locator(await openTable(page, options)).dispatchEvent("click");
    if (format === "json") {
      const variant = enumValue(options.variant ?? "Full", variants, "variant");
      return page.evaluate((type) => FMG.Services.ExportJson.exportToJson(type), variant);
    }
    if (format === "geojson") {
      const layer = enumValue(options.layer, geoLayers, "layer");
      return page.evaluate(
        (key) => FMG.Services.ExportMap["saveGeoJson" + key[0].toUpperCase() + key.slice(1)](),
        layer,
      );
    }
    if (["svg", "png", "jpeg", "png-tiles"].includes(format)) return exportImage(page, format, options);
    return exportEditorFile(page, format, options);
  };
  return { format, ...(await captureFile(page, start, options, format === "battle" ? 600000 : 120000)) };
}

async function exportImage(page, format, options) {
  if (options.showLabels !== undefined) {
    await page.locator("#showLabels").evaluate((input, value) => {
      input.checked = value;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }, options.showLabels === true);
  }
  if (format === "png-tiles") {
    const dimensions = await page.evaluate(() => FMG.options.map.graph);
    const tiles = {};
    if (options.cols != null) tiles.tileColsOutput = numberValue(options.cols, "cols", 2, dimensions.width, true);
    if (options.rows != null) tiles.tileRowsOutput = numberValue(options.rows, "rows", 2, dimensions.height, true);
    if (options.scale != null) tiles.tileScaleOutput = numberValue(options.scale, "scale", 1);
    await page.locator('#exportMapData [data-action="tiles"]').dispatchEvent("click");
    await page.evaluate((values) => {
      for (const [id, value] of Object.entries(values)) {
        const input = document.getElementById(id);
        input.value = String(value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }
    }, tiles);
    return page.evaluate(() => FMG.Services.ExportMap.exportToPngTiles());
  }
  if (options.scale != null && format !== "svg") {
    const scale = numberValue(options.scale, "scale", 1, 8);
    await page.locator("#pngResolutionOutput").evaluate((input, value) => {
      input.value = String(value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }, scale);
  }
  const method = { svg: "exportToSvg", png: "exportToPng", jpeg: "exportToJpeg" }[format];
  await page.evaluate((key) => FMG.Services.ExportMap[key](), method);
}

export async function importIntoMap(page, options) {
  const format = normalize(options.format);
  if (!Object.hasOwn(descriptors, format) || descriptors[format][0] === "export")
    throw new Error("Unsupported import format: " + format);
  if (!options.file) throw new Error("Import requires --file");
  if (options.preview && format !== "csv") throw new Error("Preview is supported by the entity CSV importers");
  if (await page.evaluate(() => FMG.options.map.viewOnly)) throw new Error("Cannot import into a view-only map");
  const file = path.resolve(options.file);
  if (format === "csv") return { format, ...(await importCsv(page, options, file)) };
  const data = format === "emblem" || format === "heightmap" ? undefined : await readFile(file);
  return { format, ...(await importEditorFile(page, format, options, file, data)) };
}

async function importCsv(page, options, file) {
  const table = options.table ?? options.layer;
  if (table === "notes" && options.preview) throw new Error("The notes importer applies updates directly");
  const selector = await openTable(page, options, true);
  const before = await page.locator(".dialog-window:visible .dialog-message").count();
  const oldNotes = table === "notes" ? await page.locator("#notesLegend").elementHandle() : null;
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    page.locator(selector).dispatchEvent("click"),
  ]);
  await chooser.setFiles(file);
  const message = page.locator(".dialog-window:visible .dialog-message").nth(before);
  if (table === "notes") {
    await page.waitForFunction(
      ({ oldNotes, count }) =>
        !oldNotes.isConnected ||
        [...document.querySelectorAll(".dialog-message")].filter((element) => element.checkVisibility()).length > count,
      { oldNotes, count: before },
      { timeout: 15000 },
    );
    if (await message.isVisible()) throw new Error(await message.innerText());
    return { table, applied: true, message: await page.locator("#tooltip").innerText() };
  }
  await message.waitFor({ state: "visible", timeout: 15000 });
  const preview = await message.innerText();
  const frame = message.locator("xpath=ancestor::*[contains(@class,'dialog-window')][1]");
  const buttons = frame.locator(".dialog-buttonset > button");
  const hasApply = (await buttons.count()) > 1 && (await message.locator(".csv-preview").count()) > 0;
  if (!hasApply) {
    await buttons.first().dispatchEvent("click");
    if (preview.trim() === (await page.evaluate(() => window.__fmgFormats.text("No changes found in the file"))))
      return { table, applied: false, preview };
    throw new Error(preview);
  }
  await buttons.nth(options.preview ? 1 : 0).dispatchEvent("click");
  await message.waitFor({ state: "detached" });
  return { table, applied: !options.preview, preview };
}

export async function runFormat(page, name, params = {}) {
  if (name.startsWith("view3d.")) return runCamera(page, name, params);
  const [verb, format] = name.split(".");
  if (verb === "export") return exportMap(page, { ...params, format });
  if (verb === "import") return importIntoMap(page, { ...params, format });
  throw new Error("Unknown format operation: " + name);
}

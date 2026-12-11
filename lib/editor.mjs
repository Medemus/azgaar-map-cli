import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { captureFile } from "./formats-download.mjs";
import native from "../data/editor.json" with { type: "json" };

const parameter = (name, type, required = true) => ({ name, type, required });
const opt = (name, type) => parameter(name, type, false);
const target = [
  opt("ref", "live control reference"),
  opt("id", "HTML control id"),
  opt("label", "exact control label"),
  opt("dialog", "dialog id"),
];
const helpers = [
  [
    "ui.inspect",
    "Read open dialogs, control labels, values, choices and action references",
    [
      opt("scope", "dialogs | panel | page"),
      opt("dialog", "dialog id"),
      opt("search", "text"),
      opt("offset", "number"),
      opt("limit", "number"),
    ],
  ],
  ["ui.click", "Activate a named editor action or dialog button", target],
  [
    "ui.set",
    "Set an editor field, checkbox, slider, color or choice",
    [...target, parameter("value", "field value")],
  ],
  [
    "ui.key",
    "Send a documented keyboard shortcut to the editor",
    [parameter("key", "Playwright keyboard chord")],
  ],
  [
    "ui.upload",
    "Attach a local file to an editor input or upload button",
    [...target, parameter("file", "path")],
  ],
  [
    "ui.download",
    "Save the file issued by an editor action",
    [...target, parameter("out", "path"), opt("force", "boolean")],
  ],
  [
    "ui.drag",
    "Reorder or drag between two editor controls",
    [parameter("from", "target object"), parameter("to", "target object")],
  ],
  ["ui.events", "Read and drain editor callback results requested with {$on: 'name'}", []],
  ["ui.read", "Read the visible text, field value or table rows of an editor control", target],
  [
    "ui.wait",
    "Wait for an editor or element ID to appear or close",
    [
      parameter("id", "HTML id"),
      opt("state", "visible | hidden | attached | detached"),
      opt("timeout", "milliseconds"),
    ],
  ],
  [
    "map.elements",
    "Find rendered elements in a layer and get their element IDs or live refs",
    [
      parameter("layer", "layer ID"),
      opt("search", "text or ID"),
      opt("offset", "number"),
      opt("limit", "number"),
    ],
  ],
  [
    "map.point",
    "Activate a point in map coordinates",
    [
      parameter("point", "[x,y]"),
      opt("button", "left | right | middle"),
      opt("double", "boolean"),
      opt("modifiers", "key[]"),
    ],
  ],
  [
    "map.path",
    "Draw through points in map coordinates using the active editor",
    [parameter("points", "[x,y][]"), opt("mode", "drag | clicks"), opt("modifiers", "key[]")],
  ],
  [
    "map.view",
    "Focus the map at a given coordinate and zoom level",
    [parameter("x", "number"), parameter("y", "number"), parameter("zoom", "number")],
  ],
  ["web.list", "Read all commands from the running Azgaar command palette", []],
  ["map.info", "Read the current map identity, dimensions, seed and active edit mode", []],
];
export const editorCommands = [
  ...native,
  ...helpers.map(([name, description, parameters]) => ({ name, description, parameters })),
];

export function nativeDownload(name) {
  return (
    /^web\.export(Svg|Png|Jpeg|Tiles|Json|GeoJson|Csv)/.test(name) ||
    /^service\.(BrowserSaves\.download|ExportJson\.exportToJson|ExportMap\.(exportTo|saveGeoJson))/.test(
      name,
    ) ||
    /^editor\.\w+\.exportCsv$/.test(name)
  );
}

export async function mapInfo(page) {
  return page.evaluate(() => {
    const { VERSION, options, mapHistory, pack, grid } = window.FMG;
    return {
      version: VERSION,
      seed: options.map.seed,
      name: options.map.lore.name,
      mapId: mapHistory.at(-1)?.created,
      width: options.map.graph.width,
      height: options.map.graph.height,
      gridCells: grid.cells.i.length,
      packCells: pack.cells.i.length,
      mode: options.app.mode,
    };
  });
}

// References belong to DOM nodes. Keep them off the DOM so they never enter saved SVGs.
function controlsInPage(params) {
  const { scope = "dialogs", dialog, search = "", offset = 0, limit = 150 } = params;
  const refs = (window.__fmgControlRefs ??= { ids: new WeakMap(), next: 0 });
  const visible = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
  const dialogs = [...document.querySelectorAll('[role="dialog"],dialog[open]')].filter(visible);
  const dialogId = (el) => el.querySelector(".dialog-content")?.id || el.id;
  const summary = dialogs.map((el) => ({
    id: dialogId(el),
    title: el.querySelector(".dialog-title")?.textContent || el.getAttribute("aria-label"),
    text: (el.innerText || "").trim().slice(0, 1800),
  }));
  let roots = dialogs.length ? dialogs : [document];
  if (dialog) roots = dialogs.filter((el) => dialogId(el) === dialog);
  else if (scope === "panel") roots = [document.getElementById("options") || document];
  else if (scope === "page") roots = [document];
  const selector =
    'button,input:not([type=hidden]),select,textarea,a[href],label[for],[contenteditable=true],[role=button],[role=option],[role=tab],[role=checkbox],[data-tip],[data-action],[draggable=true],.row,.states,.burgs,[tabindex="0"],summary';
  const records = [];
  const elements = new Set(roots.flatMap((root) => [...root.querySelectorAll(selector)]));
  for (const el of elements) {
    if (!visible(el)) continue;
    const label = (
      el.getAttribute("aria-label") ||
      el.labels?.[0]?.textContent ||
      el.getAttribute("data-tip") ||
      el.getAttribute("title") ||
      el.getAttribute("placeholder") ||
      el.innerText ||
      el.id ||
      ""
    ).trim();
    const row = el.closest("[data-id]");
    if (
      search &&
      ![el.id, label, row?.dataset.id].some((v) => v?.toLowerCase().includes(search.toLowerCase()))
    )
      continue;
    if (!refs.ids.has(el)) refs.ids.set(el, "c" + ++refs.next);
    const owner = el.closest('[role="dialog"]');
    const record = {
      ref: refs.ids.get(el),
      id: el.id || undefined,
      label: label.slice(0, 320),
      kind: el.type || el.getAttribute("role") || el.localName,
      dialog: owner ? dialogId(owner) : undefined,
      row: row?.dataset.id,
      disabled: el.disabled || undefined,
    };
    if (el.type === "checkbox" || el.type === "radio") record.value = el.checked;
    else if ("value" in el && !["password", "file"].includes(el.type)) record.value = el.value;
    if (el.options) record.choices = [...el.options].map((o) => ({ value: o.value, label: o.text }));
    records.push(record);
  }
  return {
    dialogs: summary,
    controls: records.slice(offset, offset + limit),
    total: records.length,
    mode: window.FMG.options.app.mode,
  };
}

async function control(page, params) {
  const { ref, id, label, dialog } = params;
  if (id) {
    const el = await page.evaluateHandle((id) => document.getElementById(id), id);
    if (el.asElement()) return el.asElement();
    throw new Error("Unknown control id: " + id);
  }
  if (!ref && !label) throw new Error("A control ref, id or label is required");
  let selected = ref;
  if (!selected) {
    const { controls } = await page.evaluate(controlsInPage, {
      dialog,
      scope: "page",
      search: label,
      limit: 10000,
    });
    const matches = controls.filter((c) => c.label === label);
    if (matches.length !== 1)
      throw new Error(
        "Expected one control labelled " +
          label +
          ", found " +
          matches.length +
          ". Use ui.inspect and a ref.",
      );
    selected = matches[0].ref;
  }
  const handle = await page.evaluateHandle((ref) => {
    const ids = window.__fmgControlRefs?.ids;
    return [...document.querySelectorAll("*")].find((el) => ids?.get(el) === ref);
  }, selected);
  if (!handle.asElement()) throw new Error("Control is no longer open: " + selected);
  return handle.asElement();
}

async function setControl(el, value) {
  const { kind, tag } = await el.evaluate((el) => ({ kind: el.type, tag: el.localName }));
  if (tag === "select") {
    const values = Array.isArray(value) ? value.map(String) : [String(value)];
    const matches = await el.evaluate(
      (el, values) => values.map((v) => [...el.options].find((o) => o.value === v || o.text === v)?.value),
      values,
    );
    if (matches.some((v) => v == null)) throw new Error("Unknown choice: " + values.join(", "));
    await el.selectOption(matches);
  } else if (kind === "checkbox" || kind === "radio") {
    if (typeof value !== "boolean") throw new Error("Expected a boolean");
    await el.setChecked(value);
  } else if (["range", "color"].includes(kind)) {
    await el.evaluate((el, v) => {
      el.value = v;
      for (const type of ["input", "change"]) el.dispatchEvent(new Event(type, { bubbles: true }));
    }, String(value));
  } else {
    await el.fill(String(value));
    await el.evaluate((el) => {
      el.dispatchEvent(new Event("change", { bubbles: true }));
      el.blur();
    });
  }
}

async function mapGesture(page, name, params) {
  const path = name === "map.point" ? [params.point] : params.points;
  if (
    !Array.isArray(path) ||
    !path.length ||
    path.some((p) => !Array.isArray(p) || p.length !== 2 || !p.every(Number.isFinite))
  )
    throw new Error("Expected map coordinates as [x,y] points");
  const pixels = await page.evaluate((points) => {
    const matrix = document.getElementById("viewbox").getScreenCTM();
    return points.map(([x, y]) => {
      const p = new DOMPoint(x, y).matrixTransform(matrix);
      if (!document.elementFromPoint(p.x, p.y)?.closest("#map"))
        throw new Error("Map point is outside the visible canvas or covered by a panel: " + [x, y]);
      return [p.x, p.y];
    });
  }, path);
  const keys = params.modifiers ?? [];
  for (const key of keys) await page.keyboard.down(key);
  try {
    if (name === "map.point" || params.mode === "clicks") {
      for (const [x, y] of pixels)
        await page.mouse.click(x, y, { button: params.button ?? "left", clickCount: params.double ? 2 : 1 });
    } else {
      const [[x, y], ...rest] = pixels;
      await page.mouse.move(x, y);
      await page.mouse.down();
      try {
        for (const [x, y] of rest) await page.mouse.move(x, y, { steps: 4 });
      } finally {
        await page.mouse.up();
      }
    }
  } finally {
    for (const key of [...keys].reverse()) await page.keyboard.up(key);
  }
  return { points: path.length };
}

async function activeDialogs(page) {
  return page.evaluate(() =>
    [...document.querySelectorAll(".dialog-window:not([hidden]) .dialog-title")].map((el) => el.textContent),
  );
}

export async function runEditor(page, name, params = {}) {
  const group = name.split(".")[0];
  if (group === "web") return runWebCommand(page, name, params);
  if (group === "ui") return interactWithEditor(page, name, params);
  if (group === "map") return operateMapView(page, name, params);
  return callUpstreamMethod(page, name, params);
}

async function operateMapView(page, name, params) {
  if (name === "map.info") return mapInfo(page);
  if (name === "map.elements")
    return page.evaluate(({ layer, search = "", offset = 0, limit = 75 }) => {
      const root = FMG.Layers.get(layer).find();
      if (!root) throw new Error("Layer is not rendered: " + layer);
      const refs = (window.__fmgControlRefs ??= { ids: new WeakMap(), next: 0 });
      const elements = [
        ...root.querySelectorAll("path,polygon,circle,use,image,text,line,polyline,rect"),
      ].filter(
        (el) =>
          !search ||
          [el.id, el.textContent, el.dataset.id, el.getAttribute("href")].some((v) => v?.includes(search)),
      );
      return {
        total: elements.length,
        elements: elements.slice(offset, offset + limit).map((el) => {
          if (!refs.ids.has(el)) refs.ids.set(el, "c" + ++refs.next);
          return {
            ref: refs.ids.get(el),
            id: el.id || undefined,
            kind: el.localName,
            data: { ...el.dataset },
            text: el.textContent?.trim() || undefined,
          };
        }),
      };
    }, params);
  if (name === "map.view") {
    await page.evaluate(({ x, y, zoom }) => window.FMG.zoomTo(x, y, zoom, 0), params);
    return { x: params.x, y: params.y, zoom: params.zoom };
  }
  if (name === "map.point" || name === "map.path") return mapGesture(page, name, params);
  throw new Error("Unknown map operation: " + name);
}

async function runWebCommand(page, name, params) {
  if (name === "web.copyMapURL")
    return page.evaluate(() => {
      const { width, height } = FMG.options.map.graph;
      const url = new URL("https://azgaar.github.io/Fantasy-Map-Generator/");
      for (const [k, v] of Object.entries({ seed: FMG.options.map.seed, width, height }))
        url.searchParams.set(k, String(v));
      if (!document.querySelector("i.icon-lock")) url.searchParams.set("options", "default");
      return { url: url.href, kind: "seed" };
    });
  if (name === "web.list") return page.evaluate(() => window.__fmgWebCommands.list());
  if (await page.evaluate(() => FMG.options.map.viewOnly))
    throw new Error("The web command palette is disabled on a view-only map");
  const replaceMap = name === "web.newMap" || name === "web.quickLoad";
  const previous = replaceMap ? await page.evaluate(() => FMG.mapHistory.at(-1)?.registeredAt) : null;
  if (name === "web.newMap" && (await page.evaluate(() => Boolean(FMG.options.app.mode))))
    throw new Error("Finish the current edit before generating another map");
  if (name === "web.quickLoad" && !(await page.evaluate(() => FMG.Services.BrowserSaves.latest())))
    throw new Error("No map stored in this browser profile");
  await page.evaluate(({ id, query }) => window.__fmgWebCommands.run(id, query), {
    id: name.slice(4),
    query: params.query,
  });
  if (replaceMap) {
    await page.waitForFunction(
      (previous) =>
        FMG.mapHistory.at(-1)?.registeredAt !== previous ||
        Boolean(document.querySelector(".dialog-window:not([hidden]) .message")),
      previous,
      { timeout: 120000 },
    );
    if (await page.evaluate((previous) => FMG.mapHistory.at(-1)?.registeredAt === previous, previous)) {
      return { pending: true, dialogs: await activeDialogs(page) };
    }
    return mapInfo(page);
  }
  return { dialogs: await activeDialogs(page) };
}

async function interactWithEditor(page, name, params) {
  if (name === "ui.inspect") return page.evaluate(controlsInPage, params);
  if (name === "ui.events") return page.evaluate(() => (window.__fmgEditorEvents ?? []).splice(0));
  if (name === "ui.wait") {
    const idSelector = await page.evaluate((id) => "#" + CSS.escape(id), params.id);
    await page
      .locator(idSelector)
      .waitFor({ state: params.state ?? "visible", timeout: params.timeout ?? 10000 });
    return { id: params.id, state: params.state ?? "visible" };
  }
  if (name === "ui.read")
    return (await control(page, params)).evaluate((el) => ({
      text: el.innerText ?? el.textContent,
      value: el.type === "password" ? undefined : el.value,
      rows: el.matches("table")
        ? [...el.rows].map((row) => [...row.cells].map((c) => c.innerText))
        : undefined,
    }));
  if (name === "ui.key") await page.keyboard.press(params.key);
  else if (name === "ui.drag") {
    const source = await control(page, params.from),
      destination = await control(page, params.to);
    const from = await source.boundingBox(),
      to = await destination.boundingBox();
    if (!from || !to) throw new Error("Both controls must be visible");
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    try {
      await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 });
    } finally {
      await page.mouse.up();
    }
  } else {
    const el = await control(page, params);
    if (name === "ui.click") await el.click();
    else if (name === "ui.set") await setControl(el, params.value);
    else if (name === "ui.upload") {
      if (await el.evaluate((el) => el.type === "file")) await el.setInputFiles(params.file);
      else {
        const [chooser] = await Promise.all([
          page.waitForEvent("filechooser", { timeout: 10000 }),
          el.click(),
        ]);
        await chooser.setFiles(params.file);
      }
    } else if (name === "ui.download") {
      return captureFile(page, () => el.click(), params);
    } else throw new Error("Unknown editor action: " + name);
  }
  return { dialogs: await activeDialogs(page) };
}

async function callUpstreamMethod(page, name, params) {
  const [kind, group, method] = name.split(".");
  const command = native.find((c) => c.name === name);
  if (!command) throw new Error("Unknown editor action: " + name);
  const args = params.args ?? command.parameters.map((p) => params[p.name]);
  for (const [i, p] of command.parameters.entries()) {
    if (p.required && args[i] === undefined) throw new Error(name + " requires " + p.name);
  }
  // Files cross into Chromium as bytes, preserving the browser-side File API for original importers.
  const inputs = await Promise.all(
    args.map(async (v) =>
      v?.$file
        ? {
            fileName: basename(v.$file),
            base64: (await readFile(v.$file)).toString("base64"),
            type: v.type || "",
          }
        : v,
    ),
  );
  const result = await page.evaluate(
    async ({ kind, group, method, inputs }) => {
      const registry = kind === "editor" ? window.FMG.Controllers : window.FMG.Services;
      if (
        FMG.options.map.viewOnly &&
        ((kind === "editor" && !["Minimap", "Omnibar", "View3d", "Assistant"].includes(group)) ||
          group === "Save")
      )
        throw new Error("This map is view-only");
      const element = (ref) => {
        const el =
          typeof ref === "string"
            ? document.getElementById(ref)
            : [...document.querySelectorAll("*")].find(
                (el) => window.__fmgControlRefs?.ids.get(el) === ref?.ref,
              );
        if (!el) throw new Error("Element is not on the active map or editor: " + JSON.stringify(ref));
        return el;
      };
      const args = inputs.map((v) => {
        if (v?.fileName && v.base64 !== undefined)
          return new File([Uint8Array.from(atob(v.base64), (c) => c.charCodeAt(0))], v.fileName, {
            type: v.type,
          });
        if (v?.$element) return element(v.$element);
        if (v?.$on)
          return (...values) =>
            (window.__fmgEditorEvents ??= []).push({
              event: v.$on,
              values: values.map((item) => (item instanceof Element ? { id: item.id } : item)),
            });
        if (v?.$event) {
          const { target, type = "click", ...init } = v.$event;
          const event = new MouseEvent(type, init);
          if (target) Object.defineProperty(event, "target", { value: element(target) });
          return event;
        }
        return v;
      });
      if (group === "Load" && ["quickLoad", "loadFromBrowser", "uploadMap"].includes(method)) {
        const before = FMG.mapHistory.at(-1);
        let file = args[0];
        if (method !== "uploadMap") {
          const id = method === "quickLoad" ? (await FMG.Services.BrowserSaves.latest())?.id : args[0];
          file = id && (await FMG.Services.BrowserSaves.read(id));
        }
        if (!file) throw new Error("No map in the specified save slot");
        await FMG.Services.Load.uploadMap(file);
        if (FMG.mapHistory.at(-1) === before)
          throw new Error(
            document.querySelector(".dialog-window:not([hidden]) .message")?.innerText ||
              "The map was not loaded",
          );
        return { name: FMG.options.map.lore.name, mapId: FMG.mapHistory.at(-1).created };
      }
      const result = await registry[group][method](...args);
      if (result instanceof Blob) return { bytes: result.size, type: result.type };
      return result instanceof Element ? { element: result.id || result.localName } : result;
    },
    { kind, group, method, inputs },
  );
  if (result !== undefined) return result;
  return { dialogs: await activeDialogs(page) };
}

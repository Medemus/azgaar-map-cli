import { drawOnMap } from "./model-pointer.mjs";

export const editorModels = [
  ["graph.transform", "Generate a transformed map with the native transformation editor. Scale steps -25…25 follow the web slider.", {
    width: "number?", height: "number?", shiftX: "number?", shiftY: "number?", angle: "number?", scaleStep: "number?",
    mirrorX: "boolean?", mirrorY: "boolean?", density: "number?"
  }],
  ["graph.submap", "Generate a submap from the viewport centred at a map coordinate and zoom.", {
    x: "number", y: "number", zoom: "number", density: "number?", rescaleBurgs: "boolean?"
  }],
  ["rulers.add", "Measure a line, curve, route or area. RouteOpisometer snaps a stroke to connected route cells. offRoad enables the editor's Shift modifier.", {
    type: "Ruler|Opisometer|RouteOpisometer|Planimeter", points: "[x,y][]", offRoad: "boolean?"
  }],
  ["rulers.remove", "Remove the saved measurement at its current index.", { id: "number" }],
  ["ice.add", "Place an iceberg on a base grid cell.", { cell: "number", size: "number" }],
  ["ice.resize", "Change iceberg size as in the Ice Editor.", { id: "number", size: "number" }],
  ["ice.randomize", "Generate a new shape for an existing iceberg.", { id: "number" }],
  ["ice.move", "Set the x/y offset from an ice feature's original geometry.", { id: "number", offset: "[x,y]" }],
  ["ice.remove", "Remove an iceberg or glacier.", { id: "number" }],
  ["markets.place", "Create a market centred on a burg.", { burg: "number" }],
  ["markets.relocate", "Move a market to a different burg.", { market: "number", burg: "number" }],
  ["markets.remove", "Remove a market, freeing its centre and clearing its deals.", { market: "number" }]
];

export async function editNative(page, name, params) {
  if (name === "rulers.add") return addRuler(page, params);
  return page.evaluate(async ({ name, p }) => {
    const { Layers, Ice, Markets, Measurers, pack, grid, options } = FMG;
    const point = value => Array.isArray(value) && value.length === 2 && value.every(Number.isFinite);
    if (name === "rulers.remove") {
      const item = pack.measurers[p.id];
      if (!item) throw new Error("Unknown measurement: " + p.id);
      Measurers.remove(item);
      Layers.draw("rulers");
      return { removed: p.id };
    }
    if (name.startsWith("ice.")) {
      let id = p.id;
      if (p.size !== undefined && !(Number.isFinite(p.size) && p.size > 0)) throw new Error("Iceberg size must be positive");
      if (name === "ice.add") {
        if (!Number.isInteger(p.cell) || !grid.points[p.cell]) throw new Error("Unknown base grid cell: " + p.cell);
        id = Ice.addIceberg(p.cell, p.size);
      } else {
        const item = pack.ice.find(ice => ice.i === id);
        if (!item) throw new Error("Unknown ice feature: " + id);
        if ((name === "ice.resize" || name === "ice.randomize") && item.type !== "iceberg") throw new Error("Select an iceberg");
        if (name === "ice.resize") Ice.changeIcebergSize(id, p.size);
        if (name === "ice.randomize") Ice.randomizeIcebergShape(id);
        if (name === "ice.move") {
          if (!point(p.offset)) throw new Error("offset must be [x,y]");
          item.offset = p.offset;
        }
        if (name === "ice.remove") Ice.removeIce(id);
      }
      Layers.draw("ice");
      return pack.ice.find(ice => ice.i === id) ?? { removed: id };
    }
    if (name.startsWith("markets.")) {
      let result;
      if (name === "markets.place") result = Markets.addMarket(p.burg);
      if (name === "markets.relocate") result = Markets.relocateMarket(p.market, p.burg);
      if (name === "markets.remove") {
        if (!Markets.get(p.market)) throw new Error("Unknown market: " + p.market);
        Markets.removeMarket(p.market);
        result = { removed: p.market };
      }
      if (!result) throw new Error("The map cannot place this market at the specified burg");
      Layers.draw("markets", "goods", "trade");
      return result;
    }
    const submap = name === "graph.submap";
    if (submap) {
      if (!point([p.x, p.y]) || !(p.zoom > 0)) throw new Error("Submap needs x, y and a positive zoom");
      FMG.zoomTo(p.x, p.y, p.zoom, 0);
      await FMG.Controllers.SubmapTool.open();
    } else await FMG.Controllers.TransformTool.open();
    const controls = submap
      ? { density: "submapPointsInput", rescaleBurgs: "submapRescaleBurgStyles" }
      : { density: "transformPointsInput", width: "transformWidth", height: "transformHeight",
          shiftX: "transformShiftX", shiftY: "transformShiftY", angle: "transformAngleInput", scaleStep: "transformScaleInput",
          mirrorX: "transformMirrorH", mirrorY: "transformMirrorV" };
    for (const [key, id] of Object.entries(controls)) {
      if (p[key] === undefined) continue;
      const input = document.getElementById(id);
      if (input.type === "checkbox") input.checked = p[key];
      else {
        if (!Number.isFinite(p[key]) || (input.min && p[key] < Number(input.min)) || (input.max && p[key] > Number(input.max))) {
          throw new Error(key + " is outside the editor range");
        }
        input.value = p[key];
      }
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
    const dialog = document.getElementById(submap ? "submapTool" : "transformTool");
    const before = FMG.mapHistory.at(-1);
    dialog.closest(".dialog-window").querySelector(".dialog-buttonset button").click();
    if (before === FMG.mapHistory.at(-1)) throw new Error(document.getElementById("tooltip").textContent || "Map transformation failed");
    return { width: options.map.graph.width, height: options.map.graph.height, mapId: FMG.mapHistory.at(-1).created };
  }, { name, p: params });
}

async function addRuler(page, { type, points, offRoad }) {
  if (!["Ruler", "Opisometer", "RouteOpisometer", "Planimeter"].includes(type)) throw new Error("Unknown measurement type");
  if (!Array.isArray(points) || points.length < (type === "Planimeter" ? 3 : 2)) throw new Error("Supply two or more points for a line or three for an area");
  const id = await page.evaluate(async ({ type, points }) => {
    const index = FMG.pack.measurers.length;
    if (type === "RouteOpisometer") {
      await FMG.Controllers.MeasurersEditor.open();
      document.getElementById("addRouteOpisometer").click();
    } else {
      if (!points.every(p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite))) throw new Error("Supply map coordinates as [x,y]");
      FMG.Measurers.create(type, points);
      FMG.Layers.show("rulers");
      FMG.Layers.draw("rulers");
    }
    return index;
  }, { type, points });
  if (type === "RouteOpisometer") {
    try {
      await page.evaluate(drawOnMap, { points, modifiers: { shiftKey: Boolean(offRoad) } });
      const created = await page.evaluate(id => Boolean(FMG.pack.measurers[id]), id);
      if (!created) throw new Error("Route measurement needs two distinct connected road cells, or offRoad enabled");
    } finally {
      await page.evaluate(() => FMG.Dialog.close("measurersEditor"));
    }
  }
  return page.evaluate(id => ({
    id, ...FMG.pack.measurers[id], measurement: FMG.Layers.get("rulers").getEl().children[id]?.querySelector("text")?.textContent
  }), id);
}

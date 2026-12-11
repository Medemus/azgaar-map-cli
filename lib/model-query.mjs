const collections = {
  states: "state", provinces: "province", burgs: "burg", markers: "marker", rivers: "river",
  routes: "route", features: "feature", zones: "zone", journeys: "journey", events: "event",
  markets: "market", regiments: "regiment", addedLabels: "addedLabel", cultures: "culture",
  religions: "religion", biomes: "biome", goods: "good", ice: "ice", relief: "relief",
  measurers: "measurer", deals: "deal", transports: "transport", nameBases: "nameBase"
};
export const queryCollections = [
  "summary", "collections", ...Object.keys(collections), "cells", "gridCells",
  "vertices", "gridVertices", "gridFeatures", "legends", "layers", "styles", "settings", "notes", "templates", "at"
];

export async function queryMap(page, collection = "summary", options = {}) {
  if (!queryCollections.includes(collection)) throw new Error(`Unknown collection "${collection}". Use query ... collections`);
  if (collection === "collections") return queryCollections;
  const fields = typeof options.fields === "string" ? options.fields.split(",").map(s => s.trim()) : options.fields;
  const offset = Number(options.offset ?? 0);
  const limit = options.limit === undefined ? null : Number(options.limit);
  if (!Number.isSafeInteger(offset) || offset < 0 || (limit !== null && (!Number.isSafeInteger(limit) || limit < 0))) {
    throw new Error("offset and limit must be non-negative integers");
  }
  return page.evaluate(({ collection, type, options, fields, offset, limit }) => {
    const { MapEntities, Pack, pack, grid, Layers } = FMG;
    const { map } = FMG.options;
    if (collection === "summary") {
      return {
        version: FMG.VERSION, seed: map.seed, name: map.lore.name, width: map.graph.width, height: map.graph.height,
        gridCells: grid.cells.i.length, cells: pack.cells.i.length,
        states: MapEntities.collect("state").length, burgs: MapEntities.collect("burg").length,
        layers: Layers.state, viewOnly: Boolean(map.viewOnly)
      };
    }
    if (collection === "settings") return FMG.options;
    if (collection === "styles") return FMG.styles;
    if (collection === "at") {
      const x = Number(options.x);
      const y = Number(options.y);
      if (!(x >= 0 && x < map.graph.width && y >= 0 && y < map.graph.height)) throw new Error("at needs x and y inside the map");
      const id = Pack.findCell(x, y);
      return { x, y, cell: id, gridCell: FMG.Grid.findCell(x, y), entities: MapEntities.at(id).map(ref => ({
        key: MapEntities.key(ref), name: MapEntities.getName(ref), ...ref
      })) };
    }
    function* rows() {
      if (type) {
        for (const { ref, entity } of MapEntities.collect(type)) {
          const position = MapEntities.getPosition(ref);
          let record = entity;
          if (type === "measurer") record = pack.measurers[ref.id];
          if (type === "relief") record = pack.relief[ref.id];
          if (type === "deal") record = { name: MapEntities.getName(ref), values: pack.deals[ref.id] };
          if (type === "nameBase") {
            const entry = FMG.NameBases.all[ref.id];
            record = { ...entry, baseId: entry.id };
          }
          yield { ...record, id: ref.id, ...(ref.sub === undefined ? {} : { sub: ref.sub }),
            key: MapEntities.key(ref), ...(position ? { position } : {}) };
        }
      } else if (collection === "layers") {
        for (const { id, parent, params } of Layers.all) yield { id, parent, active: Layers.isOn(id), permanent: Boolean(params.permanent) };
      } else if (collection === "templates") {
        for (const [key, item] of Object.entries(FMG.heightmapTemplates)) yield { ...item, key };
      } else if (collection === "notes") {
        yield* FMG.Notes.list();
      } else if (collection === "legends") {
        for (const [id, legend] of pack.legends.entries()) yield { ...legend, id };
      } else if (collection === "gridFeatures") {
        for (const feature of grid.features) if (feature?.i) yield { ...feature, id: feature.i };
      } else {
        const isGrid = collection.startsWith("grid");
        const isVertex = collection.toLowerCase().includes("vert");
        const graph = isGrid ? grid : pack;
        const source = isVertex ? graph.vertices : graph.cells;
        const points = isGrid && !isVertex ? grid.points : source.p;
        for (let id = 0; id < points.length; id++) {
          const row = { id, i: id, position: points[id], x: points[id][0], y: points[id][1] };
          for (const key of Object.keys(source)) {
            const column = source[key];
            if (column && (ArrayBuffer.isView(column) || Array.isArray(column))) row[key] = column[id];
          }
          if (!isGrid && !isVertex) row.routes = source.routes[id] ?? {};
          if (!isVertex && fields?.includes("polygon")) row.polygon = (isGrid ? FMG.Grid : Pack).getPolygon(id);
          yield row;
        }
      }
    }
    const results = [];
    let matched = 0;
    for (const row of rows()) {
      if (options.id !== undefined && String(row.id ?? row.i) !== String(options.id)) continue;
      if (options.port && !row.port) continue;
      if (options.search && !String(row.name || row.fullName || "").toLowerCase().includes(options.search.toLowerCase())) continue;
      if (Object.entries(options.where ?? {}).some(([key, value]) => row[key] !== value)) continue;
      if (matched++ < offset) continue;
      if (limit !== null && results.length >= limit) break;
      results.push(fields?.length ? Object.fromEntries(fields.map(field => [field, row[field] ?? null])) : row);
    }
    return results;
  }, { collection, type: collections[collection], options, fields, offset, limit });
}

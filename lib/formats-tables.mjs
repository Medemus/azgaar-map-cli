// The ids below belong to the v1.161.0 editor toolbars. Their handlers own the CSV column order and units.
const editable = {
  states: "StatesEditor",
  provinces: "ProvincesEditor",
  burgs: "BurgsOverview",
  cultures: "CulturesEditor",
  religions: "ReligionsEditor",
  rivers: "RiversOverview",
  routes: "RoutesOverview",
  markers: "MarkersOverview",
  zones: "ZonesEditor",
  biomes: "BiomesEditor",
  features: "FeaturesOverview",
  goods: "GoodsEditor",
};

export const csvTables = Object.fromEntries(
  Object.entries(editable).map(([table, controller]) => [
    table,
    { controller, download: table + "Export", upload: table + "Import" },
  ]),
);

Object.assign(csvTables, {
  notes: { controller: "NotesEditor", download: "notesDownload", upload: "notesUpload" },
  military: { controller: "MilitaryOverview", download: "militaryExport" },
  regiments: { controller: "RegimentsOverview", download: "regimentsExport", optionalId: true },
  diplomacy: { controller: "DiplomacyOverview", download: "diplomacyExport" },
  markets: { controller: "MarketsOverview", download: "marketsOverviewExport" },
  "market-stock": { controller: "MarketOverview", download: "marketOverviewExport", id: true },
  "market-deals": { controller: "MarketDealsOverview", download: "marketDealsExport", id: true },
  prices: { controller: "ComparePrices", download: "marketsGoodCompareExport", optionalId: true },
  development: { controller: "DevelopmentEditor", download: "developmentExport" },
  journeys: { controller: "JourneysOverview", download: "journeysExport" },
  "journey-segments": { controller: "JourneyEditor", download: "journeyExport", id: true },
  chronicle: { controller: "Chronicle", download: "chronicleDownload" },
  "markers-in-radius": { controller: "MarkersInRadius", download: "markersRadiusExport", marker: true, id: true },
  "burg-economy": { controller: "BurgEconomyOverview", download: "burgEconomyOverviewExport", id: true },
  "state-economy": { controller: "EconomyOverview", download: "stateEconomy{id}Export", kind: "state", id: true },
  "province-economy": {
    controller: "EconomyOverview",
    download: "provinceEconomy{id}Export",
    kind: "province",
    id: true,
  },
  "state-partners": { stateTable: "partners", download: "stateEconomyPartnersTableExport", id: true },
  "state-prosperity": { stateTable: "prosperity", download: "stateEconomyProsperityTableExport", id: true },
  "state-imports": { stateTable: "imports", download: "stateEconomyimportsTableExport", id: true },
  "state-exports": { stateTable: "exports", download: "stateEconomyexportsTableExport", id: true },
  "state-production": { stateTable: "made", download: "stateEconomymadeTableExport", id: true },
});

export const readableCsvTables = Object.keys(csvTables).filter((key) => csvTables[key].upload);

export async function openTable(page, options, importing = false) {
  const table = options.table ?? options.layer;
  const spec = Object.hasOwn(csvTables, table) && csvTables[table];
  if (!spec || (importing && !spec.upload)) {
    const supported = importing ? readableCsvTables : Object.keys(csvTables);
    throw new Error("Select a CSV --table from " + supported.join(", "));
  }
  const id = options.id == null ? undefined : Number(options.id);
  if ((spec.id || options.id != null) && !Number.isSafeInteger(id)) throw new Error("--id must be an entity id");
  const button = (importing ? spec.upload : spec.download).replace("{id}", String(id));
  await page.evaluate(
    async ({ spec, id, button }) => {
      if (spec.stateTable) {
        await window.__fmgFormats.stateTable(id, spec.stateTable);
      } else {
        const args = [];
        if (spec.kind) args.push(spec.kind);
        if (spec.marker) {
          const marker = FMG.pack.markers.find((row) => row.i === id);
          if (!marker) throw new Error("Unknown marker: " + id);
          args.push(marker);
        } else if (id !== undefined && (spec.id || spec.optionalId)) args.push(id);
        await FMG.Controllers[spec.controller].open(...args);
      }
      if (!document.getElementById(button)) throw new Error("Editor did not offer this operation: " + button);
    },
    { spec, id, button },
  );
  return "#" + button;
}

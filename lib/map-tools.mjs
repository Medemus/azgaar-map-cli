export const toolCommands = [
  {
    name: "settings.describe",
    description:
      "Read the upstream JSON schema for generation settings, map settings, app settings, locks or template IDs",
    parameters: { section: "generation | map | app | pins | templates (optional)" },
  },
  {
    name: "entity.open",
    description: "Open the official editor for a map entity",
    parameters: { type: "entity type, e.g. burg", id: "entity ID" },
  },
  {
    name: "entity.locate",
    description: "Reveal an entity and its layer in the viewport",
    parameters: { type: "entity type", id: "entity ID" },
  },
  {
    name: "assistant.configure",
    description: "Connect an upstream Assistant provider in the current profile or session",
    parameters: {
      provider: "local | openai | anthropic | gemini | qwen | deepseek | mistral",
      model: "model ID",
      localUrl: "OpenAI-compatible local endpoint; optional",
    },
  },
  {
    name: "assistant.ask",
    description: "Ask the connected Assistant and receive its transcript and edit proposals",
    parameters: { question: "string" },
  },
  {
    name: "assistant.official",
    description:
      "Open the Assistant on Azgaar's official site, or ask the hosted documentation assistant a question",
    parameters: { question: "optional; omit to open the official panel for sign-in in a headed session" },
  },
  {
    name: "dropbox.list",
    description: "List saved maps with the authenticated official Dropbox provider",
    parameters: {},
  },
  {
    name: "dropbox.save",
    description: "Save the active map to Dropbox",
    parameters: { file: "destination file name", viewOnly: "boolean (optional)" },
  },
  {
    name: "dropbox.load",
    description: "Load a Dropbox .map into the active session",
    parameters: { path: "provider path" },
  },
  {
    name: "dropbox.link",
    description: "Create or retrieve a shareable Dropbox link",
    parameters: { path: "provider path" },
  },
];
export async function runTool(page, name, params) {
  if (name === "settings.describe")
    return page.evaluate((section) => window.FMGSettings.describe(section), params.section);
  if (name.startsWith("entity."))
    return page.evaluate(
      async ({ name, ref }) => {
        const entity = FMG.MapEntities.get(ref);
        if (!entity) throw new Error("Entity not found");
        if (name === "entity.locate") return { visible: window.__fmgWebCommands.revealEntity(ref) };
        if (FMG.options.map.viewOnly || FMG.options.app.mode)
          throw new Error("Finish the current edit and use an editable map");
        const c = FMG.Controllers;
        FMG.Layers.show(...FMG.MapEntities.getDisplay(ref).layers);
        const elementId = FMG.MapEntities.getElementId(ref);
        const specific = {
          burg: () => c.BurgEditor.open(ref.id),
          marker: () => c.MarkersEditor.open(ref.id),
          river: () => c.RiverEditor.open(elementId),
          route: () => c.RouteEditor.open(elementId),
          market: () => c.MarketOverview.open(ref.id),
          journey: () => c.JourneyEditor.open(ref.id),
          regiment: () => c.RegimentEditor.open("#" + elementId),
          addedLabel: () => c.LabelsEditor.open("added", ref.id),
          state: () => c.StatesEditor.open(),
          province: () => c.ProvincesEditor.open(),
          culture: () => c.CulturesEditor.open(),
          religion: () => c.ReligionsEditor.open(),
          biome: () => c.BiomesEditor.open(),
          zone: () => c.ZonesEditor.open(),
        };
        const opening = specific[ref.type]?.() ?? window.__fmgWebCommands.openEntity(ref);
        if (!opening)
          return { entity: ref, action: "locate", visible: window.__fmgWebCommands.revealEntity(ref) };
        await opening;
        return {
          entity: ref,
          action: "open",
          dialogs: [...document.querySelectorAll(".dialog-window:not([hidden]) .dialog-title")].map(
            (el) => el.textContent,
          ),
        };
      },
      { name, ref: params },
    );
  if (name === "assistant.configure")
    return page.evaluate(
      ({ provider, model, localUrl, key }) =>
        window.__fmgWebCommands.configureAssistant(provider, model, key, localUrl),
      { ...params, key: process.env.FMG_MODEL_KEY ?? "" },
    );
  if (name === "assistant.ask")
    return page.evaluate((question) => window.__fmgWebCommands.ask(question), params.question);
  if (name === "assistant.official") {
    const site = "https://azgaar.github.io/Fantasy-Map-Generator/";
    const context = page.context();
    let official = context.pages().find((tab) => tab.url().startsWith(site));
    if (!official) {
      official = await context.newPage();
      await official.goto(site, { waitUntil: "domcontentloaded" });
    }
    await official.waitForFunction(() => window.FMG?.mapHistory?.length > 0, null, { timeout: 120000 });
    await official.evaluate(() => FMG.Controllers.Assistant.open());
    await official.locator("#assistantTier").waitFor({ state: "visible" });
    if (params.question)
      await official.evaluate((question) => FMG.Controllers.Assistant.ask(question), params.question);
    return official.evaluate(() => ({
      url: location.origin + location.pathname,
      tier: document.getElementById("assistantTier")?.innerText,
      status: document.getElementById("assistantStatus")?.innerText,
      notice: document.getElementById("assistantNotice")?.innerText,
      items: [...document.querySelectorAll("#assistantTranscript .assistantItem")].map((el) => el.innerText),
    }));
  }
  if (name.startsWith("dropbox."))
    return page.evaluate(
      async ({ name, params }) => {
        if (!(await FMG.Services.Cloud.isConnected()) && !localStorage.getItem("auth-dropbox"))
          throw new Error("Set FMG_DROPBOX_TOKEN or connect Dropbox in this profile");
        const cloud = FMG.Services.Cloud;
        if (name === "dropbox.list") return cloud.list();
        if (name === "dropbox.link") return cloud.getLink(params.path);
        if (name === "dropbox.save") {
          if (!params.file || FMG.options.app.mode || FMG.options.map.viewOnly)
            throw new Error("Saving requires an editable map, completed edits and a destination file");
          return cloud.save(params.file, await FMG.Services.Save.prepareMapData(Boolean(params.viewOnly)));
        }
        const before = FMG.mapHistory.at(-1)?.registeredAt;
        await FMG.Services.Load.uploadMap(await cloud.load(params.path));
        if (FMG.mapHistory.at(-1)?.registeredAt === before)
          throw new Error("Dropbox map did not finish loading");
        return { name: FMG.options.map.lore.name, mapId: FMG.mapHistory.at(-1).created };
      },
      { name, params },
    );
  throw new Error("Unknown tool: " + name);
}

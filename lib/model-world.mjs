export const worldOperations = [
  ["graph.wrap", "Drag the native Wrap Tool brush along map coordinates. Return the vertex changes accepted by the mesh.", {
    points: "[x,y][]", radius: "number"
  }],
  ["relief.catalog", "Read relief types, variants, available icon sets and the current ordered placement rules.", {}],
  ["relief.place", "Place a relief symbol centred at map coordinates, using its native type and variant or an icon-library ID.", {
    x: "number", y: "number", size: "number", type: "string?", variant: "number?", set: "string?", icon: "string?"
  }],
  ["relief.remove", "Remove relief symbols by their current indexes.", { ids: "number[]" }],
  ["relief.rules", "Replace the ordered native placement rules. Optionally regenerate the cells covered by them.", {
    rules: "ReliefRule[]", regenerate: "boolean?"
  }],
  ["relief.regenerate", "Regenerate relief symbols over packed cells with the map's current native rules.", { cells: "number[]?" }],
  ["goods.paint", "Place a good on packed cells or clear deposits with good 0. Existing deposits follow the web editor's removal and placement steps.", {
    good: "number", cells: "number[]"
  }],
  ["battle.regiments", "List a state's game regiments from a selected burg, ordered by distance to it.", { burg: "number" }],
  ["battle.open", "Open the game simulator through the regiment editor with two regiment keys (e.g. regiment:1-0). Use a session or batch.", {
    attacker: "string", defender: "string"
  }],
  ["battle.status", "Read the current simulator clock, playback state and displayed result.", {}],
  ["battle.step", "Advance or rewind the active game simulation by a chosen number of native steps.", { steps: "number?" }],
  ["battle.play", "Play or pause the current game simulation.", { playing: "boolean" }],
  ["battle.close", "Finish the game simulation and apply its result to the map or discard it.", { apply: "boolean" }],
  ["battle.replay", "Open a saved chronicle battle's replay.", { event: "number" }]
];

export function editWorld(page, name, params) {
  if (name.startsWith("battle.")) return gameBattle(page, name, params);
  return page.evaluate(async ({ name, p }) => {
    const { Relief, Layers, pack, options } = FMG;
    if (name === "graph.wrap") {
      if (!Array.isArray(p.points) || p.points.length < 2 || !p.points.every(point => Array.isArray(point) && point.length === 2 && point.every(Number.isFinite))
        || !Number.isFinite(p.radius) || p.radius < 1 || p.radius > 100) throw new Error("Wrap needs two or more points and a radius between 1 and 100 map units");
      const moved = window.FMGModel.wrap(p.points, p.radius);
      Layers.drawAll();
      return moved;
    }
    if (name === "goods.paint") {
      if (!Array.isArray(p.cells) || p.cells.some(id => !Number.isInteger(id) || !pack.cells.p[id])) throw new Error("Unknown packed cell");
      if (p.good !== 0 && !FMG.Goods.get(p.good)) throw new Error("Unknown good: " + p.good);
      await FMG.Controllers.GoodsEditor.open();
      const toggle = document.getElementById("goodsAssign");
      toggle.click();
      try {
        const row = document.querySelector("#goodsBody .states" + (p.good ? '[data-id="' + p.good + '"]' : ""));
        if (!row) throw new Error("No good to select in Goods Editor");
        row.click();
        const layer = document.getElementById("viewbox");
        const changed = [];
        for (const id of p.cells) {
          if (pack.cells.good[id] === p.good) continue;
          const at = new DOMPoint(...pack.cells.p[id]).matrixTransform(layer.getScreenCTM());
          const click = () => layer.dispatchEvent(new MouseEvent("click", { clientX: at.x, clientY: at.y, bubbles: true, view: window }));
          if (pack.cells.good[id]) click();
          if (p.good) click();
          if (pack.cells.good[id] !== p.good) throw new Error("The editor did not update the deposit on cell " + id);
          changed.push(id);
        }
        return { good: p.good, cells: changed };
      } finally {
        toggle.click();
        FMG.Dialog.close("goodsEditor");
      }
    }
    if (name === "relief.catalog") return { types: Relief.types, sets: Relief.sets, rules: options.map.relief.rules };
    if (name === "relief.place") {
      if (![p.x, p.y, p.size].every(Number.isFinite) || p.size <= 0) throw new Error("Set x, y and a positive relief size");
      if (Boolean(p.type) === Boolean(p.icon)) throw new Error("Select a relief type or an icon-library ID");
      if (p.type && (!Relief.isType(p.type) || (p.variant !== undefined && !(Number.isInteger(p.variant) && p.variant >= 1 && p.variant <= Relief.variantsOf(p.type)))
        || (p.set !== undefined && !Relief.sets.includes(p.set)))) throw new Error("Unknown relief type, set or variant");
      const ref = p.type ? Relief.ref(p.type, p.variant, p.set) : { icon: p.icon };
      const icon = { ...ref, x: p.x - p.size / 2, y: p.y - p.size / 2, s: p.size };
      Relief.insert(icon);
      Layers.show("relief");
      await Layers.loadIcons();
      Layers.draw("relief");
      return { id: pack.relief.indexOf(icon), ...icon };
    }
    if (name === "relief.remove") {
      if (!Array.isArray(p.ids) || p.ids.some(id => !Number.isInteger(id) || !pack.relief[id])) throw new Error("Unknown relief icon index");
      const removed = new Set(p.ids);
      pack.relief = pack.relief.filter((_, i) => !removed.has(i));
      Layers.draw("relief");
      return { removed: [...removed] };
    }
    if (name === "relief.rules") {
      window.FMGSettings.validate({ map: { relief: { rules: p.rules } } });
      FMG.Options.set(o => { o.map.relief.rules = p.rules; });
      if (p.regenerate) Relief.regenerate(cell => Boolean(Relief.claim(cell)));
    } else if (p.cells === undefined) Relief.generate();
    else {
      if (!Array.isArray(p.cells) || p.cells.some(id => !Number.isInteger(id) || !pack.cells.p[id])) throw new Error("Unknown packed cell");
      const cells = new Set(p.cells);
      Relief.regenerate(cell => cells.has(cell));
    }
    await Layers.loadIcons();
    Layers.draw("relief");
    return { icons: pack.relief.length, rules: options.map.relief.rules.length };
  }, { name, p: params });
}

async function gameBattle(page, name, p) {
  if (name === "battle.regiments") {
    return page.evaluate(burgId => {
      const burg = FMG.pack.burgs[burgId];
      if (!burg?.i || burg.removed) throw new Error("Unknown burg: " + burgId);
      return (FMG.pack.states[burg.state]?.military ?? []).map(r => ({
        key: `regiment:${r.state}-${r.i}`, name: r.name, position: [r.x, r.y], base: r.cell,
        distance: Math.hypot(r.x - burg.x, r.y - burg.y)
      })).sort((a, b) => a.distance - b.distance);
    }, p.burg);
  }
  if (name === "battle.open") {
    await page.evaluate(async ({ attacker, defender }) => {
      if (FMG.options.app.mode) throw new Error("Finish the active editor before opening a battle");
      FMG.Layers.show("military");
      const elements = [attacker, defender].map(key => {
        const ref = FMG.MapEntities.resolveKey(key);
        if (ref?.type !== "regiment") throw new Error("Unknown regiment key: " + key);
        const id = FMG.MapEntities.getElementId(ref);
        if (!id || !document.getElementById(id)) throw new Error("Regiment is not drawn: " + key);
        return id;
      });
      await FMG.Controllers.RegimentEditor.open("#" + elements[0]);
      document.getElementById("regimentAttack").click();
      const before = document.getElementById("tooltip").textContent;
      document.getElementById(elements[1]).dispatchEvent(new MouseEvent("click", { bubbles: true, view: window }));
      const tip = document.getElementById("tooltip").textContent;
      if (document.getElementById("regimentAttack")?.classList.contains("pressed") && tip && tip !== before) throw new Error(tip);
    }, p);
    await page.waitForFunction(() => document.getElementById("battleRun") && !document.getElementById("battleRun").disabled);
  } else if (name === "battle.replay") {
    await page.evaluate(async id => {
      const event = FMG.Events.get(id);
      if (event?.type !== "battle" || !event.replay) throw new Error("Select a chronicle event containing a battle replay");
      await FMG.Controllers.BattleScreen.watch(id);
    }, p.event);
  }
  return page.evaluate(({ name, p }) => {
    const el = id => document.getElementById(id);
    const active = Boolean(el("battleScreen"));
    if (!active) {
      if (name === "battle.status") return { active: false };
      throw new Error("Open a game battle in this session first");
    }
    if (name === "battle.step") {
      const steps = p.steps ?? 1;
      if (!Number.isSafeInteger(steps)) throw new Error("steps must be a signed integer");
      const button = el(steps < 0 ? "battleStepBack" : "battleStep");
      for (let i = 0; i < Math.abs(steps) && !button.disabled; i++) button.click();
    }
    if (name === "battle.play" && el("battleRun").classList.contains("battlePause") !== p.playing && !el("battleRun").hidden) el("battleRun").click();
    if (name === "battle.close") {
      const existing = new Set(FMG.pack.events.map(event => event.i));
      const watching = el("battleLayout").classList.contains("watching");
      if (p.apply && watching) throw new Error("Replays are read-only");
      el(p.apply ? "battleApply" : "battleCancel").click();
      return { active: false, applied: p.apply, events: FMG.pack.events.filter(event => !existing.has(event.i)).map(({ i, type, name }) => ({ i, type, name })) };
    }
    return {
      active: true, name: el("battleNameFull").value, playing: el("battleRun").classList.contains("battlePause"),
      replay: el("battleLayout").classList.contains("watching"), clock: el("battleClock").textContent,
      round: el("battleClock").dataset.tip, ended: el("battleRun").hidden,
      result: el("battleSummary").hidden ? null : el("battleSummary").textContent.trim()
    };
  }, { name, p });
}

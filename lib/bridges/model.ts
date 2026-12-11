import { polygonContains } from "d3";
import { mapHistory } from "@/model/map-history";
import { VertexBrush } from "@/controllers/graph/vertex-brush";
import type { Point } from "@/types/global";

function wrap(points: Point[], radius: number) {
  const brush = new VertexBrush(points[0], radius);
  for (const point of points.slice(1)) brush.move(point);
  return [...brush.before].flatMap(([id, before]) => {
    const after = pack.vertices.p[id];
    return after[0] === before[0] && after[1] === before[1] ? [] : [{ id, before, after }];
  });
}

async function apply(operations: { op: string; args: unknown[] }[]) {
  if (options.map.viewOnly) throw new Error("This map is view-only");
  if (options.app.mode) throw new Error(`Finish ${options.app.mode} editing before applying model operations`);
  const { Proposals } = await import("@/controllers/assistant/proposals");
  const id = mapHistory.at(-1)!.created;
  await Proposals.prepare(operations);
  const proposal = Proposals.propose("CLI", operations, 1, id);
  if (proposal === "These operations change nothing") return [];
  if (typeof proposal === "string") throw new Error(proposal);
  if (!Proposals.run("apply", proposal, id)) throw new Error("The map cannot accept this change");
  return proposal.change;
}

async function styleReference(elements?: string[]) {
  const { styleFields, styleOverview } = await import("@/controllers/assistant/style-reference");
  return elements?.length ? styleFields(elements) : styleOverview();
}

async function types(name?: string) {
  const { OPERATION_TYPES } = await import("@/services/assistant/provider/context.generated");
  const declarations = OPERATION_TYPES.split(/\n(?=(?:type|interface|const) \w+)/);
  const names = declarations.map(s => s.match(/^(?:type|interface|const) (\w+)/)?.[1]);
  if (!name) return names.filter(Boolean);
  const index = names.indexOf(name);
  if (index === -1) throw new Error("Unknown operation type: " + name);
  return declarations[index];
}

Object.defineProperty(window, "FMGModel", { value: { apply, polygonContains, styleReference, types, wrap } });

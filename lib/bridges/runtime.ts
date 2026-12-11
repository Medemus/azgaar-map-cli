import { z } from "zod";
import { heightmapTemplates } from "@/data/heightmap-templates";
import { precreatedHeightmaps } from "@/data/precreated-heightmaps";
import { Options } from "@/model/options/options-model";
import { optionsSchema, pinSchemas } from "@/model/options/options-schema";
import { deepMerge } from "@/utils/object-utils";

declare global {
  interface Window {
    fmgCliRequestedSettings?: Record<string, unknown>;
    fmgCliBoot: { ready?: boolean; error?: string };
    FMGSettings: { describe: typeof describe; validate: typeof validate };
  }
}

const pins = z.strictObject(pinSchemas);
const sections = { ...optionsSchema.shape, pins };

function describe(section?: keyof typeof sections | "templates") {
  if (section === "templates") return [...Object.keys(heightmapTemplates), ...Object.keys(precreatedHeightmaps)];
  if (section && !(section in sections)) throw new Error("Unknown option section: " + section);
  const schema = section ? sections[section] : z.strictObject(sections);
  return z.toJSONSchema(schema, { unrepresentable: "any" });
}

function validate(settings: Record<string, unknown>) {
  const { pins: requestedPins = {}, ...preferences } = settings;
  const pinned = pins.partial().safeParse(requestedPins);
  if (!pinned.success) throw new Error("Invalid generation pins: " + z.prettifyError(pinned.error));
  const parsed = optionsSchema.safeParse(deepMerge(Options.getDefaultOptions(), preferences));
  if (!parsed.success) throw new Error("Invalid generator settings: " + z.prettifyError(parsed.error));
}

Object.defineProperty(window, "FMGSettings", { value: { describe, validate } });

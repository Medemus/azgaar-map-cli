import { t } from "@/utils/i18n";
import { NamesbaseFile } from "@/controllers/society/namesbase-file";
import { NameBases } from "@/model/society/names/name-bases";
import { Options } from "@/model/options/options-model";
import { CustomIcons } from "@/model/icons";
import { getFileName } from "@/services/io/file-name";
import { downloadFile } from "@/utils/file-utils";

const fileExports = {
  text: t,
  async loadHeightmapTools() {
    await import("@/controllers/physical/heightmap-editor");
  },

  async importNames(text: string, replace: boolean) {
    const parsed = NamesbaseFile.parse(text);
    if (!parsed.length) throw new Error("No valid namesbases in file");
    const bases = await NamesbaseFile.withoutShipped(parsed);
    if (!bases.length) return { added: [], unchanged: true };
    NameBases.replace(NamesbaseFile.merge(bases, replace));
    Options.save();
    await NameBases.loadUsed();
    return { added: bases.map(base => base.name), replace };
  },

  async exportIcons() {
    const { IconsArchive } = await import("@/services/io/icons-archive");
    downloadFile(await IconsArchive.pack(), getFileName("Custom icons") + ".zip", "application/zip");
  },

  async importIcons(file: File, replace: boolean) {
    const { IconsArchive } = await import("@/services/io/icons-archive");
    const { added, unchanged, conflicts, invalid } = await IconsArchive.unpack(file);
    if (replace) IconsArchive.replace(conflicts);
    return { added, unchanged, invalid, conflicts: conflicts.map(icon => icon.id), replaced: replace ? conflicts.length : 0 };
  },

  async importIcon(file: File, existing?: string) {
    const { IconPictures } = await import("@/controllers/icon-picker/pictures");
    if (existing && !CustomIcons.get(existing)) throw new Error("Unknown custom icon: " + existing);
    const id = existing ?? CustomIcons.newId();
    const picture = await IconPictures.fromFile(file, id);
    if (existing) CustomIcons.update(id, picture);
    else CustomIcons.add({ ...picture, id });
    return { id };
  },

  async stateTable(id: number, table: "imports" | "exports" | "made" | "partners" | "prosperity") {
    const { StateEconomyTables } = await import("@/controllers/economy/entities/state-economy-tables");
    if (!pack.states[id] || pack.states[id].removed) throw new Error("Unknown state: " + id);
    if (table === "partners") return StateEconomyTables.openPartners(id);
    if (table === "prosperity") return StateEconomyTables.openProsperity(id);
    return StateEconomyTables.openGoods(id, table);
  },

  async openEmblem(kind: "state" | "burg" | "province", id: number) {
    const { EmblemRenderer } = await import("@/renderers/emblems/renderer");
    const { EmblemsEditor } = await import("@/controllers/political/emblems/emblems-editor");
    const entity = ({ state: pack.states, burg: pack.burgs, province: pack.provinces })[kind]?.[id];
    if (!entity?.coa || entity.removed) throw new Error("No emblem on " + kind + " " + id);
    const key = kind + "COA" + id;
    await EmblemRenderer.trigger(key, entity.coa);
    EmblemsEditor.open(kind, key, entity);
  }
};

Object.assign(window, { __fmgFormats: fileExports });

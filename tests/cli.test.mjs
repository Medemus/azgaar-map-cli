import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../bin/fmg.mjs", import.meta.url));
function run(args, stdin) {
  const processResult = spawnSync(process.execPath, [cli, ...args], {
    encoding: "utf8",
    input: stdin,
    timeout: 160000,
    maxBuffer: 8 * 1024 * 1024,
  });
  assert.equal(processResult.status, 0, processResult.error?.message || processResult.stderr);
  return processResult.stdout
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
}

test("an agent can edit, export, regenerate in-session and reopen the saved world", async () => {
  const dir = await mkdtemp(join(tmpdir(), "fmg-cli-test-"));
  try {
    const initial = join(dir, "initial.map"),
      saved = join(dir, "edited.map"),
      vector = join(dir, "preview.svg");
    const [generated] = run([
      "generate",
      "--seed",
      "20261211",
      "--template",
      "archipelago",
      "--width",
      "960",
      "--height",
      "600",
      "--settings",
      '{"pins":{"points":2,"statesNumber":6}}',
      "--out",
      initial,
    ]);
    const [burgs] = run(["query", initial, "burgs", "--limit", "1", "--fields", "id,name"]);
    const { id } = burgs[0];
    const ops = [
      ["Burgs.rename", { burgId: id, name: "潮门" }],
      ["layers.show", { ids: ["grid"] }],
      ["editor.BurgEditor.open", { id }],
      ["ui.inspect", { limit: 4 }],
      ["save", { out: saved }],
      ["web.exportSvg", { out: vector }],
      ["web.newMap", {}],
      ["map.info", {}],
    ]
      .map(([op, params], id) => JSON.stringify({ id, op, params }))
      .join("\n");
    const [ready, ...responses] = run(["session", initial], ops + "\n");
    assert.equal(ready.map.mapId, generated.mapId);
    for (const item of responses) assert.ok(!item.error, JSON.stringify(item));
    assert.equal(responses.length, 8);
    assert.ok(responses[3].result.controls.length > 0);
    assert.match(await readFile(vector, "utf8"), /<svg[\s>]/);
    assert.notEqual(responses.at(-1).result.mapId, generated.mapId);
    const [rows] = run(["query", saved, "burgs", "--id", String(id), "--fields", "id,name"]);
    assert.deepEqual(rows, [{ id, name: "潮门" }]);
    const [summary] = run(["query", saved, "summary"]);
    assert.ok(summary.layers.active.includes("grid"));
    assert.equal(summary.seed, generated.seed);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

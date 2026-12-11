# Azgaar Map CLI

[简体中文](README.md) | **English**

This project is based on Azgaar's open-source **Fantasy-Map-Generator**. It provides a command-line interface to the original generator. [Original GitHub repository](https://github.com/Azgaar/Fantasy-Map-Generator)

Use `fmg` to generate, query, edit, and export fantasy maps. The CLI runs Azgaar v1.161.0 locally in headless Chromium and reads and writes the web app's native `.map` files. An agent can edit a map in batches, then hand it back to you for further editing in the browser. [Open the web app](https://azgaar.github.io/Fantasy-Map-Generator/)

## Installation

Clone or download this repository and open a terminal in its root directory. Use **Node.js 24 or later** with **npm** and **Git** for the initial setup, which builds the upstream generator. The CLI itself supports Node.js 22.12 or later. Running map commands also requires Chrome or Chromium.

```sh
npm ci
npm run setup
```

The first setup requires an internet connection. It downloads and verifies the pinned version of Azgaar's source, installs its dependencies, builds the web app, and caches the default fonts. The CLI detects Chrome or Chromium in standard installation locations. To install Chromium, run `npx playwright-core install chromium` from the repository root.

## Generate your first map

Run these commands from the repository root to generate an archipelago, list its first five towns (called *burgs* in Azgaar), and export a preview.

```sh
node bin/fmg.mjs generate --seed 42 --template archipelago --width 960 --height 600 --out islands.map
node bin/fmg.mjs query islands.map burgs --fields id,name,state --limit 5
node bin/fmg.mjs export islands.map --format png --out islands.png
```

The commands create two files in the current directory. Open or share `islands.png` to show the map. To continue editing, select **Load → machine** in the web app and open `islands.map`. You can also take a map downloaded with **Save → machine** in the web app and pass it to the CLI.

The remaining examples use `fmg`. Run `npm link` once from the repository root to make that command available in other directories. You can also run the examples from the root using `node bin/fmg.mjs` in place of `fmg`. Input and output paths are relative to the current working directory. Create any output subdirectory first. Add `--force` to replace an existing output file.

## Query and edit a map

Look up town 7 on the example map, rename it to `Tidemark`, and save a new map. The final command reads the name back from the saved file. For a different map, query its `burgs` collection first to find a town ID.

```sh
fmg query islands.map burgs --id 7 --fields id,name
fmg run islands.map Burgs.rename --burg-id 7 --name Tidemark --out tidemark.map
fmg query tidemark.map burgs --id 7 --fields id,name
```

The last command prints `[{"id":7,"name":"Tidemark"}]`. A single `run` closes the map when it exits. Use `--out` to keep your edits.

| What you need | Command |
| --- | --- |
| Map dimensions, seed, and town count | `fmg query islands.map summary` |
| Collections you can query | `fmg query islands.map collections` |
| Entities, map cell ID, and base grid cell ID at a point | `fmg query islands.map at --x 380 --y 220` |
| Operations that work with rivers | `fmg commands --search river` |
| Parameter names, types, and order for an operation | `fmg describe Burgs.rename` |
| Generation settings you can pin | `fmg run islands.map settings.describe --section pins` |

`generate --settings` accepts a JSON file path or an inline JSON object. For example, save `{"pins":{"points":2,"statesNumber":6}}` as `settings.json` and add `--settings settings.json` when generating the map. Heightmap brushes use the base grid. Territories and social entities use the generated map cells. The coordinate query returns both cell IDs.

## Export and import

`export` uses the web app's native exporters. The first two commands below export rivers as GeoJSON and towns as CSV. To rename towns in bulk, edit the names in the `Burg` column of `burgs.csv` and keep the town IDs. Save the CSV, preview the changes with the first `import` command, then apply them to a new `.map` file with the second.

```sh
fmg export islands.map --format geojson --layer rivers --out rivers.geojson
fmg export islands.map --format csv --table burgs --out burgs.csv
fmg import islands.map --format csv --table burgs --file burgs.csv --preview
fmg import islands.map --format csv --table burgs --file burgs.csv --out revised.map
fmg export revised.map --format json --variant Minimal --out world.json
```

Use `fmg commands --group export` and `fmg commands --group import` to list the formats available in each direction. Use `fmg describe export.csv` and `fmg describe import.csv` to see which tables support each operation. Other exports include SVG, JPEG, tiled PNGs, heightmaps, emblems, charts, 3D JPEG and OBJ files, and battle replays.

## Using the CLI from an agent

Run `fmg --help` for the command syntax. Agents can call `commands` and `describe` before loading a map. Operation names are case-sensitive. One-shot map commands and discovery commands write one JSON value to stdout. On failure, they write a JSON object with an `error` field to stderr and exit with a nonzero status. File output goes to the path given by `--out`.

### Run a batch with apply

Save this array as `edits.json`. The batch renames town 7 and shows the grid on the same map.

```json
[
  {"op": "Burgs.rename", "params": {"burgId": 7, "name": "Tidemark"}},
  {"op": "layers.show", "params": {"ids": ["grid"]}}
]
```

```sh
fmg apply islands.map --ops edits.json --out edited.map
```

To send the same JSON array on stdin, use `--ops -`. The CLI saves the final map once all steps succeed. If a step fails, the error includes its number and operation name. Files explicitly exported by earlier steps remain on disk.

### Choose each step interactively with session

Start `fmg session islands.map` and wait for the JSON line containing `"event":"ready"`. Send one request per line. Each reply includes the corresponding request `id`.

```jsonl
{"id":1,"op":"query","params":{"collection":"burgs","id":7,"fields":["id","name"]}}
{"id":2,"op":"entity.open","params":{"type":"burg","id":7}}
{"id":3,"op":"ui.inspect","params":{"dialog":"burgEditor","limit":12}}
{"id":4,"op":"ui.key","params":{"key":"Escape"}}
{"id":5,"op":"Burgs.rename","params":{"burgId":7,"name":"Tidemark"}}
{"id":6,"op":"save","params":{"out":"session.map"}}
{"id":7,"op":"session.close"}
```

A successful request returns a `result` field. A failed request returns an `error` field, and the session can accept another request. The map and any open editors stay available between requests. Once `save` succeeds, another CLI process can open `session.map`.

`web.*` operations correspond to entries in the web app's command palette. `editor.*` operations call the native editors. Use `ui.inspect` to discover controls, options, and `ref` values, then use `ui.set`, `ui.click`, `ui.read`, `ui.upload`, `ui.download`, or `ui.drag` to interact with them. Use `map.point` and `map.path` for clicks and drags on the map. If an editor requires confirmation, confirm the edit in the session before saving.

Some native methods take an SVG element, file, event, or callback. Pass these as `{"$element":"element-id"}`, `{"$file":"/path/input.map"}`, `{"$event":{"type":"contextmenu","target":"element-id"}}`, or `{"$on":"picked"}`, respectively. Use `map.elements` to find elements. To pass an existing control reference, use `{"$element":{"ref":"c1"}}`. Read callback arguments with `ui.events`.

## Runtime and external services

| Setting | Purpose |
| --- | --- |
| `FMG_CHROMIUM` | Absolute path to the Chrome or Chromium executable. |
| `FMG_RUNTIME_DIR` | Root of the runtime cache. Defaults to `.runtime` in the repository. To override it, use the same absolute path during setup and subsequent runs. |
| `--profile <directory>` | Keep browser quick saves, preferences, and sign-in state across processes. |
| `--headed` | Show the browser window. For interactive sign-in, run `fmg session islands.map --headed --profile ./fmg-profile`. |

Dropbox uses `FMG_DROPBOX_TOKEN` or an authorized profile. Saving to Dropbox overwrites a cloud file with the same name. Use `dropbox.link` to create a shareable link. For the model assistant, use `assistant.configure` to connect a service and `FMG_MODEL_KEY` to supply its API key. Use `assistant.official` to open the upstream assistant.

## Verification and licenses

After setup, run `npm test` to exercise map generation, town editing, SVG export, regeneration within a session, and reopening a saved map in Chromium. The project documentation includes examples of exchanging maps with the web app, notes on feature coverage, and the CLI design. [Feature coverage and verification (Chinese)](docs/功能覆盖.md) · [CLI design (Chinese)](docs/CLI设计方案.md)

The CLI code is available under the MIT License. [CLI license](LICENSE)

Max Haniyeu (Azgaar) and contributors developed Azgaar Fantasy Map Generator. The upstream source and the operation catalogs derived from it retain Azgaar's original license. Fonts, browsers, and other third-party dependencies are subject to their respective licenses. [Azgaar license](licenses/Azgaar.txt) · [Upstream v1.161.0 release](https://github.com/Azgaar/Fantasy-Map-Generator/releases/tag/v1.161.0)

# Azgaar 地图 CLI

**简体中文** | [English](README.en.md)

本仓库基于 Azgaar 的开源项目 **Fantasy-Map-Generator** 开发，为原版地图生成器提供命令行接口。[原项目 GitHub 仓库](https://github.com/Azgaar/Fantasy-Map-Generator)

用 `fmg` 在命令行生成、查询、编辑和导出奇幻地图。CLI 在本地后台 Chromium 中运行 Azgaar v1.161.0，读写网页版的原生 `.map` 工程。你可以让 agent 批量修改一张地图，再回到网页版继续绘制。[Azgaar 网页版](https://azgaar.github.io/Fantasy-Map-Generator/)

## 安装

克隆或下载本仓库后，在仓库根目录打开终端。CLI 本身支持 Node.js 22.12 或更新版本。首次安装会构建 Azgaar，其构建环境要求 **Node.js 24 或更新版本**（含 npm）和 **Git**。地图命令还需要 Chrome 或 Chromium。

```sh
npm ci
npm run setup
```

首次 `setup` 需要联网。它会下载并校验固定版本的 Azgaar 源码，安装上游依赖，构建网页运行时并缓存默认字体。已有 Chrome 或 Chromium 的常规安装可以自动识别。如果机器上还没有浏览器，可在仓库目录运行 `npx playwright-core install chromium`。

## 生成第一张地图

在仓库根目录依次运行这三条命令，生成一张群岛地图，列出前五个城镇，再导出预览图。

```sh
node bin/fmg.mjs generate --seed 42 --template archipelago --width 960 --height 600 --out islands.map
node bin/fmg.mjs query islands.map burgs --fields id,name,state --limit 5
node bin/fmg.mjs export islands.map --format png --out islands.png
```

当前目录会出现两个文件。`islands.png` 可以直接查看或分享，`islands.map` 保留可编辑的世界数据。在网页版选择 **Load → machine** 并打开 `islands.map`，即可接着编辑。反过来，在网页版选择 **Save → machine** 下载的工程，也可以直接作为 CLI 的输入。

下文使用短命令 `fmg`。在仓库根目录执行一次 `npm link`，即可在其他工作目录中调用它。也可以继续在仓库根目录用 `node bin/fmg.mjs` 替代 `fmg`。输入和输出路径均相对于运行命令时的工作目录。输出到子目录时，先创建该目录。替换已有输出文件时加 `--force`。

## 查询与编辑

以这张群岛地图为例，先查城镇 7，再把它改名为“潮门”并另存。最后一条命令从新存档读回改名结果。使用其他地图时，先用 `query … burgs` 选择该地图上的城镇 ID。

```sh
fmg query islands.map burgs --id 7 --fields id,name
fmg run islands.map Burgs.rename --burg-id 7 --name 潮门 --out tidemark.map
fmg query tidemark.map burgs --id 7 --fields id,name
```

最后一条命令输出 `[{"id":7,"name":"潮门"}]`。单次 `run` 在退出时释放地图，用 `--out` 保存需要保留的编辑。

| 想查什么 | 命令 |
| --- | --- |
| 地图尺寸、种子、城镇数等摘要 | `fmg query islands.map summary` |
| 这张地图能查询哪些数据集合 | `fmg query islands.map collections` |
| 坐标处的实体、地块 ID 和基础网格 ID | `fmg query islands.map at --x 380 --y 220` |
| 与河流有关的操作 | `fmg commands --search river` |
| 操作所需的字段、类型和顺序 | `fmg describe Burgs.rename` |
| 可锁定的生成参数 | `fmg run islands.map settings.describe --section pins` |

`generate --settings` 接受 JSON 文件路径或内联对象。例如，将 `{"pins":{"points":2,"statesNumber":6}}` 保存为 `settings.json`，生成时加上 `--settings settings.json` 即可使用这组参数。高程笔刷使用基础网格，疆域和社会实体使用生成后的地块，两种 ID 都可通过坐标查询取得。

## 导出和导入

`export` 使用网页原生导出器。以下示例导出河流 GeoJSON 和城镇 CSV。要用表格批量改名，在 `burgs.csv` 中保留城镇 ID，修改 `Burg` 列的名称。保存 CSV 后运行两条 `import` 命令，先预览变更，再写入新的 `.map`。

```sh
fmg export islands.map --format geojson --layer rivers --out rivers.geojson
fmg export islands.map --format csv --table burgs --out burgs.csv
fmg import islands.map --format csv --table burgs --file burgs.csv --preview
fmg import islands.map --format csv --table burgs --file burgs.csv --out revised.map
fmg export revised.map --format json --variant Minimal --out world.json
```

用 `fmg commands --group export` 和 `fmg commands --group import` 列出各方向支持的格式。用 `fmg describe export.csv`、`fmg describe import.csv` 查询支持的表。导出还包括 SVG、JPEG、分块 PNG、高程图、纹章、图表、三维 JPEG / OBJ 和战斗回放。

## Agent 调用

用 `fmg --help` 查看命令行语法。`commands` 和 `describe` 可以在载入地图前调用。操作名区分大小写。单次地图命令和命令发现接口向 stdout 写一个 JSON 值，出错时向 stderr 写入含 `error` 的 JSON，并以非零状态退出。文件内容写入 `--out` 指定的路径。

### 已经确定所有步骤时，用 apply

将下面的 JSON 数组保存为 `edits.json`。它把城镇 7 改名并显示网格，两步都作用于同一张地图。

```json
[
  {"op": "Burgs.rename", "params": {"burgId": 7, "name": "潮门"}},
  {"op": "layers.show", "params": {"ids": ["grid"]}}
]
```

```sh
fmg apply islands.map --ops edits.json --out edited.map
```

agent 也可以用 `--ops -` 从 stdin 传入同一个 JSON 数组。所有步骤成功后才保存最终工程。如果某步失败，错误信息包含步骤序号和操作名。该步之前已经显式导出的文件会保留。

### 需要根据结果决定下一步时，用 session

启动 `fmg session islands.map`。收到带有 `"event":"ready"` 的一行 JSON 后，逐行输入下面的请求。每条回复都会带回请求的 `id`。

```jsonl
{"id":1,"op":"query","params":{"collection":"burgs","id":7,"fields":["id","name"]}}
{"id":2,"op":"entity.open","params":{"type":"burg","id":7}}
{"id":3,"op":"ui.inspect","params":{"dialog":"burgEditor","limit":12}}
{"id":4,"op":"ui.key","params":{"key":"Escape"}}
{"id":5,"op":"Burgs.rename","params":{"burgId":7,"name":"潮门"}}
{"id":6,"op":"save","params":{"out":"session.map"}}
{"id":7,"op":"session.close"}
```

成功回复含 `result`，单条请求失败时回复含 `error`，会话仍可接收下一条请求。地图和已打开的编辑器在会话内持续有效。发出 `save` 后，新的 CLI 进程即可读取 `session.map`。

`web.*` 对应网页命令面板，`editor.*` 调用原生编辑器。`ui.inspect` 返回控件、选项和 `ref`，后续可用 `ui.set`、`ui.click`、`ui.read`、`ui.upload`、`ui.download` 或 `ui.drag` 操作。地图点选和拖动使用 `map.point`、`map.path`。有确认按钮的编辑器，应在会话内确认后保存。

原生方法需要 SVG 节点、文件、事件或回调时，可分别传入 `{"$element":"元素ID"}`、`{"$file":"/path/input.map"}`、`{"$event":{"type":"contextmenu","target":"元素ID"}}`、`{"$on":"picked"}`。用 `map.elements` 查询元素，已有控件引用也可以写成 `{"$element":{"ref":"c1"}}`。用 `ui.events` 读取回调参数。

## 运行环境与外部服务

| 配置 | 用途 |
| --- | --- |
| `FMG_CHROMIUM` | 指定 Chrome 或 Chromium 可执行文件的绝对路径 |
| `FMG_RUNTIME_DIR` | 指定运行时缓存根目录，默认为仓库下的 `.runtime`。自定义时，在安装与后续运行中使用同一绝对路径 |
| `--profile <目录>` | 跨进程保留网页快速存档、偏好和登录状态 |
| `--headed` | 显示浏览器窗口，例如使用 `fmg session islands.map --headed --profile ./fmg-profile` 进行交互登录 |

Dropbox 使用 `FMG_DROPBOX_TOKEN` 或已授权的 profile。同名云文件会被覆盖，`dropbox.link` 可以创建分享链接。模型助手可用 `assistant.configure` 连接服务，通过 `FMG_MODEL_KEY` 提供密钥。`assistant.official` 打开官网助手。

## 验证与许可证

安装完成后，运行 `npm test` 可用真实 Chromium 检查地图生成、城镇编辑、SVG 导出、会话内重新生成和存档重开。项目文档记录了网页与 CLI 双向读写的样本、功能验证范围和实现结构。[功能覆盖与验证记录](docs/功能覆盖.md) · [CLI 设计方案](docs/CLI设计方案.md)

本项目的 CLI 代码采用 MIT 许可证。[CLI 许可证](LICENSE)

Azgaar Fantasy Map Generator 由 Max Haniyeu（Azgaar）及其贡献者开发。上游源码与派生的操作目录沿用 Azgaar 原始许可证。字体、浏览器和其他第三方依赖适用各自的许可证。[Azgaar 许可证](licenses/Azgaar.txt) · [上游 v1.161.0](https://github.com/Azgaar/Fantasy-Map-Generator/releases/tag/v1.161.0)

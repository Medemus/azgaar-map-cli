# Azgaar 地图 CLI 设计方案

以 Azgaar Fantasy Map Generator v1.161.0（提交 `3b2435b`）为首个兼容基线。用户在网页上能完成的制图操作，agent 也应能通过命令完成。双方以原生 `.map` 交接地图，包括实体 ID、地理数据、图层和样式。[上游版本](https://github.com/Azgaar/Fantasy-Map-Generator/releases/tag/v1.161.0) · [官方存档实现](https://github.com/Azgaar/Fantasy-Map-Generator/blob/v1.161.0/src/services/io/save.ts)

## 操作范围

| 领域 | agent 应能完成的工作 |
| --- | --- |
| 地图生成与设置 | 读取生成选项及可选值，设置种子、尺寸、密度、地形模板、气候、社会参数和锁定项，整图生成或按类别重新生成 |
| 地形与空间编辑 | 导入高度图，执行地形模板步骤，沿路径使用笔刷，编辑海岸线、河湖、冰层、地貌符号和生物群系，裁取子地图，变换或环绕地图 |
| 国家与社会 | 创建和编辑国家、省份、城镇、文化、宗教、区域，绘制疆界，处理首都、人口、命名库、纹章、外交、军事单位及游戏内战斗模拟 |
| 经济与交通 | 操作商品、产地、市场、生产链、贸易、预算和运输方式，绘制、拆分、合并道路，查询价格、交易和各类统计 |
| 世界记录与标注 | 操作时代、编年史、事件、旅程、标记、标签及笔记，按名称、ID、位置或范围检索对象 |
| 图层与渲染 | 调整图层显隐、顺序、预设、图层和分组样式，设置二维视角、三维地形与球体，控制镜头、光照并导出结果 |
| 地图工具 | 使用距离和面积测量、地形剖面、温度曲线、小地图和图表，读取结果或取得网页所支持的图像、文件 |
| 工程与外部服务 | 本地和 URL 读图、快速保存及恢复、只读副本、网页支持的旧档迁移，接入 Dropbox 和内置助手。涉及账号、模型或托管服务的操作沿用相应的授权和服务条件 |

以上按用户任务归类。逐项开发时从固定版本的控制器、页签、菜单、上下文操作、图层和各编辑器的文件入口建立清单。该版本有 94 个注册控制器，一个控制器通常对应多个操作。清单的每一项记录网页入口、动作、CLI 调用、输入输出和验收状态。同一动作的快捷键与菜单可对应同一条命令。[控制器注册表](https://github.com/Azgaar/Fantasy-Map-Generator/blob/v1.161.0/src/controllers/index.ts) · [网页操作手册](https://github.com/Azgaar/Fantasy-Map-Generator/wiki/User-Interface)

## agent 接口

下列命令为设计示例。单项操作接受命令行参数，路径、选区和多步操作可以从 JSON 文件或标准输入传入。查询结果使用 JSON，导出的地图和图片直接写入目标路径。错误使用标准错误流和非零退出码。

```sh
fmg commands --json
fmg describe heightmap.brush --json
fmg generate --seed 42 --template archipelago --out islands.map
fmg query islands.map burgs --port --fields id,name,state
fmg apply islands.map --ops edits.json --out islands-edited.map
fmg export islands-edited.map --format geojson --layer rivers --out rivers.geojson
```

空间操作使用地图自身坐标。点对应城镇或标记的位置，折线对应道路、河流或笔刷轨迹，疆域涂绘可以传入具体单元格或多边形选区。查询结果带回地图尺寸、实体 ID 或相应网格的单元格 ID。地形编辑使用基础网格，疆域等实体归属使用生成后的单元格。命令说明要写明坐标单位和所属网格。

批量命令在同一张已载入的地图上顺序执行，并在结束时保存一次。比如先塑造山脉并完成高程编辑，再查询更新后的地表、设置边界、布置城镇并出图。每步返回实际变更的实体或单元格，执行失败时报告步骤与上游错误。已有输出路径的覆盖由调用者显式选择。

## 实现方式

1. 用 Node.js 命令行启动本地固定版本的上游应用，通过 Playwright 控制后台 Chromium。普通制图直接调用地图模型与官方服务。地图保存、加载和渲染沿用上游代码。运行时版本随 CLI 固定并可查询。[脚本入口](https://github.com/Azgaar/Fantasy-Map-Generator/blob/v1.161.0/src/app/fmg.ts) · [上游自动保存与重载示例](https://github.com/Azgaar/Fantasy-Map-Generator/blob/master/scripts/benchmark.mjs#L181-L205)
2. 把交互编辑器接成有参数的业务动作。以高度笔刷为例，适配器接收编辑模式、工具、半径、强度和地图坐标轨迹，进入原编辑器，执行笔触，然后按指定方式完成编辑和后续重算。调用者无需提供屏幕分辨率、CSS 选择器或鼠标脚本。[高程编辑器](https://github.com/Azgaar/Fantasy-Map-Generator/blob/v1.161.0/src/controllers/physical/heightmap-editor.ts)
3. 查询与写入使用同一版地图模型。批量导入沿用原有预览和应用语义，图层与样式沿用原有注册项。三维视图使用上游 WebGL 渲染器。需要跨次调用保留的网页存档与偏好使用 CLI 专用浏览器配置。[三维控制器](https://github.com/Azgaar/Fantasy-Map-Generator/blob/v1.161.0/src/controllers/view-3d.ts)
4. Dropbox 使用其授权流程与注册的回调地址，模型助手使用相应的官方服务或配置的模型。联机功能单独记录其运行前提和验证结果。常规地图命令直接执行，调用者本身可以是任意 agent。[官方云存储实现](https://github.com/Azgaar/Fantasy-Map-Generator/blob/v1.161.0/src/services/io/cloud.ts) · [助手说明](https://github.com/Azgaar/Fantasy-Map-Generator/blob/v1.161.0/docs/wiki/Assistant.md)

## 文件兼容

| 网页入口 | CLI 应保留的行为 |
| --- | --- |
| 完整工程 | 原生保存 `.map`。读取官方加载器支持的 `.map`、压缩 `.gz` 与旧版存档。沿用原有只读副本语义 |
| 二维和三维导出 | SVG、PNG、JPEG、分块 PNG 的 ZIP，以及三维视图的 JPEG、OBJ，保留尺寸、取景、图层和网页提供的格式选项 |
| 数据导出 | JSON 支持 Full、Minimal、PackCells、GridCells。GeoJSON 按 cells、routes、rivers、markers、zones 分层。保留各自的字段、单位和坐标约定 |
| 编辑器文件 | 按入口保留 CSV 的列名和可写字段、按现有 ID 更新的语义，以及名称库、高程模板、图片、徽章、图标、样式预设等专用文件 |

输入和输出方向分别按上游定义。例如，导出的河流 GeoJSON 使用地理坐标，绘制河道命令使用地图坐标。导入实体 CSV 按已有 ID 更新，创建实体由相应的编辑命令完成。[数据导入](https://github.com/Azgaar/Fantasy-Map-Generator/wiki/Data-import) · [二维导出器](https://github.com/Azgaar/Fantasy-Map-Generator/blob/v1.161.0/src/services/io/export.ts) · [JSON 导出器](https://github.com/Azgaar/Fantasy-Map-Generator/blob/v1.161.0/src/services/io/export-json.ts)

## 实施顺序与交付验收

1. 固定上游版本，列全动作及文件入口。先跑通生成、查询、原生保存和双向加载，确定命令发现、参数描述和错误返回。
2. 接入各领域的查询、创建、编辑、删除、重生成和概览，再逐项接入地图空间工具、图层、样式及各编辑器的专用导入导出。
3. 接入多步编辑、三维和外部服务。对照动作清单补齐剩余入口，给出实际执行结果和仍需账号或运行环境验证的项目。

验收以固定版本的实际操作为准。每项功能须通过公开 CLI 入口取得对应结果。持久化操作要重新打开文件验证。查看、统计或临时视图操作验证其数据、图像或视角。云端操作在授权环境验证。

双向编辑用同一张地图交接。CLI 生成地图并塑造地形，网页打开后移动一座城镇并保存，CLI 读回同一城镇的 ID 和新坐标，再调整疆界和图层样式，网页重新打开后核对地形、归属、名称和样式。导出对照使用同一存档和视图参数，核对 JSON/GeoJSON 字段与几何、CSV 表头与内容、图片尺寸与图层，以及切片和三维文件。保存时间和导出时间按各自生成时刻解释。

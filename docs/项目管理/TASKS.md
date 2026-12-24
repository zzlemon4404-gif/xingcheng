# TASKS.md｜拾数盘点研发接续台账
更新：2026-12-23 · 当前状态以执行者回执及实际工程核验为准

## 当前目标与资源
Windows首版达到旧Excel日常盘点水平；尽量今日交付，不承诺未经测试的工期。新增预算0元。Hermes今日剩余日额度可充分使用，关注周额度，超额付费/自动充值关闭；首批GPT-6.3-astra Medium，扣减倍率未核实。Muse复杂开发替补；WorkBuddy本地运行与回归；豆包数据整理；Cue保留约20%用于交接；大肥鱼仅现有额度针对性复测；黛辅助分析。GPT统一协调。不得并发写同一模块。

## 工作区与基线
桌面/星之城盘点系统/工程解压_shishu-inventory-v1/shishu-inventory-v1（以实际路径为准）。Cue本地快照报告07fa53b0c747e5a4bd525d038846d1426d0317d1，公开推送403，未确认远端更新。原ZIP/bundle及两份Excel保护。4Brain已回读基线ef681c4a0aa164d5bb1ca65303bff7a0b1af12e2，02及最新工程进度尚未归档。PRD v2.0为当前需求基线，其13、15节动态状态以本台账更新为准。

## 任务状态
| ID | 执行者 | 任务 | 状态 |
|---|---|---|---|
| 001 | WorkBuddy | 环境配置及六页启动 | 执行者报告通过，未独立复验 |
| 002 | 豆包 | 真实Excel分析 | 报告已提交，原始工作簿未由协调人独立复算 |
| 003 | Hermes / WorkBuddy | 04账面导入及底层 + 04页定版 | 含4项遗留已自测通过，待独立复验/用户验收 |
| 004 | WorkBuddy | 03扫码及纠错 | 03布局防错乱、语音/图片确认入库与公共分类已自测（检查点 7b530db，已并入 master 1befbc3），用户 9347 窗口已重启复核，待独立复验/用户验收 |
| 005 | 待分配 | 05差异、核对、汇总 | 待004 |
| 006 | 待分配 | 06归档、导出 | 待005 |
| 007 | 待分配 | 02同步、变动记录 | 待006 |
| 008 | 待分配 | 原UI恢复、实机回归及Windows打包 | 待核心闭环 |

## 003 当前任务
读取PRD第3、4、9、11、14节及Excel报告，复用现有Electron/SQLite/IPC。完成真实JD表头映射、预览、异常隔离、事务导入、导入历史、命名日期、商品档案、两级分类、授权修正及04原四视图12列接通。活动轮不得静默覆盖或清空扫码；不改02实际库存；保留挂单销售能力。按PRD验证短码、空值、幂等、权限、回滚、人工档案继承及跨页一致性。真实A原始统计1028行/11031件/791839.50零售/346016.78成本，不等于实物统计。服务与护管实物需分开确认。完成后按AGENTS回执停止。01/2.5D不改，不公开推送。

## 已知风险与回归重点
- WorkBuddy报告Node24.24.0/npm11.21.3、Electron45.8.2、better-sqlite3 13.2.0、ExcelJS4.4.0；生成lockfile，空库六页启动。临时解除ELECTRON_RUN_AS_NODE并关闭沙箱/GPU，正式发行须恢复安全配置；CSP、焦点、扫码右侧重叠、canonical IPC未完整接通待验证。
- Cue报告历史详情曾出现 roundData is not defined；02总量与货位分解可能不同步；导入字段适配、历史只读、默认入口接通均待实际验证。
- 历史缺陷：重开丢备注/挂单/分类、并发覆盖、归档绕过revision、结束后仍可写、幽灵轮、默认球拍墙、重复扫码、时间戳、模拟数据污染。按PRD回归，不重复全局审计。
- Excel报告内部存在部分分类/数量描述不一致，按原始数据复核；Q01–Q14参照报告第9节及PRD第14节，未确认的税务、部分盘点细则不擅自定版。

## 下一次接续
先取得003/004实际回执及Git/文件状态并完成独立复验；确认后可进入005（差异、核对、汇总）。全量测试仍有与基线相同的10项失败，另有3项为定版PRD口径变更后的旧断言失效（见下方回执），需由协调人决定是否同步更新旧测试口径；不得直接改断言掩盖行为变化。旧AGENTS v2.0备份仅供追溯，不作为当前规则。

## 003 续做回执（WorkBuddy · 2026-12-23）状态：04 页定版完成并自测通过，待独立复验/用户验收

工程：`桌面/星之城盘点系统/工程解压_shishu-inventory-v1/shishu-inventory-v1`；基线 `c1f17a9`（未提交、未推送，本地改动保留）。隔离库：`WorkBuddy/2026-12-23-17-07-14/isolated-test-data/ledger-verify`（`--user-data-dir` 隔离）；Node 24.24.0 / npm 11.21.3 / Electron 45.8.2。

先验证 Hermes 导入与持久化（真实 Excel，未导另一份真实表）：预览 1028 行全部接收；SQLite `ledger_snapshot_item` 1028 行 / 11031 件 / 零售 791839.50 / 成本 346016.78；商品 1028（标品实物 1014、非标品待确认 14）；分类 37（一级 6）；导入批次 1；关闭重启后行数与统计一致，0 控制台错误。截图 `WorkBuddy/2026-12-23-17-07-14/verify-output-hermes/`。

沿用现有代码完成 04 页：启用 Hermes 预留的 004 迁移（新增 `ledger_current_item` 本轮账面修正表）与 `permission-service.js`（scrypt 摘要、默认锁定、重启复位）；合同新增 `editLedger`/`editPermission`；`readModel({view:'ledger'})` 补齐 12 列字段、两级分类树、导入批次/异常行、字段修改留痕与权限状态；授权修改写入 `ledger_edit_log` 并联动 `round.ledgerItems` 到 03/05，原始 `ledger_snapshot_item` 不可变；`updateCategory` 支持新增/改名/关键词/确认/删除迁移；`editLedger` 同步 `manual` 标记，重复导入不覆盖人工确认。UI 仅改 `canonical-original-ui.js` 的 `renderLedger` 及 04 页专属事件，并追加 04 页 12 列定版样式到 `unify.css`；未改其他页面与 2.5D。

测试：后端 17 项全通过（含锁定拦截、授权修改、跨页联动、分类管理、重启保留），结果 `verify-output-ledger04/backend-test-result.json`；UI 19 项全通过（12 列、四视图、两级分类、授权解锁/编辑/留痕/锁定、分类管理、重启保留），0 控制台错误，结果 `verify-output-ledger04/verify-result.json` 与 9 张截图。`sqlite-migration-smoke` 版本断言随 004 迁移更新为 4 后通过；`npm test`（stock-contract）及 `readmodel-round-shape` 失败与 003 前基线相同，未扩大处理。

未完成/风险：通用（非京东）导入路径仍写 `inventory_balance import-reference`，与 PRD 不符；异常行明确跳过确认、导入记录与明细视图的批次对比、分类关键词自动匹配规则尚未逐项覆盖；共享权限写入层已接入其他命令，但未对其他页面做全面回归。软件已用隔离库打开在账面库存页供用户查看。

## 003 执行回执（Hermes · Sonnet 5.6 · 2026-12-23）状态：部分完成，未验收
工程：工程解压_shishu-inventory-v1/shishu-inventory-v1；本地 Git，检查点提交“pre-003 baseline”；未推送。软件数据备份：工程解压_shishu-inventory-v1/appdata-backup-pre003。
已完成并实测（隔离库）：京东32列账面按表头导入（软件实际入口 src/domain/index.js + src/main/ledger-jd.js）。1028行/11031件/零售791839.50/成本346016.78 与报告一致；标品1014记实物，非标品14待确认；按品名条码建档，二级分类自动建立（一级6个）；重开数据仍在；进行中再次导入被拒。真实界面导入后账面表1028行，无页面错误。京东路径不写02实际库存。
未完成：12列表头与四视图、授权修改账面/商品、分类管理界面、共享权限与密码、异常行明确跳过确认、导入记录页。异常行/重复码/重复导入继承尚未单独做用例测试。界面扫码未验证（后台扫码见测试输出）。
未接线文件（下批接或删）：src/main/permission-service.js、src/main/migrations/004-ledger-page.js。
注意：src/main/domain-adapter.js 是备用实现，会被 src/domain/index.js 覆盖，改业务要改后者。通用（非京东）导入路径仍会写 inventory_balance import-reference，与PRD不符，待处理。
回归：7个测试文件失败项与改动前基线相同（delete-archive、finish-round-retention、readmodel-round-shape、sqlite-commandbus-lifecycle、stock-contract、canonical-ui e2e、original-ui-inventory e2e）。
证据：工程解压_shishu-inventory-v1/evidence-003/（ledger.png 与两个测试脚本）。
下一步：从 04 页界面（12列、四视图）接续。

## 003 遗留项回执（WorkBuddy · 2026-12-23）状态：4 项全部解决，本地检查点 434057e

沿用现有代码，未重做已实现功能。四项：①通用（非京东）导入不再写 `inventory_balance import-reference`，账面数不再冒充已确认 actual；②异常行增加「明确跳过」确认，写 `skip_confirmed_at/skip_reason`；③导入记录视图增加批次对比；④分类关键词自动匹配（含 `auto_matched_to`、确认/关键词规则，按分类ID匹配）。004 已应用库无法追加列，故新建 `src/main/migrations/005-ledger-issue-and-category-match.js`，`database.js` 迁移链增至 5。合同/校验/权限新增 `skipLedgerIssue`；`src/domain/index.js` 删除 generic import 写实际库存逻辑，补齐批次对比与自动匹配；`src/main/ledger-jd.js` 分类按 `keywords/confirmed/auto_matched_to` 匹配；UI 仅补 04 页明细视图跳过按钮、导入记录批次对比、分类管理「自动匹配：」显示，并修 `ledger-category-update-form` 空 patch 报「请求格式不受支持」。测试：`test-04-legacy.cjs` 与 `verify-04-legacy-ui.cjs` 通过，`verify-output-04-legacy/05-category-auto-match.png` 等截图；`sqlite-migration-smoke` 版本断言随迁移更新后通过。检查点 `434057e checkpoint: 04 ledger page complete and legacy issues resolved`，未推送。

## 004 开发回执（WorkBuddy · 2026-12-23）状态：03 扫码录入页完成并自测通过，本地检查点 5d5f320

按定版 PRD 及实施总纲开发，保留原有有效功能与 UI 设计，未改第一页及 2.5D 卖场，未做全局审计。隔离库测试，未触碰正式数据。

实现：新建 `src/main/migrations/006-scan-flow.js`（`scan_flow` 表：稳定 seq、软删除、单次数量编辑），迁移链增至 6，`sqlite-migration-smoke` 断言改为 `user_version 6 / [1..6]` 并通过。合同/校验/权限/命令总线新增 `scanEntry`、`editScanEntry`、`deleteScanEntry`、`restoreScanEntry`（授权编辑命令纳入 `PROTECTED_COMMANDS`）。新建 `src/domain/scan-flow.js`：逐件扫码、稳定递增序号（最新置顶）、同码累计与当前差异、陌生码建档与待确认、删除/恢复、单次数量编辑；`editScanEntry` 复用 `editLedger` 同步 04 账面字段（品名/款号/品类/价格/账面数量），`decorateReconcileModel` 把流水汇总送 05 差异对账。补 `count_event` 同步写入（`syncCountEvent`），保证结轮归档快照与 02 实际库存口径不丢实盘。`canonical-original-ui.js` 用 `scan-ui-block.js` 替换 `renderScan()`、`submitScan` 切到 `scanEntry`，保留扫码框/焦点/键盘流与手动追加范围货位选择；新增 15 列流水表、进度条、两级分类筛选、状态筛选、双击编辑、授权删除/解析、扫完去对账与结束盘点。`unify.css` 追加「03 扫码录入 15 列定版布局」，修 `scan-hero` 高度/溢出导致的布局重叠并保留 `<details open>`。

测试证据（均在 `C:/Users/xuandai4404/WorkBuddy/2026-12-23-17-07-14/`）：`test-03-scan.cjs` 7 项全通过（逐件扫码与累计差异、05 差异对账联动、删除恢复与已删除行保护、单次数量编辑与授权修改联动 04、陌生商品有效扫码与属性保留、扫码阶段可逆切换、重启后流水保留）；`verify-03-ui.cjs` 18 项全通过、0 控制台错误、7 张截图 `verify-output-03/01-scan-empty.png` … `07-restart.png`（含 15 列表头、稳定序号 3/2/1、累计 3/2/1、差异 -5/-6/-7、最新行绿灯闪烁、焦点保持、陌生商品、删除/恢复、编辑弹窗、04 品名同步、扫完切到 05、重启保留）；`node --test` 全量 137 项中 122 通过。检查点 `5d5f320 checkpoint: 03 scan-entry page with 04/05 linkage and count_event sync`，工作区干净，未推送。

遗留问题（如实记录，未掩盖）：全量测试 13 项失败中，10 项落在 7 个基线失败文件，与 003 前基线相同，未扩大处理；另 3 项为定版 PRD 口径变更后旧断言失效，非运行时错误：①`unknown-sku-ledger-import.test.cjs`、②`original-ui-unknown-sku-ledger.e2e.test.cjs` 仍断言 `inventory_balance.state === 'import-reference'`，而 003 遗留项按 PRD 已停止写入该参考数；③`original-ui-scan-count.e2e.test.cjs` 仍要求扫码事件记录 UI 明确选择的 LOC-A，而 03 页按 PRD 扫码默认记入当前轮次、不依赖范围/货位（该用例的 null 位置场景已通过）。这三处需协调人确认后同步更新旧测试口径，未擅自改断言。另有 CSP 安全警告、autofocus 提示；临时解除 `ELECTRON_RUN_AS_NODE` 与关闭沙箱/GPU 仅为隔离环境启动所需，正式发行须恢复安全配置；未对其他页面做全面回归，未做 Windows 打包。

---

## 分类管理专项 + 03 布局/语音/图片回执（2026-12-23 20:13 补写）

- **首行**：验收 commit `7b530db`（本地检查点 `checkpoint: two-level category lifecycle/order/cross-page sync and 03 layout/voice/image tools`，**未推送**）；工程路径 `C:\Users\xuandai4404\Desktop\星之城盘点系统\工程解压_shishu-inventory-v1\shishu-inventory-v1`；环境 Windows + Electron 45.8.2 / Node 24.24.0（便携版）/ better-sqlite3 13.2.0，测试全部使用独立 `--user-data-dir` 隔离库；时间 2026-12-23 19:30–20:13；执行者 WorkBuddy（Kimi）。**04 按用户要求继续保持不关闭验收**；01 卖场工作台与 2.5D 未改。
- **LESSONS 对照声明**：已对照 `LESSONS.md` 的 **L-002、L-003（含本次补充记录）、L-004（含本次补充记录）、L-007、L-008、L-009**；开工读取 `AGENTS.md` v2.1 §5/§7/§8 与 `LESSONS.md`，证据已同步写回 `LESSONS.md` L-003/L-004/L-009 与索引表。
- **起止版本**：起点 `5d5f320` → 本地检查点 `7b530db`（含迁移 007、`src/domain/category-service.js` 新建及 8 个既有文件增量修改；未重做已有功能、未触碰原 ZIP/bundle/真实 Excel）。
- **并发合并状态（已解决并复验，2026-12-23 20:18 更新）**：20:10 并行 05 Agent 发起 `git merge cb9d51d` 产生 3 个 `UU` 冲突时，本任务未动其索引；对方随后自行完成合并生成 merge commit **`1befbc3`**（当前 master HEAD）。核对结果：`category-service.js`、迁移 007、`index.js` 分类投影、公共分类弹窗、validators 均完整保留；05 采用其新版 17 列界面（自带 `data-l1`/`data-l2` 两级按钮与 `categoryLevel1/2` 品类列，兼容 `kind:'model'` 父页推送），早先打在旧版 `electron-reconciliation.js` 上的 `data-e-cat` 筛选由新版自带两级筛选替代，不再覆盖。**合并后实测**：分类后端 20/20、分类 UI 29/29（0 报错）、03 布局/语音/图片 21/21（0 报错）、05 契约+迁移 7/7；全量 `--test-concurrency=4` **143 项 / 131 过 / 10 失败**（10 项全部为基线既有失败文件；记录 `verify-output-category\merged-1befbc3-tests.txt`；跑测时工作区另有其他执行者未提交的旧断言修复 4 文件，未并入本组提交）。

### 一、分类管理专项（04 不关闭验收）
**用户可见成果**：02/03/04 及 05 iframe 共用一套「两级分类管理」窗口（挂载于 body，页面重绘不再把窗口关掉）：
1. 一级、二级均支持 HTML5 拖拽排序 + ↑↓ 按钮兜底，写 SQLite `sort_order`（迁移 007 规范化并建立默认六类顺序：球拍、服装、鞋、羽毛球线、配件、其他），真实重启软件后保持。
2. 二级行内可直接选「移动到其它一级…」点移动，也可在编辑表单改所属一级；严格防三级、防一级变二级；移动后自动置为人工确认。
3. 新增、改名、关键词、确认状态只提交变化字段；编辑表单自动回填当前名称/关键词/真实上级（修掉旧版每次提交默认「不指定」把二级变一级的缺陷）；同级重名提示 `CONFLICT` 并显示在弹窗内部状态栏（不被遮罩挡住）。
4. 删除与合并拆成两个独立表单：删除可按层级过滤迁移目标（删一级只选一级目标或不迁移），明确显示影响商品数与子二级数；删一级子二级迁到目标一级下或一并停用，**绝不误提升为一级、绝不删商品**；合并并入商品与关键词、源分类停用并记录 `merged_into`，重导 JD 账簿不复活源分类；已改名且人工移动过的二级重导也不建旧名、不改回上级。
5. 弹窗内显示最近 30 条分类变更回溯（`category_change_log`），权限仍沿用共享解锁且重启复位锁定。
6. 跨页联动 02–05：活动态读模型统一从分类表投影 `categoryTree`/`parentId`/`categoryPath` 并同步商品 `metadata_json`、活动轮商品/账面行；02/03/04/05 全部改两级按钮与祖先链筛选（选一级能筛出挂在二级下的商品），05 iframe 品类列显示完整路径，且父页 `readAll`/切页后主动向 iframe 推送 model，iframe 内也有「管理分类」入口；06 只读冻结快照不受后续改名/删除影响。`羽毛球` 按 PRD 归入 `配件`。02 长期实际库存路径与 03 扫码流水 `categoryPath` 同步刷新（删除分类不残留失效 `categoryId`）。

**改动文件**：新增 `src/main/migrations/007-category-lifecycle.js`、`src/domain/category-service.js`；修改 `src/main/database.js`（迁移链增至 7）、`src/main/ledger-jd.js`（默认顺序锚点插入、区分首次新二级与已删来源、防新建同名 L2、羽毛球归配件）、`src/main/validators.js`（`updateCategory` action/reorder/merge/patch 与空 keywords 校验、`editScanEntry` 空备注修复）、`src/domain/index.js`（统一分类投影、inventory 长期库存也走投影、无活动轮时保留 categoryTree/权限/审计）、`canonical-original-ui.js`（公共分类组件、02/03 两级行与祖先链筛选、弹窗跨页可开）、`electron-reconciliation.js`（两级筛选与路径列、与父页互推）、`unify.css`（组件与 02/04 分类行防 52px 锁死样式）、`tests/contracts/sqlite-migration-smoke.test.cjs`（user_version 断言改 7）。

### 二、03 页布局与语音/图片补齐
1. **实机错乱根因核实**：9347 用户窗口为早期进程（内存旧 CSS `.scan-hero` 52px flex 混搭磁盘新 DOM），同时干净加载磁盘代码后 1280 宽下仍有表格横向溢出 57px、hero 高 413px 遮挡首屏流水、summary 右飘、`.cat-row` 被锁 52px 等问题。
2. **修复（不改已确认业务逻辑与整体设计）**：03 顶部工作行/进度条/次级设置行（范围货位 + 手动追加同行紧凑排列）改自适应 flex-wrap；`.scan-hero` 高度放开；15 列紧凑定宽 + 时间列改 `MM-DD HH:mm`（悬停 `title` 显示完整时间），1280 宽下 15 列完整在屏、首屏可见流水行；`.cat-row` 防 52px 锁高规则限域覆盖（未影响 01）。
3. **语音补信息（PRD §5）**：接通真实交互流程——逐字段（款号/品名/品类/零售价/进货价/备注）转写草稿、上一步/下一项/跳过/清空重说，「说完了」进入商品信息确认表单而非直接保存；确认后调用 `editScanEntry` 写入所选流水商品（备注可直接存，改资料/价格需解锁，不自动改数量、不增加扫码次数）；修复空备注 `patch.note` 导致整单 `VALIDATION` 失败。`SpeechRecognition` 不可用或识别服务报错时在界面如实说明并支持手动逐字段录入，不伪造识别成功。
4. **图片补信息（PRD §5）**：支持文件选择、桌面/微信拖入、`Ctrl+V` 粘贴；条码用本机 `BarcodeDetector`（可用时）检测并校验与目标流水条码一致（防 A 标签贴到 B 商品），字段确认后才保存、价格留空不改；文字 OCR 本机未内置时如实提示手动核对录入，保留完整手动确认入库闭环。语音/图片弹窗均可切换应用到哪一条扫码流水。

### 三、测试命令与实际结果
- 后端分类：`node test-category-service.cjs`（工作目录脚本）→ **20/20 通过**，结果 `verify-output-category\backend-result.json`。
- 真实界面分类：`node test-category-ui.cjs` → **30/30 通过，0 console/page error**，含真实 `app.close()` 重启顺序保留与权限复位；结果 `verify-output-category\ui-result.json`。
- 03 布局与工具：`node test-03-layout-tools.cjs` → **21/21 通过，0 console/page error**，结果 `verify-output-03-tools\result.json`。
- 迁移冒烟：`sqlite-migration-smoke` 更新为 7 后通过。
- 全量回归口径说明：在独立 detached worktree 检出 `5d5f320` 实测基线为 **137 项 / 122 过 / 13 失败**（记录 `verify-output-category\baseline-5d5f320-tests.txt`）。本改动在 `7b530db` 干净工作区上先跑 `contracts+domain` 得 **117 过 / 9 失败**（9 项均与基线既有失败或 PRD 口径旧断言一致，未新增）；后续全量跑在 20:10 后受并行 05 合并写入新测试文件与冲突文件影响出现进程争抢/新 05 测试失败，**不能作为干净 `7b530db` 的全量结论**，需在合并完成后重跑一次干净全量对比基线。
- **实机截图人工复核**：执行者已逐张查看 `verify-output-category\` 下 `cat-dialog-initial.png`、`cat-dialog-after-drag.png`、`cat-dialog-1280x720.png`、`cat-dialog-1426x858@1.5.png`、`02-inventory-cat-synced.png`、`03-scan-cat-synced.png`、`05-reconcile-cat-synced.png`、`06-archive-frozen.png` 及 `verify-output-03-tools\` 下各截图；看图发现并当场修复两处视觉/逻辑缺陷（05 一级筛选原先未生效只高亮不过滤、删除/合并后下拉草稿回填成空值）。证据根目录：`C:\Users\xuandai4404\WorkBuddy\2026-12-23-17-07-14\verify-output-category\` 与 `verify-output-03-tools\`。

### 四、真实门店场景推演（已按此推演开发并实测）
1. **换季调货架（移动 + 改名）**：老板把「尤尼克斯鞋」从「鞋」移到「配件」，再把「鞋」改名「运动鞋」。推演旧版会出现二级被提升/上级被重置、03 按旧名称过滤不到、02 还显示旧导入品类；实测移动与改名后 02/03/04/05 立刻显示「配件/尤尼克斯鞋」，选「配件」一级就能筛出，06 已归档轮次仍显旧名。
2. **误操作与重名保护**：新手连续点「新增」填同名「雷霆AXFORCE」，或在改名时不动上级直接保存。实测第二次提示同级重名且弹窗不关、输入内容不丢；改名只提交变化的名称字段，上级保持原一级，不会把二级变成一级。
3. **中断重启与误关窗口**：老板排好分类顺序后保存并重启软件看是否乱序；实测真实关闭并重开 Electron 后 L1 自定义顺序逐项一致，同时解锁状态按安全规则复位为锁定。弹窗里改到一半点保存，窗口保持打开、滚动位置与未提交草稿保留。
4. **删分类与合并后重导账簿**：老板把重复的「男裤」合并到另一分类后再次导入京东账簿，或删除某一级不选迁移目标。实测合并目标承接 JD 商品、源分类不复活；不选目标删除时商品一条不少只解除品类引用，子二级一并停用绝不升为一级，且审计区能查到这次操作。
5. **05 对账时临时改分类**：在 05 iframe 里发现品类不对，点「管理分类」直接在父页弹窗调整，保存后父页推送最新 model，05 不重开窗口也能显示新两级与新品类路径。

### 五、三张清单（如实声明）
**用户 9347 实机窗口重启复核（20:20 补记）**：已在正常关闭旧窗口并备份 SQLite（备份位置：`工程解压_shishu-inventory-v1\evidence-takeover-20261223-2\userdata-backup-before-cat-restart-20261223\`）后，用原 `--user-data-dir` 与 `--remote-debugging-port=9347`（外加 `--disable-gpu` 等参数避免 GPU 沙箱崩溃）启动最新合并代码，窗口停在 03 页。CDP 只读实测（不写用户业务数据）：`user_version=7`；窗口 `1426×858`、`DPR=1.5` 下 03 进度条不竖排、顶部/手动追加/流水表零重叠、15 列横向零溢出；语音/图片按钮启用且弹窗正常开关；02 两级分类行与 05 新版两级分类筛选正常；04 分类弹窗可打开（用户此 `isolated-userdata` 库为 0 分类/0 商品空库，故显示空态属正常）。实机截图与报告在 `WorkBuddy\2026-12-23-17-07-14\verify-output-live-9347\`（已人工看图）。
**未验证项**：
- 语音在线识别（Electron Web Speech API 本机服务依赖网络/系统）与图片文字 OCR 的真实识别准确率：未内置/本机未确认可用，未宣称识别成功（条码本机检测仅在可用 API 下调用，未检出时走人工核对回退）。
- 用户业务库（非当前这个空的隔离库）导入真实京东表后的长期日常使用表现：需用户在真实数据上验收（本组已在独立导入 JD Excel 的隔离库上跑通 29 项分类与 21 项 03 用例）。
- 独立 QA 复验（本回执为执行者自测与执行者看图）。
**未关闭项**：
- 04 账面库存按用户指令**保持不关闭验收**。
- 全量测试基线既有 10 项失败 + 3 项 PRD 口径变更旧断言（上轮已列明，需协调人确认旧测试口径后再改断言，未擅自篡改）。
**待用户拍板的业务问题**：本次无新增重大业务取舍。仅提示后续若合并时希望「分支重写版 05 界面」与「本次两级分类筛选」同时保留，属普通集成工作，待合并落定后自动核对补齐即可。

## 整合回执（Hermes · 2026-12-23）
master 当前 a30ac5f（本地未推送）。含：1befbc3 合并 05（解 index.js/validators.js/electron-reconciliation.js 冲突，05 取新 17 列适配器）；4a09e5b 修 updateProduct 未声明 ledgerItem（改名报 STORAGE）并还原 LF 行尾；320de10 修 totalPhysical 汇总全部计数格（无货位扫码漏算）并把 10 条基线失败清到 2 条；a30ac5f 并入 feat/005（1edb863 文案 + 005 合并说明 docs/005-reconcile-merge-notes.md），按 WorkBuddy 复测意见回退为诚实口径 upstream03Connected=false、断言恢复严格。
非 E2E 133 项 129 过 2 失败（旧 stock.js 遗留）。待办：豆包在 a30ac5f 复验 03/04 13 条缺陷（独立QA缺陷清单.md，D-001/D-002 预计未修）；06/02 未开工。4Brain 归档未写（只读 key）。

## 06 盘点记录开发回执（WorkBuddy/豆包 06 会话 · 2026-12-23）状态：分支自测通过，待独立 QA 复验与合并

- **检查点**：worktree `C:\Users\xuandai4404\WorkBuddy\shishu-06-worktree`，分支 `feat/06-records`，基线 `master a30ac5f`，提交 **`2c3557c`**（本地提交，**未推送**）。主工作区 `工程解压_shishu-inventory-v1\shishu-inventory-v1` 未改动且 `git status` 干净；原 ZIP/bundle/真实 Excel 未动；未导入真实数据、未改库结构、未改 03/04/05 业务逻辑、未改旧测试断言。
- **用户可见成果**：
  1. 06 列表 11 列（盘点名称/盘点日期/轮次/状态/扫描次数/账面件数/实盘件数/差异项/差异金额（零售）/差异成本（进货）/操作），进行中与已结束同表、最新置顶；支持搜索、状态与日期起止筛选、重置及无结果空态。
  2. 已结束详情四标签复用 04/03/05 冻结快照只读：账面库存 12 列、扫码记录 15 列、差异明细 17 列、差异汇总（汇总/分类汇总/待处理排除项）。
  3. 六表 Excel 导出走现有 `round-workbook` 通道，传 `scope:{template:'records-six'}` 输出 `使用说明/账面库存/扫码录入/差异比对/异常项/差异汇总`；不带 scope 仍保持旧工作簿契约。
  4. 授权重开（`reopenRound` 加入受保护命令）：仅无活动轮时可重开最近一次已结束盘点；生成新 roundId 的新版本（名称 `（重开）`/`（重开N）`），旧 round/归档/冻结快照原样保留；复制范围、coverage、扫码流水、计数/业务/审核/转位/备注事件；新轮为 `扫码中`，不写 `inventory_balance`，02 实际库存再次结束前不变；新版本再次结束后成为最近可重开轮，旧版不可重开。
- **关键实现决策**：新增 `src/domain/records.js`（列表、归档汇总优先取 `reconcileSnapshot`，活动轮通过 `Reconcile.decorateReconcileModel` 复用 05 口径）；`archive-snapshot.js` 为 scan 冻结 `scanFlow/scanSummary`；`report.js` 仅 `records-six` 分支生成严格六表；`contracts/validators/permission-service/index.js` 接入 `reopenRound`（同步函数，避免 CommandBus 包装为 UNAVAILABLE；先建 `inventory_round/round_scope` 再复制事件以过外键）；UI 新增列表/详情/重开弹窗与事件；CSS 调整 11 列与详情表宽度、操作列右侧固定。
- **改动文件**：`src/domain/records.js`（新）、`src/domain/index.js`、`src/domain/archive-snapshot.js`、`src/import-export/report.js`、`src/contracts/index.ts`、`src/main/validators.js`、`src/main/permission-service.js`、`canonical-original-ui.js`、`unify.css`、`index.html`、`tests/contracts/records06.test.cjs`（新）、`tests/e2e/original-ui-records06.e2e.test.cjs`（新）。
- **测试命令与结果**：
  - `node --test tests/contracts/records06.test.cjs tests/contracts/sqlite-commandbus-lifecycle.test.cjs tests/contracts/reconcile05.test.cjs tests/domain/inventory-v2.test.cjs` → **42 pass / 0 fail**（含 06 列表口径/筛选、冻结四标签、六表导出工作表名与表头、重开权限拒绝/非最近拒绝/旧版保留/02 不变/补扫累计再次结束/重启持久化、05 与 02 既有回归）。
  - `node --test tests/contracts tests/domain`（排除 e2e）→ 仅 `tests/domain/stock-contract.test.cjs` 2 项失败；已在基线 `master a30ac5f` 同命令实测同样 2 项失败，为旧 stock.js 既有遗留，非 06 引入。
  - `RECORDS06_EVIDENCE_DIR=... node --test tests/e2e/original-ui-records06.e2e.test.cjs` → **1 pass / 0 fail**，真实 Electron 隔离 `--user-data-dir`，0 console/page error；覆盖 11 列表头/行数据、搜索/状态筛选/重置、四标签只读、六表导出重读、授权重开弹窗、新旧版本同表置顶、02 实际库存不变、旧版冻结快照、1024×680 窗口、关闭重启持久化。
- **截图证据**：`C:\Users\xuandai4404\Desktop\星之城盘点系统\qa-independent\feat-06-records\evidence\`（`06-records-list-11cols.png`、`06-records-detail-ledger.png`、`06-records-detail-scan.png`、`06-records-detail-summary.png`、`06-records-reopen-dialog.png`、`06-records-list-active-plus-completed.png`、`06-records-1024x680.png`、`06-records-after-restart.png`）。
- **LESSONS 对照**：已对照 `LESSONS.md` 的 `L-005/L-011/L-012`（旧断言/共享字段/错误码与换行等）；本次新发现（06 列表误用 02 原生差异口径、详情 12 列错位、11 列表操作列在 1426 宽被裁切、表头截断）已记录为 **L-014**。
- **未验证/风险**：独立 QA 尚未复验、未合并 master、未推送；测试仅用合成 JD Excel 隔离库，未用真实 Excel；系统缩放仅实测本机默认 DPR=1.5（1426×858 CSS 视口）与 1024×680 窗口，未逐档手动切换 Windows 100%/125%/150%；1024 宽下 11 列在表格容器内横向滚动且操作列固定右侧；`stock-contract` 2 项基线失败与 06 无关。
- **停止状态**：已按用户要求完成自测 + 截图 + 本地 commit + TASKS 回执，停止在此，未继续改代码、未合并、未推送。

## 02 实际库存开发回执（WorkBuddy · 2026-12-23）状态：分支自测通过，待独立复验/合并

- **任务/执行**：02 实际库存页 13 列定版、库存总表/库存变动记录双视图、批次历史只读（与 06 共用快照）、顶部汇总、结束盘点可信实盘同步口径、手工调整授权+原因+流水、当前库存=最新有效基线+之后有效变动。执行者 WorkBuddy；一个独立 worktree 全程隔离开发。
- **工程与版本**：worktree `C:\Users\xuandai4404\WorkBuddy\2026-12-23-17-07-14\worktrees\02-inventory`，分支 `feat/02-inventory`；基线 `master a30ac5f` → 本地提交 **`835f840`**（`checkpoint: 02 inventory 13-col dual views, trusted finish sync and manual adjustment auth`，**未推送**）。主工作区 `工程解压_shishu-inventory-v1\shishu-inventory-v1` 未改动；未改 01/2.5D、未改 04/03/05 业务逻辑、未改旧测试断言、未新增 SQLite 迁移（保持 `user_version=7`）。测试数据全部为独立 `--user-data-dir` 合成隔离库，未触碰真实数据。
- **用户可见成果**：
  1. 13 列定版（固定顺序）：序号、条码、款号、品名、品类、商品类型、属性、实际库存、零售价、会员价、进货价、货位、备注；商品类型/属性/会员价/备注来自 `product.metadata_json`（商品类型=标品/非标品，属性=实物/服务/课程/其他，会员价按服务端定点转分）。
  2. 双视图：库存总表 / 库存变动记录。变动记录显示时间、条码、款号、品名、品类、类型（盘点同步/人工调整/初始导入参考/恢复）、变动前/变动数量/变动后、来源单号、货位、原因/备注；支持类型、批次（含仅人工调整）、日期起止、搜索筛选与分页。流水仅审计留痕，当前库存始终读 `inventory_balance` 基线，不重放累加。
  3. 顶部汇总：来源盘点名称与日期（最近一次 `round-finish-sync` 的轮次名/结轮时间）、SKU 数与件数、零售总货值、进货总成本、预计毛利（零售−成本，非实际营收）、预计毛利率；服务端 `Decimal` 定点计算，缺失价格单列计数（缺零售价/缺进货价 X 款）不当零；无数据时为空态（尚未同步盘点/0）。
  4. 批次切换：下拉可选当前库存与 `visible_round_archive` 历史批次；历史通过 `readModel({view:'inventory', roundId})` 读取与 06 同一份归档快照，只读横幅、隐藏手工调整与授权入口，行内显示冻结的结轮后实际及“盘点前实际”副值。
  5. 结束盘点同步口径：`prepareFinishRound` 由“仅 `locationKnowledge==='known'` 且全部货位覆盖”改为已知货位商品需全部覆盖+审核通过，未知货位（JD 导入等）商品以 05 已核对记录或 `reconcileItems.physicalConfirmed===true` 为可信实盘；只同步 `physical && identityStatus==='verified'` 且有完整实盘、无待核营业变动、范围已确认的商品，其余保留原值（`preserve-previous`）。实测 P-1 5→8 同步，P-2 未确认保留 7，且不为 P-2 写 `round-finish-sync`；CSV/JD 导入后、活动盘点中 02 仍显示原实际值不被账面覆盖。
  6. 手工调整：`adjustInventoryBalance` 后端已要求解锁+原因+双流水；UI 增加授权状态芯片、`#inventory-permission-dialog` 解锁/锁定（复用 `editPermission`，重启恢复锁定），未授权/原因为空在 UI 拦截且后端兜底；成功后余额与 `inventory_balance_event(manual-adjustment)`、`stock_adjustment_event` 同写，并在变动记录显示原因/货位/前后值与增量；修正原返回 `balanceEventId` 混用 `stock_adjustment_event` id 的问题。
- **改动文件**：`src/domain/inventory.js`（`prepareFinishRound` 可信同步判定与保留原因）、`src/domain/live-inventory.js`（13 列字段、定点汇总、变动流水查询、可见批次、价格/毛利率）、`src/domain/index.js`（inventory 读模型补 permission/movements/inventoryBatches、流水品类投影、`adjustInventoryBalance` 双事件 ID 与返回）、`src/contracts/index.ts`（ProductReadModel/InventorySummary/ReadModelData 可选字段声明）、`canonical-original-ui.js`（02 专属 `renderInventory`、状态、批次加载、变动筛选、授权弹窗、调整校验及事件绑定，保留 `productTable` 等 06 逻辑与静态字符串）、`unify.css`（追加 02 13 列/双视图/汇总/历史只读专属样式）、`index.html`（静态资源版本号 `canonical-original-ui.js?v=2`、`unify.css?v=26`）。
- **测试命令与结果**：
  - 定向后端/契约：`node --test tests/contracts/finish-round-double-actual.test.cjs tests/contracts/reconcile05.test.cjs tests/domain/inventory-v2.test.cjs tests/contracts/sqlite-commandbus-lifecycle.test.cjs tests/contracts/release-fixture.test.cjs tests/contracts/readmodel-round-shape.test.cjs tests/contracts/finish-round-retention.test.cjs tests/contracts/round-archive-snapshot.test.cjs tests/contracts/sqlite-migration-smoke.test.cjs` → **69 pass / 0 fail**。
  - 原默认入口 E2E 回归：`tests/e2e/original-ui-unknown-sku-ledger.e2e.test.cjs` **1 pass / 0 fail**（含 `td.stock-desktop strong` 与第 8 列实际库存）；`tests/e2e/original-ui-finish-round-double-actual.e2e.test.cjs` **1 pass / 0 fail**（06 双值历史与缺值 fail-closed 未受影响）。
  - 全量：`node --test tests/contracts/*.test.cjs tests/domain/*.test.cjs tests/e2e/*.test.cjs`（Node 24.24.0）→ **tests 143 / pass 137 / fail 4 / todo 2**；4 项失败均为基线 `a30ac5f` 已有失败类别：挂单 2 项、`canonical-ui.e2e` 超时、`original-ui-inventory.e2e`（其第 136 行硬断言旧表头 `['序号','条码','款号','品名','品类','货位','账面数量','当前实际']`，与新 13 列定版冲突，按用户要求未改旧断言）。
  - 定制 Electron 隔离实测（真实窗口点击/截图，0 pageerror）：空库首屏 13 列表头+空态+变动记录空；结束后 P-1 同步 8、P-2 保留 7；顶部来源“02 验证盘点”/零售 ¥220.00/成本 ¥88.00/毛利 ¥132.00/毛利率 60.00%；未授权调整被拦截且 DB 不变；解锁后空原因被拦截；授权+原因调整 +2 后 P-1=10、LOC-A=7、流水出现“人工调整/盘点后复盘修正/+2/8→10”；历史批次只读显示冻结 8 与“盘点前实际 5”、隐藏调整表单、历史汇总仍 ¥220.00，并与 `readModel({view:'inventory',roundId})` 冻结 `postFinishActualPhysicalUnits/previousActualPhysicalUnits` 一致；重启后恢复未授权锁定且当前库存仍 10。
- **截图证据**：`C:\Users\xuandai4404\WorkBuddy\2026-12-23-17-07-14\evidence-02\`（`01-inventory-live-1366x768.png`、`02-inventory-movements-before-adjust.png`、`03-inventory-movements-after-adjust.png`、`04-inventory-history-readonly-1280x720.png`、`04b-inventory-history-zoom125.png`、`05-inventory-first-time-empty.png`）。已逐张查看看图修正品类/货位/时间列宽与历史副值换行显示；125% 缩放下页面右侧存在横向裁切（属整页既有布局，非 02 表格自身滚动条，未声称通过窗口缩放验收）。
- **LESSONS 对照**：已对照 `L-004/L-005/L-011/L-014`（旧断言/迁移版本/共享字段/看图核宽表）；本次新经验记录为 **L-015**（CRLF 文件用脚本整写会把 CRLF 变 LF 导致全文件 diff，需写回 CRLF；新口径与旧 E2E 断言的冲突只记录不改断言）。
- **未验证/风险**：仅用合成 CSV/隔离库，未用真实 Excel/真实库验收；历史快照中“品类”为冻结的叶子名称（旧快照未统一投影为全路径），如后续要求全路径需确认口径；`applyFinishBalances` 只改总额不重分配 `product_location_balance`，同步后 02 货位列会将差额显示为“未分配 N”（如实显示，未擅自改 03/04 分配逻辑）；125% 页面缩放非必需验收项。
- **未关闭项/停止状态**：04 按用户要求继续保持不关闭验收；本分支未合并 master、未推送远端；旧 `original-ui-inventory.e2e.test.cjs` 的旧列断言与 `stock-contract` 等既有基线失败待协调人决定是否更新测试口径。已按用户“自测+截图+本地 commit+写回执”要求完成并停止，未继续改其他页面。

## 合并回执（Hermes · 2026-12-23）
06 + 02 已并入 master，当前 aeeae57：0ba4784 merge feat/06-records（2c3557c）；aeeae57 merge feat/02-inventory（835f840），冲突解 canonical-original-ui.js（保留 06+02 两段）、index.html（v=5/v=28）、unify.css（两段均留）。
测试：非 E2E 136 项 132 过 2 失败（仅旧 stock.js 原型遗留）。E2E：适配后 10/11，仅剩 original-ui-inventory.e2e 的旧 8 列断言（新 02 已改 13 列定版，该用例待按新页重写）。口径决策：结束盘点按 02 新规则同步可信实盘（06 重开测试期余额期望随改 A=2/B=0）；双值历史改在 02 历史批次视图验证（fail-closed 仍成立）；canonical-ui finishRound 用 scan.availableScopes。

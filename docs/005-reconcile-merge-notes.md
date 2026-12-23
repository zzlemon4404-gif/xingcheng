# 05 差异对账模块 合并说明与验证交接

> 验收对象（代码版本）：`1edb86312d252f4c200e929bed4ba943194983cc`（分支 `feat/005-diff-reconciliation`，本说明文件在其后单独文档提交中入库）
> 05 工作目录：`C:\Users\xuandai4404\WorkBuddy\2026-12-23-19-27-48\shishu-05-worktree`
> 分支基点：`434057eb6e9164769742e1a9ccd6db1518f4d999`（当时 master HEAD）
> 运行环境：Windows（win32）、Node `v24.24.0`（`C:\Users\xuandai4404\AppData\Local\Node24\node-v24.24.0-win-x64\node.exe`）、Electron `45.8.2`、`better-sqlite3 13.2.0`、ExcelJS `4.4.0`
> 记录者 / 执行者：WorkBuddy 05 模块接管会话（模型 Kimi-K3.2-Flash）
> 日期：2026-12-23
> 状态声明：**已实现、已自测，并已完成隔离合并演练与对 `1befbc3` 的独立复测；未经用户最终验收。** 本会话**未合并主分支、未推送远端、未修改主工程业务源码**。

---

## 1. 边界纪律核对

- 独立 Git worktree + 独立分支 `feat/005-diff-reconciliation`；05 分支历史：`434057e` → `cb9d51d` → `1edb863`（本地提交，无远端配置，`git remote -v` 为空）。
- 主工程目录（`C:\Users\xuandai4404\Desktop\星之城盘点系统\工程解压_shishu-inventory-v1\shishu-inventory-v1`）全程只用 `--no-optional-locks` 做只读查询或只读取文件内容，**未写入其任何业务源码、测试或 Git 状态**。
- 不合并 `master` 到 05、不自行把 05 合入 `master`、不强推、不公开推送。两仓库均未配置 remote，本地无 `origin/master` 引用。
- 不重新设计 UI（沿用 `reconciliation.html` 骨架与黑白浅色视觉）；未扩大范围：不做 05 Excel 导出入口、不碰 01/2.5D、不代做 06/02 模块。
- 05 **未新增 SQLite 迁移**（05 独立 worktree `user_version` 保持 5，避开 03 的 `006` 与分类整改的 `007`），未修改 `src/contracts/index.ts`、`src/main/database.js`、`unify.css`、`src/domain/inventory.js`、`src/main/permission-service.js`。
- 所有测试均使用 `os.tmpdir()` 独立临时 SQLite / `--user-data-dir`，主工程 `node_modules` 仅通过只读 Junction 解析依赖，未在 worktree 或临时目录执行 `npm install`。

### 重要现场说明（`master` 已被另一会话合并）

在本会话开发期间，另一 WorkBuddy 会话先后把 03 提交为 `5d5f320`、公共分类生命周期提交为 `7b530db`，并于 2026-12-23 20:13 在本地 `master` 自行创建了合并提交 **`1befbc3`**（父提交：`7b530db` 与我们的 `cb9d51d`）。该合并非本会话执行。本会话随后对该提交做了只读核查与临时目录复测，发现其中改写了 05 的“上游未接通”口径（见第 6 节）。我们的 `feat/005-diff-reconciliation` 分支本身仍保持纯净的 05 实现，最新提交为 `1edb863`。

---

## 2. 已实现并验证的用户可见成果

1. **17 列精确表头与明细表**
   - 表头依次为：`序号、条码、款号、品名、品类、账面数量、实盘数量、差异、零售价、差异金额、进货价、差异成本、状态、处理提示、异常标注、备注、核对`。
   - 桌面完整显示 17 列、每行 17 个 `<td>`，表格固定 100% 宽、无默认横向滚动、表头文字不裁切溢出。覆盖原 `unify.css` 中 `.wrap:not(.show-finance)` 隐藏第 7–12 列及 `col:nth-child` `!important` 宽度的影响。
   - 实时差异：数量/实盘/价格/属性写入后从 SQLite `readModel` 重新计算。
2. **六状态口径**：`相符、盘盈、盘亏、漏扫、陌生、未处理`。
   - 漏扫：账面 > 0 且本轮无有效实盘计数记录时显示“漏扫”，实盘与差异显示“未核实”，**不提前计入确认亏损**。
   - 缺价与真 0 区分：空价格显示“待补”，真 `0` 元显示 `0.00`；差异金额带未计小计提示，不混作 0。
   - 服务排除实物、属性待确认（非实物/身份未确认/“其他”属性）归“未处理”并说明原因。
   - 已知身份实物补录后按账面与实盘正常计差异；陌生（无本轮账面或 `newEntry`）单列“陌生”，不自动加账面、不混入普通盘盈。
3. **明细 / 汇总切换与分类筛选**
   - 汇总上方五项：`账面总件数、实盘总件数、差异总件数、差异金额（零售）、差异成本（进货）`。
   - 盘盈合计 / 盘亏合计 / 净差异小表；未确认漏扫、陌生商品、服务排除、属性待确认分别单列说明。
   - 下方七列品类汇总表：`品类、SKU数、账面件数、实盘件数、差异件数、差异金额（零售）、差异成本（进货）`（含合计行，支持“一级/二级”与“按一级品类”分组，统计范围支持“当前筛选范围 / 整轮实物”）。
   - 筛选：六状态按钮、核对状态、异常标注、“完整盘点表 / 只看异常”、关键字搜索；两级品类分两排（一级、二级，含数量、祖先链一致性与选中态）。`readModel({view:'reconcile', filters:{categoryId}})` 服务端过滤可用。
4. **漏扫确认零保护**
   - 漏扫核对弹窗默认不勾选“确认无货”，未勾选时“确认无货，实盘记 0 并核对”按钮禁用。
   - 确认无货后写实盘 0（`confirm-zero` 路径）并复核实盘确为 0、状态为盘亏才标记核对；异常时整批回滚，不出现“记 0 没生效却已核对”。
   - 批量核对未确认零时把漏扫放进 `skippedMissingProductIds` 跳过，其余符合项正常核对；单条未确认漏扫返回 `VALIDATION`。
5. **核对状态、双指纹与撤销**
   - 兼容契约：`product.reviewFingerprint` 保持原生 `Inventory.basisFingerprint`，旧调用方（不带 `source` 的原生 `reviewItem`）照常可用。
   - 05 专用指纹：`product.reconcileFingerprint`（含数量、状态、价格、属性、品类、品名、款号、条码，**不含标注和备注**）。改标注/备注不会使核对失效；改数量/价格/属性等依据变化会失效并显示“重新核对”。
   - 支持单条核对、撤销核对、批量核对（当前显示）、批量撤销；批量核对指纹预检冲突时整批回滚。
6. **异常处理与授权修正**
   - 行内异常标注下拉（`MARK_OPTIONS`）与行内备注输入（Enter 或失焦保存，Esc 取消）。
   - 未关联陌生扫码立即显示为合成行 `unmatched-stranger:<条码>`（带 `unmatchedEventIds`），计入明细、`reviewProgress` 和 `preflightFinishGate`；点“补录并关联”走 `resolveUnmatched`（仅 `open` 轮次可用，按钮提示“还没扫完”先切回扫码中），创建档案后仍保留陌生状态，实盘等于覆盖计数加初始陌生扫码件数之和，不重复出两行。
   - 授权修正（受 `editLedger` 权限保护，锁定状态先弹密码解锁；首次使用可设置密码）：
     - 属性未确认时属性下拉显示禁用占位“待确认（请选择）”，不默认当实物，未选属性阻止提交。
     - 属性改“服务”后 `isServiceExcluded=true`、显示“不计实物”；支持改品类、价格、品名、款号、账面、实盘（`set-total` / `confirm-zero`）。
     - 已扫完（`paused`）和扫码中（`open`）都可授权修正实盘；实盘修正写 `correctionKind` 与 `scanCountImpact:0`，**不增加扫码次数**，并因依据变化使旧核对失效。
7. **阶段切换、结束盘点门控与归档冻结**
   - 底部按钮 `扫完了` / `还没扫完` 直接可逆切换（`pauseRound` / `resumeRound`），**无确认弹窗**。
   - 扫码中（`open`）不显示“结束盘点”按钮；已扫完（`paused`）显示。
   - 门控条件：必须 `paused`、未核实漏扫数 = 0、未核对或核对失效的非漏扫异常数 = 0。不满足时弹“暂时不能结束盘点”，列出具体剩余原因与计数（如“盘盈 2、盘亏 1、陌生 1、未处理 1”）。`finishRound` 后端同样执行 `preflightFinishGate`，不能绕过界面强结。
   - 结束成功后把 05 快照挂入 `round.reconcileSnapshot` 随 `round_snapshot` 冻结；已结束后备注只读、无核对/批量核对写按钮、不再显示结束按钮；重启软件后冻结快照不变。旧归档无 `reconcileSnapshot` 时仍走原生 `pageSnapshots` 回退。
8. **权限与重启持久化**
   - 内存解锁状态重启后复位为“仅查看”（`permission.unlocked=false`）；已确认实盘 0、核对状态、备注、属性修改均保留。
9. **空轮次读取**
   - `emptyReadModel` 在 `view === 'reconcile'` 时也返回 17 列、六状态、汇总、门控与 `permission` 结构（`decorateEmptyReconcile`），前端空态不崩溃。

---

## 3. 改动文件清单（05 分支 `1edb863`）

### 新增（4 个）
- `src/domain/reconcile.js`：05 领域核心（约 795 行），导出 `SOURCE='reconcile'`、`COLUMNS`、`STATUSES`、`MARK_OPTIONS`、`decorateReconcileModel`、`decorateEmptyReconcile`、`computeSummary`、`buildRow`、`executeReconcileCommand`、`preflightFinishGate`、`buildFrozenReconcileSnapshot`、`filterReconcileModel`。
- `reconcile-05.css`：05 专属覆盖样式（17 列可见性与 `<col>` 百分比宽度、表格 `table-layout:fixed`、顶部筛选紧凑高度、汇总面板内部滚动、弹窗样式）。
- `tests/contracts/reconcile05.test.cjs`：5 个基于真实 `DatabaseManager` + `CommandBus` + `createDomainRegistry` + 权限服务的契约测试。
- `tests/e2e/original-ui-reconcile05.e2e.test.cjs`：默认原六页入口（URL 不带 `canonical=1`）的真实 Electron Playwright E2E。

### 局部修改（4 个）与整体替换（1 个）
- `src/domain/index.js`（局部）：
  - 顶部 `const Reconcile = require('./reconcile');`。
  - `emptyReadModel` 对 `reconcile` 走 `Reconcile.decorateEmptyReconcile(base)`。
  - `readModel` completed 分支：`view === 'reconcile' && round.reconcileSnapshot` 时返回冻结快照并附实时 `permission`。
  - `readModel` 非 completed 分支：原生 `reviewFingerprint` 赋值后调 `Reconcile.decorateReconcileModel`，`filters` 非空时返回 `filteredSummary`。
  - `roundCommand`：保留字面导出 `finishRound: roundCommand('finishRound')`；`payload.source === 'reconcile'` 且命令属于 `reviewItem/adjustCount/finishRound` 时走 `Reconcile.executeReconcileCommand`，随后复用原有持久化与 `insertSnapshot` 链路；其余命令完全走原路径。
  - `updateProduct`：对 `retailPriceCents/costPriceCents` 加 `round.ledgerItems[pid]` 存在性保护并同步 `product.retailPriceDecimal/costPriceDecimal`。
- `src/main/validators.js`（局部）：`FIELDS` 为 `adjustCount/reviewItem/finishRound` 增加 `source` 及 05 字段；保留原非 05 分支不变，新增 `payload.source === 'reconcile'` 严格白名单校验。
- `canonical-original-ui.js`（局部 5 处）：`reconciliationFrameReady`、`reconcileSuppressRefreshUntil`；`renderReconciliation` 去旧提示并发 `refresh-request`；`ready` 实时读取最新模型；`refresh` 支持 `message.roundId`；`mutate` 白名单更新为 `reviewItem, adjustCount, finishRound, voidRound, pauseRound, resumeRound, editLedger, editPermission, updateProduct, resolveUnmatched`（**不含 `exportReport`**）并设 1.5s 刷新抑制保护行内输入。
- `reconciliation.html`（1 处）：在 `unify.css` 之后引入 `<link rel="stylesheet" href="reconcile-05.css?v=2">`；骨架与 `canonicalMode = true` 未动。
- `electron-reconciliation.js`（整体替换）：05 前端适配器（17 列、汇总、陌生补录、漏扫零确认、授权修正、权限解锁、门控弹窗、行内标注备注、`receive` 支持 `kind:'model'`/`refresh-request`/`response`）。

### 复用的既有命令（未新增命令名、未改 `src/contracts/index.ts`）
`reviewItem/adjustCount/finishRound`（靠 `payload.source === 'reconcile'` 分流），以及原生 `pauseRound/resumeRound/editLedger/editPermission/updateProduct/resolveUnmatched/readModel`。

---

## 4. 上游 03 / 04 接口状态与配合契约

### 4.1 诚实状态声明
- 05 独立分支中 `upstreamStatus.upstream03Connected` **恒为 `false`**，界面顶部显示“03 新扫码流水表（未合并）尚未接入本分支……”。
- 合并 03 后（`scan_flow` 表存在时），05 `loadFlowQuantities` 能读取 `scan_flow` 合计、计算 `flowMismatch` 并在顶部提示“03 新扫码流水跨页联动尚未接通（待合并后联调验收，不标记为已接通）”。`upstream03Connected` 仍为 `false`。

### 4.2 已核实的 03 `scanEntry`（`5d5f320`）与 05 的咬合关系
- 03 `ScanFlow.applyScanEntry` 对已确认实物（`productKind==='physical' && identityStatus==='verified'`）：
  - 写 `scan_flow` 与 `count_event`（`eventType:'scan'`），并**同步累加 `round.coverageCells` 的 `physicalQtyUnits`**（`locationId: null` 货位格）。
  - 因此 05 以 `coverageCells`（`cellSum`）为主的实盘读取在合并后能直接反映 03 正常扫码。
- 03 `scanEntry` 扫未知条码：创建 `product`（`product_kind='unknown'`、`metadata.identityStatus='unverified'`、`newEntry:true`）放入 `round.products`，并向 `round.unknownScanEvents` 推带 `productId` 的事件。
  - 05 `unresolvedStrangerRows` 跳过已有 `round.products[event.productId]` 的事件，因此不会与档案行重复显示；该商品在 05 显示为 **1 行“陌生”**，实盘件数来自 `unknownScanEvents`（或覆盖合计 + 陌生事件合计）。
- 03 `deleteScanEntry` 回减 `coverageCells` 后，05 重新读取时实盘随之回落（实测删光后回到“漏扫 / 未核实”）。
- 05 授权实盘修正与漏扫确认零写入 `count_event` 时 `details_json` 带 `source:'reconcile'`、`correctionKind`（`physical-qty-correction` / `missing-zero-confirm`）、`scanCountImpact:0`。
  - **给 03 的配合契约**：03 计算“扫码次数 / 扫码流水数”时必须排除 `source === 'reconcile'`（或 `scanCountImpact === 0`）事件，否则会把 05 人工修正误计为扫码。

### 4.3 尚未接通 / 未闭环的部分（不得当作已完成）
1. 05 授权修正实盘与漏扫确认记 0 **不回写 03 `scan_flow`**。如果某商品有 `scan_flow` 流水且修正后数值不同，会出现 `flowMismatch: true`（处理提示带“与03流水合计不一致，待接口联调”），05 汇总仍以门店对账实盘为准；由谁负责跨页对齐、是否回写流水需用户拍板并与 03 负责人对齐。
2. `flowMismatch` 判据当前要求 `flowQty !== null`（`flow.present && cellSum !== null && flowQty !== null && flowQty !== cellSum`）：对**从未进入 `scan_flow` 的商品**，05 改了实盘也不会触发 `flowMismatch`。所以 **`flowMismatch` 无差异不能等价于“03 接口已接通”**（这是第 6 节反例的数学根因）。
3. JD 导入商品 `locationKnowledge: 'unknown'`，原生 `prepareFinishRound` 的 `canSync` 要求 `locationKnowledge === 'known'` 等条件，因此这类商品结束后**不会自动同步到 02 实际库存**（`preserve-previous`）。05 未擅改该规则，并在结束弹窗说明；是否调整由用户拍板。
4. 03 的 `resolveUnmatched` 补录与 `scan_flow` 补录链路在合并后的完整业务闭环（含 06 历史页表现）未由用户验收。

---

## 5. 合并说明与冲突解决指引

### 5.1 CRLF 换行符导致“整文件冲突”的陷阱（实测）

`7b530db` 提交把 `src/domain/index.js`、`src/main/validators.js`、`electron-reconciliation.js`、`src/main/database.js`、`src/main/ledger-jd.js`、`unify.css` 等 git blob 存成了 CRLF（`\r\n`，已用 `od -c` 核实）；05 分支与基点 `434057e` 为 LF（`\n`）。

- 直接执行 `git merge feat/005-diff-reconciliation` 时，以上双方都改过的文件会出现**从第 1 行到最后一行的整文件冲突**（`electron-reconciliation.js` 1–1250 行整体一个块）。若图省事执行 `git checkout --ours` / `--theirs` 或 `git add` 选整边，会整页丢失 05 或 03/分类功能。
- **推荐干净合并命令**（在干净的合并工作区执行）：
  ```bash
  git -c core.autocrlf=false merge -Xignore-cr-at-eol --no-ff feat/005-diff-reconciliation
  ```
  在临时克隆对 `1edb863` + `7b530db` 实测：加 `-Xignore-cr-at-eol` 后，`src/main/validators.js` 和 `canonical-original-ui.js` **自动合并成功**，冲突缩减为 `electron-reconciliation.js`（3 处小块）和 `src/domain/index.js`（4 处小块）。
- 长期建议：仓库根加 `.gitattributes` 统一 `* text=auto eol=lf`（或团队约定的统一换行），单独做一次格式化换行提交，避免跨页每次合并都整文件冲突。

### 5.2 逐文件冲突解法（已在临时副本实际合并并跑通测试验证）

临时演练产物（均只存在于系统临时目录，已验证后清理，未回写任何仓库）：
- 演练 A：`1edb863`（早期 `cb9d51d` 阶段）合并 `5d5f320`（03 提交）——仅 `src/domain/index.js` 3 处小冲突，`validators.js`/`canonical-original-ui.js` 自动合并。合并后 05 契约 5/5 过、非 E2E 122 过/同 9 固有失败、05 E2E 1/1 过、03↔05 联动 5 步全过。
- 演练 B：`1edb863` 合并 `7b530db`（03 + 分类生命周期）——采用 `git -c core.autocrlf=false merge -Xignore-cr-at-eol`，按下表解法解决，临时合并提交 `1296cf6c17d8abaad3db4ab4fe5cd65e653cd5b2`，05 契约 5/5 过、非 E2E 122 过/9 失败（与纯 `7b530db` 失败标题 `diff` 完全一致）、05 E2E 1/1 过、`updateProduct` 改名成功。

**（1）`electron-reconciliation.js`**
- 采用 **05 整版**（05 已把旧 9 列适配器整体替换为 17 列适配器）。若整文件冲突：用 05 侧全文替换；若 `-Xignore-cr-at-eol` 后只剩 3 处小块：3 处全部取 05 侧（但若取 05 侧第 2、3 块，需检查非冲突区没有残留引用 `catL1`/`showAll` 的旧 03 代码——故更推荐整文件采用 05 版：`git checkout --ours electron-reconciliation.js` 后确认 `node --check electron-reconciliation.js` 通过）。
- 对方在旧适配器里加的“管理分类”入口（点击发 `postMessage({channel:'shishu-ui-bridge', kind:'open-category'})`）未放进 05 默认界面以保持 05 原定 UI 简洁；如用户希望 05 内也直接弹“管理分类”，在 `#r05-toolbar .r05-actions` 加一颗按钮发同一 `kind:'open-category'` 消息即可——父页面 `bridgeMessage` 已有 `if (message.kind === 'open-category') { openCategoryManager(); return; }`。不加按钮时，从 02/03/04 的“管理分类”修改分类后，父页面的 `pushReconcileModel()` 和 05 的 `readModel` 也会自动刷新 05。

**（2）`src/domain/index.js`（4 处）**
1. 顶部 require：三者全保留：
   ```js
   const Reconcile = require('./reconcile');
   const ScanFlow = require('./scan-flow');
   const CategoryService = require('./category-service');
   ```
2. `emptyReadModel`：
   ```js
   const activeCats = CategoryService.listActiveCategories(db).map(({ categoryId, name, parentId, sortOrder, path }) => ({ categoryId, name, parentId, sortOrder, path }));
   const base = {
     view, round: null, summary: { ...EMPTY_SUMMARY }, products: [],
     categories: activeCats.map(item => ({ ...item })), categoryTree: activeCats.map(item => ({ ...item })),
     ...
   };
   return view === 'reconcile' ? Reconcile.decorateEmptyReconcile(base) : base;
   ```
3. `readModel` 非 completed 分支（顺序极其关键）：
   - 保留 `const scanHelpers = { Inventory, parseJson, isoNow, json, Decimal, centsToString, permissionService, editLedger };`。
   - `payload.view === 'reconcile'` 分支内按以下顺序执行，并在分支末尾 `return`（**绝不能在 `Reconcile.decorateReconcileModel` 之后再调用 `ScanFlow.decorateReconcileModel`**——否则 03 会把 05“漏扫”行因 `differenceQtyMilli == null` 填上扫码件数差异，破坏“未核实不计亏”）：
     ```js
     if (payload.view === 'reconcile') {
       ScanFlow.decorateReconcileModel(result, database, round, scanHelpers);
       applyUnifiedCategoryProjection(result, database); // 或放在 Reconcile 之前均可；放在之前 05 categoryTree 最完整
       Reconcile.decorateReconcileModel(result, {
         database, round,
         permission: permissionService ? permissionService.status() : { unlocked: true, hasPassword: false }
       });
       if (Object.keys(filters).length) {
         const filtered = Reconcile.filterReconcileModel(result, filters);
         return { ...result, products: filtered.products, filtersApplied: filtered.filtersApplied, filteredSummary: filtered.filteredSummary };
       }
       return result;
     }
     ```
   - 删除原下游重复的 `if (payload.view === 'reconcile') ScanFlow.decorateReconcileModel(result, database, round, scanHelpers);`，其余视图末尾保留 `applyUnifiedCategoryProjection(result, database); return result;`。
4. `updateProduct` 循环：在循环前声明 `ledgerItem`（**同时修复上游 `ledgerItem` 未声明 bug**），并保留 05 空账面保护：
   ```js
   const ledgerItem = round.ledgerItems[payload.productId] || null;
   for (const [key, value] of Object.entries(patch)) {
     if (key === 'retailPriceCents') {
       const text = value == null ? null : centsToString(value);
       if (ledgerItem) ledgerItem.retailPriceDecimal = text;
       product.retailPriceDecimal = text;
     } else if (key === 'costPriceCents') {
       const text = value == null ? null : centsToString(value);
       if (ledgerItem) ledgerItem.costPriceDecimal = text;
       product.costPriceDecimal = text;
     }
     else if (key === 'productName') { product.productName = value; if (ledgerItem && ledgerItem.productName !== undefined) ledgerItem.productName = value; }
     else if (key === 'skuCode') { product.skuCode = value; if (ledgerItem && ledgerItem.skuCode !== undefined) ledgerItem.skuCode = value; }
     else if (key === 'categoryId') product.categoryId = value;      // 下方未冲突原有行保留
     else if (key === 'productKind') product.productKind = value;
     else product[key] = value;
   }
   ```

**（3）`src/main/validators.js`**
- 保留双方全部追加项：`FIELDS` 同时含 `scanEntry`、`editScanEntry`（03）、分类 `updateCategory` 扩展字段（`orderedIds/reason`，对方版）、以及 05 给 `adjustCount/reviewItem/finishRound` 加的 `source, mode, items, note, confirmMissingZero, scopeId`。
- `switch` / `if` 分支同时保留：03 的 `case 'scanEntry'`、`case 'editScanEntry'`、对方 `updateCategory` 新校验、对方 `editLedger.patch.note` 校验，以及 05 的三处 `if (payload.source === 'reconcile') { ... }` 分支（非 05 分支原逻辑不变）。用 `-Xignore-cr-at-eol` 合并时本文件可自动合并，无需手工改。

**（4）`canonical-original-ui.js`**
- 用 `-Xignore-cr-at-eol` 自动合并通过。合并后人工核对 4 点：
  - 05 的 `reconciliationFrameReady` / `reconcileSuppressRefreshUntil` / `renderReconciliation`（向 iframe 发 `refresh-request`）仍在。
  - `bridgeMessage` 中 `ready` 实时读取最新 `reconcile` 模型、`refresh` 支持 `message.roundId`、`mutate` 白名单含 `resolveUnmatched` 与 `editPermission` 且不含 `exportReport`。
  - 对方 `pushReconcileModel()` 发送 `{ kind: 'model', model: models.reconciliation, revision }`——05 iframe `receive()` 已处理 `kind === 'model'`（`model = message.model; render()`），无需改 05。
  - 对方 `if (message.kind === 'open-category')` 分支保留。

**（5）其他文件**
- `src/contracts/index.ts`、`src/main/database.js`、`src/main/migrations/006-scan-flow.js`、`src/main/migrations/007-category-lifecycle.js`、`src/domain/category-service.js`、`src/main/ledger-jd.js`、`src/main/permission-service.js`、`unify.css`：05 均未修改，直接用对方版本。
- `unify.css`：对方有 CRLF/追加样式，05 用的是独立 `reconcile-05.css` 后置覆盖，不依赖修改 `unify.css`，兼容。
- `reconciliation.html`：05 只加了 `<link rel="stylesheet" href="reconcile-05.css?v=2">`；若对方也动了该行，两个 `<link>` 都保留且 `reconcile-05.css` 放在 `unify.css` 之后。

---

## 6. 对主工程当前合并提交 `1befbc3` 的独立复测（重要风险）

`1befbc3` 合并的是 05 的 `cb9d51d`，并在合并中改动了 05 的 `src/domain/reconcile.js` 和两份 05 测试文件（改动均不在我们 `cb9d51d` / `1edb863` 中，是合并时额外改的）。我们在**系统临时目录克隆 `1befbc3`** 做了独立测试：

### 6.1 `1befbc3` 当前实测结果
- 05 契约测试：退出码 `0`，5 tests / 5 pass（但断言已被改，见问题 A）。
- 非 E2E：133 tests / 122 pass / **9 fail**（与纯 `7b530db` 基线 128 tests / 117 pass / 9 fail 的 9 个失败标题**完全一致**，无新增失败）。
- 05 E2E：退出码 `0`（1 pass，但断言已被放宽，见问题 A）。
- 好的一面：17 列前端 `electron-reconciliation.js` 与 `reconcile-05.css` 与 05 分支一致，CSS 列隐藏问题未复现；后端核心流程在合并代码下仍能跑通。

### 6.2 问题 A（严重）：`upstream03Connected` 被改为“表存在且一致即算已接通”，实测可误报
`1befbc3` 把 `src/domain/reconcile.js` 的 `upstreamStatus` 改成：
```js
upstream03Connected: Boolean(flow.present) && !divergentRows.length,
state: !flow.present ? 'canonical-only' : divergentRows.length ? 'diverged' : 'connected',
// 文案：'03 扫码流水已接通：scan_flow 合计与对账实盘一致。'
```
同时把 `tests/contracts/reconcile05.test.cjs` 中 `assert.equal(m.upstreamStatus.upstream03Connected, false)` 改成 `true`，把 E2E 第 211 行正则放宽为 `/03 扫码流水已接通|一致|未接入|未接通/`。

这违反用户原指令“**未完成的上游接口不得伪造为已接通**”，且逻辑上可证伪：
- 反例（已在纯 `1befbc3` 临时克隆执行）：A001 用 03 `scanEntry` 扫 4 件；C003 **不走 `scan_flow`**，用 05 `adjustCount(source:'reconcile')` 把实盘修正为 5 件。
- 结果（证据文件 `evidence-005/master-1befbc3-fake-connected-proof.json`）：
  - C003 的 05 实盘 = **5**，C003 在 03 `scan_flow` 中的合计 = **0**（两者明显不一致）；
  - 但 C003 `flowMismatch` = `false`（因 `flowQty` 为 `null`）；
  - 因此整轮 `upstream03Connected` = **true**、`state: "connected"`、界面显示“**03 扫码流水已接通**”。
- 结论：05 与 03 之间仅完成了“03 正常实物 `scanEntry` 能同步到 05 实盘”这一层打通，**跨页自动回写与完整联动尚未完成验收**，`upstream03Connected` 应保持 `false`（与 05 分支一致）。

### 6.3 问题 B：上游 `updateProduct` 的 `ledgerItem` 未声明 bug 仍在
- `1befbc3` 的 `src/domain/index.js` `updateProduct` 第 1011–1012 行引用了未声明变量 `ledgerItem`（文件内第 1047 行的 `const ledgerItem` 属于下一个函数 `editLedger`，作用域不同）。
- 当活动轮次包含该商品且 `patch` 带 `productName` 或 `skuCode` 时，抛 `ReferenceError: ledgerItem is not defined`，被 `CommandBus` 包装成通用 `{"code":"STORAGE","message":"操作未能完成，数据未确认保存。请保留当前输入后重试。","retryable":true}`，且事务回滚。
- 05 授权修正弹窗对陌生商品改品名/款号走 `updateProduct`，会直接踩中此错误（已实测：纯 `5d5f320`、`7b530db`、`1befbc3` 均复现 `STORAGE` 失败；日志 `master-1befbc3-updateProduct-check.log`、`pure03-updateProduct-check.log`）。

### 6.4 已验证的最小修复补丁（未应用到主工程，供负责人/用户拍板后使用）

- 补丁文件：`C:\Users\xuandai4404\WorkBuddy\2026-12-23-19-27-48\evidence-005\fix-on-master-1befbc3.patch`
- 适用基线：针对纯 `1befbc3` 已执行 `git apply --check` 通过。
- 补丁内容（**只改 4 个文件，共 +8 / -7 行**）：
  1. `src/domain/index.js`：`updateProduct` 循环前加 `const ledgerItem = round.ledgerItems[payload.productId] || null;`（1 行）。
  2. `src/domain/reconcile.js`：恢复 05 分支的诚实 `upstreamStatus`（`upstream03Connected: false`、`flow-consistent-unverified`、`尚未接通` 文案，含 `1edb863` 的文案修正）。
  3. `tests/contracts/reconcile05.test.cjs`：恢复断言 `upstream03Connected === false`。
  4. `tests/e2e/original-ui-reconcile05.e2e.test.cjs`：恢复严格正则 `/尚未接入|未合并|未接通/`。
- 打补丁后在临时副本实测结果（日志均在 `evidence-005`）：
  - 契约测试：5 / 5 pass（`fix-on-1befbc3-contract.log`）。
  - 非 E2E：133 tests / 122 pass / 9 fail，仍为基线固有 9 项（`fix-on-1befbc3-non-e2e.txt`）。
  - 05 E2E：1 / 1 pass，退出码 0，0 console error、0 非预期弹窗（`fix-on-1befbc3-e2e.log`，截图在 `evidence-005/fixed-1befbc3/`）。
  - `updateProduct` 改品名：成功返回 `{"productId":...,"updated":["productName"]}`（`fix-on-1befbc3-updateProduct-check.log`）。
  - 反例恢复为 `upstream03Connected: false`（`fixed-1befbc3-counterexample.json`）。
- 若用户决定应用（**需用户确认后由用户或主工程负责人在干净 master 工作区执行**，本会话不执行）：
  ```bash
  cd "C:/Users/xuandai4404/Desktop/星之城盘点系统/工程解压_shishu-inventory-v1/shishu-inventory-v1"
  git apply "C:/Users/xuandai4404/WorkBuddy/2026-12-23-19-27-48/evidence-005/fix-on-master-1befbc3.patch"
  # 复测通过后再由负责人决定是否 commit；commit 不等于 push
  ```
  注意：若主工程在应用前又产生了新提交改动上述 4 个文件，需先核对 `git apply --3way` 或按第 6.4 节手工合并 8 行差异。

---

## 7. 测试证据汇总（05 分支本身）

运行前环境准备（Git Bash）：
```bash
export PATH="/c/Users/xuandai4404/AppData/Local/Node24/node-v24.24.0-win-x64:$PATH"
unset ELECTRON_RUN_AS_NODE
```

### 7.1 05 契约测试（最终代码 `1edb863`）
- 命令：`node --test tests/contracts/reconcile05.test.cjs`
- 退出码：`0`；`tests 5, pass 5, fail 0`。
- 日志：`evidence-005/reconcile05-contract-final.log`（首行含 `commit=1edb86312d252f4c200e929bed4ba943194983cc`）。
- 覆盖：
  1. 空轮次返回 17 列/六状态/门控且上游未接通如实标注。
  2. 六状态、两级品类、缺价与真 0、服务排除、属性待确认、汇总不混淆、服务端 `categoryId` 过滤。
  3. 漏扫未确认拒核、批量指纹冲突整批回滚、批量跳过漏扫、漏扫确认记 0 保护、只失效受影响 SKU、标注/备注不进核对指纹、撤销核对、重启权限复位与数据保留、锁定 `adjustCount` 返回 `PERMISSION`。
  4. 未关联陌生显示与阻断门控、`paused` 修正实盘不增 `scan` 事件且写 `set-total`/`correctionKind`、非法修正拒绝、`resumeRound` 后 `resolveUnmatched` 补录保留陌生、陌生改价、门控通过、结束冻结只读、重启后冻结不变。
  5. 兼容性：`view:'reconcile'` 的原生 `reviewFingerprint` 与 `view:'inventory'` 一致；不带 `source` 的原生 `reviewItem` 不报指纹 `CONFLICT`。

### 7.2 全量非 E2E 回归对比（零新增失败）

| 版本 | 用例总数 | 通过 | 失败 |
|---|---|---|---|
| 05 基点 `434057e`（基线） | 128 | 117 | 9 |
| 纯 03 `5d5f320`（临时目录实测） | 128 | 117 | 9 |
| 纯分类 `7b530db`（临时目录实测） | 128 | 117 | 9 |
| **05 分支 `1edb863`** | **133** | **122** | **9** |
| 临时合并演练 `05 + 5d5f320` | 133 | 122 | 9 |
| 临时合并演练 `05 + 7b530db` | 133 | 122 | 9 |
| `1befbc3` 打第 6.4 节补丁后 | 133 | 122 | 9 |

命令：
```bash
files=$(find tests -name '*.test.cjs' ! -path '*/e2e/*' | sort)
node --test $files
```
- 05 分支最终日志：`evidence-005/non-e2e-final-at-1edb863.txt`（退出码 1，仅因固有 9 项失败）。
- 纯 `7b530db` 基线日志：`evidence-005/pure-7b530db-non-e2e.txt`；05 合并演练日志 `merged-7b530db-non-e2e.txt`——两份失败标题经 `diff` 比较**完全一致**。
- 基线固有 9 项失败标题（05 未改动其相关逻辑，也未改旧测试去掩盖）：
  1. `实际入口加载 canonical UI，历史记录页只对所选单条调用 deleteArchive 并刷新`
  2. `默认 HTML 入口保留原六页并接 canonical bridge；简化 UI 仅 query 显式启用`
  3. `默认原六页 resolveHold 只按 holdEventId 继承 scope/location，不重复构造位置字段`
  4. `真实 SQLite 归档必须冻结 version 1 六页、商品资料与七类事件数组`
  5. `历史读取只用冻结商品快照；库存 history posting 只收本轮 round-finish-sync`
  6. `冻结快照与 readRound 保留审核、转位、备注和 actual 同步；Excel 导出所有事件工作表`
  7. `main ledger writer：unknown physical SKU 全回滚后用同 previewToken/requestId 安全重试`
  8. `确认已计入实盘的挂单应仅扣一次应有与实盘，正式销售不重复扣`
  9. `尚未计入实盘的挂单不得伪造扫码实盘数量`

### 7.3 默认原六页 Electron E2E（05 分支最终代码 `1edb863`）
- 命令：
  ```bash
  RECONCILE_EVIDENCE_DIR="C:/Users/xuandai4404/WorkBuddy/2026-12-23-19-27-48/evidence-005" \
    node --test tests/e2e/original-ui-reconcile05.e2e.test.cjs
  ```
- 退出码：`0`；`tests 1, pass 1, fail 0`。
- 日志与结果：`evidence-005/e2e-final.log`、`evidence-005/e2e-result.json`（17 列实测像素宽度 `columnWidths: [40,114,67,128,88,67,67,54,67,74,67,74,61,135,88,74,81]`，`consoleErrors: []`、`unexpectedDialogs: []`、`noHorizontalScroll: true`）。
- 截图（均已人工逐张查看核对）：
  - `evidence-005/05-01-detail-initial.png`：初始明细 17 列全显示、不横滚、表头不裁字、上游未接通提示可见。
  - `evidence-005/05-02-summary.png`：汇总顶部五项 + 盘盈/盘亏/净差异表 + 未确认漏扫/陌生/属性说明。
  - `evidence-005/05-02b-summary-bottom.png`：汇总滚动到底部后七列品类汇总表与合计行完整可见。
  - `evidence-005/05-03-missing-dialog.png`：漏扫核实弹窗（勾选框与文字同行对齐、未勾选按钮禁用）。
  - `evidence-005/05-04-gate-blocked.png`：已扫完未核对异常时点“结束盘点”弹出门控拦截与具体剩余项。
  - `evidence-005/05-05-completed-frozen.png`：结束盘点后冻结只读、17 列完整显示、页脚显示已归档冻结。
- E2E 覆盖的真实交互链路：默认入口 URL 不带 `canonical=1`、17 列 `<th>`/`<col>`/每行 `<td>` 计算样式 `display !== 'none'` 且宽度 > 0 且横向依次排列全部落在可视表宽内、表头无溢出、无导出按钮、上游未接通提示、一级/二级分类筛选、状态/只看异常/搜索、明细汇总切换与七列表头、汇总底部合计行滚入可视区、陌生弹窗补录关联保留陌生属性、漏扫勾选记 0 核对、`paused` 与 `open` 切换无原生确认框、`paused` 门控拦截弹窗、首次解锁设密码 `1234`、G 属性改“服务”（属性未确认占位禁用）、`paused` 改 C 实盘 5→6、重启后权限复位与数据保留、批量核对使门控通过、结束盘点冻结只读、全程 0 `console.error` / 0 非预期原生 `dialog`。

### 7.4 03↔05 联动核查结果（临时合并 `05 + 5d5f320`）
- 结果文件：`evidence-005/merge-03-linkage-result.json`、日志 `merge-03-linkage.log`。
- 实测通过项：
  - 03 `scanEntry` 扫已知 A001×3 → 05 行实盘 = 3、差异 `-1000`（-1 件）、状态“盘亏”，`model.scanFlow` 有 1 条。
  - 03 `scanEntry` 扫陌生 `S-03-1`×2 → 05 只出 **1 行**（不重复），状态“陌生”、实盘 2、`hasLedger=false`。
  - 03 `deleteScanEntry` 删除该笔后 → 05 A001 回落为“漏扫”、实盘 `null`（未核实）。
  - 05 对已有 03 流水的 A001 用 `adjustCount` 把实盘改为 5（`scan_flow` 为 3）→ `flowMismatch: true`、`upstreamStatus.state: 'diverged'`、`divergentSkuCount: 1`、提示跨页差异尚未接通，`upstream03Connected` 仍为 `false`。

---

## 8. 三张清单与待拍板事项

### 8.1 未验证项（本会话尚未做或尚未覆盖）
1. 主工程 `1befbc3` 当前工作目录本身的完整测试（另一会话还在持续修改主工程 `inventory.js` 与测试文件；我们对 `1befbc3` 的复测是在**临时克隆**上做的，未触碰其工作目录）。
2. 05 与主工程未提交的最新改动（对方正在改的基线测试修复等）的合并联调。
3. 与 03 页面在**同一个真实 Electron 窗口**里交替操作的端到端联调（例如在 03 页面点“记一行”/删除流水/语音或图片入口，立刻切 05 看行变化与汇总；本次 03↔05 联动是在临时合并代码上用 `CommandBus` 层调用的）。
4. 真实门店的 Excel 原文件（非合成 JD 表头工作簿）与真实扫码枪在 05 页的长时连续操作、大数据量（如 2000+ SKU）下渲染性能与滚动流畅度。
5. 中文 Windows 路径、不同显示器分辨率/缩放比例（125%/150%）下 17 列宽度的视觉表现（E2E 在默认窗口尺寸验证通过）。
6. 打包成安装包（`npm run dist` 等）后的 05 表现（本次按源码 Electron 运行验证）。

### 8.2 未关闭项（风险 / 遗留）
1. **主工程 `master` 已被另一会话合并为 `1befbc3`，其中含“03 扫码流水已接通”的假接通标记与放宽后的测试断言**——需用户拍板是否用第 6.4 节补丁修正（补丁已备好并测试通过）。
2. 05 授权修正实盘 / 漏扫确认零不回写 `scan_flow`；当商品有流水时会出现 `flowMismatch` 差异提示，跨页最终一致性策略未定。
3. `flowMismatch` 对 `flowQty === null`（未进 `scan_flow`）的商品不报警（详见 4.3 与 6.2），不可拿 `divergentRows.length === 0` 当联动正常的依据。
4. 03 `updateProduct` 的 `ledgerItem` 未声明 bug 在未打补丁的 `5d5f320` / `7b530db` / `1befbc3` 中都存在（不仅 05，04/03 调 `updateProduct` 改名也会受影响）。
5. 9 项基线固有测试失败（04/02/06 等相关历史用例）非 05 引入，05 未修改这些旧测试。
6. 05 未加“管理分类”弹窗直达按钮（从 02/03/04 可打开分类管理，05 会自动刷新显示）。

### 8.3 待用户拍板的业务 / 工程决策
1. **上游接通口径**：是否坚持“跨页联动完整验收前，`upstream03Connected` 一律为 `false`、界面不写已接通”？（我们建议坚持。）
2. **是否应用补丁**：是否允许把 `evidence-005/fix-on-master-1befbc3.patch`（4 文件、+8/-7 行）应用到本地 `master`？由谁执行（用户自己、另一 WorkBuddy、或明确授权本会话执行）？本会话未获授权前不动主工程。
3. **05 修正实盘与 03 流水的关系**：05 授权改实盘 / 漏扫确认记 0 后，是否要求同步改写 `scan_flow`（例如写一条 `source:'reconcile-adjust'` 的调整行），还是保持“`scan_flow` 只记真实扫码、05 实盘独立修正并显示差异提示”？建议采用后者（避免伪造扫码流水），并明确差异提示保留多久。
4. **JD 商品不自动同步 02 实际库存**：JD 导入商品 `locationKnowledge='unknown'`，按现有规则结束盘点后不自动更新 02 长期实际库存（`preserve-previous`）。是否需要在确认无货/核对后把这些商品标记为可同步？涉及 02/04/05 口径，05 未擅改。
5. **05 行内备注与 04 商品档案备注是否合并**：05 备注目前存在本轮 `reconcileItems[pid].note`（只影响本轮对账与归档、无需解锁）；04 `editLedger` 的 `metadata.note` 是长期商品备注。是否需要互相同步或合并为一个？建议保持分开（本轮备注 vs 长期档案备注），请确认。

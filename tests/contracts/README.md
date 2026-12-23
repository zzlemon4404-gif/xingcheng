# Shishu Inventory QA 验收说明

## 验收边界

QA 本轮只维护 `tests/**`，使用固定合成数据、隔离 SQLite 或内存 SQLite；默认 Electron E2E 为每次测试建立独立 `--user-data-dir`，结束后关闭并删除该测试目录。未连接门店真实数据库。全量套件、Windows 离线包和旧原型 `npm test` 本轮均未运行。

原六页是交付 UI；`canonical=1` 内部页与 `canonicalAdapter=1` 简化适配器仅属联调路径，不能代替产品 UI 验收。静态源码契约只证明结构，不等于业务功能通过。

盘点在营业期间逐件扫码。`scopeId` 是盘点任务段，`locationId` 是实物货位；明确选择货位才传该 ID，未选择具体货位传 `null`，不得从商品唯一映射推断位置。挂单成交由 `holdEventId` 继承原 scope/location，稳定 `saleEventId` 重试不得二次扣减。退货及证据不足的营业变动口径维持待核。

`finishRound` 必须分别冻结盘前 actual 与结轮后实盘，只同步范围已确认、身份有效、所有已知货位完整覆盖且无待核的商品；未同步商品的长期 actual 保持不变。历史必须取冻结 `archiveSnapshot.events`、冻结产品行和 `archiveId`，不得从当前主档回填；删除历史不回滚实际库存。

## 风险排序与证据

分数为 QA 排序用的「业务影响 × 发生可能性」，各 1–5 分；没有生产事故率数据，概率分仅用于本轮优先级排序。

| 排序 | 风险 | 影响×概率 | 本轮证据与状态 |
|---|---|---:|---|
| P0 | 实盘/应有量、扫码与营业销售投影错误或重复扣减 | 5×4=20 | 域测试 21/21、SQLite lifecycle 13/13、默认 UI 挂单成交 2/2、扫码/手动计数 2/2 通过。仅覆盖明确算例，不代表所有并发/快速连扫边界。 |
| P0 | 结轮双值错位、posting 错写或不合格商品被同步 | 5×4=20 | SQLite/ReadRound 双值契约 2/2、SQLite lifecycle 13/13、域测试 21/21 通过；默认 UI 历史详情因 `roundData is not defined` 失败，历史 UI 尚未通过。 |
| P1 | completed records 重复事件旁路、主/备用快照边界不一致（新增审计风险） | 5×3=15 | 本轮隔离 migration smoke 仅验证版本 1/2 新库建表；SQLite lifecycle 和 archive 契约有相关覆盖，但没有针对该审计发现的专用回归用例，风险未关闭。 |
| P1 | 默认 Electron 六页与 IPC/SQLite 跨页状态不一致 | 4×4=16 | 可见性 1/1、库存页 1/1、挂单成交 2/2、扫码/手动计数 2/2 通过；历史详情 UI 失败。 |
| P1 | 历史冻结、删除归档误改当前库存或从 live 主档补历史 | 4×3=12 | SQLite 删除/保留与 ReadRound 相关用例通过；默认 UI 历史产品行无法打开，冻结双值展示与缺字段 fail-closed 的 UI 路径仍阻塞。 |
| P1 | 未接 IPC 控件误提交写入 | 4×3=12 | 默认库存 UI E2E 1/1 验证未接控件禁用，触发检查后 revision 与库存数据不变。 |

## 本轮 QA 实测

### 领域逻辑与静态契约

| 命令 | 结果 | 覆盖层级 |
|---|---:|---|
| `node --test tests/domain/inventory-v2.test.cjs` | **21/21 通过** | pure-domain；包括营业事件投影、挂单幂等、未知/未分配货位、完整覆盖同步、商品/货位保留等，不是 Electron UI 验收。 |
| `node --test tests/contracts/readmodel-round-shape.test.cjs` | **13/13 通过** | 静态 ReadModel/ReadRound 与 renderer 契约；包括 active `readModel.events.businessEvents`、冻结 `archiveSnapshot.events`、`archiveId`、`resolveHold` 不重复传 scope/location。静态通过不等于 UI 路径通过。 |
| `node --test tests/contracts/finish-round-double-actual.test.cjs` | **2/2 通过** | 合成 SQLite 实测盘前 actual=9、完整覆盖后实盘=5、只同步 P2、P1 保留旧 actual、posting 9→5、ReadRound 双字段映射、删归档后 current actual=5；另检验 UI 的冻结字段访问与缺字段 fail-closed 文案。 |
| `node --test tests/contracts/round-archive-snapshot.test.cjs` | **1/1 通过** | 版本化冻结 envelope、六页 snapshot、productSnapshots 与事件组的契约检查。 |
| `node --test tests/contracts/sqlite-commandbus-lifecycle.test.cjs` | **13/13 通过** | 每例隔离的合成 SQLite/CommandBus；覆盖结轮只同步 eligible actual、删除归档 tombstone 保留、reset 保留长期库存、ReadRound/冻结事件、Excel 重读、挂单/销售数量与幂等、9→5 双值。 |
| `node --test tests/contracts/sqlite-migration-smoke.test.cjs` | **1/1 通过** | 全新内存 SQLite 应用当前 migration v1/v2，检查 schema version、转位/覆盖/归档墓碑表及 view。未测旧数据库升级失败恢复、回滚或新审计风险专属迁移。 |

首次双值契约运行曾为 1/2：静态断言仍期待 renderer 直接写 `product.field`，与实际 `archivedUnits(key)` 路径不符；按当前 renderer 与“不可用（快照字段缺失）”文案校准后，同命令复跑 2/2。

### 默认 Electron 原六页产品 E2E（Xvfb）

| 命令 | 结果 | 实测内容 / 缺口 |
|---|---:|---|
| `xvfb-run -a node --test tests/e2e/original-ui-visibility.e2e.test.cjs` | **1/1 通过** | 默认 URL 未开启 gated 页面；检查原六页 DOM/交互、CSS、2.5D stage/canvas/map 热点与窄视口 quick list，并读取六页 readModel。 |
| `xvfb-run -a node --test tests/e2e/original-ui-inventory.e2e.test.cjs` | **1/1 通过** | 默认库存 UI 的 SQLite 字段、原布局、42 SKU 固定夹具、20/20/2 分页、品类/货位组合筛选，以及未接操作 disabled/无写入。按货位导出与长期 actual 调整入口已接线，不据此宣称完整主流程。 |
| `xvfb-run -a node --test tests/e2e/original-ui-hold-sale.e2e.test.cjs` | **2/2 通过** | P1 通过真实 UI 明确选 LOC-A，创建挂单→确认成交；UI 生成稳定 `SALE-${SHA256(holdEventId)}`，同 ID 重试为 duplicate，只留一笔 sale。P2 不选具体货位；挂单和 sale 均保留 null、全店应有 10→8、未盘实盘仍 null、LOC-A 不生成覆盖。 |
| `xvfb-run -a node --test tests/e2e/original-ui-scan-count.e2e.test.cjs` | **2/2 通过** | 真实扫码表单各记一件，手动 `append` 输入 2 后 SQLite 事件数量字段保存累计实盘 3；分别验证 LOC-A 与 null，数据库事件有 scope、货位与 ID，reload 后 ReadModel/默认页仍显示。P2 只有 LOC-A 映射也不推断位置；null 不形成 LOC-A 完整覆盖。 |
| `xvfb-run -a node --test tests/e2e/original-ui-finish-round-double-actual.e2e.test.cjs` | **0/1 失败** | IPC/ReadRound 预检已读到冻结 archiveId、9 与 5 的产品字段；默认历史列表点击 archiveId 后，详情未显示 P-2，UI feedback 为 **“历史快照读取失败：roundData is not defined”**。因此默认 UI 历史双值呈现、缺值 fail-closed 和不回填 live actual 未验证通过；SQLite 与契约层通过不能替代它。 |

扫码/手动 E2E 第一次运行为 0/2：实际 `count_event.quantity_units` 保存的是 append 后累计值 3，不是输入增量 2；测试按 UI 输入与已盘 1 + 追加 2 的语义校准后，最终复跑 2/2。没有将该数据模型表现记为产品失败。

历史双值 E2E 的首轮使用归档详情按钮后等待 30 秒仍无产品行；按 `ReadRound.archiveId` 定位并将诊断等待缩至 7 秒后复跑，得到上表实际 feedback。该错误属于默认 renderer 历史打开路径；QA 未修改产品实现。

### SQLite 生命周期与数据库检查

新增与现有破坏性用例均使用内存或每例隔离临时 SQLite；Electron E2E 只使用临时 user-data-dir，并在 `finally` 关闭/移除。本轮双值和扫码 E2E 均实际断言 `PRAGMA integrity_check = ok`、`foreign_key_check = []`；双值删除归档后又读回长期 `inventory_balance.actual=5`。migration smoke 只对当前 v1/v2 全新内存库实测，不等于迁移回滚、故障注入或升级旧数据库验收。

## 新增 database-deslop 风险的验证状态

审计提出 completed records 的重复事件旁路及主/备用快照契约错位。本轮查到的迁移只有 `001-initial-schema.js`、`002-archive-tombstone.js`；`sqlite-migration-smoke` 实际检查 migration 版本 1/2，**没有发现或运行针对上述新风险的专用迁移/隔离回归测试**。`sqlite-commandbus-lifecycle` 13/13 与 `round-archive-snapshot` 1/1 提供相邻证据，但没有覆盖审计所说的 bypass 场景；该风险继续标记为**未验证/待架构给出明确测试入口**。架构审计和实现方报告不计作 QA 通过。

## 历史结果与其他执行单元（不并入本轮 QA 统计）

- 较早 README 曾记录 `readmodel-round-shape` 3/9；本轮重新实测为 13/13。旧 3/9 是历史基线，不是当前结果。
- 较早记录 canonical 内部 `canonical-ui.e2e.test.cjs` 1/1 与 38/38 定向集合；本轮未重跑。它们是内部联调/历史证据，不计入本轮默认 Electron 产品 E2E。
- 架构执行单元另有挂单 E2E 2/2 报告；不并入 QA 结果。本轮 QA 已独立运行同一挂单文件并得到 2/2。
- `npm test` 对旧 localStorage 原型的 4/6 是早前记录，本轮未运行；不用于当前 SQLite/默认 Electron 结论。

## 未验证项与结论

当前**未完成整体验收**。明确通过项见上表；默认历史 UI 的 `roundData is not defined` 是已复现阻塞。completed records 重复事件旁路/主备快照错位、快速连续扫码 10 次、并发 revision 冲突、备份恢复故障、迁移失败回滚、完整导入→盘点→复核→结轮→历史主流程、全量套件及 Windows 离线包均未在本轮验证。

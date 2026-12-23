'use strict';

// 第06页 盘点记录：统一列表、四标签只读快照、六表导出与授权重开（隔离临时库）。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ExcelJS = require('exceljs');
const { DatabaseManager } = require('../../src/main/database.js');
const { CommandBus } = require('../../src/main/command-bus.js');
const { createDomainRegistry } = require('../../src/main/domain-registry.js');
const { createPermissionService } = require('../../src/main/permission-service.js');

function createHarness(t, dbPath, dir) {
  const state = { manager: new DatabaseManager(dbPath), seq: 0 };
  const buildBus = () => {
    state.permissionService = createPermissionService({ databaseManager: state.manager });
    const domain = createDomainRegistry({ databaseManager: state.manager, userDataPath: dir, permissionService: state.permissionService });
    state.bus = new CommandBus({
      databaseManager: state.manager, domain,
      systemHandlers: { editPermission: payload => state.permissionService.editPermission(payload) }
    });
  };
  buildBus();
  const api = {
    state,
    get db() { return state.manager.db; },
    get revision() { return state.manager.revision; },
    async call(command, fields = {}, expectOk = true) {
      const readOnly = command === 'readModel' || command === 'previewLedger' || command === 'readRound';
      const payload = readOnly ? { ...fields } : { ...fields, requestId: fields.requestId || `req-r06-${++state.seq}`, expectedRevision: fields.expectedRevision ?? state.manager.revision };
      const res = await state.bus.dispatch(command, payload);
      if (expectOk) assert.equal(res.ok, true, `${command} 预期成功，实际失败：${JSON.stringify(res.error)}`);
      return res;
    },
    async records(filters) {
      const res = await api.call('readModel', { view: 'records', ...(filters ? { filters } : {}) });
      return res.data;
    },
    async importJd(rows, roundName = '06测试盘点') {
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('京东账面');
      ws.addRow(['条码/简码', '商品名称', '库存', '门店零售价(元)', '平均进货价', '货号', '商品类型', '店内末级品类']);
      for (const row of rows) ws.addRow(row);
      const fileData = Buffer.from(await wb.xlsx.writeBuffer());
      const preview = await api.call('previewLedger', { fileName: 'jd-06.xlsx', fileData });
      assert.equal(preview.data.acceptedRows, rows.length);
      const commit = await api.call('commitLedger', { previewToken: preview.data.previewToken, roundName });
      return commit.data.roundId;
    },
    async finishWithReview(roundId, scopeId) {
      await api.call('pauseRound', { roundId });
      const m = (await api.call('readModel', { view: 'reconcile' })).data;
      const items = m.products.filter(r => r.requiresReview && !r.isReviewed).map(r => ({ productId: r.productId, reviewFingerprint: r.reconcileFingerprint }));
      if (items.length) await api.call('reviewItem', { roundId, source: 'reconcile', mode: 'review', status: 'approved', items, confirmMissingZero: true });
      return api.call('finishRound', { roundId, source: 'reconcile', confirmed: true, confirmedScopeIds: [scopeId] });
    }
  };
  return api;
}
function makeTemp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shishu-records06-'));
  t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });
  return { dir, dbPath: path.join(dir, 'inventory.sqlite') };
}
const rowsBase = () => [
  ['A001', '商品A', '4', '100.00', '60.00', 'SKU-A', '标品', '羽毛球拍'],
  ['B002', '商品B', '2', '200.00', '120.00', 'SKU-B', '标品', '羽毛球拍']
];

test('06 列表同表展示活动轮与已结束归档、最新置顶、11 列口径与筛选', async t => {
  const { dir, dbPath } = makeTemp(t);
  const api = createHarness(t, dbPath, dir);
  t.after(() => { try { api.state.manager.close(); } catch {} });
  const roundId = await api.importJd(rowsBase(), '06列表测试');
  const scopeId = (await api.call('readModel', { view: 'scan' })).data.availableScopes[0].scopeId;

  await api.call('scanEntry', { barcodeRaw: 'A001', quantity: 1 });
  await api.call('scanEntry', { barcodeRaw: 'A001', quantity: 1 });
  let model = await api.records();
  assert.equal(model.rounds.length, 1);
  let active = model.rounds[0];
  assert.equal(active.roundId, roundId);
  assert.equal(active.state, 'open');
  assert.equal(active.active, true);
  assert.equal(active.scanCount, 2, '扫描次数按 03 有效扫码流水计');
  assert.equal(active.bookQtyMilli, 6000, '账面件数 4+2');
  assert.equal(active.actualUnits, 2, '实盘件数 2');
  assert.equal(active.differenceItemCount, 1, '仅 A 盘亏 2 为差异项；B 漏扫不伪造差异');
  assert.equal(active.retailDifferenceCents, -20000, '-2×100 元 = -20000 分');
  assert.equal(active.costDifferenceCents, -12000, '-2×60 元 = -12000 分');
  assert.equal(active.canReopen, false);
  assert.equal(model.reopenableRoundId, null, '有活动轮时不可重开');

  await api.finishWithReview(roundId, scopeId);
  model = await api.records();
  assert.equal(model.rounds.length, 1);
  const done = model.rounds[0];
  assert.equal(done.state, 'completed');
  assert.equal(done.active, false);
  assert.equal(done.scanCount, 2);
  assert.equal(done.actualUnits, 2);
  assert.equal(done.differenceItemCount, 2, 'A 盘亏 2、B 漏扫核实无货后盘亏 2');
  assert.equal(done.retailDifferenceCents, -60000, '(-2×100)+(-2×200)=-600 元');
  assert.equal(done.costDifferenceCents, -36000, '(-2×60)+(-2×120)=-360 元');
  assert.equal(done.canReopen, true);
  assert.equal(model.reopenableRoundId, roundId);

  const filtered = await api.records({ query: '列表测试', status: 'completed', dateFrom: done.date, dateTo: done.date });
  assert.equal(filtered.rounds.length, 1);
  assert.equal(filtered.rounds[0].roundId, roundId);
  assert.equal((await api.records({ status: 'open' })).rounds.length, 0);
  assert.equal((await api.records({ query: '不存在' })).rounds.length, 0);

  // 旧字段 availableArchives 保持兼容
  assert.equal(model.availableArchives.length, 1);
  assert.equal(model.availableArchives[0].roundId, roundId);
});

test('06 已结束详情冻结 04/03/05 只读数据；六表导出走 round-workbook 通道', async t => {
  const { dir, dbPath } = makeTemp(t);
  const api = createHarness(t, dbPath, dir);
  t.after(() => { try { api.state.manager.close(); } catch {} });
  const roundId = await api.importJd(rowsBase(), '06导出测试');
  const scopeId = (await api.call('readModel', { view: 'scan' })).data.availableScopes[0].scopeId;
  await api.call('scanEntry', { barcodeRaw: 'A001', quantity: 1 });
  await api.call('scanEntry', { barcodeRaw: 'A001', quantity: 1 });
  await api.finishWithReview(roundId, scopeId);

  const readRound = await api.call('readRound', { roundId });
  const archive = readRound.data.archiveSnapshot;
  assert.ok(archive.pageSnapshots.ledger.products.length === 2, '账面库存冻结页存在');
  assert.ok(archive.pageSnapshots.ledger.ledgerItems, '账面冻结行存在');
  assert.ok(Array.isArray(archive.pageSnapshots.scan.scanFlow) && archive.pageSnapshots.scan.scanFlow.length === 2, '扫码记录冻结 2 条流水');
  assert.equal(archive.pageSnapshots.scan.scanSummary.scanCount, 2);
  assert.ok(archive.pageSnapshots.reconcile.products.length === 2, '差异明细冻结页存在');

  const frozenReconcile = (await api.call('readModel', { view: 'reconcile', roundId })).data;
  assert.equal(frozenReconcile.products.length, 2);
  assert.equal(frozenReconcile.reconcileSummary.totals.skuCount, 2);
  assert.equal(frozenReconcile.reconcileSummary.unconfirmedMissing.skuCount, 0);

  const exported = await api.call('exportReport', { kind: 'round-workbook', roundId, confirmed: true, scope: { template: 'records-six' } });
  assert.ok(exported.data.filePath.endsWith('.xlsx'));
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(exported.data.filePath);
  assert.deepEqual(workbook.worksheets.map(ws => ws.name), ['使用说明', '账面库存', '扫码录入', '差异比对', '异常项', '差异汇总']);
  const headerOf = name => workbook.getWorksheet(name).getRow(1).values.slice(1).map(v => String(v ?? ''));
  assert.deepEqual(headerOf('账面库存'), ['序号', '条码', '款号', '品名', '品类', '商品类型', '属性', '账面数量', '零售价', '会员价', '进货价', '备注']);
  assert.deepEqual(headerOf('扫码录入'), ['序号', '条码', '款号', '品名', '品类', '账面数量', '本次数量', '同码累计', '当前差异', '零售价', '进货价', '状态', '备注', '时间']);
  assert.deepEqual(headerOf('差异比对'), ['序号', '条码', '款号', '品名', '品类', '账面数量', '实盘数量', '差异', '零售价', '差异金额', '进货价', '差异成本', '状态', '处理提示', '异常标注', '备注', '核对']);
  assert.equal(workbook.getWorksheet('账面库存').rowCount, 3);
  assert.equal(workbook.getWorksheet('扫码录入').rowCount, 3);
  assert.equal(workbook.getWorksheet('差异比对').rowCount, 3);
  assert.ok(workbook.getWorksheet('异常项').rowCount >= 3, '异常项包含盘亏与漏扫核实行');
  const guideText = Array.from({ length: workbook.getWorksheet('使用说明').rowCount - 1 }, (_, i) => workbook.getWorksheet('使用说明').getRow(i + 2).values.join(' ')).join('\n');
  assert.match(guideText, /冻结归档快照/);
  const summaryText = Array.from({ length: workbook.getWorksheet('差异汇总').rowCount }, (_, i) => workbook.getWorksheet('差异汇总').getRow(i + 1).values.join(' ')).join('\n');
  assert.match(summaryText, /合计/);
  assert.match(summaryText, /盘亏合计/);
  assert.match(summaryText, /分类汇总/);

  // 未传 scope 时保持旧工作表契约，避免破坏旧测试
  const legacy = await api.call('exportReport', { kind: 'round-workbook', roundId, confirmed: true });
  const legacyWorkbook = new ExcelJS.Workbook();
  await legacyWorkbook.xlsx.readFile(legacy.data.filePath);
  assert.ok(legacyWorkbook.getWorksheet('审核记录'));
  assert.ok(legacyWorkbook.getWorksheet('营业变动'));
});

test('06 授权重开：仅无活动轮时可重开最近一次；保留旧版本；02 再次结束前不变；可继续累计并再次结束', async t => {
  const { dir, dbPath } = makeTemp(t);
  const api = createHarness(t, dbPath, dir);
  t.after(() => { try { api.state.manager.close(); } catch {} });
  const roundId = await api.importJd(rowsBase(), '06重开测试');
  const scopeId = (await api.call('readModel', { view: 'scan' })).data.availableScopes[0].scopeId;
  const activeInventory = (await api.call('readModel', { view: 'inventory' })).data;
  const productA = activeInventory.products.find(p => p.skuCode === 'SKU-A');
  const productB = activeInventory.products.find(p => p.skuCode === 'SKU-B');
  // 02 原有实际库存（隔离测试库内准备上一轮长期余额）
  await api.call('editPermission', { action: 'unlock', password: '1234' });
  await api.call('adjustInventoryBalance', { productId: productA.productId, locationId: null, deltaUnits: 4, reason: '06重开测试初始余额' });
  await api.call('adjustInventoryBalance', { productId: productB.productId, locationId: null, deltaUnits: 2, reason: '06重开测试初始余额' });
  await api.call('editPermission', { action: 'lock' });
  await api.call('scanEntry', { barcodeRaw: 'A001', quantity: 1 });
  await api.call('scanEntry', { barcodeRaw: 'A001', quantity: 1 });
  await api.finishWithReview(roundId, scopeId);

  const actualBefore = (await api.call('readModel', { view: 'inventory' })).data.products.map(p => [p.productId, p.actualPhysicalUnits]).sort();
  assert.equal(new Map(actualBefore).get(productA.productId), 2, '02 实际库存按可信实盘同步 A=2（合并 02 同步口径）');
  assert.equal(new Map(actualBefore).get(productB.productId), 0, '02 实际库存按已确认无货同步 B=0（合并 02 同步口径）');

  // 未解锁权限拒绝重开
  const denied = await api.call('reopenRound', { roundId }, false);
  assert.equal(denied.ok, false);
  assert.equal(denied.error.code, 'PERMISSION');
  assert.equal((await api.call('readModel', { view: 'inventory' })).data.products.find(p => p.productId === productA.productId).actualPhysicalUnits, 2);

  await api.call('editPermission', { action: 'unlock', password: '1234' });
  const reopened = await api.call('reopenRound', { roundId });
  const newRoundId = reopened.data.roundId;
  assert.notEqual(newRoundId, roundId);
  assert.equal(reopened.data.state, 'open');
  assert.equal(reopened.data.reopenedFromRoundId, roundId);
  assert.equal(reopened.data.roundName, '06重开测试（重开）');

  // 旧版本仍保留在可见归档，且冻结摘要未变
  const visibleArchives = api.db.prepare('SELECT archive_id AS roundId FROM visible_round_archive ORDER BY frozen_at DESC').all();
  assert.deepEqual(visibleArchives.map(row => row.roundId), [roundId]);
  const oldRound = (await api.call('readRound', { roundId })).data;
  assert.equal(oldRound.state, 'completed');
  const oldFrozenReconcile = (await api.call('readModel', { view: 'reconcile', roundId })).data;
  assert.equal(oldFrozenReconcile.reconcileSummary.totals.retailDifferenceCents, -60000);

  // 新活动轮继承旧流水/计数/审核并显示最新置顶
  let list = await api.records();
  assert.equal(list.rounds.length, 2);
  assert.equal(list.rounds[0].roundId, newRoundId, '新重开活动轮最新置顶');
  assert.equal(list.rounds[0].active, true);
  assert.equal(list.rounds[0].scanCount, 2, '继承 03 流水扫描次数');
  assert.equal(list.rounds[0].actualUnits, 2);
  assert.equal(list.rounds[1].roundId, roundId);
  assert.equal(list.rounds[1].canReopen, false, '有活动轮时旧版本不可重开');

  const activeScan = (await api.call('readModel', { view: 'scan' })).data;
  assert.equal(activeScan.round.roundId, newRoundId);
  assert.equal(activeScan.scanFlow.filter(e => !e.deletedAt).length, 2, '03 流水延续旧序号');
  const newRoundScopeId = activeScan.availableScopes[0]?.scopeId || scopeId;
  const activeReconcile = (await api.call('readModel', { view: 'reconcile' })).data;
  assert.equal(activeReconcile.products.length, 2);
  assert.equal(activeReconcile.products.find(p => p.skuCode === 'SKU-A').physicalQtyUnits, 2);
  assert.equal(activeReconcile.products.find(p => p.skuCode === 'SKU-B').confirmedMissing, true, '旧版本已核实无货状态延续');

  // 02 在再次结束前不变
  const actualDuring = (await api.call('readModel', { view: 'inventory' })).data.products.map(p => [p.productId, p.actualPhysicalUnits]).sort();
  assert.deepEqual(actualDuring, actualBefore, '重开后 02 实际库存保持旧结轮值，不因重开回退或改变');

  // 重开期间不能再次重开其他/历史（已有活动轮）
  const blocked = await api.call('reopenRound', { roundId }, false);
  assert.equal(blocked.ok, false);
  assert.equal(blocked.error.code, 'CONFLICT');

  // 补扫 B 1 件；此时仍未结束，02 不变
  await api.call('scanEntry', { barcodeRaw: 'B002', quantity: 1 });
  const actualAfterScan = (await api.call('readModel', { view: 'inventory' })).data.products.map(p => [p.productId, p.actualPhysicalUnits]).sort();
  assert.deepEqual(actualAfterScan, actualBefore, '补扫未结束前 02 不变');

  // 再次结束：新实际库存生效；旧版本和新版本同时存在
  await api.call('pauseRound', { roundId: newRoundId });
  let m = (await api.call('readModel', { view: 'reconcile' })).data;
  const items = m.products.filter(r => r.requiresReview && !r.isReviewed).map(r => ({ productId: r.productId, reviewFingerprint: r.reconcileFingerprint }));
  if (items.length) await api.call('reviewItem', { roundId: newRoundId, source: 'reconcile', mode: 'review', status: 'approved', items, confirmMissingZero: true });
  await api.call('finishRound', { roundId: newRoundId, source: 'reconcile', confirmed: true, confirmedScopeIds: [newRoundScopeId] });

  const actualAfterFinish = (await api.call('readModel', { view: 'inventory' })).data.products.map(p => [p.productId, p.actualPhysicalUnits]).sort();
  assert.deepEqual(actualAfterFinish, [[productA.productId, 2], [productB.productId, 1]].sort(), '重开轮再次结束后按 02 可信实盘同步（A=2、B=补扫 1）');

  list = await api.records();
  assert.equal(list.rounds.length, 2);
  assert.equal(list.rounds[0].roundId, newRoundId);
  assert.equal(list.rounds[0].canReopen, true, '新版本为最近一次已结束，可重开');
  assert.equal(list.rounds[1].roundId, roundId);
  assert.equal(list.rounds[1].canReopen, false, '旧版本不可重开');
  assert.equal(list.rounds[0].actualUnits, 3);
  assert.equal(list.rounds[1].actualUnits, 2, '旧版本实盘件数保持冻结值');

  // 旧版本冻结快照仍不变
  const oldAgain = (await api.call('readRound', { roundId })).data;
  assert.equal(oldAgain.archiveSnapshot.pageSnapshots.scan.scanSummary.scanCount, 2);
  const oldAgainFrozen = (await api.call('readModel', { view: 'reconcile', roundId })).data;
  assert.equal(oldAgainFrozen.reconcileSummary.totals.retailDifferenceCents, -60000);
  const newRead = (await api.call('readRound', { roundId: newRoundId })).data;
  assert.equal(newRead.state, 'completed');
  assert.equal(newRead.archiveSnapshot.pageSnapshots.scan.scanSummary.scanCount, 3, '新版本冻结流水含旧 2 条 + 新补扫 1 条');

  // 非最近一次已结束的旧版本不可重开
  await api.call('editPermission', { action: 'unlock', password: '1234' });
  const nonLatest = await api.call('reopenRound', { roundId }, false);
  assert.equal(nonLatest.ok, false);
  assert.equal(nonLatest.error.code, 'CONFLICT');
  const latestAgain = await api.call('reopenRound', { roundId: newRoundId });
  assert.equal(latestAgain.ok, true);
  assert.equal(latestAgain.data.roundName, '06重开测试（重开2）', '再次重开版本号递增');
});
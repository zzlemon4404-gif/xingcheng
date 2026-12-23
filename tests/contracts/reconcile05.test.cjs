'use strict';

// 第05页 差异对账：基于真实 SQLite + CommandBus + 权限服务的契约测试（隔离临时目录）。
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

const COLUMNS = [
  '序号', '条码', '款号', '品名', '品类', '账面数量', '实盘数量', '差异', '零售价',
  '差异金额', '进货价', '差异成本', '状态', '处理提示', '异常标注', '备注', '核对'
];
const STATUSES = ['相符', '盘盈', '盘亏', '漏扫', '陌生', '未处理'];

function createHarness(t, dbPath, dir) {
  const state = {
    manager: new DatabaseManager(dbPath),
    seq: 0
  };
  const buildBus = () => {
    state.permissionService = createPermissionService({ databaseManager: state.manager });
    const domain = createDomainRegistry({
      databaseManager: state.manager,
      userDataPath: dir,
      permissionService: state.permissionService
    });
    state.bus = new CommandBus({
      databaseManager: state.manager,
      domain,
      systemHandlers: { editPermission: payload => state.permissionService.editPermission(payload) }
    });
  };
  buildBus();
  const api = {
    state,
    get manager() { return state.manager; },
    get db() { return state.manager.db; },
    restart() {
      state.manager.close();
      state.manager = new DatabaseManager(dbPath);
      buildBus();
    },
    async call(command, fields = {}, expectOk = true) {
      const readOnly = command === 'readModel' || command === 'previewLedger' || command === 'readRound';
      const payload = readOnly ? { ...fields } : {
        ...fields,
        requestId: fields.requestId || `req-r05-${++state.seq}`,
        expectedRevision: fields.expectedRevision ?? state.manager.revision
      };
      const res = await state.bus.dispatch(command, payload);
      if (expectOk) assert.equal(res.ok, true, `${command} 预期成功，实际失败：${JSON.stringify(res.error)}`);
      return res;
    },
    async reconcile(roundId) {
      const res = await api.call('readModel', { view: 'reconcile', ...(roundId ? { roundId } : {}) });
      return res.data;
    },
    async importJd(rows, roundName = '05测试盘点') {
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('京东账面');
      ws.addRow(['条码/简码', '商品名称', '库存', '门店零售价(元)', '平均进货价', '货号', '商品类型', '店内末级品类']);
      for (const row of rows) ws.addRow(row);
      const fileData = Buffer.from(await wb.xlsx.writeBuffer());
      const preview = await api.call('previewLedger', { fileName: 'jd-05.xlsx', fileData });
      assert.equal(preview.data.acceptedRows, rows.length, 'JD 合成账簿应全部可接收');
      const commit = await api.call('commitLedger', { previewToken: preview.data.previewToken, roundName });
      return commit.data.roundId;
    }
  };
  if (t) t.after(() => {
    try { state.manager.close(); } catch {}
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  });
  return api;
}

function makeTemp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shishu-reconcile05-'));
  return { dir, dbPath: path.join(dir, 'inventory.sqlite'), t };
}

async function scanTimes(api, roundId, scopeId, barcode, times) {
  for (let i = 0; i < times; i += 1) {
    await api.call('scan', { roundId, scopeId, locationId: null, barcodeRaw: barcode });
  }
}

const baseRows = () => [
  ['A001', '羽毛球拍A', '4', '100.00', '60.00', 'SKU-A', '标品', '雷霆AXFORCE'],
  ['B002', '羽毛球拍B', '5', '200.00', '120.00', 'SKU-B', '标品', '战戟HALBERTEC'],
  ['C003', '羽毛球服C', '3', '80.00', '40.00', 'SKU-C', '标品', '男装'],
  ['D004', '羽毛球鞋D', '6', '300.00', '180.00', 'SKU-D', '标品', '鞋类'],
  ['E005', '手胶缺零售E', '2', '', '10.00', 'SKU-E', '标品', '配件'],
  ['F006', '零元配件F', '1', '0', '0', 'SKU-F', '标品', '配件'],
  ['G007', '护管非标G', '2', '50.00', '5.00', 'SKU-G', '非标品', '配件'],
  ['H008', '其他属性H', '3', '40.00', '20.00', 'SKU-H', '非标品', '配件'],
  ['I009', '零库存球线I', '0', '30.00', '12.00', 'SKU-I', '标品', '羽毛球线']
];

test('05 空轮次也返回定版 17 列、六状态与门控结构；上游未接通如实标注', async () => {
  const { dir, dbPath } = makeTemp();
  const api = createHarness(null, dbPath, dir);
  try {
    const model = await api.reconcile();
    assert.equal(model.round, null);
    assert.deepEqual(model.columns, COLUMNS);
    assert.deepEqual(model.statuses, STATUSES);
    assert.equal(model.upstreamStatus.upstream03Connected, false);
    assert.equal(model.gateStatus.canFinish, false);
    assert.equal(model.permission.unlocked, false);
  } finally {
    api.manager.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('05 实时差异六状态、两级品类、缺价与真 0 区分、服务与属性未确认口径、汇总不混淆', async t => {
  const { dir, dbPath } = makeTemp();
  const api = createHarness(t, dbPath, dir);
  const roundId = await api.importJd(baseRows());
  const m0 = await api.reconcile();
  assert.deepEqual(m0.columns, COLUMNS);
  const scopeId = m0.availableScopes[0].scopeId;

  await scanTimes(api, roundId, scopeId, 'A001', 4);   // 相符
  await scanTimes(api, roundId, scopeId, 'C003', 5);   // 盘盈
  await scanTimes(api, roundId, scopeId, 'D004', 4);   // 盘亏
  await scanTimes(api, roundId, scopeId, 'E005', 3);   // 缺零售盘盈
  await scanTimes(api, roundId, scopeId, 'F006', 2);   // 真 0 价格盘盈
  // G 设属性为“服务”后排除实物；H 设属性为“其他”保持未处理
  const g0 = m0.products.find(r => r.skuCode === 'SKU-G');
  assert.equal(g0.status, '未处理');
  await api.call('editPermission', { action: 'unlock', password: '1234' });
  await api.call('editLedger', { productId: g0.productId, patch: { attribute: '服务' }, reason: '确认为服务' });
  const h0 = m0.products.find(r => r.skuCode === 'SKU-H');
  await api.call('editLedger', { productId: h0.productId, patch: { attribute: '其他' }, reason: '暂列其他待确认' });

  const m = await api.reconcile();
  const by = sku => m.products.find(r => r.skuCode === sku);

  assert.equal(by('SKU-A').status, '相符');
  assert.equal(by('SKU-A').differenceQtyMilli, 0);
  assert.equal(by('SKU-A').retailDifferenceCents, 0);
  assert.equal(by('SKU-A').costDifferenceCents, 0);
  assert.equal(by('SKU-A').requiresReview, false);

  assert.equal(by('SKU-I').status, '相符');
  assert.equal(by('SKU-I').implicitZero, true);
  assert.equal(by('SKU-I').physicalQtyUnits, 0);

  assert.equal(by('SKU-B').status, '漏扫');
  assert.equal(by('SKU-B').physicalQtyUnits, null, '未核实漏扫实盘不能伪造为 0');
  assert.equal(by('SKU-B').differenceQtyMilli, null);
  assert.equal(by('SKU-B').retailDifferenceCents, null);

  assert.equal(by('SKU-C').status, '盘盈');
  assert.equal(by('SKU-C').differenceQtyMilli, 2000);
  assert.equal(by('SKU-C').retailDifferenceCents, 16000);
  assert.equal(by('SKU-C').costDifferenceCents, 8000);

  assert.equal(by('SKU-D').status, '盘亏');
  assert.equal(by('SKU-D').differenceQtyMilli, -2000);
  assert.equal(by('SKU-D').retailDifferenceCents, -60000);

  assert.equal(by('SKU-E').retailPriceDecimal, null);
  assert.equal(by('SKU-E').retailDifferenceCents, null, '零售价缺失为待补不当 0');
  assert.equal(by('SKU-E').costDifferenceCents, 1000);

  assert.equal(by('SKU-F').retailDifferenceCents, 0, '0.00 是真 0 正常计入');
  assert.equal(by('SKU-F').costDifferenceCents, 0);

  assert.equal(by('SKU-G').isServiceExcluded, true);
  assert.equal(by('SKU-G').requiresReview, false, '服务排除项无需核对');

  assert.equal(by('SKU-H').status, '未处理');
  assert.equal(by('SKU-H').isServiceExcluded, false);
  assert.equal(by('SKU-H').requiresReview, true, '属性为其他的有账面商品归未处理并纳入核对');

  // 汇总口径：漏扫/陌生/服务/未处理单列，不混入普通净差异；缺价单列 pendingCount
  const sum = m.reconcileSummary;
  const included = m.products.filter(r => !r.isServiceExcluded && ['相符', '盘盈', '盘亏'].includes(r.status));
  const expectedDiffMilli = included.reduce((s, r) => s + r.differenceQtyMilli, 0);
  assert.equal(sum.totals.differenceQtyMilli, expectedDiffMilli);
  assert.equal(sum.unconfirmedMissing.skuCount, 1, '未确认漏扫单列');
  assert.equal(sum.serviceExcluded.skuCount >= 1, true, '服务单列排除');
  assert.ok(sum.totals.retailPendingCount >= 1, '缺零售差额在汇总中单列待补数');
  assert.equal(sum.gainLoss.gain.differenceQtyMilli + sum.gainLoss.loss.differenceQtyMilli, sum.totals.differenceQtyMilli);

  // 两级品类树与两级字段
  assert.equal(by('SKU-A').categoryLevel1, '球拍');
  assert.equal(by('SKU-A').categoryLevel2, '雷霆AXFORCE');
  assert.equal(by('SKU-C').categoryLevel1, '服装');
  assert.ok(by('SKU-A').categoryLevel1Id && by('SKU-A').categoryLevel2Id);
  assert.ok(m.categoryTree.some(c => c.categoryId === by('SKU-A').categoryLevel1Id));
  assert.equal(m.upstreamStatus.upstream03Connected, true, '03 扫码流水已合并，应显示已接通');

  // 服务端 categoryId 过滤
  const filtered = (await api.call('readModel', {
    view: 'reconcile', filters: { categoryId: by('SKU-A').categoryLevel1Id }
  })).data;
  assert.ok(filtered.products.length >= 2);
  assert.ok(filtered.products.every(r => r.categoryLevel1 === '球拍'));
  assert.ok(filtered.filteredSummary, '带筛选参数返回筛选范围汇总');
});

test('05 漏扫确认、批量核对保护、原子回滚、受影响 SKU 失效、撤销与重启持久化、权限复位', async t => {
  const { dir, dbPath } = makeTemp();
  const api = createHarness(t, dbPath, dir);
  const roundId = await api.importJd(baseRows());
  const m0 = await api.reconcile();
  const scopeId = m0.availableScopes[0].scopeId;
  await scanTimes(api, roundId, scopeId, 'A001', 4);
  await scanTimes(api, roundId, scopeId, 'C003', 5);
  await scanTimes(api, roundId, scopeId, 'D004', 4);

  let m = await api.reconcile();
  const row = sku => m.products.find(r => r.skuCode === sku);
  const b = row('SKU-B');
  assert.equal(b.status, '漏扫');

  // 漏扫未明确确认无货不能核对记 0
  const denied = await api.call('reviewItem', {
    roundId, source: 'reconcile', mode: 'review', status: 'approved',
    productId: b.productId, reviewFingerprint: b.reconcileFingerprint
  }, false);
  assert.equal(denied.ok, false);
  assert.equal(denied.error.code, 'VALIDATION');

  // 批量中混入一个错误指纹 -> 整批原子回滚，任何人都不写核对
  const c = row('SKU-C');
  const badBatch = await api.call('reviewItem', {
    roundId, source: 'reconcile', mode: 'review', status: 'approved',
    items: [
      { productId: c.productId, reviewFingerprint: c.reconcileFingerprint },
      { productId: row('SKU-D').productId, reviewFingerprint: 'wrong-fingerprint' }
    ]
  }, false);
  assert.equal(badBatch.ok, false);
  assert.equal(badBatch.error.code, 'CONFLICT');
  m = await api.reconcile();
  assert.equal(m.products.find(r => r.skuCode === 'SKU-C').isReviewed, false, '冲突回滚后其他商品不得被核对');

  // 批量不传 confirmMissingZero -> 跳过漏扫，其他照核
  const batchTargets = m.products.filter(r => ['SKU-C', 'SKU-D', 'SKU-B'].includes(r.skuCode));
  const batchRes = await api.call('reviewItem', {
    roundId, source: 'reconcile', mode: 'review', status: 'approved',
    items: batchTargets.map(r => ({ productId: r.productId, reviewFingerprint: r.reconcileFingerprint }))
  });
  assert.ok(batchRes.data.skippedMissingProductIds.includes(row('SKU-B').productId));
  m = await api.reconcile();
  assert.equal(row('SKU-C').isReviewed, true);
  assert.equal(row('SKU-D').isReviewed, true);
  assert.equal(row('SKU-B').status, '漏扫');
  assert.equal(row('SKU-B').physicalQtyUnits, null);

  // 数据变化只失效受影响 SKU：多扫 D 一件 -> D 失效，C 保持已核对
  await scanTimes(api, roundId, scopeId, 'D004', 1);
  m = await api.reconcile();
  assert.equal(row('SKU-C').reviewState, 'approved');
  assert.equal(row('SKU-D').reviewState, 'invalidated');
  assert.equal(row('SKU-D').isReviewed, false);

  // 标注与备注修改不失效已核对的 C；核对指纹不含备注/标注
  const fpC = row('SKU-C').reconcileFingerprint;
  await api.call('reviewItem', {
    roundId, source: 'reconcile', mode: 'annotate', productId: row('SKU-C').productId, mark: '疑似卖出', note: '柜台已复核，小票待查'
  });
  m = await api.reconcile();
  assert.equal(row('SKU-C').isReviewed, true);
  assert.equal(row('SKU-C').reconcileFingerprint, fpC, '核对指纹不含标注与备注');
  assert.equal(row('SKU-C').mark, '疑似卖出');
  assert.equal(row('SKU-C').note, '柜台已复核，小票待查');

  // 撤销核对 -> 回到未核对且物理数量不变；重启后仍有效
  const dId = row('SKU-D').productId;
  await api.call('reviewItem', {
    roundId, source: 'reconcile', mode: 'revoke', productId: c.productId, reason: '测试撤销'
  });
  m = await api.reconcile();
  assert.equal(row('SKU-C').isReviewed, false);
  assert.equal(row('SKU-C').reviewState, 'none');

  // 重启前解锁权限，重启后必须恢复锁定，但核对/实盘确认保留
  await api.call('editPermission', { action: 'unlock', password: '1234' });
  assert.equal((await api.reconcile()).permission.unlocked, true);
  m = await api.reconcile();
  const bNow = row('SKU-B');
  await api.call('reviewItem', {
    roundId, source: 'reconcile', mode: 'review', status: 'approved',
    productId: bNow.productId, reviewFingerprint: bNow.reconcileFingerprint, confirmMissingZero: true
  });
  // C 再次核对
  m = await api.reconcile();
  const cNow = row('SKU-C');
  await api.call('reviewItem', {
    roundId, source: 'reconcile', mode: 'review', status: 'approved',
    productId: cNow.productId, reviewFingerprint: cNow.reconcileFingerprint
  });

  api.restart();
  m = await api.reconcile();
  const byPid = pid => m.products.find(r => r.productId === pid);
  assert.equal(m.permission.unlocked, false, '重启后权限必须恢复仅查看');
  assert.equal(byPid(bNow.productId).physicalQtyUnits, 0, '重启后确认无货的实盘 0 不被覆盖');
  assert.equal(byPid(bNow.productId).status, '盘亏');
  assert.equal(byPid(bNow.productId).confirmedMissing, true);
  assert.equal(byPid(bNow.productId).isReviewed, true, '重启后核对状态保留');
  assert.equal(byPid(cNow.productId).note, '柜台已复核，小票待查', '重启后备注保留');
  assert.equal(byPid(cNow.productId).mark, '疑似卖出', '重启后标注保留');

  // 锁定状态下 05 授权修正被拒
  const lockedAdj = await api.call('adjustCount', {
    roundId, source: 'reconcile', productId: dId, action: 'set-total', quantity: 6, reason: '未解锁尝试修正'
  }, false);
  assert.equal(lockedAdj.ok, false);
  assert.equal(lockedAdj.error.code, 'PERMISSION');
  assert.equal((await api.reconcile()).products.find(r => r.productId === dId).physicalQtyUnits, 5);
});

test('05 已扫完授权实盘修正不增扫码次数、属性确认后联动、阶段可逆切换、结束门控与归档冻结只读', async t => {
  const { dir, dbPath } = makeTemp();
  const api = createHarness(t, dbPath, dir);
  const roundId = await api.importJd(baseRows());
  let m = await api.reconcile();
  const scopeId = m.availableScopes[0].scopeId;
  await scanTimes(api, roundId, scopeId, 'A001', 4);
  await scanTimes(api, roundId, scopeId, 'C003', 5);
  await scanTimes(api, roundId, scopeId, 'D004', 4);
  await scanTimes(api, roundId, scopeId, 'E005', 3);
  await scanTimes(api, roundId, scopeId, 'F006', 2);

  await api.call('editPermission', { action: 'unlock', password: '1234' });
  m = await api.reconcile();
  // 把 G 确认为实物（非标品 -> 实物后联动可修正实盘）或设为服务；此处把 G 设为服务，H 改为实物并修正账面
  const gId = m.products.find(r => r.skuCode === 'SKU-G').productId;
  await api.call('editLedger', { productId: gId, patch: { attribute: '服务' }, reason: '核实为穿线服务' });
  const hId = m.products.find(r => r.skuCode === 'SKU-H').productId;
  await api.call('editLedger', { productId: hId, patch: { attribute: '实物' }, reason: '核实为实物手胶' });

  // 陌生扫码两条（未关联）必须立即以陌生行出现在 05 并阻断门控
  await scanTimes(api, roundId, scopeId, 'S999', 2);
  m = await api.reconcile();
  const unresolved = m.products.find(r => r.isUnresolvedStranger && r.barcode === 'S999');
  assert.ok(unresolved, '未关联陌生扫码必须出现在 05 陌生行');
  assert.equal(unresolved.status, '陌生');
  assert.equal(unresolved.physicalQtyUnits, 2);
  assert.equal(unresolved.hasLedger, false);
  assert.equal(m.gateStatus.canFinish, false);

  // 阶段直接可逆切换不弹确认（命令层无确认字段要求）
  m = await api.reconcile();
  await api.call('finishRound', { roundId, source: 'reconcile', confirmed: true, confirmedScopeIds: [scopeId] }, false);
  assert.equal((await api.reconcile()).round.state, 'open', '扫码中结束必须被 05 门控拦截');
  await api.call('pauseRound', { roundId });
  assert.equal((await api.reconcile()).round.state, 'paused');
  await api.call('resumeRound', { roundId });
  assert.equal((await api.reconcile()).round.state, 'open');
  await api.call('pauseRound', { roundId });
  assert.equal((await api.reconcile()).round.state, 'paused');

  // paused 阶段授权修正实盘：H 实盘改为 3，不新增 scan 事件
  const scanCountBefore = Number(api.db.prepare("SELECT COUNT(*) AS c FROM count_event WHERE round_id=? AND event_type='scan'").get(roundId).c);
  await api.call('adjustCount', { roundId, source: 'reconcile', productId: hId, action: 'set-total', quantity: 3, reason: '货架复核实盘 3 件' });
  const scanCountAfter = Number(api.db.prepare("SELECT COUNT(*) AS c FROM count_event WHERE round_id=? AND event_type='scan'").get(roundId).c);
  assert.equal(scanCountAfter, scanCountBefore, '05 实盘修正不得新增扫码次数');
  const corrEvent = api.db.prepare("SELECT event_type, quantity_units, details_json FROM count_event WHERE round_id=? AND event_type='set-total' ORDER BY recorded_at DESC, event_id DESC LIMIT 1").get(roundId);
  assert.ok(corrEvent, '授权修正应写入 set-total 流水');
  assert.equal(JSON.parse(corrEvent.details_json).correctionKind, 'physical-qty-correction');
  assert.equal(JSON.parse(corrEvent.details_json).source, 'reconcile');

  // 修正参数非法拒绝（负数、空原因、非实物）
  assert.equal((await api.call('adjustCount', { roundId, source: 'reconcile', productId: hId, action: 'set-total', quantity: -1, reason: '负数' }, false)).ok, false);
  assert.equal((await api.call('adjustCount', { roundId, source: 'reconcile', productId: hId, action: 'set-total', quantity: 3, reason: '  ' }, false)).ok, false);
  assert.equal((await api.call('adjustCount', { roundId, source: 'reconcile', productId: gId, action: 'set-total', quantity: 3, reason: '服务不可改实物实盘' }, false)).ok, false);

  // paused 下未关联陌生无法关联（底层 resolveUnmatched 限 open），先点“还没扫完”回 open 补录关联
  let pendingFin = await api.call('finishRound', { roundId, source: 'reconcile', confirmed: true, confirmedScopeIds: [scopeId] }, false);
  assert.equal(pendingFin.ok, false);
  assert.match(pendingFin.error.message, /未核实漏扫 1 项/);
  assert.match(pendingFin.error.message, /数据未作修改/);

  await api.call('resumeRound', { roundId });
  const evRows = api.db.prepare("SELECT event_id FROM count_event WHERE round_id=? AND product_id IS NULL ORDER BY recorded_at, event_id").all(roundId);
  assert.ok(evRows.length >= 2, 'count_event 持久化了两笔陌生扫码');
  // 直接用 05 内嵌陌生行的 unmatchedEventIds（与 state_json 一致）关联
  m = await api.reconcile();
  const unresolvedIds = m.products.find(r => r.isUnresolvedStranger && r.barcode === 'S999').unmatchedEventIds;
  const firstRes = await api.call('resolveUnmatched', {
    eventId: unresolvedIds[0], newProduct: { productName: '陌生补录拍', productKind: 'physical', skuCode: 'SKU-S' }
  });
  const strangerPid = firstRes.data.productId;
  for (const id of unresolvedIds.slice(1)) {
    await api.call('resolveUnmatched', { eventId: id, productId: strangerPid });
  }
  m = await api.reconcile();
  const linkedStranger = m.products.find(r => r.productId === strangerPid);
  assert.equal(linkedStranger.status, '陌生', '补录后保留陌生属性');
  assert.equal(linkedStranger.hasLedger, false, '补录不自动加账面');
  assert.equal(linkedStranger.physicalQtyUnits, 2);
  assert.ok(!m.products.some(r => r.isUnresolvedStranger), '关联后不再残留未关联行');

  // updateProduct 对无账面陌生商品改价不报错，且状态仍陌生
  await api.call('updateProduct', {
    productId: strangerPid, patch: { retailPriceCents: 8800, costPriceCents: 5000 }
  });
  m = await api.reconcile();
  assert.equal(m.products.find(r => r.productId === strangerPid).retailDifferenceCents, 17600);
  assert.equal(m.products.find(r => r.productId === strangerPid).status, '陌生');
  assert.equal(m.reconcileSummary.strangers.skuCount, 1, '陌生单列不混入普通盘盈');
  assert.ok(!m.reconcileSummary.rows.some(r => r.categoryLabel.includes('陌生')), '品类汇总不含陌生');

  // 结束门前：漏扫确认无货记 0，H 核对，陌生核对，其余异常核对（E 缺价也可核对）
  await api.call('pauseRound', { roundId });
  const reviewAllItems = [];
  m = await api.reconcile();
  for (const r of m.products.filter(r => r.requiresReview && !r.isReviewed)) {
    reviewAllItems.push({ productId: r.productId, reviewFingerprint: r.reconcileFingerprint });
  }
  // 漏扫 H 若仍未核实——H 修正为 3 后账面也是 3 -> 相符无需核对；B 仍漏扫
  await api.call('reviewItem', {
    roundId, source: 'reconcile', mode: 'review', status: 'approved', items: reviewAllItems, confirmMissingZero: true
  });
  m = await api.reconcile();
  assert.equal(m.gateStatus.canFinish, true, `门控应通过：${JSON.stringify(m.gateStatus.blockingReasons)}`);
  assert.equal(m.gateStatus.unverifiedMissingCount, 0);
  assert.equal(m.gateStatus.unreviewedExceptionCount, 0);

  // 结束盘点并读取冻结快照
  const fin = await api.call('finishRound', {
    roundId, source: 'reconcile', confirmed: true, confirmedScopeIds: [scopeId]
  });
  assert.ok(fin.ok);
  const frozen = await api.reconcile(roundId);
  assert.equal(frozen.round.state, 'completed');
  assert.deepEqual(frozen.columns, COLUMNS);
  assert.equal(frozen.gateStatus.isReadOnly, true);
  assert.equal(frozen.gateStatus.canFinish, false);
  const frozenD = frozen.products.find(r => r.productId === hId);
  assert.equal(frozenD.physicalQtyUnits, 3);

  // 结束后写操作一律拒绝且冻结快照不变
  const reviewAfter = await api.call('reviewItem', {
    roundId, source: 'reconcile', mode: 'review', status: 'approved',
    productId: hId, reviewFingerprint: frozenD.reconcileFingerprint
  }, false);
  assert.equal(reviewAfter.ok, false);
  assert.equal(reviewAfter.error.code, 'ROUND_LOCKED');
  const adjAfter = await api.call('adjustCount', {
    roundId, source: 'reconcile', productId: hId, action: 'set-total', quantity: 9, reason: '结束后篡改'
  }, false);
  assert.equal(adjAfter.ok, false);
  assert.equal(adjAfter.error.code, 'ROUND_LOCKED');

  api.restart();
  const frozenReload = await api.reconcile(roundId);
  assert.equal(frozenReload.round.state, 'completed');
  assert.equal(frozenReload.products.find(r => r.productId === hId).physicalQtyUnits, 3);
  assert.equal(frozenReload.gateStatus.isReadOnly, true);
});

test('05 兼容：view=reconcile 的原生 reviewFingerprint 仍可直接用于旧 reviewItem（不带 source）', async t => {
  const { dir, dbPath } = makeTemp();
  const api = createHarness(t, dbPath, dir);
  const roundId = await api.importJd(baseRows().slice(0, 2));
  const m = await api.reconcile();
  const inventoryModel = (await api.call('readModel', { view: 'inventory', roundId })).data;
  const p0 = m.products[0];
  assert.equal(p0.reviewFingerprint, inventoryModel.products.find(r => r.productId === p0.productId).reviewFingerprint,
    '原生 reviewFingerprint 字段保持与底层 readModel 一致');
  assert.notEqual(p0.reconcileFingerprint, p0.reviewFingerprint, '05 指纹单独存放于 reconcileFingerprint');
  // 旧 reviewItem（不带 source）不因指纹不符报 CONFLICT（货位覆盖未完整时允许返回原生业务拒绝，但不能是指纹 CONFLICT）
  const legacyReview = await api.call('reviewItem', {
    roundId, productId: p0.productId, status: 'approved', reviewFingerprint: p0.reviewFingerprint
  }, false);
  assert.ok(legacyReview.ok || legacyReview.error.code !== 'CONFLICT' || !/审核依据已变化/.test(legacyReview.error.message),
    `旧 reviewItem 不得因 05 指纹污染报指纹 CONFLICT：${JSON.stringify(legacyReview.error)}`);
});

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const Inventory = require('../../src/domain/inventory');
const Decimal = require('../../src/domain/decimal');
const { commitLedgerPreview, previewLedgerRows } = require('../../src/import-export/ledger');
const { buildReport, createExcelBuffer, reportToCsv } = require('../../src/import-export/report');
const finishRetentionFixture = JSON.parse(readFileSync(join(__dirname, '../fixtures/finish-round-retention.json'), 'utf8'));

const T0 = '2026-12-22T10:00:00.000Z';
const T1 = '2026-12-22T11:00:00.000Z';
const T2 = '2026-12-22T12:00:00.000Z';

function makeRound({ roundId = 'ROUND-1', snapshotId = 'SNAP-1', products, ledgerItems, locationIds = ['LOC-A', 'LOC-B'],
  locations = [{ locationId: 'LOC-A', name: '货架A', locationType: 'shelf' }, { locationId: 'LOC-B', name: '货架B', locationType: 'shelf' }],
  scopes, previousActualInventory = {} } = {}) {
  return Inventory.createRound({
    roundId, snapshotId, roundName: '合成盘点',
    startedAt: T0, revision: 0, locationIds,
    locations,
    categories: [{ categoryId: 'CAT-P', name: '实物', sortOrder: 1 }, { categoryId: 'CAT-S', name: '服务', sortOrder: 2 }],
    products: products || [
      { productId: 'P1', barcode: '1001', skuCode: 'SKU-1', categoryId: 'CAT-P', productName: '商品一', productKind: 'physical', identityStatus: 'verified', locationIds: ['LOC-A'], locationKnowledge: 'known' },
      { productId: 'P2', barcode: '1002', skuCode: 'SKU-2', categoryId: 'CAT-P', productName: '多货位商品', productKind: 'physical', identityStatus: 'verified', locationIds: ['LOC-A', 'LOC-B'], locationKnowledge: 'known' },
      { productId: 'S1', barcode: 'SVC-1', skuCode: 'SVC-1', categoryId: 'CAT-S', productName: '服务项', productKind: 'service', identityStatus: 'verified', locationIds: [], locationKnowledge: 'known' }
    ],
    ledgerItems: ledgerItems || [
      { productId: 'P1', bookQtyMilli: 5000, retailPriceDecimal: '1.2345', costPriceDecimal: '0.3333' },
      { productId: 'P2', bookQtyMilli: 5000, retailPriceDecimal: '2.00', costPriceDecimal: '1.00' },
      { productId: 'S1', bookQtyMilli: null, retailPriceDecimal: null, costPriceDecimal: null }
    ],
    scopes: scopes || [
      { scopeId: 'SCOPE-A', scopeType: 'location', label: '货架A', locationId: 'LOC-A' },
      { scopeId: 'SCOPE-B', scopeType: 'location', label: '货架B', locationId: 'LOC-B' },
      { scopeId: 'SCOPE-S', scopeType: 'category', label: '服务', categoryId: 'CAT-S' }
    ],
    previousActualInventory
  });
}

function command(round, name, payload, options = {}) {
  const requestId = payload.requestId || `REQ-${command.counter++}`;
  const result = Inventory.executeRoundCommand(round, name, {
    ...payload,
    roundId: payload.roundId ?? round.roundId,
    requestId,
    expectedRevision: payload.expectedRevision ?? round.revision
  }, {
    now: () => payload._now || T1,
    createId: () => `ID-${command.counter++}`,
    ...options
  });
  if (result.response.ok) return { round: result.round, data: result.response.data, response: result.response };
  return { round: result.round, error: result.response.error, response: result.response };
}
command.counter = 1;

function setTotal(round, productId, scopeId, locationId, quantity, at = T1) {
  const result = command(round, 'adjustCount', { productId, scopeId, locationId, action: 'set-total', quantity, occurredAt: at });
  assert.equal(result.response.ok, true, JSON.stringify(result.response));
  return result;
}
function approve(round, productId) {
  const reviewFingerprint = Inventory.basisFingerprint(round, productId);
  const result = command(round, 'reviewItem', { productId, status: 'approved', reviewFingerprint });
  assert.equal(result.response.ok, true, JSON.stringify(result.response));
  return result;
}

 test('精确十进制数量与金额舍入使用定点算法', () => {
  assert.equal(Decimal.decimalToMilli('2.005'), 2005);
  assert.equal(Decimal.decimalToMilli('0.125'), 125);
  assert.throws(() => Decimal.decimalToMilli('0.0001'));
  assert.equal(Decimal.quantityPriceCents(1000, '1.2345'), 123);
  assert.equal(Decimal.quantityPriceCents(1000, '0.005'), 1);
  assert.equal(Decimal.quantityPriceCents(-1000, '0.005'), -1);
});

test('营业变动先于扫码只改变应有量；盘后销售同时调整实盘并失效审核', () => {
  let round = makeRound();
  let result = command(round, 'recordMovement', {
    productId: 'P1', movementType: 'sale', quantity: 1, scopeId: 'SCOPE-A', locationId: 'LOC-A',
    physicalAt: T0, ledgerAt: T0, sourceDocumentKey: 'POS-1'
  });
  assert.equal(result.response.ok, true);
  round = result.round;
  assert.equal(Inventory.calculateRowModel(round, 'P1').expectedQtyMilli, 4000);
  assert.equal(Inventory.calculateRowModel(round, 'P1').physicalQtyUnits, null);

  round = setTotal(round, 'P1', 'SCOPE-A', 'LOC-A', 4, T1).round;
  round = approve(round, 'P1').round;
  const oldFingerprint = round.reviews.P1.reviewBasisFingerprint;
  result = command(round, 'recordMovement', {
    productId: 'P1', movementType: 'sale', quantity: 1, scopeId: 'SCOPE-A', locationId: 'LOC-A',
    physicalAt: T2, ledgerAt: T2, sourceDocumentKey: 'POS-2'
  });
  assert.equal(result.response.ok, true);
  round = result.round;
  const row = Inventory.calculateRowModel(round, 'P1');
  assert.equal(row.expectedQtyMilli, 3000);
  assert.equal(row.physicalQtyUnits, 3);
  assert.notEqual(Inventory.basisFingerprint(round, 'P1'), oldFingerprint);
  assert.equal(row.reviewStatus, 'stale');
});

test('挂单本身不扣库存，转正式销售关联原事件且重复处理不二次扣减', () => {
  let round = makeRound();
  round = setTotal(round, 'P1', 'SCOPE-A', 'LOC-A', 5, T0).round;
  const beforeExpected = Inventory.calculateRowModel(round, 'P1').expectedQtyMilli;
  const hold = command(round, 'createHold', { productId: 'P1', scopeId: 'SCOPE-A', locationId: 'LOC-A', quantity: 2, note: '合成挂单' });
  assert.equal(hold.response.ok, true);
  round = hold.round;
  assert.equal(Inventory.calculateRowModel(round, 'P1').expectedQtyMilli, beforeExpected);
  assert.equal(Inventory.calculateRowModel(round, 'P1').physicalQtyUnits, 5);
  const holdEventId = hold.data.holdEventId;
  const resolved = command(round, 'resolveHold', { holdEventId, resolution: 'confirm-sale', physicalAt: T1 });
  assert.equal(resolved.response.ok, true, JSON.stringify(resolved.response));
  round = resolved.round;
  assert.equal(Inventory.calculateRowModel(round, 'P1').expectedQtyMilli, beforeExpected - 2000);
  assert.equal(Inventory.calculateRowModel(round, 'P1').physicalQtyUnits, 3);
  const repeat = command(round, 'recordMovement', { productId: 'P1', movementType: 'sale', quantity: 2,
    scopeId: 'SCOPE-A', locationId: 'LOC-A', originalEventId: holdEventId, physicalAt: T2 });
  assert.equal(repeat.response.ok, true);
  assert.equal(repeat.data.duplicate, true);
  assert.equal(Inventory.calculateRowModel(repeat.round, 'P1').expectedQtyMilli, beforeExpected - 2000);
  assert.equal(Inventory.calculateRowModel(repeat.round, 'P1').physicalQtyUnits, 3);
});

test('退货和无法核实的营业变动保留待核，不自动改应有量或实盘', () => {
  let round = makeRound();
  const original = Inventory.calculateRowModel(round, 'P1').expectedQtyMilli;
  let result = command(round, 'recordMovement', { productId: 'P1', movementType: 'return', quantity: 1,
    scopeId: 'SCOPE-A', locationId: 'LOC-A', physicalAt: T1 });
  assert.equal(result.response.ok, true);
  round = result.round;
  result = command(round, 'recordMovement', { productId: 'P1', movementType: 'other', quantity: 1,
    scopeId: 'SCOPE-A', locationId: 'LOC-A', physicalAt: T1 });
  assert.equal(result.response.ok, true);
  round = result.round;
  const row = Inventory.calculateRowModel(round, 'P1');
  assert.equal(row.expectedQtyMilli, original);
  assert.equal(row.physicalQtyUnits, null);
  assert.ok(row.pendingReasons.includes('RETURN_POLICY_UNCONFIRMED'));
  assert.ok(row.pendingReasons.includes('MOVEMENT_RULE_UNCONFIRMED'));
});

test('同 SKU 所有货位都覆盖、各关联 scope 确认后才能结束时同步；未知及未分配位置不完整', () => {
  let round = makeRound({ products: [
    { productId: 'P2', barcode: '1002', skuCode: 'SKU-2', categoryId: 'CAT-P', productName: '多货位商品', productKind: 'physical', identityStatus: 'verified', locationIds: ['LOC-A', 'LOC-B'], locationKnowledge: 'known' },
    { productId: 'P-UNSYNC', barcode: '1003', skuCode: 'SKU-3', categoryId: 'CAT-P', productName: '未覆盖商品', productKind: 'physical', identityStatus: 'verified', locationIds: ['LOC-A'], locationKnowledge: 'known' }
  ], ledgerItems: [
    { productId: 'P2', bookQtyMilli: 5000, retailPriceDecimal: '2.00', costPriceDecimal: '1.00' },
    { productId: 'P-UNSYNC', bookQtyMilli: 3000, retailPriceDecimal: '1.00', costPriceDecimal: '0.50' }
  ], previousActualInventory: {
    P2: { physicalQtyUnits: 9, state: 'confirmed' },
    'P-UNSYNC': { physicalQtyUnits: 6, state: 'confirmed' }
  }});
  round = setTotal(round, 'P2', 'SCOPE-A', 'LOC-A', 2, T0).round;
  let row = Inventory.calculateRowModel(round, 'P2');
  assert.equal(row.coverage, 'partial');
  assert.equal(Inventory.prepareFinishRound(round, round.previousActualInventory,
    { confirmed: true, confirmedScopeIds: ['SCOPE-A'], now: () => T1 }).data.sync.find(item => item.productId === 'P2').action, 'preserve-previous');
  round = setTotal(round, 'P2', 'SCOPE-B', 'LOC-B', 3, T1).round;
  round = approve(round, 'P2').round;
  const productBeforeFinish = structuredClone(round.products.P2);
  const locationsBeforeFinish = structuredClone(round.locations);
  const coverageBeforeFinish = structuredClone(Inventory.makeReadModel(round, 'workbench').coverageByLocation);
  const finished = command(round, 'finishRound', { confirmed: true, confirmedScopeIds: ['SCOPE-A', 'SCOPE-B'], _now: T2 });
  assert.equal(finished.response.ok, true, JSON.stringify(finished.response));
  assert.deepEqual(finished.data.syncedProductIds, ['P2']);
  assert.equal(finished.round.previousActualInventory.P2.physicalQtyUnits, 9,
    'previousActualInventory 必须保留 P2 盘前 actual 基线');
  assert.equal(finished.round.postFinishActualInventory.P2.physicalQtyUnits, 5,
    'postFinishActualInventory 必须保存 P2 完整盘点后的 5 件');
  assert.equal(finished.round.previousActualInventory['P-UNSYNC'].physicalQtyUnits, 6,
    '未同步 SKU 的盘前 actual 基线也必须保留');
  assert.equal(finished.round.postFinishActualInventory['P-UNSYNC'].physicalQtyUnits, 6,
    '未同步 SKU 的 postFinish actual 必须沿用原 actual');
  assert.equal(finished.round.archive.previousActualInventory.P2.physicalQtyUnits, 9);
  assert.equal(finished.round.archive.postFinishActualInventory.P2.physicalQtyUnits, 5);
  assert.equal(finished.round.archive.postFinishActualInventory['P-UNSYNC'].physicalQtyUnits, 6);
  assert.equal(finished.round.state, 'completed');
  assert.deepEqual(finished.round.products.P2, productBeforeFinish);
  assert.deepEqual(finished.round.locations, locationsBeforeFinish);
  assert.deepEqual(finished.round.archive.products.P2, productBeforeFinish);
  assert.deepEqual(finished.round.archive.locations, locationsBeforeFinish);
  assert.deepEqual(Inventory.makeReadModel(finished.round, 'workbench').coverageByLocation, coverageBeforeFinish);
  assert.equal(command(finished.round, 'scan', { barcodeRaw: '1002', scopeId: 'SCOPE-A', locationId: 'LOC-A' }).response.ok, false);
  assert.equal(Inventory.setLedgerPrice(finished.round, 'P2', { retailPriceDecimal: '3.00' }).ok, false);

  const unassigned = makeRound({ products: [
    { productId: 'U1', barcode: 'U1', skuCode: 'U1', productName: '未分配', productKind: 'physical', identityStatus: 'verified', locationIds: [], locationKnowledge: 'known' }
  ], ledgerItems: [{ productId: 'U1', bookQtyMilli: 1000, retailPriceDecimal: '1.00' }],
  scopes: [{ scopeId: 'SCOPE-U', scopeType: 'custom', label: '未分配商品', productIds: ['U1'] }] });
  const unassignedCount = setTotal(unassigned, 'U1', 'SCOPE-U', null, 2, T0).round;
  assert.equal(Inventory.calculateRowModel(unassignedCount, 'U1').coverage, 'partial');
  assert.equal(Inventory.calculateRowModel(unassignedCount, 'U1').physicalQtyUnits, 2);
});

test('陌生码核实只绑定身份不重放原扫码，支持创建新商品但不生成盘点数量', () => {
  let round = makeRound();
  let unknown = command(round, 'scan', { barcodeRaw: 'MYSTERY-1', scopeId: 'SCOPE-A', locationId: 'LOC-A' });
  assert.equal(unknown.response.ok, true);
  round = unknown.round;
  const eventId = unknown.data.eventId;
  const resolved = command(round, 'resolveUnmatched', { eventId, productId: 'P1' });
  assert.equal(resolved.response.ok, true);
  round = resolved.round;
  assert.equal(round.countEvents.length, 0);
  assert.equal(round.unknownScanEvents[0].barcodeRaw, 'MYSTERY-1');
  assert.equal(round.unknownScanEvents[0].resolvedProductId, 'P1');
  assert.equal(Inventory.calculateRowModel(round, 'P1').physicalQtyUnits, null);

  unknown = command(round, 'scan', { barcodeRaw: 'MYSTERY-2', scopeId: 'SCOPE-A', locationId: 'LOC-A' });
  round = unknown.round;
  const newItem = command(round, 'resolveUnmatched', { eventId: unknown.data.eventId,
    newProduct: { productName: '现场核实商品', productKind: 'physical', skuCode: 'NEW-1', categoryId: 'CAT-P' } });
  assert.equal(newItem.response.ok, true);
  assert.equal(newItem.data.posted, false);
  assert.equal(newItem.round.countEvents.length, 0);
  assert.equal(newItem.round.products[newItem.data.productId].barcode, 'MYSTERY-2');
});

test('服务项独立计数，不计入实物行、实物完成数或盈亏数量', () => {
  let round = makeRound();
  const before = Inventory.calculateRound(round).counts;
  const result = command(round, 'recordServiceCount', { barcodeRaw: 'SVC-1', quantity: 4, note: '合成服务计数' });
  assert.equal(result.response.ok, true);
  round = result.round;
  const model = Inventory.makeReadModel(round, 'workbench');
  assert.equal(model.summary.serviceSkus, 1);
  assert.equal(model.summary.physicalSkus, before.physicalProducts);
  assert.equal(model.products.find(product => product.productId === 'S1').countedPhysicalUnits, null);
  assert.equal(model.products.find(product => product.productId === 'S1').differenceQtyMilli, null);
  assert.equal(round.serviceEvents[0].physicalQtyUnits, 4);
});

test('货位转移守恒、不作为营业变动，并使两端覆盖与审核待复核', () => {
  let round = makeRound();
  round = setTotal(round, 'P2', 'SCOPE-A', 'LOC-A', 7, T0).round;
  round = setTotal(round, 'P2', 'SCOPE-B', 'LOC-B', 1, T0).round;
  round = approve(round, 'P2').round;
  const expected = Inventory.calculateRowModel(round, 'P2').expectedQtyMilli;
  const transfer = command(round, 'transferLocation', { productId: 'P2', fromLocationId: 'LOC-A', toLocationId: 'LOC-B',
    physicalQtyUnits: 2, scopeId: 'SCOPE-A' });
  assert.equal(transfer.response.ok, true, JSON.stringify(transfer.response));
  round = transfer.round;
  assert.equal(round.businessEvents.length, 0);
  assert.equal(round.coverageCells['P2\u0000LOC-A'].physicalQtyUnits, 5);
  assert.equal(round.coverageCells['P2\u0000LOC-B'].physicalQtyUnits, 3);
  assert.equal(Inventory.calculateRowModel(round, 'P2').physicalQtyUnits, 8);
  assert.equal(Inventory.calculateRowModel(round, 'P2').expectedQtyMilli, expected);
  assert.equal(Inventory.calculateRowModel(round, 'P2').reviewStatus, 'stale');
  assert.equal(Inventory.calculateRowModel(round, 'P2').coverage, 'partial');
});

test('审核必须匹配当前指纹；数量或价格基准变化后旧审核失效', () => {
  let round = makeRound();
  round = setTotal(round, 'P1', 'SCOPE-A', 'LOC-A', 4).round;
  const fingerprint = Inventory.basisFingerprint(round, 'P1');
  const approved = command(round, 'reviewItem', { productId: 'P1', status: 'approved', reviewFingerprint: fingerprint });
  assert.equal(approved.response.ok, true);
  round = approved.round;
  Inventory.setLedgerPrice(round, 'P1', { retailPriceDecimal: '1.23456' });
  const stale = command(round, 'reviewItem', { productId: 'P1', status: 'approved', reviewFingerprint: fingerprint });
  assert.equal(stale.response.ok, false);
  assert.equal(stale.error.code, 'CONFLICT');
  assert.equal(Inventory.calculateRowModel(round, 'P1').reviewStatus, 'stale');
});

test('缺价不阻断数量差异，金额为待定且读模型符合 canonical 结构', () => {
  let round = makeRound({ products: [
    { productId: 'P1', barcode: '1001', skuCode: 'SKU-1', categoryId: 'CAT-P', productName: '商品一', productKind: 'physical', identityStatus: 'verified', locationIds: ['LOC-A'], locationKnowledge: 'known' }
  ], ledgerItems: [{ productId: 'P1', bookQtyMilli: 3000, retailPriceDecimal: null, costPriceDecimal: null }] });
  round = setTotal(round, 'P1', 'SCOPE-A', 'LOC-A', 2).round;
  const row = Inventory.calculateRowModel(round, 'P1');
  assert.equal(row.diffQtyMilli, -1000);
  assert.equal(row.retailDiffCents, null);
  const model = Inventory.makeReadModel(round, 'workbench');
  assert.equal(model.round.ledgerSnapshotId, 'SNAP-1');
  assert.equal(model.products[0].ledgerQtyMilli, 3000);
  assert.equal(model.products[0].differenceQtyMilli, -1000);
  assert.equal(model.products[0].retailPriceCents, null);
  assert.equal(model.summary.amountState, 'pending');
  assert.ok(Array.isArray(model.coverageByLocation));
  assert.equal(model.coverageByLocation[0].scopeId, 'SCOPE-A');
});

test('报告明细、汇总和 CSV 使用同一套舍入；导入预览保留原始行及价格精度并标记重复', () => {
  let round = makeRound({
    products: [
      { productId: 'A', barcode: 'A', skuCode: 'A', categoryId: 'CAT-P', productName: 'A', productKind: 'physical', identityStatus: 'verified', locationIds: ['LOC-A'], locationKnowledge: 'known' },
      { productId: 'B', barcode: 'B', skuCode: 'B', categoryId: 'CAT-P', productName: 'B', productKind: 'physical', identityStatus: 'verified', locationIds: ['LOC-A'], locationKnowledge: 'known' }
    ],
    ledgerItems: [
      { productId: 'A', bookQtyMilli: 0, retailPriceDecimal: '0.005', costPriceDecimal: '0.005' },
      { productId: 'B', bookQtyMilli: 0, retailPriceDecimal: '0.005', costPriceDecimal: '0.005' }
    ],
    scopes: [{ scopeId: 'SCOPE-A', scopeType: 'location', label: '货架A', locationId: 'LOC-A' }]
  });
  round = setTotal(round, 'A', 'SCOPE-A', 'LOC-A', 1).round;
  round = setTotal(round, 'B', 'SCOPE-A', 'LOC-A', 1).round;
  const report = buildReport(round, { kind: 'round-summary' });
  assert.equal(report.rows[0].retailDifferenceCents, 1);
  assert.equal(report.rows[1].retailDifferenceCents, 1);
  assert.equal(report.summary.retailDifferenceCents, 2);
  assert.equal(report.rows.reduce((sum, row) => sum + row.retailDifferenceCents, 0), report.summary.retailDifferenceCents);
  assert.match(reportToCsv(report), /0\.01/);

  const sourceRow = { '商品编码': 'A-1', '条码': '9001', '商品名称': '精度商品', '账面库存': '1.250', '零售价': '12.345600', '成本价': '8.00001' };
  const preview = previewLedgerRows([sourceRow, { ...sourceRow }], { previewToken: 'PREVIEW-1' });
  assert.equal(preview.totalRows, 2);
  assert.equal(preview.acceptedRows, 1);
  assert.equal(preview.duplicateRows, 1);
  assert.equal(preview.rows[0].rawRow['零售价'], '12.345600');
  assert.equal(preview.rows[0].normalized.retailPriceDecimal, '12.345600');
  assert.equal(preview.rows[0].normalized.bookQtyMilli, 1250);
  assert.ok(preview.rows[1].issues.some(issue => issue.code === 'DUPLICATE_ROW'));
});

test('actual balance 修正需版本和幂等键，保留审计流水且禁止负库存', () => {
  let state = Inventory.createInventoryState({ balances: { P1: { physicalQtyUnits: 5 } } });
  let result = Inventory.executeInventoryBalanceAdjustment(state, {
    requestId: 'BAL-1', expectedRevision: 0, productId: 'P1', deltaUnits: -1, reason: '合成核对'
  }, { now: () => T1, createId: () => 'BAL-EVENT-1' });
  assert.equal(result.response.ok, true);
  state = result.state;
  assert.equal(state.balances.P1.physicalQtyUnits, 4);
  assert.equal(state.balanceEvents.length, 1);
  const replay = Inventory.executeInventoryBalanceAdjustment(state, {
    requestId: 'BAL-1', expectedRevision: 0, productId: 'P1', deltaUnits: -1, reason: '合成核对'
  });
  assert.equal(replay.response.replayed, true);
  assert.equal(replay.state.balanceEvents.length, 1);
  const conflict = Inventory.executeInventoryBalanceAdjustment(state, {
    requestId: 'BAL-1', expectedRevision: 1, productId: 'P1', deltaUnits: 1, reason: '不同操作'
  });
  assert.equal(conflict.response.error.code, 'IDEMPOTENCY_KEY_REUSED');
  const negative = Inventory.executeInventoryBalanceAdjustment(state, {
    requestId: 'BAL-2', expectedRevision: 1, productId: 'P1', deltaUnits: -9, reason: '错误负库存'
  });
  assert.equal(negative.response.ok, false);
  assert.equal(negative.state.balances.P1.physicalQtyUnits, 4);
});

test('requestId 相同载荷可重放、不同载荷拒绝；归档后轮次只读', () => {
  let round = makeRound();
  const payload = { requestId: 'SCAN-1', expectedRevision: 0, barcodeRaw: '1001', scopeId: 'SCOPE-A', locationId: 'LOC-A' };
  let result = Inventory.executeRoundCommand(round, 'scan', payload, { now: () => T1, createId: () => 'SCAN-E1' });
  assert.equal(result.response.ok, true);
  round = result.round;
  const replay = Inventory.executeRoundCommand(round, 'scan', payload, { now: () => T2, createId: () => 'SHOULD-NOT-USE' });
  assert.equal(replay.response.replayed, true);
  assert.equal(replay.round.countEvents.length, 1);
  const reused = Inventory.executeRoundCommand(round, 'scan', { ...payload, barcodeRaw: '1002' });
  assert.equal(reused.response.error.code, 'IDEMPOTENCY_KEY_REUSED');

  let finishRound = makeRound({ products: [
    { productId: 'P1', barcode: '1001', skuCode: 'SKU-1', categoryId: 'CAT-P', productName: '商品一', productKind: 'physical', identityStatus: 'verified', locationIds: ['LOC-A'], locationKnowledge: 'known' }
  ], ledgerItems: [{ productId: 'P1', bookQtyMilli: 1000, retailPriceDecimal: '1.00' }],
  scopes: [{ scopeId: 'SCOPE-A', scopeType: 'location', label: '货架A', locationId: 'LOC-A' }] });
  finishRound = setTotal(finishRound, 'P1', 'SCOPE-A', 'LOC-A', 1).round;
  finishRound = approve(finishRound, 'P1').round;
  const noConfirm = command(finishRound, 'finishRound', { confirmedScopeIds: ['SCOPE-A'] });
  assert.equal(noConfirm.response.ok, false);
  const ended = command(finishRound, 'finishRound', { confirmed: true, confirmedScopeIds: ['SCOPE-A'] });
  assert.equal(ended.response.ok, true);
  assert.equal(Inventory.applyRoundCommand(ended.round, 'voidRound', { reason: 'cannot edit' }).ok, false);
  assert.equal(Inventory.makeReadModel(ended.round, 'records').round.state, 'completed');
});

test('finishRound 归档六页快照、同步核定实盘并保留商品身份与 2.5D 货位位置', () => {
  const fixture = finishRetentionFixture;
  const previousActualInventory = Object.fromEntries(fixture.products.map((product, index) => [
    product.productId, { physicalQtyUnits: index === 0 ? 9 : 6, state: 'confirmed' }
  ]));
  let round = makeRound({
    roundId: fixture.roundId,
    snapshotId: fixture.snapshotId,
    products: fixture.products,
    ledgerItems: fixture.ledgerItems,
    locationIds: fixture.locations.map(location => location.locationId),
    locations: fixture.locations,
    scopes: fixture.scopes,
    previousActualInventory
  });
  for (const count of fixture.counts) {
    round = setTotal(round, count.productId, count.scopeId, count.locationId, count.quantity).round;
  }
  for (const product of fixture.products) round = approve(round, product.productId).round;

  const productsBefore = structuredClone(round.products);
  const productIdsBefore = [...round.productIds];
  const locationIdsBefore = structuredClone(round.locationIds);
  const locationsBefore = structuredClone(round.locations);
  const ledgerItemsBefore = structuredClone(round.ledgerItems);
  const positionBalancesBefore = structuredClone(round.coverageCells);
  const displayProjection = model => model.products.map(product => ({
    productId: product.productId,
    productName: product.productName,
    skuCode: product.skuCode,
    barcode: product.barcode,
    locations: product.locationBreakdown.map(location => ({
      locationId: location.locationId,
      locationName: location.locationName,
      sceneZoneId: fixture.locationToSceneZone[location.locationId] ?? null
    }))
  }));
  const workbenchBefore = Inventory.makeReadModel(round, 'workbench');
  const projectionBefore = displayProjection(workbenchBefore);

  const ended = command(round, 'finishRound', {
    confirmed: true,
    confirmedScopeIds: fixture.confirmedScopeIds,
    _now: T2
  });
  assert.equal(ended.response.ok, true, JSON.stringify(ended.response));
  assert.equal(ended.round.state, 'completed');
  assert.equal(ended.round.archive.frozenAt, T2);
  assert.deepEqual(ended.round.archive.rows.map(row => row.productId).sort(), [...productIdsBefore].sort());
  assert.deepEqual(ended.data.syncedProductIds.sort(), [...fixture.expectedSyncedProductIds].sort());
  assert.deepEqual(Object.keys(ended.round.previousActualInventory).sort(), Object.keys(previousActualInventory).sort(),
    'previousActualInventory 必须保留全部盘前基线，不能仅保留同步 SKU 或被结轮数量覆盖');
  assert.deepEqual(ended.round.previousActualInventory, previousActualInventory);
  assert.deepEqual(ended.round.archive.previousActualInventory, previousActualInventory);
  assert.deepEqual(ended.round.archive.postFinishActualInventory, ended.round.postFinishActualInventory);
  assert.equal(ended.round.archive.snapshotId, fixture.snapshotId);
  assert.equal(ended.round.archive.roundId, fixture.roundId);

  for (const view of fixture.readModelViews) {
    const fields = fixture.archiveFieldsByPage[view];
    assert.ok(fields?.length, `六页 fixture 缺少 ${view} 的归档字段清单`);
    for (const field of fields) {
      assert.ok(Object.hasOwn(ended.round.archive, field), `归档快照缺少 ${view} 页字段 ${field}`);
    }
  }
  assert.deepEqual(ended.round.archive.products, productsBefore);
  assert.deepEqual(ended.round.archive.productIds, productIdsBefore);
  assert.deepEqual(ended.round.archive.locationIds, locationIdsBefore);
  assert.deepEqual(ended.round.archive.locations, locationsBefore);
  assert.deepEqual(ended.round.archive.ledgerItems, ledgerItemsBefore, '活动账面退出当前工作视图后仍应留在本轮冻结快照');
  assert.deepEqual(ended.round.archive.coverageCells, positionBalancesBefore);
  assert.deepEqual(ended.round.archive.previousActualInventory, previousActualInventory,
    '归档盘前实际值必须与开轮基线一致');
  assert.equal(ended.round.archive.countEvents.length, fixture.counts.length,
    '纯领域冻结 archive 应保留 fixture 中每项实际扫码计数');
  assert.deepEqual(ended.round.archive.countEvents, ended.round.countEvents);
  assert.deepEqual(ended.round.archive.reviewEvents, ended.round.reviewEvents);

  assert.deepEqual(ended.round.products, productsBefore, '结轮不能清空或重建商品档案/身份字段');
  assert.deepEqual(ended.round.productIds, productIdsBefore, '结轮不能丢失商品身份关联');
  assert.deepEqual(ended.round.locationIds, locationIdsBefore, '结轮不能清空已知货位集合');
  assert.deepEqual(ended.round.locations, locationsBefore, '结轮不能清空货位档案');
  assert.deepEqual(ended.round.ledgerItems, ledgerItemsBefore, '结轮后账面仍只能作为该轮冻结数据');
  assert.deepEqual(ended.round.coverageCells, positionBalancesBefore, '同步合格库存不能清空或重置位置库存映射');
  for (const count of fixture.counts) {
    assert.equal(ended.round.previousActualInventory[count.productId].physicalQtyUnits,
      previousActualInventory[count.productId].physicalQtyUnits, '盘前 actual 不得被结轮实盘覆盖');
    assert.equal(ended.round.postFinishActualInventory[count.productId].physicalQtyUnits, count.quantity,
      'postFinish actual 应保存本轮完整核定后的实盘数量');
    assert.equal(ended.round.archive.postFinishActualInventory[count.productId].physicalQtyUnits, count.quantity,
      '归档必须冻结结轮后的 actual 数量');
    const archivedRow = ended.round.archive.rows.find(row => row.productId === count.productId);
    assert.equal(archivedRow.bookQtyMilli, fixture.ledgerItems.find(item => item.productId === count.productId).bookQtyMilli);
    assert.equal(archivedRow.physicalQtyUnits, count.quantity);
    assert.equal(archivedRow.reviewStatus, 'reviewed');
  }

  const pageModels = Object.fromEntries(fixture.readModelViews.map(view => [view, Inventory.makeReadModel(ended.round, view)]));
  for (const view of fixture.readModelViews) {
    const model = pageModels[view];
    assert.equal(model.view, view);
    assert.equal(model.round.state, 'completed');
    assert.deepEqual(model.availableActions, fixture.expectedCompletedAvailableActions,
      `${view} 页结轮后不得保留活动库存/账面写操作`);
    for (const action of fixture.forbiddenActiveLedgerActions) {
      assert.equal(model.availableActions.includes(action), false, `${view} 页不应继续暴露活动操作 ${action}`);
    }
    assert.deepEqual(model.products.map(product => product.productId).sort(), [...productIdsBefore].sort());
  }
  const workbenchAfter = pageModels.workbench;
  const recordsAfter = pageModels.records;
  assert.deepEqual(displayProjection(workbenchAfter), projectionBefore, '结轮后 workbench 商品身份和原区域投影应保持');
  assert.deepEqual(displayProjection(recordsAfter), projectionBefore, '只读历史投影仍应显示原商品和货位');
  assert.deepEqual(workbenchAfter.products.map(product => product.productId).sort(), [...productIdsBefore].sort());
  assert.deepEqual(workbenchAfter.products.flatMap(product => product.locationBreakdown.map(location => location.locationId)).sort(),
    fixture.locations.map(location => location.locationId).sort());

  assert.throws(() => buildReport(ended.round, { kind: 'round-workbook' }), /version 1 冻结快照/,
    '纯领域结轮对象没有持久化 versioned envelope 时，历史报告必须失败关闭');
});

test('账簿预览提交生成下一轮快照，保留待核行并排除重复行', () => {
  const catalog = [{ productId: 'KNOWN-1', barcode: '100', skuCode: 'K1', productName: '已知商品',
    categoryId: 'CAT-P', productKind: 'physical', identityStatus: 'verified', locationIds: ['LOC-A'], locationKnowledge: 'known' }];
  const preview = previewLedgerRows([
    { '条码': '100', '货号': 'K1', '商品名称': '已知商品', '账面库存': '3.125', '零售价': '1.234567' },
    { '条码': '999', '货号': 'U1', '商品名称': '待核商品', '商品类型': 'physical', '账面库存': '2', '零售价': '2.0000' },
    { '条码': '100', '货号': 'K1', '商品名称': '重复行', '账面库存': '3.125', '零售价': '1.234567' }
  ], { catalog, previewToken: 'PREVIEW-COMMIT' });
  assert.equal(preview.acceptedRows, 1);
  assert.equal(preview.pendingRows, 1);
  assert.equal(preview.duplicateRows, 1);
  const committed = commitLedgerPreview(preview, { roundId: 'ROUND-NEXT', roundName: '下轮',
    locationIds: ['LOC-A'], locations: [{ locationId: 'LOC-A', name: '货架A', locationType: 'shelf' }],
    scopes: [{ scopeId: 'SCOPE-A', scopeType: 'location', label: '货架A', locationId: 'LOC-A' }], createId: () => 'NEW-UNMATCHED' });
  assert.equal(committed.ok, true, JSON.stringify(committed));
  assert.equal(committed.data.committedRows, 2);
  assert.equal(committed.data.excludedDuplicateRows, 1);
  const nextRound = committed.data.round;
  assert.equal(nextRound.ledgerItems['KNOWN-1'].retailPriceDecimal, '1.234567');
  const unmatchedId = nextRound.productIds.find(id => id.startsWith('UNMATCHED-'));
  assert.equal(nextRound.products[unmatchedId].identityStatus, 'unverified');
  assert.equal(nextRound.ledgerItems[unmatchedId].bookQtyMilli, 2000);
  assert.equal(Inventory.calculateRowModel(nextRound, unmatchedId).physicalQtyUnits, null);
});

test('未知货位不可伪装完整；暂停可继续，未完成轮次可作废且不得恢复编辑', () => {
  let round = makeRound({ products: [
    { productId: 'P1', barcode: '1001', skuCode: 'SKU-1', categoryId: 'CAT-P', productName: '商品一', productKind: 'physical', identityStatus: 'verified', locationIds: ['LOC-A'], locationKnowledge: 'unknown' }
  ], ledgerItems: [{ productId: 'P1', bookQtyMilli: 1000, retailPriceDecimal: '1.00' }],
  scopes: [{ scopeId: 'SCOPE-A', scopeType: 'location', label: '货架A', locationId: 'LOC-A' }] });
  round = setTotal(round, 'P1', 'SCOPE-A', 'LOC-A', 1).round;
  assert.equal(Inventory.calculateRowModel(round, 'P1').coverage, 'needs_review');
  let state = command(round, 'pauseRound', {});
  assert.equal(state.response.ok, true);
  assert.equal(state.round.state, 'paused');
  assert.equal(command(state.round, 'scan', { barcodeRaw: '1001', scopeId: 'SCOPE-A', locationId: 'LOC-A' }).response.ok, false);
  state = command(state.round, 'resumeRound', { _now: T2 });
  assert.equal(state.round.state, 'open');
  state = command(state.round, 'voidRound', { reason: '合成作废' });
  assert.equal(state.response.ok, true);
  assert.equal(state.round.state, 'voided');
  assert.equal(command(state.round, 'resumeRound', {}).response.ok, false);
  assert.equal(command(state.round, 'finishRound', { confirmed: true, confirmedScopeIds: ['SCOPE-A'] }).response.ok, false);
});

test('待核营业事件可随整轮归档，但不能同步正式实际库存', () => {
  let round = makeRound({ products: [
    { productId: 'P1', barcode: '1001', skuCode: 'SKU-1', categoryId: 'CAT-P', productName: '商品一', productKind: 'physical', identityStatus: 'verified', locationIds: ['LOC-A'], locationKnowledge: 'known' }
  ], ledgerItems: [{ productId: 'P1', bookQtyMilli: 5000, retailPriceDecimal: '1.00' }],
  scopes: [{ scopeId: 'SCOPE-A', scopeType: 'location', label: '货架A', locationId: 'LOC-A' }],
  previousActualInventory: { P1: { physicalQtyUnits: 7, state: 'confirmed' } } });
  round = setTotal(round, 'P1', 'SCOPE-A', 'LOC-A', 5).round;
  round = approve(round, 'P1').round;
  round = command(round, 'recordMovement', { productId: 'P1', movementType: 'other', quantity: 1,
    scopeId: 'SCOPE-A', locationId: 'LOC-A', physicalAt: T2 }).round;
  const ended = command(round, 'finishRound', { confirmed: true, confirmedScopeIds: ['SCOPE-A'], _now: T2 });
  assert.equal(ended.response.ok, true);
  assert.deepEqual(ended.data.syncedProductIds, []);
  assert.deepEqual(ended.data.preservedPendingProductIds, ['P1']);
  assert.equal(ended.round.previousActualInventory.P1.physicalQtyUnits, 7);
  assert.equal(ended.round.archive.businessEvents[0].status, 'pending');
});

test('相同数量重录不失效审核；陌生条码绑定改变商品身份指纹后失效审核', () => {
  let round = makeRound({ products: [
    { productId: 'P1', barcode: '1001', skuCode: 'SKU-1', categoryId: 'CAT-P', productName: '商品一', productKind: 'physical', identityStatus: 'verified', locationIds: ['LOC-A'], locationKnowledge: 'known' }
  ], ledgerItems: [{ productId: 'P1', bookQtyMilli: 1000, retailPriceDecimal: '1.00' }],
  scopes: [{ scopeId: 'SCOPE-A', scopeType: 'location', label: '货架A', locationId: 'LOC-A' }] });
  round = setTotal(round, 'P1', 'SCOPE-A', 'LOC-A', 1, T1).round;
  round = approve(round, 'P1').round;
  round = setTotal(round, 'P1', 'SCOPE-A', 'LOC-A', 1, T1).round;
  assert.equal(Inventory.calculateRowModel(round, 'P1').reviewStatus, 'reviewed');

  const unknown = command(round, 'scan', { barcodeRaw: 'ALT-1001', scopeId: 'SCOPE-A', locationId: 'LOC-A' });
  round = unknown.round;
  const linked = command(round, 'resolveUnmatched', { eventId: unknown.data.eventId, productId: 'P1' });
  assert.equal(linked.response.ok, true);
  round = linked.round;
  assert.ok(round.products.P1.barcodeAliases.includes('ALT-1001'));
  assert.equal(Inventory.calculateRowModel(round, 'P1').reviewStatus, 'stale');
});

test('category 父范围包含子品类商品，整轮确认后可同步其完整实盘', () => {
  let round = makeRound({ products: [
    { productId: 'CHILD', barcode: 'CHILD-1', skuCode: 'C1', categoryId: 'CAT-CHILD', categoryPath: 'CAT-P/CAT-CHILD', productName: '子品类商品', productKind: 'physical', identityStatus: 'verified', locationIds: ['LOC-A'], locationKnowledge: 'known' }
  ], ledgerItems: [{ productId: 'CHILD', bookQtyMilli: 2000, retailPriceDecimal: '1.00' }],
  scopes: [{ scopeId: 'CATEGORY-PARENT', scopeType: 'category', label: '父品类', categoryId: 'CAT-P' }] });
  round = setTotal(round, 'CHILD', 'CATEGORY-PARENT', 'LOC-A', 2).round;
  round = approve(round, 'CHILD').round;
  const ended = command(round, 'finishRound', { confirmed: true, confirmedScopeIds: ['CATEGORY-PARENT'] });
  assert.equal(ended.response.ok, true, JSON.stringify(ended.response));
  assert.deepEqual(ended.data.syncedProductIds, ['CHILD']);
});

test('已归档轮次仅重放原 finish 请求；新 requestId 不能重复结束', () => {
  let round = makeRound({ products: [
    { productId: 'P1', barcode: '1001', skuCode: 'SKU-1', categoryId: 'CAT-P', productName: '商品一', productKind: 'physical', identityStatus: 'verified', locationIds: ['LOC-A'], locationKnowledge: 'known' }
  ], ledgerItems: [{ productId: 'P1', bookQtyMilli: 1000, retailPriceDecimal: '1.00' }],
  scopes: [{ scopeId: 'SCOPE-A', scopeType: 'location', label: '货架A', locationId: 'LOC-A' }] });
  round = setTotal(round, 'P1', 'SCOPE-A', 'LOC-A', 1).round;
  round = approve(round, 'P1').round;
  const finishPayload = { requestId: 'FINISH-ONCE', expectedRevision: round.revision,
    confirmed: true, confirmedScopeIds: ['SCOPE-A'] };
  const ended = Inventory.executeRoundCommand(round, 'finishRound', finishPayload, { now: () => T2 });
  assert.equal(ended.response.ok, true);
  const replay = Inventory.executeRoundCommand(ended.round, 'finishRound', finishPayload);
  assert.equal(replay.response.replayed, true);
  const duplicate = command(ended.round, 'finishRound', { confirmed: true, confirmedScopeIds: ['SCOPE-A'] });
  assert.equal(duplicate.response.ok, false);
  assert.equal(duplicate.error.code, 'ROUND_LOCKED');
});

test('ExcelJS 导出生成可重读的汇总与明细工作表', async () => {
  const round = makeRound();
  const report = buildReport(round, { kind: 'round-summary' });
  const buffer = await createExcelBuffer(report);
  assert.ok(Buffer.from(buffer).length > 0);
  const ExcelJS = require('exceljs');
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Buffer.from(buffer));
  assert.deepEqual(workbook.worksheets.map(sheet => sheet.name), ['汇总', '明细']);
  assert.equal(workbook.getWorksheet('汇总').getCell('A1').value, '指标');
  assert.equal(workbook.getWorksheet('明细').getCell('A1').value, '商品ID');
  assert.equal(workbook.getWorksheet('明细').rowCount, report.rows.length + 1);
});

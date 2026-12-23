'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ExcelJS = require('exceljs');
const { DatabaseManager } = require('../../src/main/database.js');
const { CommandBus } = require('../../src/main/command-bus.js');
const { createDomainServices } = require('../../src/domain/index.js');
const { buildReport } = require('../../src/import-export/report.js');

const timestamp = '2026-12-22T10:00:00.000Z';
const csvLedger = [
  '条码,货号,商品名称,账面库存,零售价,进货价',
  '100,SKU-1,商品一,5.000,10.125,3.335',
  '200,SKU-2,商品二,1.000,2.00,1.00'
].join('\n');

function makeFixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'shishu-commandbus-'));
  const databaseManager = new DatabaseManager(path.join(directory, 'inventory.sqlite'));
  let id = 0;
  const createId = () => `test-${++id}`;
  const now = () => timestamp;
  const db = databaseManager.db;
  db.prepare(`INSERT INTO category(category_id,name,sort_order,is_active,created_at,updated_at)
    VALUES ('CAT-1','分类一',0,1,?,?)`).run(timestamp, timestamp);
  db.prepare(`INSERT INTO location(location_id,name,location_type,scene_ref,is_active,created_at,updated_at)
    VALUES ('LOC-A','货位 A','physical','scene-a',1,?,?), ('LOC-B','货位 B','physical','scene-b',1,?,?)`)
    .run(timestamp, timestamp, timestamp, timestamp);
  const insertProduct = db.prepare(`INSERT INTO product(product_id,sku_code,product_name,category_id,product_kind,
    is_service,is_active,retail_price_decimal,cost_price_decimal,currency_code,metadata_json,created_at,updated_at)
    VALUES (?,?,?,?, 'physical',0,1,NULL,NULL,'CNY','{}',?,?)`);
  insertProduct.run('P-1', 'SKU-1', '商品一', 'CAT-1', timestamp, timestamp);
  insertProduct.run('P-2', 'SKU-2', '商品二', 'CAT-1', timestamp, timestamp);
  db.prepare(`UPDATE product SET brand='品牌一',model_code='MODEL-1',color='红色',size='M',specification='规格一',
    source_category='服饰/上衣',metadata_json='{"categoryPath":"服饰/上衣","material":"棉"}' WHERE product_id='P-1'`).run();
  const insertBarcode = db.prepare(`INSERT INTO barcode_alias(barcode,barcode_raw,namespace,product_id,status,source_type,created_at,confirmed_at)
    VALUES (?,?,'store',?,'active','manual',?,?)`);
  insertBarcode.run('100', '100', 'P-1', timestamp, timestamp);
  insertBarcode.run('200', '200', 'P-2', timestamp, timestamp);
  db.prepare(`INSERT INTO inventory_balance(product_id,quantity_units,state,source_round_id,source_snapshot_id,confirmed_at,updated_at,pending_reason)
    VALUES ('P-1',5,'confirmed',NULL,NULL,?,?,NULL), ('P-2',3,'confirmed',NULL,NULL,?,?,NULL)`)
    .run(timestamp, timestamp, timestamp, timestamp);
  db.prepare(`INSERT INTO product_location_balance(product_id,location_id,quantity_units,updated_at)
    VALUES ('P-1','LOC-A',2,?), ('P-1','LOC-B',3,?)`).run(timestamp, timestamp);

  const domain = createDomainServices({ databaseManager });
  const bus = new CommandBus({ databaseManager, domain, createId, now });
  t.after(() => {
    databaseManager.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  return { databaseManager, db, bus, directory };
}

async function write(bus, databaseManager, command, fields) {
  const response = await bus.dispatch(command, {
    ...fields,
    requestId: `req-${command}-${Math.random().toString(36).slice(2)}`,
    expectedRevision: databaseManager.revision
  });
  assert.equal(response.ok, true, `${command} 应成功：${JSON.stringify(response.error)}`);
  return response;
}

async function createHoldSalesRound(t) {
  const fixture = makeFixture(t);
  const { bus, databaseManager } = fixture;
  const scenarioLedger = [
    '条码,货号,商品名称,账面库存,零售价,进货价',
    '100,SKU-1,商品一,10.000,10.125,3.335',
    '200,SKU-2,商品二,10.000,2.00,1.00'
  ].join('\n');
  const preview = await bus.dispatch('previewLedger', {
    fileName: 'hold-sales-scenarios.csv', fileData: Buffer.from(scenarioLedger)
  });
  assert.equal(preview.ok, true, `挂单销售合成账簿应预览成功：${JSON.stringify(preview.error)}`);
  const committed = await write(bus, databaseManager, 'commitLedger', { previewToken: preview.data.previewToken });
  const roundId = committed.data.roundId;
  const active = await bus.dispatch('readModel', { view: 'scan', roundId });
  assert.equal(active.ok, true, `挂单销售测试轮次应可读取：${JSON.stringify(active.error)}`);
  return { ...fixture, roundId, scopeId: active.data.availableScopes[0].scopeId };
}

async function createFinishedRound(t, { includeOperationEvent = false, includeTransferEvent = false, includeNoteEvent = false } = {}) {
  const fixture = makeFixture(t);
  const { bus, databaseManager, db } = fixture;
  const beforeProtected = {
    products: db.prepare('SELECT * FROM product ORDER BY product_id').all(),
    locations: db.prepare('SELECT * FROM location ORDER BY location_id').all(),
    allocations: null
  };
  const preview = await bus.dispatch('previewLedger', {
    fileName: 'ledger.csv', fileData: Buffer.from(csvLedger)
  });
  assert.equal(preview.ok, true, `previewLedger 应成功：${JSON.stringify(preview.error)}`);
  assert.equal(preview.data.acceptedRows, 2);
  const committed = await write(bus, databaseManager, 'commitLedger', {
    previewToken: preview.data.previewToken, roundName: 'QA 盘点轮次'
  });
  const { roundId, snapshotId } = committed.data;
  const active = await bus.dispatch('readModel', { view: 'scan', roundId });
  assert.equal(active.ok, true, `活动 scan readModel 应成功：${JSON.stringify(active.error)}`);
  const scopeId = active.data.availableScopes[0].scopeId;
  if (includeOperationEvent) {
    await write(bus, databaseManager, 'recordMovement', {
      roundId, scopeId, productId: 'P-2', movementType: 'other', quantity: 1,
      locationId: null, sourceLocationId: null, targetLocationId: null,
      physicalAt: timestamp, ledgerAt: timestamp, evidenceNote: '仅供 QA 的合成操作事件'
    });
  }

  for (const [productId, locationId, quantity] of [
    ['P-1', 'LOC-A', 3], ['P-1', 'LOC-B', 4]
  ]) {
    await write(bus, databaseManager, 'adjustCount', {
      roundId, scopeId, productId, locationId, action: 'set-total', quantity
    });
  }
  const reconcile = await bus.dispatch('readModel', { view: 'reconcile', roundId });
  assert.equal(reconcile.ok, true, `reconcile read model 应成功：${JSON.stringify(reconcile.error)}`);
  let item = reconcile.data.products.find(product => product.productId === 'P-1');
  assert.ok(item?.reviewFingerprint, '商品审核应带有当前依据指纹');
  await write(bus, databaseManager, 'reviewItem', {
    roundId, productId: 'P-1', status: 'approved', reviewFingerprint: item.reviewFingerprint
  });
  if (includeTransferEvent) {
    const beforeTotal = db.prepare('SELECT COALESCE(SUM(quantity_units),0) AS total FROM product_location_balance WHERE product_id=?').get('P-1').total;
    const transfer = await write(bus, databaseManager, 'transferLocation', {
      roundId, scopeId, productId: 'P-1', fromLocationId: 'LOC-A', toLocationId: 'LOC-B', physicalQtyUnits: 1
    });
    const afterTotal = db.prepare('SELECT COALESCE(SUM(quantity_units),0) AS total FROM product_location_balance WHERE product_id=?').get('P-1').total;
    assert.equal(afterTotal, beforeTotal, '货位转移不能改变全店实际数量');
    assert.ok(db.prepare('SELECT 1 FROM location_transfer_event WHERE event_id=? AND round_id=?').get(transfer.data.eventId, roundId),
      'CommandBus 转位必须持久关联本轮');
    const stale = await bus.dispatch('readModel', { view: 'reconcile', roundId });
    assert.notEqual(stale.data.products.find(product => product.productId === 'P-1')?.reviewState, 'approved',
      '货位转移必须使既有审核失效');
    for (const [locationId, quantity] of [['LOC-A', 2], ['LOC-B', 5]]) {
      await write(bus, databaseManager, 'adjustCount', {
        roundId, scopeId, productId: 'P-1', locationId, action: 'set-total', quantity
      });
    }
    const refreshed = await bus.dispatch('readModel', { view: 'reconcile', roundId });
    item = refreshed.data.products.find(product => product.productId === 'P-1');
    await write(bus, databaseManager, 'reviewItem', {
      roundId, productId: 'P-1', status: 'approved', reviewFingerprint: item.reviewFingerprint
    });
    const reapproved = await bus.dispatch('readModel', { view: 'reconcile', roundId });
    assert.equal(reapproved.data.products.find(product => product.productId === 'P-1')?.reviewState, 'approved',
      '重新复核后旧失效记录不得覆盖当前审核');
  }
  if (includeNoteEvent) {
    await write(bus, databaseManager, 'updateNote', {
      scopeType: 'round', scopeId: roundId, noteText: '合成 QA 归档备注'
    });
    db.prepare(`INSERT INTO note_event(note_id,scope_type,scope_id,note_text,is_deleted,request_id,created_at,supersedes_note_id)
      VALUES ('note-product-before-round','product','P-1','更早的商品关联备注',0,'req-note-before-round','2000-01-01T00:00:00.000Z',NULL)`).run();
  }
  beforeProtected.allocations = db.prepare('SELECT * FROM product_location_balance ORDER BY product_id, location_id').all();
  const finish = await write(bus, databaseManager, 'finishRound', {
    roundId, confirmedScopeIds: [scopeId], confirmed: true
  });
  assert.ok(finish.data, 'finishRound 应返回归档结果');
  assert.deepEqual(db.prepare('SELECT * FROM product ORDER BY product_id').all(), beforeProtected.products,
    'finishRound 不得修改商品档案');
  assert.deepEqual(db.prepare('SELECT * FROM location ORDER BY location_id').all(), beforeProtected.locations,
    'finishRound 不得修改货位或 2.5D 引用');
  assert.deepEqual(db.prepare('SELECT * FROM product_location_balance ORDER BY product_id, location_id').all(), beforeProtected.allocations,
    'finishRound 不得改写货位实际分配');
  assert.equal(db.prepare('SELECT quantity_units FROM inventory_balance WHERE product_id=?').get('P-1').quantity_units, 7,
    `仅完整覆盖且审核通过的实物 SKU 同步 actual；结轮结果=${JSON.stringify(finish.data)}`);
  assert.equal(db.prepare('SELECT quantity_units FROM inventory_balance WHERE product_id=?').get('P-2').quantity_units, 3,
    '未覆盖商品保留既有 actual');
  assert.equal(db.prepare('SELECT retail_price_cents FROM ledger_snapshot_item WHERE snapshot_id=? AND product_id=?')
    .get(snapshotId, 'P-1').retail_price_cents, 1013, '账簿原始小数价格按统一规则舍入到 cents');
  assert.equal(db.prepare('SELECT retail_price_decimal FROM ledger_snapshot_item WHERE snapshot_id=? AND product_id=?')
    .get(snapshotId, 'P-1').retail_price_decimal, '10.125', '快照保留原始价格精度');
  return { ...fixture, roundId, snapshotId, scopeId };
}

async function readStockWorkbook(filePath) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(filePath);
  const sheet = workbook.getWorksheet('库存明细');
  assert.ok(sheet, '按货位库存导出必须包含「库存明细」工作表');
  const headers = sheet.getRow(1).values.slice(1).map(String);
  return Array.from({ length: sheet.rowCount - 1 }, (_, index) => {
    const row = sheet.getRow(index + 2);
    return Object.fromEntries(headers.map((header, column) => [header, row.getCell(column + 1).text]));
  }).filter(row => row['商品ID']);
}

async function exportStock(bus, databaseManager, fields = {}) {
  const response = await bus.dispatch('exportReport', {
    requestId: `export-${Math.random().toString(36).slice(2)}`,
    expectedRevision: databaseManager.revision,
    kind: 'stock', confirmed: true, ...fields
  });
  assert.equal(response.ok, true, `stock export 应成功：${JSON.stringify(response.error)}`);
  return readStockWorkbook(response.data.filePath);
}

test('真实 CommandBus 整链路：账簿导入、多货位完整覆盖审核后 finishRound 仅同步 eligible actual', async t => {
  const fixture = await createFinishedRound(t);
  const { bus, databaseManager, db, roundId } = fixture;
  const records = await bus.dispatch('readModel', { view: 'records' });
  assert.equal(records.ok, true, `活动轮次期间 records view 应可读：${JSON.stringify(records.error)}`);
  assert.ok(records.data.availableArchives.some(archive => archive.roundId === roundId),
    'records view 应展示最近可见归档，而不是尝试把活动轮次当归档');
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM inventory_round WHERE status IN ('open','paused')").get().count, 0,
    '正常结轮后活动账面应退出工作状态');
  const workbench = await bus.dispatch('readModel', { view: 'workbench' });
  assert.equal(workbench.ok, true);
  assert.equal(workbench.data.round, null, '工作页不能把冻结归档继续当作活动轮次');
  assert.deepEqual(workbench.data.products, []);
  const frozenDetails = await bus.dispatch('readModel', { view: 'records', roundId });
  assert.equal(frozenDetails.ok, true, `历史页应能读取冻结详情：${JSON.stringify(frozenDetails.error)}`);
  assert.equal(frozenDetails.data.round.roundId, roundId);
  assert.ok(frozenDetails.data.products.some(product => product.productId === 'P-1'));
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM round_snapshot WHERE round_id=?').get(roundId).count, 1,
    '结轮后冻结快照仍保留');

  const all = await exportStock(bus, databaseManager);
  const sorted = values => values.sort((a, b) => `${a[1]}|${a[0]}`.localeCompare(`${b[1]}|${b[0]}`));
  assert.deepEqual(sorted(all.map(row => [row['货位ID'], row['商品ID'], row['实际库存(件)']])), sorted([
    ['LOC-A', 'P-1', '2'], ['LOC-B', 'P-1', '3'], ['__unassigned__', 'P-1', '2'], ['__unassigned__', 'P-2', '3']
  ]), '省略 locationId 导出所有货位，并把 actual 与货位分配的差额列为未分配');
  const unassigned = await exportStock(bus, databaseManager, { locationId: null });
  assert.deepEqual(unassigned.map(row => [row['商品ID'], row['实际库存(件)']]).sort((a, b) => a[0].localeCompare(b[0])), [['P-1', '2'], ['P-2', '3']],
    'locationId=null 只导出未分配库存');
  const selected = await exportStock(bus, databaseManager, { locationId: 'LOC-A' });
  assert.deepEqual(selected.map(row => [row['商品ID'], row['实际库存(件)']]), [['P-1', '2']],
    '指定 locationId 只导出该货位');
});

test('单条归档移除只写 tombstone：历史隐藏但快照、事件、actual 与账簿保留', async t => {
  const { bus, databaseManager, db, roundId, snapshotId } = await createFinishedRound(t);
  const countsBefore = {
    snapshots: db.prepare('SELECT COUNT(*) AS count FROM round_snapshot').get().count,
    snapshotItems: db.prepare('SELECT COUNT(*) AS count FROM round_snapshot_item').get().count,
    countEvents: db.prepare('SELECT COUNT(*) AS count FROM count_event').get().count,
    ledgerSnapshots: db.prepare('SELECT COUNT(*) AS count FROM ledger_snapshot').get().count,
    ledgerItems: db.prepare('SELECT COUNT(*) AS count FROM ledger_snapshot_item').get().count
  };
  const actualBefore = db.prepare('SELECT product_id,quantity_units FROM inventory_balance ORDER BY product_id').all();
  const removed = await write(bus, databaseManager, 'deleteArchive', { archiveId: roundId, confirmed: true });
  assert.equal(removed.data.removedFromHistory, true);
  const records = await bus.dispatch('readModel', { view: 'records' });
  assert.equal(records.ok, true);
  assert.ok(!records.data.availableArchives.some(archive => archive.roundId === roundId), '墓碑轮次不得出现在历史列表');
  const hidden = await bus.dispatch('readRound', { roundId });
  assert.equal(hidden.ok, false);
  assert.equal(hidden.error.code, 'NOT_FOUND');
  for (const view of ['workbench', 'inventory', 'scan', 'ledger', 'reconcile', 'records']) {
    const hiddenView = await bus.dispatch('readModel', { view, roundId });
    assert.equal(hiddenView.ok, false, `墓碑轮次的 ${view} view 必须隐藏`);
    assert.equal(hiddenView.error.code, 'NOT_FOUND', `${view} view 应返回 NOT_FOUND`);
  }
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM archive_deletion WHERE archive_id=?').get(roundId).count, 1);
  assert.deepEqual({
    snapshots: db.prepare('SELECT COUNT(*) AS count FROM round_snapshot').get().count,
    snapshotItems: db.prepare('SELECT COUNT(*) AS count FROM round_snapshot_item').get().count,
    countEvents: db.prepare('SELECT COUNT(*) AS count FROM count_event').get().count,
    ledgerSnapshots: db.prepare('SELECT COUNT(*) AS count FROM ledger_snapshot').get().count,
    ledgerItems: db.prepare('SELECT COUNT(*) AS count FROM ledger_snapshot_item').get().count
  }, countsBefore, '移除归档不能物理删除快照、盘点流水或账簿');
  assert.deepEqual(db.prepare('SELECT product_id,quantity_units FROM inventory_balance ORDER BY product_id').all(), actualBefore,
    '移除归档不得回滚 actual');
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM ledger_snapshot WHERE snapshot_id=?').get(snapshotId).count, 1);
});

test('手动运行数据清理清空操作数据和货位分配，同时保留 actual、账簿与商品货位身份', async t => {
  const { bus, databaseManager, db, snapshotId } = await createFinishedRound(t);
  const before = {
    balances: db.prepare('SELECT product_id,quantity_units,state,source_snapshot_id FROM inventory_balance ORDER BY product_id').all(),
    locationBalances: db.prepare('SELECT product_id,location_id,quantity_units FROM product_location_balance ORDER BY product_id,location_id').all(),
    products: db.prepare('SELECT product_id,product_name FROM product ORDER BY product_id').all(),
    locations: db.prepare('SELECT location_id,scene_ref FROM location ORDER BY location_id').all(),
    ledger: db.prepare('SELECT * FROM ledger_snapshot_item WHERE snapshot_id=? ORDER BY product_id').all(snapshotId)
  };
  assert.ok(before.locationBalances.length > 0, 'fixture 应含货位实际分配');
  const reset = await write(bus, databaseManager, 'resetOperationalData', { confirmed: true });
  assert.equal(reset.data.reset, true);
  assert.deepEqual(db.prepare('SELECT product_id,quantity_units,state,source_snapshot_id FROM inventory_balance ORDER BY product_id').all(), before.balances);
  assert.deepEqual(db.prepare('SELECT product_id,location_id,quantity_units FROM product_location_balance ORDER BY product_id,location_id').all(), []);
  assert.deepEqual(db.prepare('SELECT product_id,product_name FROM product ORDER BY product_id').all(), before.products);
  assert.deepEqual(db.prepare('SELECT location_id,scene_ref FROM location ORDER BY location_id').all(), before.locations);
  assert.deepEqual(db.prepare('SELECT * FROM ledger_snapshot_item WHERE snapshot_id=? ORDER BY product_id').all(snapshotId), before.ledger);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM inventory_round').get().count, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM count_event').get().count, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM ledger_snapshot').get().count, 1);
  assert.deepEqual(db.pragma('foreign_key_check'), []);
});

test('无活动轮次时 inventory readModel 仍从长期 inventory_balance 返回库存', async t => {
  const { bus } = await createFinishedRound(t);
  const response = await bus.dispatch('readModel', { view: 'inventory' });
  assert.equal(response.ok, true, `inventory readModel 应成功：${JSON.stringify(response.error)}`);
  assert.equal(response.data.round, null, '结轮后不应把归档继续当活动轮次');
  const p1 = response.data.products.find(product => product.productId === 'P-1');
  const p2 = response.data.products.find(product => product.productId === 'P-2');
  assert.equal(p1?.actualPhysicalUnits, 7, 'finishRound 后应能从长期库存读取已同步余额');
  assert.equal(p2?.actualPhysicalUnits, 3, '未同步商品仍应返回原长期库存余额');
});

test('resetOperationalData 后 inventory readModel 仍返回长期余额且账簿未删', async t => {
  const { bus, databaseManager, db, roundId, snapshotId } = await createFinishedRound(t);
  const beforeBalances = db.prepare('SELECT product_id,quantity_units FROM inventory_balance ORDER BY product_id').all();
  const beforeLedger = db.prepare('SELECT * FROM ledger_snapshot_item WHERE snapshot_id=? ORDER BY product_id').all(snapshotId);
  const reset = await write(bus, databaseManager, 'resetOperationalData', { confirmed: true });
  assert.equal(reset.data.reset, true);
  assert.deepEqual(db.prepare('SELECT product_id,quantity_units FROM inventory_balance ORDER BY product_id').all(), beforeBalances,
    '测试清理不得删除或改写 actual / ledger 长期库存余额');
  assert.deepEqual(db.prepare('SELECT * FROM ledger_snapshot_item WHERE snapshot_id=? ORDER BY product_id').all(snapshotId), beforeLedger,
    '测试清理不得删除账簿快照行');
  assert.equal(db.prepare('SELECT 1 FROM inventory_round WHERE round_id=?').get(roundId), undefined);
  const response = await bus.dispatch('readModel', { view: 'inventory' });
  assert.equal(response.ok, true, `清理后 inventory readModel 应成功：${JSON.stringify(response.error)}`);
  for (const balance of beforeBalances) {
    const product = response.data.products.find(item => item.productId === balance.product_id);
    assert.equal(product?.actualPhysicalUnits, balance.quantity_units, `清理后仍应返回 ${balance.product_id} 长期余额`);
  }
});

test('真实 SQLite 归档必须冻结 version 1 六页、商品资料与七类事件数组', async t => {
  const { db, roundId } = await createFinishedRound(t, { includeOperationEvent: true, includeTransferEvent: true, includeNoteEvent: true });
  const row = db.prepare('SELECT round_payload_json FROM round_snapshot WHERE round_id=?').get(roundId);
  const archive = JSON.parse(row.round_payload_json).archiveSnapshot;
  const requiredPages = ['workbench', 'inventory', 'scan', 'ledger', 'reconcile', 'records'];
  const requiredEvents = ['countEvents', 'serviceEvents', 'businessEvents', 'reviewEvents',
    'locationTransferEvents', 'noteEvents', 'inventoryBalanceEvents', 'operationEvents', 'unknownScanEvents'];
  assert.equal(archive?.snapshotVersion, 1, '冻结 envelope 必须标记 version 1');
  assert.equal(archive?.roundId, roundId);
  assert.ok(archive?.pageSnapshots, '冻结归档必须含 pageSnapshots');
  assert.deepEqual(Object.keys(archive.pageSnapshots).sort(), requiredPages.sort(), 'pageSnapshots 必须完整覆盖六页');
  for (const view of requiredPages) assert.equal(archive.pageSnapshots[view]?.round?.state, 'completed', `${view} 必须冻结结轮时读模型`);
  assert.ok(Array.isArray(archive.productSnapshots), '冻结归档必须含 productSnapshots');
  assert.ok(archive.productSnapshots.some(product => product.productId === 'P-1' && product.productName === '商品一'),
    '商品身份和结轮时名称必须冻结');
  assert.ok(archive.events && typeof archive.events === 'object', '冻结归档必须含统一 events 集合');
  assert.deepEqual(Object.keys(archive.events).sort(), requiredEvents.sort(), 'events 必须含指定的事件数组');
  assert.ok(archive.events.countEvents.some(event => event.productId === 'P-1'));
  assert.ok(archive.events.businessEvents.some(event => event.productId === 'P-2'));
  assert.ok(archive.events.reviewEvents.some(event => event.productId === 'P-1'));
  assert.ok(archive.events.locationTransferEvents.some(event => event.productId === 'P-1' && event.fromLocationId === 'LOC-A'));
  assert.ok(archive.events.noteEvents.some(event => event.scopeType === 'round' && event.scopeId === roundId && event.noteText === '合成 QA 归档备注'));
  assert.ok(archive.events.inventoryBalanceEvents.some(event => event.roundId === roundId && event.eventType === 'round-finish-sync'));
  assert.ok(archive.events.operationEvents.some(event => event.operationType === 'location-transfer'));
  assert.ok(archive.events.operationEvents.some(event => event.operationType === 'note'));
  assert.ok(archive.events.operationEvents.some(event => event.operationType === 'inventory-balance'));
});

test('已完成轮次缺少 round_snapshot 时历史读取与导出必须失败关闭', async t => {
  const { bus, databaseManager, db, roundId } = await createFinishedRound(t);
  assert.equal(db.prepare('SELECT status FROM inventory_round WHERE round_id=?').get(roundId).status, 'completed');
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM round_snapshot WHERE round_id=?').get(roundId).count, 1);

  // 仅在临时测试库中移除快照，模拟存储损坏；生产快照的不可变触发器保持不变。
  db.exec('DROP TRIGGER trg_round_snapshot_item_no_delete; DROP TRIGGER trg_round_snapshot_no_delete;');
  db.prepare('DELETE FROM round_snapshot_item WHERE round_id=?').run(roundId);
  db.prepare('DELETE FROM round_snapshot WHERE round_id=?').run(roundId);

  const historical = await bus.dispatch('readRound', { roundId });
  assert.equal(historical.ok, false);
  assert.equal(historical.error.code, 'STORAGE');
  for (const view of ['workbench', 'inventory', 'scan', 'ledger', 'reconcile', 'records']) {
    const read = await bus.dispatch('readModel', { view, roundId });
    assert.equal(read.ok, false, `${view} 不得回退到当前主档或旧状态数据`);
    assert.equal(read.error.code, 'STORAGE');
  }

  const exported = await bus.dispatch('exportReport', {
    requestId: 'req-export-missing-round-snapshot', expectedRevision: databaseManager.revision,
    kind: 'round-workbook', roundId, confirmed: true
  });
  assert.equal(exported.ok, false);
  assert.equal(exported.error.code, 'STORAGE');
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM export_event WHERE round_id=?').get(roundId).count, 0,
    '缺少冻结快照的历史导出不得写入成功事件');
});

test('历史读取只用冻结商品快照；库存 history posting 只收本轮 round-finish-sync', async t => {
  const { bus, databaseManager, db, roundId } = await createFinishedRound(t, { includeNoteEvent: true });
  const snapshotBefore = db.prepare('SELECT round_payload_json FROM round_snapshot WHERE round_id=?').get(roundId).round_payload_json;
  const archiveSnapshot = JSON.parse(snapshotBefore).archiveSnapshot;
  const roundPosts = db.prepare('SELECT balance_event_id,product_id,round_id,event_type,request_id FROM inventory_balance_event WHERE round_id=? ORDER BY balance_event_id').all(roundId);
  assert.ok(roundPosts.some(event => event.product_id === 'P-1' && event.event_type === 'round-finish-sync'),
    '已同步商品必须有显式关联轮次的 round-finish-sync posting');
  assert.ok(roundPosts.every(event => event.event_type === 'round-finish-sync'),
    '历史轮次 posting 不得混入其它 event type');

  await write(bus, databaseManager, 'updateProduct', { productId: 'P-1', patch: {
    productName: '当前主档改名', brand: '当前品牌', modelCode: 'MODEL-CURRENT', color: '蓝色'
  } });
  await write(bus, databaseManager, 'updateNote', { scopeType: 'product', scopeId: 'P-1', noteText: '结轮后新增备注' });
  const currentRevision = databaseManager.revision;
  const requestId = 'req-post-finish-manual-adjustment';
  const adjustment = await bus.dispatch('adjustInventoryBalance', {
    requestId, expectedRevision: currentRevision, productId: 'P-1', locationId: 'LOC-A',
    deltaUnits: 1, reason: '仅供合成 QA 验证历史隔离'
  });
  assert.equal(adjustment.ok, true, `轮次外手动库存修正应成功：${JSON.stringify(adjustment.error)}`);
  const stockAdjustment = db.prepare('SELECT * FROM stock_adjustment_event WHERE request_id=?').get(requestId);
  assert.ok(stockAdjustment, '手动修正应写入 stock_adjustment_event');
  const manualPosting = db.prepare('SELECT * FROM inventory_balance_event WHERE request_id=?').get(requestId);
  assert.equal(manualPosting?.round_id, null, '轮次外手动库存 posting 不得关联到历史轮次');
  assert.equal(manualPosting?.event_type, 'manual-adjustment');

  const live = await bus.dispatch('readModel', { view: 'inventory' });
  assert.equal(live.data.products.find(product => product.productId === 'P-1')?.productName, '当前主档改名');
  assert.equal(live.data.products.find(product => product.productId === 'P-1')?.actualPhysicalUnits, 8,
    '活动库存读模型应展示结轮后独立修正后的长期库存');
  const historical = await bus.dispatch('readModel', { view: 'records', roundId });
  assert.equal(historical.ok, true);
  assert.equal(historical.data.products.find(product => product.productId === 'P-1')?.productName, '商品一',
    '历史 readModel 不得用当前商品主档覆盖结轮时名称');
  const frozenProduct = archiveSnapshot.productSnapshots.find(product => product.productId === 'P-1');
  assert.equal(frozenProduct.brand, '品牌一');
  assert.equal(frozenProduct.modelCode, 'MODEL-1');
  assert.equal(frozenProduct.metadata.material, '棉');
  assert.equal(historical.data.products.find(product => product.productId === 'P-1')?.productAttributes.brand, '品牌一');
  assert.equal(historical.data.products.find(product => product.productId === 'P-1')?.productAttributes.modelCode, 'MODEL-1');
  assert.equal(historical.data.products.find(product => product.productId === 'P-1')?.actualPhysicalUnits, 7,
    '历史库存页必须返回结轮时值，不得读取当前 actual');
  assert.ok(archiveSnapshot.events.noteEvents.some(event => event.noteText === '更早的商品关联备注'),
    '商品备注按明确 scope 关联冻结，不以创建时间推断轮次');
  const frozenNoteCount = archiveSnapshot.events.noteEvents.length;
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM note_event WHERE scope_type='product' AND scope_id='P-1'").get().count, 2,
    '结轮后新增备注应保存在当前事件表');
  assert.equal(historical.data.archiveSnapshot.events.noteEvents.length, frozenNoteCount,
    '历史备注不能被结轮后新备注改写');
  const read = await bus.dispatch('readRound', { roundId });
  assert.equal(read.ok, true);
  assert.equal(read.data.archiveSnapshot.productSnapshots.find(item => item.productId === 'P-1')?.productName,
    '商品一', 'readRound 商品身份须来自冻结快照');
  assert.deepEqual(read.data.archiveSnapshot, archiveSnapshot, 'readRound 必须暴露与存档完全相同的 versioned envelope');
  assert.ok(!read.data.archiveSnapshot.events.operationEvents.some(event => event.requestId === requestId),
    '轮次外修正不得混入冻结操作流水');
  for (const view of ['workbench', 'inventory', 'scan', 'ledger', 'reconcile', 'records']) {
    const frozenView = await bus.dispatch('readModel', { view, roundId });
    assert.equal(frozenView.ok, true, `${view} 历史视图应可读`);
    assert.deepEqual(frozenView.data.products, archiveSnapshot.pageSnapshots[view].products,
      `${view} 历史商品详情必须完全来自结轮快照`);
    assert.deepEqual(frozenView.data.categories, archiveSnapshot.pageSnapshots[view].categories);
    assert.deepEqual(frozenView.data.locations, archiveSnapshot.pageSnapshots[view].locations);
    assert.deepEqual(frozenView.data.summary, archiveSnapshot.pageSnapshots[view].summary);
    assert.deepEqual(frozenView.data.archiveSnapshot, archiveSnapshot);
  }
  for (const kind of ['round-summary', 'round-workbook']) {
    const report = buildReport(read.data, { kind });
    assert.deepEqual(report.archiveSnapshot, archiveSnapshot, `${kind} 必须携带同一版本化 envelope`);
    assert.equal(report.rows.find(row => row.productId === 'P-1')?.brand, '品牌一');
  }
  assert.equal(db.prepare('SELECT round_payload_json FROM round_snapshot WHERE round_id=?').get(roundId).round_payload_json,
    snapshotBefore, '当前主档改名和轮次外修正不得修改冻结归档 payload');

  const frozenBalanceEvents = archiveSnapshot?.events?.inventoryBalanceEvents;
  assert.ok(Array.isArray(frozenBalanceEvents), '冻结归档必须提供 events.inventoryBalanceEvents');
  if (Array.isArray(frozenBalanceEvents)) {
    assert.deepEqual(frozenBalanceEvents.map(event => [event.roundId, event.eventType]),
      roundPosts.map(event => [event.round_id, event.event_type]), '历史只纳入明确关联本轮的结轮同步 posting');
    assert.ok(!frozenBalanceEvents.some(event => event.requestId === requestId || event.eventType === 'manual-adjustment'));
  }
});

test('冻结快照与 readRound 保留审核、转位、备注和 actual 同步；Excel 导出所有事件工作表', async t => {
  const { bus, databaseManager, db, roundId } = await createFinishedRound(t, { includeOperationEvent: true, includeTransferEvent: true, includeNoteEvent: true });
  const snapshotRow = db.prepare('SELECT round_payload_json FROM round_snapshot WHERE round_id=?').get(roundId);
  const snapshot = JSON.parse(snapshotRow.round_payload_json);
  const frozenReviewEvent = snapshot.archiveSnapshot.events.reviewEvents.find(event => event.productId === 'P-1' && event.decision === 'approved');
  const frozenPosting = snapshot.archiveSnapshot.events.inventoryBalanceEvents.find(event => event.productId === 'P-1');
  assert.ok(frozenReviewEvent?.eventId, '冻结审核事件必须保留稳定 eventId');
  assert.ok(frozenPosting?.balance_event_id, '结轮库存 posting 必须有明确事件 ID');
  const snapshotItem = db.prepare('SELECT product_fields_json FROM round_snapshot_item WHERE round_id=? AND product_id=?').get(roundId, 'P-1');
  assert.equal(JSON.parse(snapshotItem.product_fields_json).balancePostingEventId, frozenPosting.balance_event_id,
    'round_snapshot_item 应引用同一 envelope 中的结轮 posting ID');
  assert.ok(snapshot.archiveSnapshot.events.reviewEvents.some(event => event.productId === 'P-1'), '冻结快照必须保留审核事件');
  assert.ok(snapshot.archiveSnapshot.events.locationTransferEvents.length, '冻结快照必须保留货位转移');
  assert.ok(snapshot.archiveSnapshot.events.noteEvents.length, '冻结快照必须保留备注');
  assert.ok(snapshot.archiveSnapshot.events.inventoryBalanceEvents.length, '冻结快照必须保留结轮 actual 同步');
  assert.ok(snapshot.archive.reviewEvents.some(event => event.productId === 'P-1'), '冻结归档必须保留审核事件');
  assert.ok(snapshot.archive.businessEvents.some(event => event.productId === 'P-2'), '冻结归档必须保留营业/操作事件');
  assert.ok(snapshot.archive.operationEvents.some(event => event.productId === 'P-2'), '冻结归档必须保留合并操作流水');

  const read = await bus.dispatch('readRound', { roundId });
  assert.equal(read.ok, true, `readRound 应成功：${JSON.stringify(read.error)}`);
  assert.ok(read.data.archiveSnapshot.events.reviewEvents.some(event => event.productId === 'P-1'), 'readRound 应从冻结 events 返回审核流水');
  assert.ok(read.data.archiveSnapshot.events.businessEvents.some(event => event.productId === 'P-2'), 'readRound 应从冻结 events 返回营业事件');
  assert.ok(read.data.archiveSnapshot.events.operationEvents.some(event => event.productId === 'P-2'), 'readRound 应从冻结 records 页返回完整操作流水');
  assert.ok(read.data.archiveSnapshot.events.locationTransferEvents.length, 'readRound 应返回冻结转位事件');
  assert.ok(read.data.archiveSnapshot.events.noteEvents.length, 'readRound 应返回冻结备注');
  assert.ok(read.data.archiveSnapshot.events.inventoryBalanceEvents.length, 'readRound 应返回冻结 actual 同步');
  assert.ok(read.data.archiveSnapshot.events.reviewEvents.some(event => event.eventId === frozenReviewEvent.eventId),
    'readRound 必须返回同一冻结审核事件 ID');
  const report = buildReport(read.data, { kind: 'round-workbook' });
  assert.deepEqual(report.events.count, read.data.archiveSnapshot.events.countEvents,
    '报告必须从有效 version 1 envelope 导出冻结扫码流水');
  assert.deepEqual(report.events.business, read.data.archiveSnapshot.events.businessEvents);
  assert.deepEqual(report.events.service, read.data.archiveSnapshot.events.serviceEvents);
  assert.deepEqual(report.events.unmatched, read.data.archiveSnapshot.pageSnapshots.scan.unknownScanEvents);
  assert.deepEqual(report.events.review.map(event => event.eventId),
    read.data.archiveSnapshot.events.reviewEvents.map(event => event.eventId ?? event.reviewId ?? event.event_id ?? event.review_id));
  assert.deepEqual(report.events.locationTransfer, read.data.archiveSnapshot.events.locationTransferEvents);
  assert.deepEqual(report.events.notes, read.data.archiveSnapshot.events.noteEvents);
  assert.deepEqual(report.events.balance, read.data.archiveSnapshot.events.inventoryBalanceEvents);

  const exported = await bus.dispatch('exportReport', {
    requestId: 'req-round-workbook-history', expectedRevision: databaseManager.revision,
    kind: 'round-workbook', roundId, confirmed: true
  });
  assert.equal(exported.ok, true, `轮次 Excel 应成功：${JSON.stringify(exported.error)}`);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(exported.data.filePath);
  const reviewSheet = workbook.getWorksheet('审核记录');
  const reviewRow = reviewSheet && Array.from({ length: reviewSheet.rowCount - 1 }, (_, index) => reviewSheet.getRow(index + 2))
    .find(row => row.getCell(1).text === frozenReviewEvent.eventId);
  assert.ok(reviewSheet?.rowCount > 1, 'Excel 应含中文审核记录工作表');
  assert.ok(reviewRow, '审核记录工作表必须逐字导出归档中的冻结审核 eventId');
  assert.equal(reviewRow.getCell(2).text, 'P-1', '审核工作表应保留商品 ID');
  assert.equal(reviewRow.getCell(5).text, 'reviewed', '审核工作表应保留结轮时审核状态');
  const rawReview = JSON.parse(reviewRow.getCell(6).text);
  assert.equal(rawReview.eventId, frozenReviewEvent.eventId);
  assert.equal(rawReview.review_id, frozenReviewEvent.review_id, 'Excel 原始记录应保留审核流水原始 ID');
  assert.ok(workbook.getWorksheet('营业变动')?.rowCount > 1, 'Excel 应含营业/操作事件');
  assert.ok(workbook.getWorksheet('货位转移')?.rowCount > 1, 'Excel 应含转位事件');
  assert.ok(workbook.getWorksheet('备注')?.rowCount > 1, 'Excel 应含备注事件');
  assert.ok(workbook.getWorksheet('actual同步')?.rowCount > 1, 'Excel 应含结轮 actual 同步事件');
  assert.ok(workbook.getWorksheet('操作流水')?.rowCount > 1, 'Excel 应含统一操作流水');
});

test('真实 CommandBus 挂单不扣库存；转销售关联原事件并在业务事件重放时保持幂等', async t => {
  const fixture = makeFixture(t);
  const { bus, databaseManager, db } = fixture;
  const preview = await bus.dispatch('previewLedger', { fileName: 'ledger.csv', fileData: Buffer.from(csvLedger) });
  assert.equal(preview.ok, true);
  const committed = await write(bus, databaseManager, 'commitLedger', { previewToken: preview.data.previewToken });
  const { roundId } = committed.data;
  const active = await bus.dispatch('readModel', { view: 'scan', roundId });
  const scopeId = active.data.availableScopes[0].scopeId;
  const before = await bus.dispatch('readModel', { view: 'reconcile', roundId });
  const expectedBefore = before.data.products.find(product => product.productId === 'P-1').expectedQtyMilli;
  const hold = await write(bus, databaseManager, 'createHold', {
    roundId, scopeId, productId: 'P-1', locationId: 'LOC-A', quantity: 2, note: '合成 QA 挂单'
  });
  const holdEventId = hold.data.holdEventId;
  const afterHold = await bus.dispatch('readModel', { view: 'reconcile', roundId });
  assert.equal(afterHold.data.products.find(product => product.productId === 'P-1').expectedQtyMilli, expectedBefore,
    '挂单记录不能改变应有数量');
  assert.equal(db.prepare('SELECT quantity_units FROM inventory_balance WHERE product_id=?').get('P-1').quantity_units, 5,
    '挂单记录不能扣减 actual');

  const resolved = await write(bus, databaseManager, 'resolveHold', {
    holdEventId, resolution: 'confirm-sale', saleEventId: 'QA-SALE-EVENT-1',
    physicalAt: timestamp, sourceDocumentKey: 'QA-SALE-1'
  });
  assert.equal(resolved.data.resolutionState, 'sold');
  const saleEventId = resolved.data.linkedSaleEventId;
  const afterSale = await bus.dispatch('readModel', { view: 'reconcile', roundId });
  const expectedAfterSale = afterSale.data.products.find(product => product.productId === 'P-1').expectedQtyMilli;
  assert.equal(expectedAfterSale, expectedBefore - 2000, '挂单转正式销售只扣一次两件的应有数量');
  const saleRow = db.prepare('SELECT event_id,related_event_id,event_type,quantity_units FROM business_event WHERE event_id=?').get(saleEventId);
  assert.deepEqual(saleRow, { event_id: saleEventId, related_event_id: holdEventId, event_type: 'sale', quantity_units: 2 },
    '正式销售行必须引用原挂单事件 ID');

  const replay = await write(bus, databaseManager, 'recordMovement', {
    roundId, scopeId, productId: 'P-1', movementType: 'sale', quantity: 2,
    locationId: 'LOC-A', sourceLocationId: 'LOC-A', targetLocationId: null, originalEventId: holdEventId,
    physicalAt: timestamp, ledgerAt: timestamp
  });
  assert.equal(replay.data.duplicate, true, '使用新请求重放原事件也必须返回 duplicate');
  const afterReplay = await bus.dispatch('readModel', { view: 'reconcile', roundId });
  assert.equal(afterReplay.data.products.find(product => product.productId === 'P-1').expectedQtyMilli, expectedAfterSale,
    '重放不能再次扣减应有数量');
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM business_event WHERE related_event_id=? AND event_type='sale'").get(holdEventId).count, 1,
    '原挂单只能关联一笔正式销售');
});

test('真实 CommandBus createHold/resolveHold：已盘 11 后售 2，应有 8、实盘 9', async t => {
  const { bus, databaseManager, roundId, scopeId } = await createHoldSalesRound(t);
  await write(bus, databaseManager, 'adjustCount', {
    roundId, scopeId, productId: 'P-1', locationId: 'LOC-A', action: 'set-total', quantity: 11
  });
  await write(bus, databaseManager, 'adjustCount', {
    roundId, scopeId, productId: 'P-1', locationId: 'LOC-B', action: 'confirm-zero'
  });
  const before = await bus.dispatch('readModel', { view: 'inventory', roundId });
  assert.equal(before.ok, true, `已盘商品 readModel 应成功：${JSON.stringify(before.error)}`);
  assert.equal(before.data.products.find(product => product.productId === 'P-1')?.countedPhysicalUnits, 11);
  assert.equal(before.data.products.find(product => product.productId === 'P-1')?.expectedQtyMilli, 10000);

  const hold = await write(bus, databaseManager, 'createHold', {
    roundId, scopeId, productId: 'P-1', locationId: 'LOC-A', quantity: 2, note: '已盘后合成挂单'
  });
  await write(bus, databaseManager, 'resolveHold', {
    holdEventId: hold.data.holdEventId, resolution: 'confirm-sale',
    saleEventId: 'QA-COUNTED-SALE-2', physicalAt: '2026-12-22T11:00:00.000Z',
    sourceDocumentKey: 'QA-COUNTED-SALE-2'
  });
  const after = await bus.dispatch('readModel', { view: 'inventory', roundId });
  assert.equal(after.ok, true, `售后商品 readModel 应成功：${JSON.stringify(after.error)}`);
  const product = after.data.products.find(item => item.productId === 'P-1');
  assert.equal(product?.countedPhysicalUnits, 9, '已盘 11 件后发生 2 件销售，轮内实盘应为 9');
  assert.equal(product?.expectedQtyMilli, 8000, '账面 10 件扣除 2 件销售，应有数量应为 8');
});

test('真实 CommandBus createHold/resolveHold：未盘商品售 2，应有 8、实盘仍为 null', async t => {
  const { bus, databaseManager, roundId, scopeId } = await createHoldSalesRound(t);
  const before = await bus.dispatch('readModel', { view: 'inventory', roundId });
  assert.equal(before.ok, true, `未盘商品 readModel 应成功：${JSON.stringify(before.error)}`);
  assert.equal(before.data.products.find(product => product.productId === 'P-1')?.countedPhysicalUnits, null);
  assert.equal(before.data.products.find(product => product.productId === 'P-1')?.expectedQtyMilli, 10000);

  const hold = await write(bus, databaseManager, 'createHold', {
    roundId, scopeId, productId: 'P-1', locationId: 'LOC-A', quantity: 2, note: '未盘合成挂单'
  });
  await write(bus, databaseManager, 'resolveHold', {
    holdEventId: hold.data.holdEventId, resolution: 'confirm-sale',
    saleEventId: 'QA-UNCOUNTED-SALE-2', physicalAt: '2026-12-22T11:00:00.000Z',
    sourceDocumentKey: 'QA-UNCOUNTED-SALE-2'
  });
  const after = await bus.dispatch('readModel', { view: 'inventory', roundId });
  assert.equal(after.ok, true, `未盘售后商品 readModel 应成功：${JSON.stringify(after.error)}`);
  const product = after.data.products.find(item => item.productId === 'P-1');
  assert.equal(product?.countedPhysicalUnits, null, '未盘商品售出 2 件后轮内实盘仍须为 null');
  assert.equal(product?.expectedQtyMilli, 8000, '账面 10 件扣除 2 件销售，应有数量应为 8');
});

test('SQLite finishRound 事务保留盘前 actual=9、冻结结轮 actual=5，删除归档不回滚库存', async t => {
  const fixture = makeFixture(t);
  const { bus, databaseManager, db } = fixture;
  db.prepare('UPDATE inventory_balance SET quantity_units=9 WHERE product_id=?').run('P-2');
  db.prepare(`INSERT INTO product_location_balance(product_id,location_id,quantity_units,updated_at)
    VALUES ('P-2','LOC-A',4,?),('P-2','LOC-B',5,?)`).run(timestamp, timestamp);

  const preview = await bus.dispatch('previewLedger', { fileName: 'actual-baseline.csv', fileData: Buffer.from(csvLedger) });
  assert.equal(preview.ok, true, `P2 盘前基线账簿预览应成功：${JSON.stringify(preview.error)}`);
  const committed = await write(bus, databaseManager, 'commitLedger', { previewToken: preview.data.previewToken });
  const { roundId } = committed.data;
  const active = await bus.dispatch('readModel', { view: 'scan', roundId });
  assert.equal(active.ok, true, `P2 活动 scan readModel 应成功：${JSON.stringify(active.error)}`);
  const scope = active.data.availableScopes.find(item => item.status === 'open') || active.data.availableScopes[0];
  assert.ok(scope?.scopeId, '必须从活动 readModel 读取独立 scopeId');
  const confirmedScopeIds = active.data.availableScopes.map(item => item.scopeId);

  await write(bus, databaseManager, 'adjustInventoryBalance', {
    productId: 'P-2', locationId: 'LOC-A', deltaUnits: 1, reason: '合成回归：盘中实际临时加 1'
  });
  await write(bus, databaseManager, 'adjustCount', {
    roundId, scopeId: scope.scopeId, productId: 'P-2', locationId: 'LOC-A', action: 'set-total', quantity: 2
  });
  const activeState = JSON.parse(db.prepare('SELECT state_json FROM inventory_round_state WHERE round_id=?').get(roundId).state_json);
  assert.equal(activeState.previousActualInventory['P-2'].physicalQtyUnits, 9,
    '活动命令重读后 previousActualInventory 仍必须是开轮时的 9，而非当前暂时变成的 10');

  await write(bus, databaseManager, 'adjustInventoryBalance', {
    productId: 'P-2', locationId: 'LOC-A', deltaUnits: -1, reason: '合成回归：盘中实际恢复至 9'
  });
  await write(bus, databaseManager, 'adjustCount', {
    roundId, scopeId: scope.scopeId, productId: 'P-2', locationId: 'LOC-B', action: 'set-total', quantity: 3
  });
  const reconcile = await bus.dispatch('readModel', { view: 'reconcile', roundId });
  assert.equal(reconcile.ok, true, `P2 reconcile readModel 应成功：${JSON.stringify(reconcile.error)}`);
  const p2 = reconcile.data.products.find(product => product.productId === 'P-2');
  assert.ok(p2?.reviewFingerprint, 'P2 审核需使用当前 opaque reviewFingerprint');
  await write(bus, databaseManager, 'reviewItem', {
    roundId, productId: 'P-2', status: 'approved', reviewFingerprint: p2.reviewFingerprint
  });

  db.exec(`CREATE TRIGGER fail_p2_finish_posting BEFORE INSERT ON inventory_balance_event
    WHEN NEW.round_id='${roundId}' AND NEW.product_id='P-2' AND NEW.event_type='round-finish-sync'
    BEGIN SELECT RAISE(ABORT, 'rollback high-risk finish'); END;`);
  const rejectedFinish = await bus.dispatch('finishRound', {
    roundId, confirmedScopeIds, confirmed: true, requestId: 'req-p2-finish-rollback', expectedRevision: databaseManager.revision
  });
  assert.equal(rejectedFinish.ok, false, '库存 posting 失败时 finishRound 必须整笔失败');
  assert.equal(db.prepare('SELECT quantity_units FROM inventory_balance WHERE product_id=?').get('P-2').quantity_units, 9,
    'posting 触发器失败后 actual 更新必须回滚');
  assert.equal(db.prepare('SELECT status FROM inventory_round WHERE round_id=?').get(roundId).status, 'open',
    'posting 失败后轮次状态必须仍为 open');
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM round_snapshot WHERE round_id=?').get(roundId).count, 0,
    'posting 失败后不得留下半成品冻结快照');
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM inventory_balance_event WHERE round_id=? AND event_type='round-finish-sync'").get(roundId).count, 0,
    'posting 失败后不得留下半条 finish event');
  db.exec('DROP TRIGGER fail_p2_finish_posting');

  const finish = await write(bus, databaseManager, 'finishRound', { roundId, confirmedScopeIds, confirmed: true });
  assert.ok(finish.data.syncedProductIds.includes('P-2'), '覆盖完整且审核通过的 P2 必须同步');
  const stored = JSON.parse(db.prepare('SELECT round_payload_json FROM round_snapshot WHERE round_id=?').get(roundId).round_payload_json);
  assert.equal(stored.previousActualInventory['P-2'].physicalQtyUnits, 9,
    'round snapshot 必须保存盘前 actual=9');
  assert.equal(stored.postFinishActualInventory['P-2'].physicalQtyUnits, 5,
    'round snapshot 必须保存结轮后 actual=5');
  assert.equal(db.prepare('SELECT quantity_units FROM inventory_balance WHERE product_id=?').get('P-2').quantity_units, 5,
    'SQLite inventory_balance 必须从 postFinishActualInventory 写入 5');
  const posting = db.prepare(`SELECT previous_quantity_units,new_quantity_units FROM inventory_balance_event
    WHERE round_id=? AND product_id='P-2' AND event_type='round-finish-sync'`).get(roundId);
  assert.deepEqual(posting, { previous_quantity_units: 9, new_quantity_units: 5 },
    'finish posting 必须记录 previous/new=9/5');

  const read = await bus.dispatch('readRound', { roundId });
  assert.equal(read.ok, true, `完成轮次 readRound 应成功：${JSON.stringify(read.error)}`);
  assert.deepEqual(Object.keys(read.data).sort(), ['archiveSnapshot', 'roundId', 'state'],
    '完成轮次仍只返回 canonical readRound shape');
  const inventoryPage = read.data.archiveSnapshot.pageSnapshots.inventory;
  assert.equal(inventoryPage.previousActualInventory['P-2'].physicalQtyUnits, 9);
  assert.equal(inventoryPage.postFinishActualInventory['P-2'].physicalQtyUnits, 5);
  const inventoryProduct = inventoryPage.products.find(product => product.productId === 'P-2');
  assert.equal(inventoryProduct.actualPhysicalUnits, 5, '冻结 inventory page 的 actualPhysicalUnits 必须是结轮后 5');
  assert.equal(inventoryProduct.previousActualPhysicalUnits, 9, '冻结 inventory page 明确展示盘前 9');
  assert.equal(inventoryProduct.postFinishActualPhysicalUnits, 5, '冻结 inventory page 明确展示结轮后 5');
  const recordsProduct = read.data.archiveSnapshot.pageSnapshots.records.products.find(product => product.productId === 'P-2');
  assert.equal(recordsProduct.previousActualPhysicalUnits, 9);
  assert.equal(recordsProduct.postFinishActualPhysicalUnits, 5);

  await write(bus, databaseManager, 'deleteArchive', { archiveId: roundId, confirmed: true });
  assert.equal(db.prepare('SELECT quantity_units FROM inventory_balance WHERE product_id=?').get('P-2').quantity_units, 5,
    '删除历史归档不得回滚当前 actual');
  const live = await bus.dispatch('readModel', { view: 'inventory' });
  assert.equal(live.data.products.find(product => product.productId === 'P-2')?.actualPhysicalUnits, 5,
    '删除归档后当前库存 readModel 仍应显示 actual=5');
  assert.deepEqual(db.prepare(`SELECT previous_quantity_units,new_quantity_units FROM inventory_balance_event
    WHERE round_id=? AND product_id='P-2' AND event_type='round-finish-sync'`).get(roundId),
    { previous_quantity_units: 9, new_quantity_units: 5 }, '删除归档不得删掉结轮同步 posting');
});

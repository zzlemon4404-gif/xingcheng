'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseManager } = require('../../src/main/database.js');
const { CommandBus } = require('../../src/main/command-bus.js');
const { createDomainServices } = require('../../src/domain/index.js');

const root = path.join(__dirname, '..', '..');
const timestamp = '2026-12-22T10:00:00.000Z';
const ledgerCsv = [
  '条码,货号,商品名称,账面库存,零售价,进货价',
  '100,SKU-1,商品一,5.000,10.125,3.335',
  '200,SKU-2,商品二,1.000,2.00,1.00'
].join('\n');
let requestCounter = 0;

async function write(bus, databaseManager, command, fields) {
  const response = await bus.dispatch(command, {
    ...fields,
    requestId: `req-double-actual-${++requestCounter}`,
    expectedRevision: databaseManager.revision
  });
  assert.equal(response.ok, true, `${command} 应成功：${JSON.stringify(response.error)}`);
  return response;
}

async function createP2DoubleActualRound(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'shishu-double-actual-'));
  const databaseManager = new DatabaseManager(path.join(directory, 'inventory.sqlite'));
  const db = databaseManager.db;
  db.prepare(`INSERT INTO category(category_id,name,sort_order,is_active,created_at,updated_at)
    VALUES ('CAT-1','分类一',0,1,?,?)`).run(timestamp, timestamp);
  db.prepare(`INSERT INTO location(location_id,name,location_type,scene_ref,is_active,created_at,updated_at)
    VALUES ('LOC-A','货位 A','physical','scene-a',1,?,?), ('LOC-B','货位 B','physical','scene-b',1,?,?)`)
    .run(timestamp, timestamp, timestamp, timestamp);
  const insertProduct = db.prepare(`INSERT INTO product(product_id,sku_code,product_name,category_id,product_kind,
    is_service,is_active,retail_price_decimal,cost_price_decimal,currency_code,metadata_json,created_at,updated_at)
    VALUES (?, ?, ?, 'CAT-1', 'physical',0,1,NULL,NULL,'CNY','{}',?,?)`);
  insertProduct.run('P-1', 'SKU-1', '商品一', timestamp, timestamp);
  insertProduct.run('P-2', 'SKU-2', '商品二', timestamp, timestamp);
  db.prepare(`INSERT INTO barcode_alias(barcode,barcode_raw,namespace,product_id,status,source_type,created_at,confirmed_at)
    VALUES ('100','100','store','P-1','active','manual',?,?), ('200','200','store','P-2','active','manual',?,?)`)
    .run(timestamp, timestamp, timestamp, timestamp);
  db.prepare(`INSERT INTO inventory_balance(product_id,quantity_units,state,source_round_id,source_snapshot_id,confirmed_at,updated_at,pending_reason)
    VALUES ('P-1',5,'confirmed',NULL,NULL,?,?,NULL), ('P-2',9,'confirmed',NULL,NULL,?,?,NULL)`)
    .run(timestamp, timestamp, timestamp, timestamp);
  db.prepare(`INSERT INTO product_location_balance(product_id,location_id,quantity_units,updated_at)
    VALUES ('P-2','LOC-A',2,?), ('P-2','LOC-B',3,?)`).run(timestamp, timestamp);

  t.after(() => {
    databaseManager.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  const domain = createDomainServices({ databaseManager });
  const bus = new CommandBus({ databaseManager, domain, createId: (() => {
    let id = 0;
    return () => `double-${++id}`;
  })(), now: () => timestamp });
  const preview = await bus.dispatch('previewLedger', {
    fileName: 'double-actual.csv', fileData: Buffer.from(ledgerCsv)
  });
  assert.equal(preview.ok, true, `合成账簿预览应成功：${JSON.stringify(preview.error)}`);
  const committed = await write(bus, databaseManager, 'commitLedger', {
    previewToken: preview.data.previewToken, roundName: '盘前/结轮后实际双值回归'
  });
  const roundId = committed.data.roundId;
  const scan = await bus.dispatch('readModel', { view: 'scan', roundId });
  assert.equal(scan.ok, true, `scan readModel 应成功：${JSON.stringify(scan.error)}`);
  const scopeId = scan.data.availableScopes.find(scope => scope.status === 'open')?.scopeId;
  assert.ok(scopeId, '合成轮次必须提供有效盘点 scope');
  const p2 = scan.data.products.find(product => product.productId === 'P-2');
  assert.deepEqual(p2?.locationBreakdown.map(item => item.locationId).sort(), ['LOC-A', 'LOC-B'],
    'P2 必须有两处已知货位，才能验证完整覆盖后的 5 件实盘');
  return { databaseManager, db, bus, roundId, scopeId };
}

test('finishRound：盘前 actual 9 / 结轮后 5 双值贯穿 SQLite、归档 ReadRound 与历史删除', async t => {
  const { databaseManager, db, bus, roundId, scopeId } = await createP2DoubleActualRound(t);

  for (const [locationId, quantity] of [['LOC-A', 2], ['LOC-B', 3]]) {
    await write(bus, databaseManager, 'adjustCount', {
      roundId, scopeId, productId: 'P-2', locationId, action: 'set-total', quantity
    });
  }
  const reconcile = await bus.dispatch('readModel', { view: 'reconcile', roundId });
  assert.equal(reconcile.ok, true, `reconcile readModel 应成功：${JSON.stringify(reconcile.error)}`);
  const reviewTarget = reconcile.data.products.find(product => product.productId === 'P-2');
  assert.ok(reviewTarget?.reviewFingerprint, '完整盘点的 P2 必须提供审核指纹');
  await write(bus, databaseManager, 'reviewItem', {
    roundId, productId: 'P-2', status: 'approved', reviewFingerprint: reviewTarget.reviewFingerprint
  });
  const reviewed = await bus.dispatch('readModel', { view: 'reconcile', roundId });
  assert.equal(reviewed.data.products.find(product => product.productId === 'P-2')?.reviewState, 'approved',
    'P2 必须完成审核后才能进入 finishRound 同步');

  const finish = await write(bus, databaseManager, 'finishRound', {
    roundId, confirmedScopeIds: [scopeId], confirmed: true
  });
  assert.ok(finish.data.syncedProductIds.includes('P-2'),
    `P2 需满足整轮同步条件：${JSON.stringify(finish.data)}`);
  assert.ok(finish.data.preservedPendingProductIds.includes('P-1'), '未覆盖的 P1 应保留盘前 actual');

  const stateRow = db.prepare('SELECT state_json FROM inventory_round_state WHERE round_id=?').get(roundId);
  assert.ok(stateRow, 'SQLite 必须保留结轮后的 round state');
  const persistedRound = JSON.parse(stateRow.state_json);
  assert.equal(persistedRound.previousActualInventory['P-2']?.physicalQtyUnits, 9,
    'round.previousActualInventory 必须保持 P2 盘前 actual=9');
  assert.equal(persistedRound.postFinishActualInventory['P-2']?.physicalQtyUnits, 5,
    'round.postFinishActualInventory 必须记录 P2 结轮实盘=5');
  assert.equal(persistedRound.previousActualInventory['P-1']?.physicalQtyUnits, 5,
    '未同步 P1 的盘前 actual 必须保持 5');
  assert.equal(persistedRound.postFinishActualInventory['P-1']?.physicalQtyUnits, 5,
    '未同步 P1 的 postFinish actual 必须沿用盘前值 5');

  const p2Balance = db.prepare('SELECT quantity_units FROM inventory_balance WHERE product_id=?').get('P-2');
  assert.equal(p2Balance?.quantity_units, 5, 'SQLite writer 只应将同步后 actual=5 写入长期库存');
  const posting = db.prepare(`SELECT previous_quantity_units AS previousQuantityUnits,
      new_quantity_units AS newQuantityUnits
    FROM inventory_balance_event WHERE round_id=? AND product_id=? AND event_type='round-finish-sync'`)
    .get(roundId, 'P-2');
  assert.deepEqual(posting, { previousQuantityUnits: 9, newQuantityUnits: 5 },
    '结轮 posting 必须记录盘前 9 → 结轮后 5');
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM inventory_balance_event WHERE round_id=? AND product_id='P-1'")
    .get(roundId).count, 0, '未同步 P1 不得产生结轮库存 posting');

  const snapshotRow = db.prepare('SELECT round_payload_json FROM round_snapshot WHERE round_id=?').get(roundId);
  const archiveSnapshot = JSON.parse(snapshotRow.round_payload_json).archiveSnapshot;
  const inventoryPage = archiveSnapshot?.pageSnapshots?.inventory;
  assert.equal(inventoryPage?.previousActualInventory?.['P-2']?.physicalQtyUnits, 9,
    '归档库存页必须冻结 P2 盘前 actual=9');
  assert.equal(inventoryPage?.postFinishActualInventory?.['P-2']?.physicalQtyUnits, 5,
    '归档库存页必须冻结 P2 结轮后 actual=5');
  assert.equal(inventoryPage?.postFinishActualInventory?.['P-1']?.physicalQtyUnits, 5,
    '归档库存页必须冻结未同步 P1 保留的 actual=5');

  const readRound = await bus.dispatch('readRound', { roundId });
  assert.equal(readRound.ok, true, `归档 readRound 应成功：${JSON.stringify(readRound.error)}`);
  assert.equal(readRound.data.roundId, roundId, 'ReadRound 必须返回 canonical roundId');
  assert.equal(readRound.data.state, 'completed', 'ReadRound 必须返回 completed 状态');
  const archiveId = readRound.data.archiveSnapshot?.archiveId;
  assert.ok(archiveId, 'ReadRound 必须返回冻结 archiveId');
  const frozenP2 = readRound.data.archiveSnapshot.pageSnapshots.records.products
    .find(product => product.productId === 'P-2');
  assert.equal(frozenP2?.previousActualPhysicalUnits, 9,
    '历史产品行 previousActualPhysicalUnits 必须映射 archive previousActualInventory');
  assert.equal(frozenP2?.postFinishActualPhysicalUnits, 5,
    '历史产品行 postFinishActualPhysicalUnits 必须映射 archive postFinishActualInventory');

  const historical = await bus.dispatch('readModel', { view: 'inventory', roundId });
  assert.equal(historical.ok, true, `归档库存页应成功：${JSON.stringify(historical.error)}`);
  assert.equal(historical.data.archiveSnapshot.pageSnapshots.inventory.previousActualInventory['P-2'].physicalQtyUnits, 9);
  assert.equal(historical.data.archiveSnapshot.pageSnapshots.inventory.postFinishActualInventory['P-2'].physicalQtyUnits, 5);
  assert.equal(historical.data.archiveSnapshot.pageSnapshots.inventory.postFinishActualInventory['P-1'].physicalQtyUnits, 5);
  const historicalP2 = historical.data.products.find(product => product.productId === 'P-2');
  assert.equal(historicalP2?.previousActualPhysicalUnits, 9);
  assert.equal(historicalP2?.postFinishActualPhysicalUnits, 5);

  const removed = await write(bus, databaseManager, 'deleteArchive', { archiveId, confirmed: true });
  assert.equal(removed.data.removedFromHistory, true, '删除归档应只移除历史可见性');
  assert.equal(db.prepare('SELECT quantity_units FROM inventory_balance WHERE product_id=?').get('P-2').quantity_units, 5,
    '删除历史后当前 actual 仍须保持结轮同步值 5');
  const liveInventory = await bus.dispatch('readModel', { view: 'inventory' });
  assert.equal(liveInventory.ok, true, `删除历史后实时库存应可读：${JSON.stringify(liveInventory.error)}`);
  assert.equal(liveInventory.data.products.find(product => product.productId === 'P-2')?.actualPhysicalUnits, 5,
    '删除归档不得回滚或重算当前 P2 actual');
  assert.equal(db.pragma('integrity_check', { simple: true }), 'ok', '结轮及历史删除后 SQLite 必须保持完整');
  assert.deepEqual(db.pragma('foreign_key_check'), [], '结轮及历史删除后不得留下外键孤儿');
});

test('归档库存 UI 从冻结产品行读取两种字段并对缺值 fail closed', () => {
  const originalUi = fs.readFileSync(path.join(root, 'canonical-original-ui.js'), 'utf8');
  const contractSource = fs.readFileSync(path.join(root, 'src/contracts/index.ts'), 'utf8');
  assert.ok(contractSource.includes('postFinishActualInventory?:'),
    'RoundArchivePageSnapshot 应声明结轮后实际字段');
  assert.ok(originalUi.includes("archivedUnits('previousActualPhysicalUnits')"),
    '默认历史 UI 必须从冻结产品行读取盘前字段');
  assert.ok(originalUi.includes("archivedUnits('postFinishActualPhysicalUnits')"),
    '默认历史 UI 必须从冻结产品行读取结轮后字段');
  assert.ok(originalUi.includes('不可用（快照字段缺失）'),
    '历史冻结字段缺失时必须 fail closed，不得回填当前主档');
  assert.ok(originalUi.includes('盘点前实际'), '盘前 actual 标签语义应明确');
  assert.ok(originalUi.includes('结轮后实际'), '结轮后 actual 标签语义应与盘前区分');
});

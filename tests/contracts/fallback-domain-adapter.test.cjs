'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ExcelJS = require('exceljs');
const { DatabaseManager } = require('../../src/main/database.js');
const { CommandBus } = require('../../src/main/command-bus.js');
const { createDomainServices } = require('../../src/main/domain-adapter.js');

const timestamp = '2026-12-22T10:00:00.000Z';
const knownSkuCsv = [
  '条码,货号,商品名称,账面库存,零售价,进货价',
  '100,SKU-1,商品一,5.000,10.00,3.00'
].join('\n');
const unmatchedSkuCsv = [
  '条码,货号,商品名称,账面库存,零售价,进货价',
  '777,SKU-NEW,新商品,7.000,19.90,8.00'
].join('\n');

async function makeLedgerBuffer(csv) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('库存');
  for (const line of csv.split('\n')) sheet.addRow(line.split(','));
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

function makeFixture(t, { seedCatalog = false } = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'shishu-fallback-adapter-'));
  const databaseManager = new DatabaseManager(path.join(directory, 'inventory.sqlite'));
  const db = databaseManager.db;
  let id = 0;
  let request = 0;
  const createId = () => `fallback-${++id}`;
  const domain = createDomainServices({ databaseManager });
  const bus = new CommandBus({ databaseManager, domain, createId, now: () => timestamp });
  if (seedCatalog) {
    db.prepare(`INSERT INTO category(category_id,name,sort_order,is_active,created_at,updated_at)
      VALUES ('CAT-1','分类一',0,1,?,?)`).run(timestamp, timestamp);
    db.prepare(`INSERT INTO location(location_id,name,location_type,scene_ref,is_active,created_at,updated_at)
      VALUES ('LOC-A','货位 A','physical','scene-a',1,?,?)`).run(timestamp, timestamp);
    db.prepare(`INSERT INTO product(product_id,sku_code,product_name,category_id,product_kind,is_service,is_active,
      retail_price_decimal,cost_price_decimal,currency_code,metadata_json,created_at,updated_at)
      VALUES ('P-1','SKU-1','商品一','CAT-1','physical',0,1,NULL,NULL,'CNY',?,?,?)`)
      .run(JSON.stringify({ identityStatus: 'verified', locationKnowledge: 'known' }), timestamp, timestamp);
    db.prepare(`INSERT INTO barcode_alias(barcode,barcode_raw,namespace,product_id,status,source_type,created_at,confirmed_at)
      VALUES ('100','100','store','P-1','active','manual',?,?)`).run(timestamp, timestamp);
    db.prepare(`INSERT INTO inventory_balance(product_id,quantity_units,state,source_round_id,source_snapshot_id,confirmed_at,updated_at,pending_reason)
      VALUES ('P-1',5,'confirmed',NULL,NULL,?,?,NULL)`).run(timestamp, timestamp);
    db.prepare(`INSERT INTO product_location_balance(product_id,location_id,quantity_units,updated_at)
      VALUES ('P-1','LOC-A',5,?)`).run(timestamp);
  }
  t.after(() => {
    databaseManager.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const write = async (command, fields) => {
    const response = await bus.dispatch(command, {
      ...fields,
      requestId: `fallback-${command}-${++request}`,
      expectedRevision: databaseManager.revision
    });
    assert.equal(response.ok, true, `${command} 应成功：${JSON.stringify(response.error)}`);
    return response;
  };
  return { databaseManager, db, bus, write };
}

test('fallback commitLedger keeps a new unmatched SKU unverified/pending and preserves 7000 milli without actual stock', async t => {
  const { db, bus } = makeFixture(t);
  const preview = await bus.dispatch('previewLedger', {
    fileName: 'unmatched.xlsx', fileData: await makeLedgerBuffer(unmatchedSkuCsv)
  });
  assert.equal(preview.ok, true, `previewLedger 应成功：${JSON.stringify(preview.error)}`);
  assert.equal(preview.data.acceptedRows, 0);
  assert.equal(preview.data.pendingRows, 1);
  const committed = await bus.dispatch('commitLedger', {
    previewToken: preview.data.previewToken,
    requestId: 'fallback-commit-unmatched',
    expectedRevision: 0
  });
  assert.equal(committed.ok, true, `commitLedger 应成功：${JSON.stringify(committed.error)}`);

  const product = db.prepare(`SELECT product.product_id AS productId, product.metadata_json AS metadataJson,
      barcode_alias.status AS aliasStatus
    FROM product JOIN barcode_alias ON barcode_alias.product_id=product.product_id
    WHERE barcode_alias.barcode='777'`).get();
  assert.ok(product, '新 unmatched SKU 应建立商品档案与 barcode alias');
  assert.equal(JSON.parse(product.metadataJson).identityStatus, 'unverified');
  assert.equal(product.aliasStatus, 'pending');
  const row = db.prepare(`SELECT row_status AS rowStatus, product_id AS productId
    FROM ledger_import_row WHERE raw_barcode='777'`).get();
  assert.equal(row?.rowStatus, 'pending');
  assert.equal(row?.productId, product.productId);
  const snapshotItem = db.prepare(`SELECT quantity_milli AS quantityMilli
    FROM ledger_snapshot_item WHERE product_id=?`).get(product.productId);
  assert.equal(snapshotItem?.quantityMilli, 7000, '账面快照必须保持原始 7.000 数量');
  assert.equal(db.prepare('SELECT 1 FROM inventory_balance WHERE product_id=?').get(product.productId), undefined,
    'pending SKU 不得写入 confirmed actual');
  assert.equal(db.prepare('SELECT 1 FROM stock_adjustment_event WHERE product_id=?').get(product.productId), undefined,
    'pending SKU 不得生成实际库存调整');
});

test('fallback completed ReadModel/ReadRound load only version-1 frozen pages and archive events', async t => {
  const { databaseManager, db, bus, write } = makeFixture(t, { seedCatalog: true });
  const preview = await bus.dispatch('previewLedger', {
    fileName: 'known.xlsx', fileData: await makeLedgerBuffer(knownSkuCsv)
  });
  assert.equal(preview.ok, true, `previewLedger 应成功：${JSON.stringify(preview.error)}`);
  const committed = await write('commitLedger', { previewToken: preview.data.previewToken });
  const roundId = committed.data.roundId;

  const active = await bus.dispatch('readModel', { view: 'scan', roundId });
  assert.equal(active.ok, true);
  assert.ok(Array.isArray(active.data.events?.countEvents), '活动轮事件应通过 readModel.events 暴露');
  const scopeId = active.data.availableScopes.find(scope => scope.status === 'open')?.scopeId;
  assert.ok(scopeId);
  await write('adjustCount', { roundId, scopeId, productId: 'P-1', locationId: 'LOC-A', action: 'set-total', quantity: 5 });
  const reconcile = await bus.dispatch('readModel', { view: 'reconcile', roundId });
  const product = reconcile.data.products.find(item => item.productId === 'P-1');
  assert.ok(product?.reviewFingerprint);
  await write('reviewItem', { roundId, productId: 'P-1', status: 'approved', reviewFingerprint: product.reviewFingerprint });
  await write('finishRound', { roundId, confirmedScopeIds: [scopeId], confirmed: true });

  const stored = JSON.parse(db.prepare('SELECT round_payload_json FROM round_snapshot WHERE round_id=?').get(roundId).round_payload_json);
  assert.equal(stored.archiveSnapshot.snapshotVersion, 1);
  assert.equal(stored.archiveSnapshot.archiveId, roundId);
  assert.ok(stored.archiveSnapshot.events.countEvents.length > 0);
  assert.equal(Object.hasOwn(stored.archiveSnapshot.pageSnapshots.scan, 'events'), false,
    '冻结页不应重复存放事件集合');
  assert.equal(Object.hasOwn(stored.archiveSnapshot.pageSnapshots.scan, 'countEvents'), false);

  const readRound = await bus.dispatch('readRound', { roundId });
  assert.equal(readRound.ok, true, `readRound 应成功：${JSON.stringify(readRound.error)}`);
  assert.deepEqual(Object.keys(readRound.data).sort(), ['archiveSnapshot', 'roundId', 'state']);
  assert.equal(readRound.data.state, 'completed');
  assert.equal(readRound.data.archiveSnapshot.snapshotVersion, 1);
  assert.equal(Object.hasOwn(readRound.data, 'events'), false);

  const archivedScan = await bus.dispatch('readModel', { view: 'scan', roundId });
  assert.equal(archivedScan.ok, true);
  assert.equal(archivedScan.data.round.state, 'completed');
  assert.ok(archivedScan.data.archiveSnapshot.events.countEvents.length > 0);
  assert.equal(Object.hasOwn(archivedScan.data, 'events'), false,
    'completed ReadModel 不应把事件复制到顶层，事件只在 archiveSnapshot.events');
  const records = await bus.dispatch('readModel', { view: 'records', roundId });
  assert.equal(records.ok, true);
  assert.equal(Object.hasOwn(records.data, 'events'), false);
  assert.ok(records.data.archiveSnapshot.events);

  db.prepare('UPDATE inventory_round_state SET state_json=? WHERE round_id=?')
    .run(JSON.stringify({ roundId, state: 'open', countEvents: [] }), roundId);
  const stillFrozen = await bus.dispatch('readRound', { roundId });
  assert.equal(stillFrozen.ok, true);
  assert.equal(stillFrozen.data.state, 'completed', 'completed ReadRound 不得回退到 live state_json');
  assert.ok(stillFrozen.data.archiveSnapshot.events.countEvents.length > 0);

  const sourceSnapshotId = db.prepare('SELECT snapshot_id FROM ledger_snapshot LIMIT 1').get().snapshot_id;
  const missingSnapshotRoundId = 'ROUND-MISSING-SNAPSHOT';
  db.prepare(`INSERT INTO inventory_round(round_id,round_name,ledger_snapshot_id,status,scope_type,scope_json,
    started_at,finished_at,created_revision,finished_revision) VALUES (?,?,?,'completed','all-store','[]',?,?,0,0)`)
    .run(missingSnapshotRoundId, '缺失冻结快照合成轮次', sourceSnapshotId, timestamp, timestamp);
  const broken = await bus.dispatch('readRound', { roundId: missingSnapshotRoundId });
  assert.equal(broken.ok, false);
  assert.equal(broken.error.code, 'STORAGE', '缺少完整 version-1 snapshot 时应 fail closed');
});

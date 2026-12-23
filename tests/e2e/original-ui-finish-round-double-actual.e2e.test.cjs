'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright');
const { DatabaseManager } = require('../../src/main/database.js');

const root = path.join(__dirname, '..', '..');
const timestamp = '2026-12-22T10:00:00.000Z';
const ledgerCsv = [
  '条码,货号,商品名称,账面库存,零售价,进货价',
  '100,SKU-1,商品一,5.000,10.125,3.335',
  '200,SKU-2,商品二,1.000,2.00,1.00'
].join('\n');

function seedSyntheticDatabase(userDataDir) {
  const databasePath = path.join(userDataDir, 'shishu-inventory.sqlite');
  const manager = new DatabaseManager(databasePath);
  const db = manager.db;
  db.prepare(`INSERT INTO category(category_id,name,sort_order,is_active,created_at,updated_at)
    VALUES ('CAT-1','合成分类',0,1,?,?)`).run(timestamp, timestamp);
  db.prepare(`INSERT INTO location(location_id,name,location_type,scene_ref,is_active,created_at,updated_at)
    VALUES ('LOC-A','合成货位 A','physical','scene-a',1,?,?), ('LOC-B','合成货位 B','physical','scene-b',1,?,?)`)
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
  return { databasePath, manager };
}

async function command(page, name, fields = {}, expectedRevision) {
  const response = await page.evaluate(({ name, fields, expectedRevision }) => window.shishu[name]({
    ...fields,
    requestId: `e2e-double-${name}-${crypto.randomUUID()}`,
    ...(Number.isSafeInteger(expectedRevision) ? { expectedRevision } : {})
  }), { name, fields, expectedRevision });
  assert.equal(response?.ok, true, `${name} 应成功：${JSON.stringify(response?.error)}`);
  return response;
}

async function readModel(page, view, roundId) {
  const response = await page.evaluate(({ view, roundId }) => window.shishu.readModel({ view, roundId }), { view, roundId });
  assert.equal(response?.ok, true, `${view} readModel 应成功：${JSON.stringify(response?.error)}`);
  return response;
}

async function openArchiveDetails(page, archiveId) {
  await page.locator('header.bar nav.nav button[data-action="records"]').click();
  await page.locator('#records').waitFor({ state: 'visible' });
  const openButton = page.locator(`#records button[data-action="open-archive"][data-archive-id="${archiveId}"]`);
  await openButton.waitFor({ state: 'visible' });
  await openButton.click();
  const productRow = page.locator('#records tr[data-product-id="P-2"]');
  try {
    await productRow.waitFor({ state: 'visible', timeout: 7000 });
  } catch {
    const feedback = await page.locator('#feedback').innerText().catch(() => '');
    throw new Error(`点击冻结 archiveId=${archiveId} 后未显示 P-2 历史行；默认 UI feedback=${feedback || '(空)'}`);
  }
}

test('默认 Electron 原六页历史：双值字段映射与缺值 fail-closed', { timeout: 150000 }, async () => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shishu-original-double-actual-e2e-'));
  const { databasePath, manager } = seedSyntheticDatabase(userDataDir);
  let app;
  try {
    app = await electron.launch({
      args: [root, `--user-data-dir=${userDataDir}`, '--no-sandbox'],
      cwd: root,
      env: { ...process.env, ELECTRON_DISABLE_SANDBOX: '1' },
      timeout: 25000
    });
    const page = await app.firstWindow();
    await page.waitForFunction(() => document.readyState === 'complete'
      && Boolean(window.shishu?.readModel)
      && typeof window.startShishuOriginalCanonicalUI === 'function'
      && Boolean(document.querySelector('header.bar nav.nav')));
    const url = new URL(page.url());
    assert.notEqual(url.searchParams.get('canonical'), '1', '历史 E2E 必须运行默认原六页产品入口');
    assert.notEqual(url.searchParams.get('canonicalAdapter'), '1', '不得启用 gated prototype adapter');
    const scripts = await page.locator('script[src]').evaluateAll(items => items.map(item =>
      new URL(item.getAttribute('src'), location.href).pathname.split('/').at(-1)));
    assert.ok(scripts.includes('app.js'), '默认 UI 必须保留原六页 app.js');
    assert.ok(scripts.includes('canonical-original-ui.js'), '默认 UI 必须通过原六页 IPC bridge 渲染历史');
    assert.ok(!scripts.includes('prototype-canonical.js'), '默认历史 E2E 不得加载 prototype-canonical.js');
    assert.ok(fs.existsSync(databasePath), 'Electron 必须连接本测试的临时 SQLite 数据库');

    const preview = await page.evaluate(csv => window.shishu.previewLedger({
      fileName: 'double-actual-e2e.csv', fileData: new TextEncoder().encode(csv)
    }), ledgerCsv);
    assert.equal(preview?.ok, true, `合成账簿预览应成功：${JSON.stringify(preview?.error)}`);
    const committed = await command(page, 'commitLedger', {
      previewToken: preview.data.previewToken, roundName: '默认 UI 双值历史 E2E'
    }, preview.revision);
    const roundId = committed.data.roundId;
    let revision = committed.revision;

    const scan = await readModel(page, 'scan', roundId);
    const scopes = scan.data?.availableScopes || [];
    const scope = scopes.find(item => item.status === 'open');
    assert.ok(scope?.scopeId, '整轮双货位回归需要有效 open scope');
    assert.notEqual(scope.scopeId, 'LOC-A');
    for (const [locationId, quantity] of [['LOC-A', 2], ['LOC-B', 3]]) {
      const count = await command(page, 'adjustCount', {
        roundId, scopeId: scope.scopeId, productId: 'P-2', locationId,
        action: 'set-total', quantity
      }, revision);
      revision = count.revision;
    }
    const reconcile = await readModel(page, 'reconcile', roundId);
    const p2 = reconcile.data.products.find(product => product.productId === 'P-2');
    assert.ok(p2?.reviewFingerprint, '审核必须有 readModel 提供的 reviewFingerprint');
    const reviewed = await command(page, 'reviewItem', {
      roundId, productId: 'P-2', status: 'approved', reviewFingerprint: p2.reviewFingerprint
    }, reconcile.revision);
    revision = reviewed.revision;
    const finish = await command(page, 'finishRound', {
      roundId, confirmedScopeIds: [scope.scopeId], confirmed: true
    }, revision);
    revision = finish.revision;
    assert.ok(finish.data.syncedProductIds.includes('P-2'), 'P2 完整双货位覆盖后必须纳入同步');

    const roundResponse = await page.evaluate(id => window.shishu.readRound({ roundId: id }), roundId);
    assert.equal(roundResponse?.ok, true, `ReadRound 应提供完成归档：${JSON.stringify(roundResponse?.error)}`);
    assert.equal(roundResponse.data.roundId, roundId);
    assert.equal(roundResponse.data.state, 'completed');
    const archive = roundResponse.data.archiveSnapshot;
    assert.ok(archive?.archiveId, 'ReadRound 必须返回冻结 archiveId');
    assert.ok(archive?.events, '完成轮次 ReadRound 必须返回冻结事件集合');

    const recordsPage = archive.pageSnapshots.records;
    const inventoryPage = archive.pageSnapshots.inventory;
    assert.equal(inventoryPage.previousActualInventory?.['P-2']?.physicalQtyUnits, 9,
      'archive maps.previousActualInventory 必须冻结盘前 9');
    assert.equal(inventoryPage.postFinishActualInventory?.['P-2']?.physicalQtyUnits, 5,
      'archive maps.postFinishActualInventory 必须冻结结轮后 5');
    assert.deepEqual(manager.db.prepare(`SELECT previous_quantity_units,new_quantity_units FROM inventory_balance_event
      WHERE round_id=? AND product_id='P-2' AND event_type='round-finish-sync'`).get(roundId),
      { previous_quantity_units: 9, new_quantity_units: 5 }, '完成轮 posting 必须记盘前 9→结轮后 5');
    const frozenP2 = recordsPage.products.find(product => product.productId === 'P-2');
    assert.equal(frozenP2?.previousActualPhysicalUnits, 9,
      '历史产品行 previousActualPhysicalUnits 必须映射 archive previousActualInventory');
    assert.equal(frozenP2?.postFinishActualPhysicalUnits, 5,
      '历史产品行 postFinishActualPhysicalUnits 必须映射 archive postFinishActualInventory');

    // 双值历史展示已迁至 02 实际库存的「历史批次」视图（与 06 共用同一份归档快照）
    await page.locator('header.bar nav.nav button[data-action="inventory"]').click();
    await page.locator('#inventory').waitFor({ state: 'visible' });
    await page.locator('#inventory-batch').selectOption(roundId);
    await page.waitForSelector('#inventory .inventory-readonly-banner');
    const historyRow = page.locator('#inventory tr[data-stock-row="P-2"]');
    await historyRow.waitFor({ state: 'visible', timeout: 7000 });
    const prevNote = await historyRow.locator('.stock-history-prev').innerText();
    assert.match(prevNote, /盘点前实际\s*9/, `历史行必须显示盘点前实际=9：${prevNote}`);
    const postText = await historyRow.locator('td.stock-actual-cell strong').innerText();
    assert.equal(postText.trim(), '5', '历史行必须显示结轮后实际=5');

    const archivedRow = manager.db.prepare('SELECT round_payload_json FROM round_snapshot WHERE round_id=?').get(roundId);
    const completePayload = JSON.parse(archivedRow.round_payload_json);
    // 仅对本测试临时数据库解除快照不可变触发器，以模拟损坏/缺字段归档。
    manager.db.exec('DROP TRIGGER trg_round_snapshot_no_update;');
    const withMissingField = field => {
      const payload = structuredClone(completePayload);
      const frozen = payload.archiveSnapshot;
      const mapName = field === 'previousActualPhysicalUnits' ? 'previousActualInventory' : 'postFinishActualInventory';
      delete frozen.pageSnapshots.inventory[mapName]['P-2'];
      if (frozen.pageSnapshots.records[mapName]) delete frozen.pageSnapshots.records[mapName]['P-2'];
      delete frozen.pageSnapshots.records.products.find(product => product.productId === 'P-2')[field];
      const invProduct = (frozen.pageSnapshots.inventory.products || []).find(product => product.productId === 'P-2');
      if (invProduct) delete invProduct[field];
      if (payload[mapName]) delete payload[mapName]['P-2'];
      manager.db.prepare('UPDATE round_snapshot SET round_payload_json=? WHERE round_id=?')
        .run(JSON.stringify(payload), roundId);
    };
    const assertMissingDoesNotBackfill = async (field, missingColumn, remainingValue) => {
      withMissingField(field);
      manager.db.prepare('UPDATE inventory_balance SET quantity_units=77, updated_at=? WHERE product_id=?')
        .run(timestamp, 'P-2');
      const current = await readModel(page, 'inventory');
      assert.equal(current.data.products.find(product => product.productId === 'P-2')?.actualPhysicalUnits, 77,
        '合成 live actual 已改为 77，用于证明历史缺值不会回填当前主档');
      await page.locator('#inventory-batch').selectOption('');
      await page.waitForSelector('#inventory .inventory-readonly-banner', { state: 'detached' });
      await page.locator('#inventory-batch').selectOption(roundId);
      await page.waitForSelector('#inventory .inventory-readonly-banner');
      await page.waitForTimeout(400);
      const actualCell = (await page.locator('#inventory tr[data-stock-row="P-2"] td.stock-actual-cell').innerText()).trim();
      const prevCell = await page.locator('#inventory tr[data-stock-row="P-2"] .stock-history-prev').innerText();
      const rowText = await page.locator('#inventory tr[data-stock-row="P-2"]').innerText();
      if (field === 'postFinishActualPhysicalUnits') {
        assert.ok(actualCell.startsWith('不可用'), `${field} 缺失时历史 UI 必须 fail closed 显示不可用 (actual=${actualCell} prev=${prevCell})`);
        assert.match(prevCell, /盘点前实际\s*9/, '另一份存在的盘前冻结值仍应显示 9');
      } else {
        assert.match(prevCell, /不可用/, `${field} 缺失时历史 UI 必须 fail closed 显示不可用`);
        assert.equal(actualCell, '5', '另一份存在的结轮后冻结值仍应显示 5');
      }
      assert.ok(!rowText.includes('77'), '缺少冻结字段时不得从 current inventory_balance 回填 77');
    };
    await assertMissingDoesNotBackfill('postFinishActualPhysicalUnits', 6,
      { column: 5, value: '9' });
    await assertMissingDoesNotBackfill('previousActualPhysicalUnits', 5,
      { column: 6, value: '5' });
    assert.equal(manager.db.pragma('integrity_check', { simple: true }), 'ok',
      '历史字段扰动后 SQLite 文件仍应保持结构完整');
    assert.deepEqual(manager.db.pragma('foreign_key_check'), [], '历史字段扰动不得留下外键孤儿');
    manager.db.prepare('UPDATE inventory_balance SET quantity_units=5, updated_at=? WHERE product_id=?')
      .run(timestamp, 'P-2');
    const removed = await command(page, 'deleteArchive', { archiveId: archive.archiveId, confirmed: true }, revision);
    assert.equal(removed.data.removedFromHistory, true, '默认 UI 可移除历史归档');
    const inventoryAfterDelete = await readModel(page, 'inventory');
    assert.equal(inventoryAfterDelete.data.products.find(product => product.productId === 'P-2')?.actualPhysicalUnits, 5,
      '删除历史归档不得回滚或清空当前长期 actual');
    assert.equal(manager.db.prepare('SELECT quantity_units FROM inventory_balance WHERE product_id=?').get('P-2').quantity_units, 5);
    assert.deepEqual(manager.db.pragma('foreign_key_check'), [], '删除历史归档后仍不得留下外键孤儿');
  } finally {
    if (app) await app.close();
    manager.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright');
const { DatabaseManager } = require('../../src/main/database.js');

const root = path.join(__dirname, '..', '..');
const timestamp = '2026-12-22T10:00:00.000Z';
const ledgerCsv = [
  '条码,货号,商品名称,账面库存,零售价,进货价',
  '100,SKU-1,商品一,10.000,10.125,3.335',
  '200,SKU-2,商品二,10.000,2.00,1.00'
].join('\n');

function seedSyntheticDatabase(userDataDir) {
  const databasePath = path.join(userDataDir, 'shishu-inventory.sqlite');
  const manager = new DatabaseManager(databasePath);
  const db = manager.db;
  db.prepare(`INSERT INTO category(category_id,name,sort_order,is_active,created_at,updated_at)
    VALUES ('CAT-1','合成分类',0,1,?,?)`).run(timestamp, timestamp);
  db.prepare(`INSERT INTO location(location_id,name,location_type,scene_ref,is_active,created_at,updated_at)
    VALUES ('LOC-A','合成货位 A','physical','racket',1,?,?), ('LOC-B','合成货位 B','physical','shoes',1,?,?)`)
    .run(timestamp, timestamp, timestamp, timestamp);
  const insertProduct = db.prepare(`INSERT INTO product(product_id,sku_code,product_name,category_id,product_kind,
    is_service,is_active,retail_price_decimal,cost_price_decimal,currency_code,metadata_json,created_at,updated_at)
    VALUES (?, ?, ?, 'CAT-1', 'physical',0,1,NULL,NULL,'CNY','{}',?,?)`);
  insertProduct.run('P-1', 'SKU-1', '商品一', timestamp, timestamp);
  insertProduct.run('P-2', 'SKU-2', '商品二', timestamp, timestamp);
  const insertBarcode = db.prepare(`INSERT INTO barcode_alias(barcode,barcode_raw,namespace,product_id,status,source_type,created_at,confirmed_at)
    VALUES (?,?,'store',?,'active','manual',?,?)`);
  insertBarcode.run('100', '100', 'P-1', timestamp, timestamp);
  insertBarcode.run('200', '200', 'P-2', timestamp, timestamp);
  db.prepare(`INSERT INTO inventory_balance(product_id,quantity_units,state,source_round_id,source_snapshot_id,confirmed_at,updated_at,pending_reason)
    VALUES ('P-1',5,'confirmed',NULL,NULL,?,?,NULL), ('P-2',3,'confirmed',NULL,NULL,?,?,NULL)`)
    .run(timestamp, timestamp, timestamp, timestamp);
  // P-2 only has one mapped location; a generic scope with no concrete selection must still persist null.
  db.prepare(`INSERT INTO product_location_balance(product_id,location_id,quantity_units,updated_at)
    VALUES ('P-1','LOC-A',5,?), ('P-2','LOC-A',3,?)`).run(timestamp, timestamp);
  return { databasePath, manager };
}

async function callCommand(page, command, fields, expectedRevision) {
  const response = await page.evaluate(({ command, fields, expectedRevision }) => window.shishu[command]({
    ...fields,
    requestId: `scan-count-${command}-${crypto.randomUUID()}`,
    ...(Number.isSafeInteger(expectedRevision) ? { expectedRevision } : {})
  }), { command, fields, expectedRevision });
  assert.equal(response?.ok, true, `${command} 隔离夹具初始化应成功：${JSON.stringify(response?.error)}`);
  return response;
}

async function readModel(page, view, roundId) {
  const response = await page.evaluate(({ view, roundId }) => window.shishu.readModel({ view, roundId }), { view, roundId });
  assert.equal(response?.ok, true, `${view} readModel 应成功：${JSON.stringify(response?.error)}`);
  return response;
}

async function startDefaultProductUi(userDataDir, databasePath) {
  const app = await electron.launch({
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
  assert.notEqual(url.searchParams.get('canonical'), '1', '必须运行默认原六页产品入口');
  assert.notEqual(url.searchParams.get('canonicalAdapter'), '1', '不得启用 gated prototype adapter');
  const scripts = await page.locator('script[src]').evaluateAll(items => items.map(item =>
    new URL(item.getAttribute('src'), location.href).pathname.split('/').at(-1)));
  assert.ok(scripts.includes('app.js'), '默认入口必须加载原六页 app.js');
  assert.ok(scripts.includes('canonical-original-ui.js'), '默认入口必须使用原六页 renderer/IPC bridge');
  assert.ok(!scripts.includes('prototype-canonical.js'), '默认入口不得加载 gated prototype adapter');
  assert.ok(fs.existsSync(databasePath), 'Electron 必须连接本测试临时 SQLite 数据库');
  return { app, page };
}

async function createRound(page) {
  const preview = await page.evaluate(csv => window.shishu.previewLedger({
    fileName: 'synthetic-scan-count.csv', fileData: new TextEncoder().encode(csv)
  }), ledgerCsv);
  assert.equal(preview?.ok, true, `合成账簿预览应成功：${JSON.stringify(preview?.error)}`);
  const committed = await callCommand(page, 'commitLedger', {
    previewToken: preview.data.previewToken, roundName: '扫码与手动计数原六页 E2E'
  }, preview.revision);
  const roundId = committed.data.roundId;
  const scan = await readModel(page, 'scan', roundId);
  assert.ok(Array.isArray(scan.data?.availableScopes) && scan.data.availableScopes.length,
    '默认 bridge 必须提供活动盘点范围');
  return { roundId, revision: committed.revision, scopes: scan.data.availableScopes };
}

async function enterScanPage(page) {
  await page.locator('header.bar nav.nav button[data-action="scan"]').click();
  await page.locator('#scan-form').waitFor({ state: 'visible' });
  await page.locator('#scan-count-form').waitFor({ state: 'visible' });
}

async function chooseScopeAndLocation(page, scope, locationId) {
  await page.locator('#scan-scope').selectOption(scope.scopeId);
  await page.waitForFunction(id => document.querySelector('#scan-scope')?.value === id, scope.scopeId);
  const locationSelect = page.locator('#scan-location');
  if (locationId !== null) {
    if (scope.scopeType === 'location' && scope.locationId != null) {
      assert.equal(scope.locationId, locationId, '货位专属范围必须匹配明确选择的 LOC-A');
    } else {
      await locationSelect.selectOption(locationId);
    }
    assert.equal(await locationSelect.inputValue(), locationId, 'UI 必须明确选择 LOC-A');
  } else {
    assert.ok(scope.scopeType !== 'location' || scope.locationId == null,
      'null 货位场景必须使用非货位专属 scope，不能把具体货位范围伪装成 null');
    // The UI's explicit “未指定货位（null）” sentinel is not a concrete location selection.
    assert.equal(await locationSelect.inputValue(), '__unassigned__',
      '不选择具体货位时 UI 必须保留 null sentinel，不得从唯一 LOC-A 映射推断');
  }
}

async function waitForProductCountEvents(page, roundId, productId, expectedLength) {
  await page.waitForFunction(async ({ roundId, productId, expectedLength }) => {
    const response = await window.shishu.readModel({ view: 'scan', roundId });
    return response?.ok && (response.data?.events?.countEvents || [])
      .filter(event => event.productId === productId).length === expectedLength;
  }, { roundId, productId, expectedLength }, { timeout: 15000 });
}

async function scanOne(page, roundId, productId, barcode) {
  await page.locator('#barcode').fill(barcode);
  await page.locator('#scan-form button[type="submit"]').click();
  await waitForProductCountEvents(page, roundId, productId, 1);
}

async function appendManualCount(page, roundId, productId, quantity) {
  const form = page.locator('form#scan-count-form');
  await form.locator('select[name="productId"]').selectOption(productId);
  await form.locator('input[name="quantity"]').fill(String(quantity));
  await form.locator('button[type="submit"]').click();
  await waitForProductCountEvents(page, roundId, productId, 2);
}

function persistedCountEvents(manager, roundId, productId) {
  return manager.db.prepare(`SELECT event_id AS eventId, round_id AS roundId, scope_id AS scopeId,
      product_id AS productId, barcode_raw AS barcodeRaw, event_type AS eventType,
      quantity_units AS quantityUnits, location_id AS locationId
    FROM count_event WHERE round_id=? AND product_id=? ORDER BY recorded_at,event_id`)
    .all(roundId, productId);
}

async function withDefaultElectron(runScenario) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shishu-original-scan-count-e2e-'));
  const { databasePath, manager } = seedSyntheticDatabase(userDataDir);
  let app;
  try {
    const launched = await startDefaultProductUi(userDataDir, databasePath);
    app = launched.app;
    const round = await createRound(launched.page);
    return await runScenario({ ...launched, manager, round });
  } finally {
    if (app) await app.close();
    manager.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
}

test('默认 Electron 原六页：明确 LOC-A 扫码与手动追加后 SQLite/reload 保持一致',
  { timeout: 120000 }, async () => {
    await withDefaultElectron(async ({ page, manager, round }) => {
      const scope = round.scopes.find(item => item.status === 'open' && item.locationId === 'LOC-A')
        || round.scopes.find(item => item.status === 'open');
      assert.ok(scope?.scopeId, '必须存在可用 open scope');
      assert.notEqual(scope.scopeId, 'LOC-A', 'scopeId 不得与 locationId 混用');
      await enterScanPage(page);
      await chooseScopeAndLocation(page, scope, 'LOC-A');
      await scanOne(page, round.roundId, 'P-1', '100');
      await appendManualCount(page, round.roundId, 'P-1', 2);

      const events = persistedCountEvents(manager, round.roundId, 'P-1');
      assert.equal(events.length, 2, '一次扫码与一次手动追加必须形成两条独立数量流水');
      const scanEvent = events.find(event => event.barcodeRaw === '100');
      const manualEvent = events.find(event => event.eventId !== scanEvent?.eventId);
      assert.ok(scanEvent?.eventId && manualEvent?.eventId, '扫码与手动计数都必须持久化稳定 eventId');
      for (const event of events) {
        assert.equal(event.scopeId, scope.scopeId, '数量事件必须记录所选 scopeId');
      }
      assert.equal(scanEvent.locationId, null, '扫码录入按 PRD 记入当前轮次，不依赖货位');
      assert.equal(manualEvent.locationId, 'LOC-A', '手动追加沿用 UI 选择的货位 LOC-A');
      assert.equal(scanEvent.quantityUnits, 1, '单次有效扫码应记一件');
      assert.equal(manualEvent.quantityUnits, 2,
        '手动 append 记本次增量 2；扫码 1 + 追加 2 的累计实盘应由 05/汇总体现为 3');

      await page.reload();
      await page.waitForFunction(() => document.readyState === 'complete'
        && Boolean(window.shishu?.readModel)
        && typeof window.startShishuOriginalCanonicalUI === 'function');
      await enterScanPage(page);
      const afterReload = await readModel(page, 'scan', round.roundId);
      const reloadedEvents = (afterReload.data.events?.countEvents || []).filter(event => event.productId === 'P-1');
      assert.equal(reloadedEvents.length, 2, 'reload 后 readModel 必须保留两条活动数量事件');
      assert.ok(reloadedEvents.some(event => event.barcodeRaw === '100' && event.locationId === null),
        'reload 后 ReadModel 必须保留扫码条码（03 新流水 locationId null）');
      const scannerText = await page.locator('#scanner').innerText();
      assert.ok(scannerText.includes('100') && scannerText.includes('商品一'),
        'reload 后默认扫码 UI 列表应显示已持久化的商品扫码记录');
      const inventory = await readModel(page, 'inventory', round.roundId);
      assert.equal(inventory.data.products.find(item => item.productId === 'P-1')?.countedPhysicalUnits, 3,
        'reload 后库存读模型应反映 LOC-A 扫码 1 件加手动 2 件');
      assert.equal(manager.db.pragma('integrity_check', { simple: true }), 'ok');
      assert.deepEqual(manager.db.pragma('foreign_key_check'), []);
    });
  });

test('默认 Electron 原六页：未指定具体货位时扫码与手动计数均持久化 locationId:null',
  { timeout: 120000 }, async () => {
    await withDefaultElectron(async ({ page, manager, round }) => {
      const scope = round.scopes.find(item => item.status === 'open'
        && (item.scopeType !== 'location' || item.locationId == null));
      assert.ok(scope?.scopeId, '必须存在允许未指定具体货位的 open scope');
      const mapped = manager.db.prepare(`SELECT location_id FROM product_location_balance
        WHERE product_id='P-2' AND quantity_units>0 ORDER BY location_id`).all().map(row => row.location_id);
      assert.deepEqual(mapped, ['LOC-A'], '夹具应保留 P-2 唯一 LOC-A 映射以检查禁止推断');
      await enterScanPage(page);
      await chooseScopeAndLocation(page, scope, null);
      await scanOne(page, round.roundId, 'P-2', '200');
      await appendManualCount(page, round.roundId, 'P-2', 2);

      const events = persistedCountEvents(manager, round.roundId, 'P-2');
      assert.equal(events.length, 2, 'null 位置场景也必须持久化扫码与手动计数两条事件');
      const scanEvent = events.find(event => event.barcodeRaw === '200');
      const manualEvent = events.find(event => event.eventId !== scanEvent?.eventId);
      assert.ok(scanEvent?.eventId && manualEvent?.eventId);
      for (const event of events) {
        assert.equal(event.scopeId, scope.scopeId, 'null 货位不应丢失明确选择的 scopeId');
        assert.equal(event.locationId, null, '未选具体货位且只有 LOC-A 映射时仍必须保存 null');
      }
      assert.equal(scanEvent.quantityUnits, 1, '单次有效扫码应记一件');
      assert.equal(manualEvent.quantityUnits, 3,
        'null 位置手动 append 输入 2 件后，应保存扫码 1+追加 2 的累计实盘 3');

      await page.reload();
      await page.waitForFunction(() => document.readyState === 'complete'
        && Boolean(window.shishu?.readModel)
        && typeof window.startShishuOriginalCanonicalUI === 'function');
      await enterScanPage(page);
      const afterReload = await readModel(page, 'scan', round.roundId);
      const reloadedEvents = (afterReload.data.events?.countEvents || []).filter(event => event.productId === 'P-2');
      assert.equal(reloadedEvents.length, 2, 'reload 后 ReadModel 必须保留 P-2 的两条数量事件');
      assert.ok(reloadedEvents.every(event => event.locationId === null),
        'reload 后 ReadModel 必须原样保留 locationId:null');
      const scannerText = await page.locator('#scanner').innerText();
      assert.ok(scannerText.includes('200') && scannerText.includes('商品二'),
        'reload 后默认扫码 UI 列表应显示 P-2 的扫码记录');
      const inventory = await readModel(page, 'inventory', round.roundId);
      const product = inventory.data.products.find(item => item.productId === 'P-2');
      assert.ok(product, 'P-2 应仍在库存 readModel');
      const knownCoverage = (inventory.data.coverageByLocation || []).filter(item =>
        item.productId === 'P-2' && item.locationId != null);
      assert.ok(knownCoverage.some(item => item.locationId === 'LOC-A'),
        '已知 LOC-A 必须仍在覆盖读模型中');
      assert.ok(knownCoverage.every(item => item.verifiedComplete !== true && item.coverageState !== 'complete'),
        'locationId:null 的扫码/计数不得伪造成 LOC-A 完整覆盖');
      assert.equal(manager.db.pragma('integrity_check', { simple: true }), 'ok');
      assert.deepEqual(manager.db.pragma('foreign_key_check'), []);
    });
  });

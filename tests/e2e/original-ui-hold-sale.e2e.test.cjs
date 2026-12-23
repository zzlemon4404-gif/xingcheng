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
const csvLedger = [
  '条码,货号,商品名称,账面库存,零售价,进货价',
  '100,SKU-1,商品一,10.000,10.125,3.335',
  '200,SKU-2,商品二,10.000,2.00,1.00'
].join('\n');

function seedSyntheticDatabase(userDataDir) {
  const filePath = path.join(userDataDir, 'shishu-inventory.sqlite');
  const manager = new DatabaseManager(filePath);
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
  // P-2 故意只有一个长期库存货位 LOC-A；未在 UI 选择时不能据此推断挂单货位。
  db.prepare(`INSERT INTO product_location_balance(product_id,location_id,quantity_units,updated_at)
    VALUES ('P-1','LOC-A',5,?), ('P-2','LOC-A',3,?)`).run(timestamp, timestamp);
  return { filePath, manager };
}

async function invoke(page, command, fields, expectedRevision) {
  const response = await page.evaluate(({ command, fields, expectedRevision }) => window.shishu[command]({
    ...fields,
    requestId: `e2e-${command}-${crypto.randomUUID()}`,
    expectedRevision
  }), { command, fields, expectedRevision });
  assert.equal(response?.ok, true, `${command} 隔离夹具初始化应成功：${JSON.stringify(response?.error)}`);
  return response;
}

async function readModel(page, view, roundId) {
  const response = await page.evaluate(({ view, roundId }) => window.shishu.readModel({ view, roundId }), { view, roundId });
  assert.equal(response?.ok, true, `${view} readModel 应成功：${JSON.stringify(response?.error)}`);
  return response;
}

async function readInventoryProduct(page, roundId, productId) {
  const response = await readModel(page, 'inventory', roundId);
  const product = response.data?.products?.find(item => item.productId === productId);
  assert.ok(product, `inventory readModel 应包含 ${productId}`);
  return { product, coverageByLocation: response.data.coverageByLocation || [], revision: response.revision };
}

function inventoryProjection(product) {
  return {
    actualPhysicalUnits: product.actualPhysicalUnits,
    countedPhysicalUnits: product.countedPhysicalUnits,
    expectedQtyMilli: product.expectedQtyMilli,
    coverageState: product.coverageState,
    locationBreakdown: product.locationBreakdown
  };
}

function persistedBusinessEvents(databaseManager, roundId) {
  return databaseManager.db.prepare(`SELECT event_id AS eventId, event_type AS movementType, status,
      quantity_units AS quantityUnits, location_id AS locationId, related_event_id AS relatedEventId,
      scope_id AS scopeId, product_id AS productId, evidence_json AS evidenceJson
    FROM business_event WHERE round_id = ? ORDER BY recorded_at, event_id`).all(roundId);
}

async function waitForPersistedEvent(databaseManager, roundId, predicate, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const match = persistedBusinessEvents(databaseManager, roundId).find(predicate);
    if (match) return match;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error('等待默认 UI 写入的业务事件超时。');
}

async function launchDefaultProductUi(userDataDir, databasePath) {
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
  const defaultUrl = new URL(page.url());
  assert.notEqual(defaultUrl.searchParams.get('canonical'), '1',
    '默认 Electron 产品路径不得启用 canonical=1 内部联调界面');
  assert.notEqual(defaultUrl.searchParams.get('canonicalAdapter'), '1',
    '默认 Electron 产品路径不得启用 canonicalAdapter=1 简化适配器');
  assert.ok(fs.existsSync(databasePath), 'Electron 必须连接本测试创建的临时 SQLite 文件');
  const scriptFiles = await page.locator('script[src]').evaluateAll(scripts => scripts.map(script =>
    new URL(script.getAttribute('src'), location.href).pathname.split('/').at(-1)));
  assert.ok(scriptFiles.includes('app.js'), `默认产品路径必须加载原六页入口 app.js：${scriptFiles.join(', ')}`);
  assert.ok(scriptFiles.includes('canonical-original-ui.js'),
    `默认原六页 renderer/bridge 应加载 canonical-original-ui.js：${scriptFiles.join(', ')}`);
  assert.ok(!scriptFiles.includes('prototype-canonical.js'),
    '默认产品 E2E 不得启用 gated prototype-canonical.js 测试适配器');
  assert.equal(await page.locator('#canonical-app').count(), 0, '默认产品路径不得显示 canonical 内部 UI');
  return { app, page };
}

async function createSyntheticRound(page) {
  const preview = await page.evaluate(csv => window.shishu.previewLedger({
    fileName: 'synthetic-hold-sales.csv', fileData: new TextEncoder().encode(csv)
  }), csvLedger);
  assert.equal(preview?.ok, true, `合成账簿预览应成功：${JSON.stringify(preview?.error)}`);
  const committed = await invoke(page, 'commitLedger', {
    previewToken: preview.data.previewToken, roundName: '挂单销售原六页 E2E 合成轮次'
  }, preview.revision);
  const roundId = committed.data.roundId;
  const scan = await readModel(page, 'scan', roundId);
  assert.ok(Array.isArray(scan.data?.availableScopes) && scan.data.availableScopes.length,
    '合成轮次必须通过默认 bridge 提供可用盘点范围');
  return { roundId, revision: committed.revision, scopes: scan.data.availableScopes };
}

async function withDefaultElectron(runScenario) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shishu-original-hold-sale-e2e-'));
  const { filePath: databasePath, manager: databaseManager } = seedSyntheticDatabase(userDataDir);
  let app;
  try {
    const launched = await launchDefaultProductUi(userDataDir, databasePath);
    app = launched.app;
    const { page } = launched;
    const round = await createSyntheticRound(page);
    return await runScenario({ app, page, databaseManager, round });
  } finally {
    if (app) await app.close();
    databaseManager.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
}

function scopeForLocation(scopes, locationId) {
  return scopes.find(scope => scope.status === 'open' && scope.locationId === locationId)
    || scopes.find(scope => scope.status === 'open')
    || scopes[0];
}

function scopeForUnknownLocation(scopes) {
  return scopes.find(scope => scope.status === 'open'
    && (scope.scopeType !== 'location' || scope.locationId == null));
}

async function createHoldAndConfirmThroughUi(page, app, databaseManager, {
  roundId, productId, quantity, scope, locationId
}) {
  await page.locator('header.bar nav.nav button[data-action="scan"]').click();
  await page.locator('#scanner button[data-action="holds"]').click();
  const form = page.locator('#detail form#hold-create');
  await form.waitFor({ state: 'visible' });
  const scopeSelect = form.locator('select[name="scopeId"]');
  assert.equal(await scopeSelect.count(), 1, '真实挂单 UI 必须显示必选盘点范围控件');
  const visibleScopeIds = await scopeSelect.locator('option').evaluateAll(options =>
    options.map(option => option.value).filter(Boolean));
  assert.ok(scope?.scopeId && visibleScopeIds.includes(scope.scopeId),
    '测试应从真实 UI 当前可选范围中选择有效 scopeId');
  await scopeSelect.selectOption(scope.scopeId);
  assert.equal(await scopeSelect.inputValue(), scope.scopeId,
    '默认真实 UI 必须显式选中测试指定 scopeId');
  assert.notEqual(scope.scopeId, locationId,
    'scopeId 是盘点任务段，不得与 locationId 混用');
  await form.locator('input[name="product"]').fill(productId);
  await form.locator('input[name="amount"]').fill(String(quantity));
  const locationSelect = form.locator('select[name="locationId"]');
  assert.equal(await locationSelect.count(), 1, '真实挂单 UI 必须显示货位选择控件');
  if (locationId !== null) {
    await locationSelect.selectOption(locationId);
    assert.equal(await locationSelect.inputValue(), locationId, 'UI 必须明确选中测试指定货位');
  } else {
    assert.ok(scope.scopeType !== 'location' || scope.locationId == null,
      'P-2 必须在允许位置未知的有效 scope 中操作，而不能从货位专属 scope 虚构 null');
    assert.equal(await locationSelect.inputValue(), '',
      'P-2 场景不选择任何货位，保留 UI 默认空值；不得选未分配选项或推断唯一映射');
  }

  const inventoryBeforeHold = await readInventoryProduct(page, roundId, productId);
  const eventsBeforeRejectedHold = persistedBusinessEvents(databaseManager, roundId);
  const receiptsBeforeRejectedHold = databaseManager.db.prepare("SELECT COUNT(*) AS n FROM command_receipts WHERE command='createHold'").get().n;
  databaseManager.db.exec(`CREATE TRIGGER qa_reject_create_hold BEFORE INSERT ON business_event
    WHEN NEW.event_type='hold' BEGIN SELECT RAISE(ABORT, 'qa forced createHold rejection'); END;`);
  await form.getByRole('button', { name: '保存挂单' }).click();
  await page.waitForFunction(() => document.querySelector('#feedback')?.textContent.includes('保存失败'), null, { timeout: 15000 });
  assert.equal(await page.locator('#feedback').evaluate(node => node.classList.contains('error')), true,
    '明确拒绝必须显示通用保存失败反馈并标记为错误状态');
  assert.deepEqual(persistedBusinessEvents(databaseManager, roundId), eventsBeforeRejectedHold,
    'createHold 明确拒绝后不得新增或改写业务事件');
  assert.equal(databaseManager.db.prepare("SELECT COUNT(*) AS n FROM command_receipts WHERE command='createHold'").get().n,
    receiptsBeforeRejectedHold, 'createHold 明确拒绝后不得留下成功回执');
  const inventoryAfterRejectedHold = await readInventoryProduct(page, roundId, productId);
  assert.deepEqual(inventoryProjection(inventoryAfterRejectedHold.product), inventoryProjection(inventoryBeforeHold.product),
    'createHold 明确拒绝不得改变 actual、实盘、应有量或货位投影');
  databaseManager.db.exec('DROP TRIGGER qa_reject_create_hold');
  assert.equal(persistedBusinessEvents(databaseManager, roundId).some(event =>
    event.productId === productId && event.movementType === 'sale'), false,
  '测试不得预先创建正式销售或向首次成交预填 saleEventId');
  await form.getByRole('button', { name: '保存挂单' }).click();

  const holdRow = await waitForPersistedEvent(databaseManager, roundId, event =>
    event.productId === productId && event.movementType === 'hold');
  const holdEventId = holdRow.eventId;
  assert.ok(typeof holdEventId === 'string' && holdEventId,
    '默认 UI 创建的挂单必须持久化并提供可观察的 holdEventId');
  assert.equal(holdRow.movementType, 'hold');
  assert.equal(holdRow.scopeId, scope.scopeId, '挂单持久化必须保留 scopeId，与货位字段分开');
  assert.equal(holdRow.quantityUnits, quantity, '挂单持久化数量必须与 UI 输入一致');
  assert.equal(holdRow.locationId, locationId, '挂单持久化位置必须与 UI 请求一致');
  const inventoryAfterHold = await readInventoryProduct(page, roundId, productId);
  assert.deepEqual(inventoryProjection(inventoryAfterHold.product), inventoryProjection(inventoryBeforeHold.product),
    '仅创建挂单不得改变 actual、实盘、应有量或货位投影');

  const beforeSaleScan = await readModel(page, 'scan', roundId);
  const openHold = beforeSaleScan.data?.events?.businessEvents?.find(event => event.eventId === holdEventId);
  assert.equal(openHold?.resolutionState, 'open', '正式确认前 active businessEvents 必须显示挂单仍为 open');
  assert.equal(openHold?.linkedSaleEventId ?? null, null, '未确认成交前挂单不得关联 saleEventId');
  const confirmButton = page.getByRole('button', { name: '确认成交', exact: true });
  assert.equal(await confirmButton.count(), 1, '真实挂单 UI 必须提供唯一“确认成交”操作');
  assert.equal(persistedBusinessEvents(databaseManager, roundId).some(event => event.movementType === 'sale'), false,
    '首次点击真实 UI 确认成交前必须尚无正式销售事件');
  page.once('dialog', dialog => dialog.accept());
  await confirmButton.click();

  await page.waitForFunction(id => [...document.querySelectorAll('#detail .hold-info')]
    .some(row => row.textContent.includes(id) && row.textContent.includes('已确认成交')),
  holdEventId, { timeout: 15000 });

  const activeScan = await readModel(page, 'scan', roundId);
  assert.equal(activeScan.data?.round?.state, 'open', '成交后的轮次仍应是 active round');
  assert.equal(activeScan.data?.archiveSnapshot, undefined,
    'active readModel 不要求归档快照；活动挂单应从 readModel.events.businessEvents 读取');
  const activeEvents = activeScan.data?.events?.businessEvents;
  assert.ok(Array.isArray(activeEvents), 'active scan readModel 必须提供 events.businessEvents');
  const activeHold = activeEvents.find(event => event.eventId === holdEventId);
  assert.ok(activeHold, 'active readModel.events.businessEvents 必须包含原挂单');
  assert.equal(activeHold.resolutionState, 'sold', '真实 UI 成交后活动挂单必须关闭为 sold');
  const saleEventId = activeHold.linkedSaleEventId;
  assert.ok(typeof saleEventId === 'string' && saleEventId.trim(),
    '真实 UI 成功成交必须留下 linkedSaleEventId；缺少稳定 ID 时应拒绝且挂单保持 open');
  const expectedSaleEventId = `SALE-${crypto.createHash('sha256').update(holdEventId).digest('hex')}`;
  assert.equal(saleEventId, expectedSaleEventId,
    '真实 UI 首次确认成交的稳定 ID 必须由 holdEventId 确定性派生');

  const events = persistedBusinessEvents(databaseManager, roundId);
  const persistedHold = events.find(event => event.eventId === holdEventId);
  const sale = events.find(event => event.eventId === saleEventId);
  assert.equal(persistedHold?.movementType, 'hold');
  assert.equal(persistedHold?.locationId, locationId, '已创建挂单记录必须保留 UI 位置选择');
  assert.equal(sale?.movementType, 'sale', '必须持久化正式 sale 事件');
  assert.equal(sale?.quantityUnits, quantity, '正式销售数量必须等于挂单数量');
  assert.equal(sale?.relatedEventId, holdEventId, '正式销售必须关联原挂单事件');
  assert.equal(sale?.scopeId, scope.scopeId, '正式销售事件必须保留原挂单的 scopeId');
  assert.equal(sale?.locationId, locationId, '正式销售事件必须继承挂单 locationId；null 不得推断为货位');

  const activeSale = activeEvents.find(event => event.eventId === saleEventId);
  assert.ok(activeSale, 'active readModel.events.businessEvents 必须包含正式销售事件');
  assert.equal(activeHold.scopeId, scope.scopeId);
  assert.equal(activeSale.scopeId, scope.scopeId);
  assert.equal(activeHold.locationId, locationId);
  assert.equal(activeSale.locationId, locationId);
  const inventoryAfterSale = await readInventoryProduct(page, roundId, productId);
  const expectedInventoryProjection = inventoryProjection(inventoryAfterSale.product);
  await page.locator('#detail [data-action="close-detail"]').click();
  await page.locator('header.bar nav.nav button[data-action="inventory"]').click();
  await page.locator('#inventory-title').waitFor({ state: 'visible' });
  const inventoryAfterPageSwitch = await readInventoryProduct(page, roundId, productId);
  assert.deepEqual(inventoryProjection(inventoryAfterPageSwitch.product), expectedInventoryProjection,
    '成交后切换到实际库存页必须保留相同 SQLite readModel 投影');
  const visibleActual = await page.locator(`tr[data-stock-row="${productId}"] td.stock-desktop strong`).textContent();
  const expectedVisibleActual = inventoryAfterSale.product.actualPhysicalUnits == null
    ? '待核' : Number(inventoryAfterSale.product.actualPhysicalUnits).toLocaleString('zh-CN');
  assert.equal(visibleActual?.trim(), expectedVisibleActual,
    '实际库存页的可见 actual 必须与 readModel 一致');
  await page.reload();
  await page.waitForFunction(() => document.readyState === 'complete'
    && Boolean(window.shishu?.readModel)
    && typeof window.startShishuOriginalCanonicalUI === 'function');
  await page.locator('#inventory-title').waitFor({ state: 'visible' });
  assert.equal(await page.evaluate(() => location.hash), '#inventory', '刷新后应恢复实际库存页');
  const inventoryAfterReload = await readInventoryProduct(page, roundId, productId);
  assert.deepEqual(inventoryProjection(inventoryAfterReload.product), expectedInventoryProjection,
    '成交后刷新必须从 SQLite 恢复相同库存投影');
  const retryRequest = { holdEventId, resolution: 'confirm-sale', saleEventId };
  assert.equal(Object.hasOwn(retryRequest, 'scopeId'), false, 'resolveHold 重试仅按 holdEventId 继承原 scope');
  assert.equal(Object.hasOwn(retryRequest, 'locationId'), false, 'resolveHold 重试仅按 holdEventId 继承原位置');
  return { holdEventId, saleEventId, request: retryRequest, events, activeEvents, scopeId: scope.scopeId };
}

test('默认 Electron 原六页：明确选择 LOC-A 后挂单与正式销售均保留 LOC-A，重试幂等',
  { timeout: 120000 }, async () => {
    await withDefaultElectron(async ({ app, page, databaseManager, round }) => {
      const scope = scopeForLocation(round.scopes, 'LOC-A');
      assert.ok(scope?.scopeId, '合成轮次必须提供可在 LOC-A 计数的任务段');
      await invoke(page, 'adjustCount', {
        roundId: round.roundId, scopeId: scope.scopeId, productId: 'P-1', locationId: 'LOC-A',
        action: 'set-total', quantity: 11
      }, round.revision);
      await page.reload();
      await page.waitForFunction(() => typeof window.shishu?.readModel === 'function'
        && typeof window.startShishuOriginalCanonicalUI === 'function');

      const sale = await createHoldAndConfirmThroughUi(page, app, databaseManager, {
        roundId: round.roundId, productId: 'P-1', quantity: 2, scope, locationId: 'LOC-A'
      });
      const countedProduct = await readInventoryProduct(page, round.roundId, 'P-1');
      assert.equal(countedProduct.product.countedPhysicalUnits, 9, '已盘 11 后 UI 成交 2 件，实盘应为 9');
      assert.equal(countedProduct.product.expectedQtyMilli, 8000, '全店应有量应从 10 件扣至 8 件');

      const replay = await page.evaluate(({ request, expectedRevision }) => window.shishu.resolveHold({
        ...request,
        requestId: `e2e-resolveHold-retry-${crypto.randomUUID()}`,
        expectedRevision
      }), { request: sale.request, expectedRevision: countedProduct.revision });
      assert.equal(replay?.ok, true, `相同 saleEventId 重试必须成功：${JSON.stringify(replay?.error)}`);
      assert.equal(replay.data?.duplicate, true, '相同 saleEventId 的重试必须返回 duplicate');
      assert.equal(replay.data?.linkedSaleEventId, sale.saleEventId, '幂等重试必须保留原 saleEventId');
      const finalEvents = persistedBusinessEvents(databaseManager, round.roundId);
      assert.equal(finalEvents.filter(event => event.movementType === 'sale'
        && event.relatedEventId === sale.holdEventId).length, 1,
      '同一挂单最终只能有一笔关联正式销售');
      const afterReplay = await readInventoryProduct(page, round.roundId, 'P-1');
      assert.equal(afterReplay.product.countedPhysicalUnits, 9, '幂等重试不得再次扣实盘');
      assert.equal(afterReplay.product.expectedQtyMilli, 8000, '幂等重试不得再次扣全店应有量');
    });
  });

test('默认 Electron 原六页：P-2 不选择货位时挂单和销售保持 null，不生成货位覆盖',
  { timeout: 120000 }, async () => {
    await withDefaultElectron(async ({ app, page, databaseManager, round }) => {
      const scope = scopeForUnknownLocation(round.scopes);
      assert.ok(scope?.scopeId,
        '合成轮次必须提供可在未选择具体货位时工作的有效 scope，P-2 测试不可省略 scopeId');
      const mappedLocations = databaseManager.db.prepare(`SELECT location_id FROM product_location_balance
        WHERE product_id = 'P-2' AND quantity_units > 0 ORDER BY location_id`).all().map(row => row.location_id);
      assert.deepEqual(mappedLocations, ['LOC-A'],
        '合成夹具保留 P-2 唯一 LOC-A 长期映射，以验证未选择时不得据此推断');

      const sale = await createHoldAndConfirmThroughUi(page, app, databaseManager, {
        roundId: round.roundId, productId: 'P-2', quantity: 2, scope, locationId: null
      });
      const productModel = await readInventoryProduct(page, round.roundId, 'P-2');
      assert.equal(productModel.product.countedPhysicalUnits, null,
        '未盘 P-2 确认销售后实盘仍须为 null');
      assert.equal(productModel.product.expectedQtyMilli, 8000,
        '未选择具体货位的销售仍须将全店应有量从 10 件更新为 8 件');
      assert.equal(productModel.product.coverageState, 'unseen',
        'locationId:null 的挂单/销售不能冒充具体货位覆盖');
      const locationCoverage = productModel.coverageByLocation.filter(item => item.productId === 'P-2');
      assert.ok(locationCoverage.some(item => item.locationId === 'LOC-A'),
        'P-2 已知货位 LOC-A 必须仍出现在本轮覆盖清单中');
      assert.ok(locationCoverage.every(item => item.coverageState === 'unseen' && item.verifiedComplete === false),
        '未选择货位并确认销售后，P-2 的已知货位覆盖仍应保持未覆盖');
      assert.equal(locationCoverage.some(item => item.locationId === null && item.verifiedComplete), false,
        'null 不是具体货位，不得产生已完成货位覆盖');
      const hold = sale.events.find(event => event.eventId === sale.holdEventId);
      const sold = sale.events.find(event => event.eventId === sale.saleEventId);
      assert.equal(hold?.locationId, null, '未选择货位的挂单事件必须持久化为 null');
      assert.equal(sold?.locationId, null, '未选择货位的正式销售事件必须持久化为 null');
    });
  });

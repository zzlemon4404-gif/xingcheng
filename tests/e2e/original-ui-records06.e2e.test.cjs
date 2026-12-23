'use strict';

// 第06页 盘点记录：默认原六页入口真实 Electron E2E（隔离临时 userDataDir）。
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ExcelJS = require('exceljs');
const { _electron: electron } = require('playwright');
const { DatabaseManager } = require('../../src/main/database.js');
const { CommandBus } = require('../../src/main/command-bus.js');
const { createDomainServices } = require('../../src/domain/index.js');
const { createPermissionService } = require('../../src/main/permission-service.js');

const root = path.join(__dirname, '..', '..');
const COLUMNS_11 = ['盘点名称', '盘点日期', '轮次', '状态', '扫描次数', '账面件数', '实盘件数', '差异项', '差异金额（零售）', '差异成本（进货）', '操作'];
const LEDGER_12 = ['序号', '条码', '款号', '品名', '品类', '商品类型', '属性', '账面数量', '零售价', '会员价', '进货价', '备注'];
const SCAN_15 = ['序号', '条码', '款号', '品名', '品类', '账面数量', '本次数量', '同码累计', '当前差异', '零售价', '进货价', '状态', '备注', '时间', '操作'];

async function jdBuffer() {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('京东账面');
  ws.addRow(['条码/简码', '商品名称', '库存', '门店零售价(元)', '平均进货价', '货号', '商品类型', '店内末级品类']);
  ws.addRow(['A001', '商品A', '4', '100.00', '60.00', 'SKU-A', '标品', '羽毛球拍']);
  ws.addRow(['B002', '商品B', '2', '200.00', '120.00', 'SKU-B', '标品', '羽毛球拍']);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

async function seedFinishedRound(databasePath) {
  const manager = new DatabaseManager(databasePath);
  const permissionService = createPermissionService({ databaseManager: manager });
  const domain = createDomainServices({ databaseManager: manager, permissionService });
  const bus = new CommandBus({
    databaseManager: manager, domain,
    systemHandlers: { editPermission: payload => permissionService.editPermission(payload) }
  });
  const write = async (cmd, fields) => {
    const res = await bus.dispatch(cmd, { ...fields, requestId: `seed-${crypto.randomUUID()}`, expectedRevision: manager.revision });
    if (!res.ok) throw new Error(`${cmd} 失败: ${JSON.stringify(res.error)}`);
    return res;
  };
  const preview = await bus.dispatch('previewLedger', { fileName: 'records06-e2e.xlsx', fileData: await jdBuffer() });
  assert.equal(preview.ok, true, JSON.stringify(preview.error));
  const committed = await write('commitLedger', { previewToken: preview.data.previewToken, roundName: '06隔离E2E盘点' });
  const roundId = committed.data.roundId;
  const scanModel = await bus.dispatch('readModel', { view: 'scan' });
  const scopeId = scanModel.data.availableScopes[0].scopeId;
  const inventoryBefore = await bus.dispatch('readModel', { view: 'inventory' });
  const productA = inventoryBefore.data.products.find(p => p.skuCode === 'SKU-A');
  const productB = inventoryBefore.data.products.find(p => p.skuCode === 'SKU-B');
  // 设置 02 既有实际库存，供重开前后核对 02 不变（仅隔离测试库）。
  await write('editPermission', { action: 'unlock', password: '1234' });
  await write('adjustInventoryBalance', { productId: productA.productId, locationId: null, deltaUnits: 4, reason: 'e2e 初始余额' });
  await write('adjustInventoryBalance', { productId: productB.productId, locationId: null, deltaUnits: 2, reason: 'e2e 初始余额' });
  await write('editPermission', { action: 'lock' });
  await write('scanEntry', { barcodeRaw: 'A001', quantity: 1 });
  await write('scanEntry', { barcodeRaw: 'A001', quantity: 1 });
  await write('pauseRound', { roundId });
  const rec = await bus.dispatch('readModel', { view: 'reconcile' });
  const items = rec.data.products.filter(r => r.requiresReview && !r.isReviewed).map(r => ({ productId: r.productId, reviewFingerprint: r.reconcileFingerprint }));
  if (items.length) await write('reviewItem', { roundId, source: 'reconcile', mode: 'review', status: 'approved', items, confirmMissingZero: true });
  await write('finishRound', { roundId, source: 'reconcile', confirmed: true, confirmedScopeIds: [scopeId] });
  manager.close();
  return { roundId, productAId: productA.productId, productBId: productB.productId };
}

async function launchApp(userDataDir) {
  const env = { ...process.env, ELECTRON_DISABLE_SANDBOX: '1' };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({
    args: [root, `--user-data-dir=${userDataDir}`, '--no-sandbox'],
    cwd: root,
    env,
    timeout: 30000
  });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', error => errors.push(`pageerror: ${error.message}`));
  page.on('console', message => {
    if (message.type() !== 'error') return;
    const text = message.text() || '';
    if (/favicon\.ico|ERR_FILE_NOT_FOUND/.test(text)) return;
    errors.push(`console.error: ${text}`);
  });
  await page.waitForFunction(() => document.readyState === 'complete'
    && Boolean(window.shishu?.readModel)
    && typeof window.startShishuOriginalCanonicalUI === 'function'
    && Boolean(document.querySelector('header.bar nav.nav button[data-action="records"]')));
  return { app, page, errors };
}

async function openRecords(page) {
  await page.locator('header.bar nav.nav button[data-action="records"]').click();
  await page.waitForSelector('#records .records-11col table', { timeout: 15000 });
}

async function headerTexts(page, selector) {
  return page.locator(selector).evaluate(table => Array.from(table.querySelectorAll('thead th')).map(th => th.textContent.trim()));
}

test('默认原六页 06 盘点记录：11列列表、筛选、四标签只读、六表导出、授权重开、02不变与重启持久化',
  { timeout: 240000 }, async () => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shishu-records06-e2e-'));
  const databasePath = path.join(userDataDir, 'shishu-inventory.sqlite');
  const evidenceDir = process.env.RECORDS06_EVIDENCE_DIR || path.join(userDataDir, 'evidence');
  fs.mkdirSync(evidenceDir, { recursive: true });
  const { roundId, productAId, productBId } = await seedFinishedRound(databasePath);
  assert.ok(fs.existsSync(databasePath));

  let first = null;
  let second = null;
  const unexpectedDialogs = [];
  try {
    first = await launchApp(userDataDir);
    const page = first.page;
    page.on('dialog', async dialog => { unexpectedDialogs.push(dialog.message()); await dialog.dismiss(); });
    await openRecords(page);
    let headers = await headerTexts(page, '#records .records-11col table');
    assert.deepEqual(headers, COLUMNS_11, '列表必须为定版 11 列');
    let rows = page.locator('#records .records-11col tbody tr.record-row');
    await rows.first().waitFor({ state: 'visible' });
    assert.equal(await rows.count(), 1);
    const rowText = await rows.first().innerText();
    assert.match(rowText, /06隔离E2E盘点/);
    assert.match(rowText, /已结束/);
    assert.match(rowText, /-¥?600|¥-600|-600/);
    assert.match(rowText, /-¥?360|¥-360|-360/);
    assert.ok(await rows.first().locator('[data-action="open-archive"]').isVisible());
    assert.ok(await rows.first().locator('[data-action="records-export"]').isVisible());
    assert.ok(await rows.first().locator('[data-action="records-reopen"]').isVisible(), '唯一已结束轮且无活动轮时可授权重开');
    await page.screenshot({ path: path.join(evidenceDir, '06-records-list-11cols.png'), fullPage: true });

    // 状态 / 搜索 / 日期筛选与重置
    await page.selectOption('#records-status', 'open');
    await page.waitForSelector('#records .records-11col tbody td.empty');
    assert.match(await page.locator('#records .records-11col tbody').innerText(), /没有符合/);
    await page.click('[data-action="records-filter-reset"]');
    await page.fill('#records-search-text', '不存在的轮次');
    await page.click('#records-search-form button[type="submit"]');
    await page.waitForSelector('#records .records-11col tbody td.empty');
    await page.click('[data-action="records-filter-reset"]');
    await rows.first().waitFor({ state: 'visible' });

    // 打开历史详情：四标签只读
    await rows.first().locator('[data-action="open-archive"]').click();
    await page.waitForSelector('#records .tab-row');
    const tabs = await page.locator('#records .tab-row button[role="tab"]').evaluateAll(list => list.map(b => b.textContent.trim()));
    assert.deepEqual(tabs, ['账面库存', '扫码记录', '差异明细', '差异汇总']);
    assert.match(await page.locator('#records .records-toolbar').innerText(), /历史冻结快照只读/);
    // 04 账面库存只读 12 列
    await page.waitForSelector('#records .ledger-table table');
    headers = await headerTexts(page, '#records .ledger-table table');
    assert.deepEqual(headers, LEDGER_12);
    assert.equal(await page.locator('#records .ledger-table tbody tr').count(), 2);
    await page.screenshot({ path: path.join(evidenceDir, '06-records-detail-ledger.png'), fullPage: true });
    // 03 扫码记录只读 15 列
    await page.click('[data-action="records-tab"][data-tab="scan"]');
    await page.waitForSelector('#records .scan-flow-table');
    headers = await headerTexts(page, '#records .scan-flow-table');
    assert.deepEqual(headers, SCAN_15);
    assert.equal(await page.locator('#records .scan-flow-table tbody tr').count(), 2);
    assert.match(await page.locator('#records .scan-flow-table tbody').innerText(), /A001/);
    assert.match(await page.locator('#records').innerText(), /操作[\s\S]*只读|只读/);
    await page.screenshot({ path: path.join(evidenceDir, '06-records-detail-scan.png'), fullPage: true });
    // 05 差异明细只读 17 列
    await page.click('[data-action="records-tab"][data-tab="reconcile"]');
    await page.waitForFunction(() => document.querySelector('#records .ledger-review h2')?.textContent.includes('差异明细'));
    const reconcileHeaderCount = await page.locator('#records .ledger-review table thead th').count();
    assert.equal(reconcileHeaderCount, 17, '差异明细应为 05 的 17 列');
    assert.equal(await page.locator('#records .ledger-review table tbody tr').count(), 2);
    assert.match(await page.locator('#records .ledger-review').innerText(), /盘亏/);
    // 05 差异汇总只读
    await page.click('[data-action="records-tab"][data-tab="summary"]');
    await page.waitForFunction(() => document.querySelector('#records .ledger-review h2')?.textContent.includes('差异汇总'));
    const summaryText = await page.locator('#records .ledger-review').innerText();
    assert.match(summaryText, /合计/);
    assert.match(summaryText, /盘亏合计/);
    assert.match(summaryText, /分类汇总/);
    await page.screenshot({ path: path.join(evidenceDir, '06-records-detail-summary.png'), fullPage: true });

    // 六表导出走现有 round-workbook 通道
    await page.click('#records .records-toolbar [data-action="records-export"]');
    await page.waitForFunction(() => /已导出/.test(document.querySelector('#feedback')?.textContent || ''), null, { timeout: 15000 });
    const exportDir = path.join(userDataDir, 'exports');
    const files = fs.readdirSync(exportDir).filter(name => name.endsWith('.xlsx'));
    assert.ok(files.length >= 1, '应生成导出文件');
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(path.join(exportDir, files[0]));
    assert.deepEqual(workbook.worksheets.map(ws => ws.name), ['使用说明', '账面库存', '扫码录入', '差异比对', '异常项', '差异汇总']);

    // 返回列表，授权重开：仅最近一次已结束；旧版本保留；02 不变
    await page.click('[data-action="records-list"]');
    await page.waitForSelector('#records .records-11col table');
    await rows.first().locator('[data-action="records-reopen"]').click();
    await page.waitForSelector('#records-reopen-dialog[open]');
    await page.fill('#records-reopen-form input[name="password"]', '1234');
    await page.screenshot({ path: path.join(evidenceDir, '06-records-reopen-dialog.png'), fullPage: true });
    await page.click('#records-reopen-form button[type="submit"]');
    await page.waitForFunction(() => {
      const list = document.querySelectorAll('#records .records-11col tbody tr.record-row');
      return list.length === 2 && list[0].classList.contains('record-open');
    }, null, { timeout: 20000 });
    rows = page.locator('#records .records-11col tbody tr.record-row');
    assert.equal(await rows.count(), 2, '重开后新活动轮与旧已结束轮同表');
    const activeText = await rows.nth(0).innerText();
    assert.match(activeText, /06隔离E2E盘点（重开）/);
    assert.match(activeText, /扫码中/);
    const oldText = await rows.nth(1).innerText();
    assert.match(oldText, /已结束/);
    assert.equal(await rows.nth(1).locator('[data-action="records-reopen"]').count(), 0, '有活动轮时旧版本不显示重开');
    assert.ok(await rows.nth(0).locator('[data-action="records-continue"]').isVisible());
    assert.ok(await rows.nth(0).locator('[data-action="records-go-reconcile"]').isVisible());
    await page.screenshot({ path: path.join(evidenceDir, '06-records-list-active-plus-completed.png'), fullPage: true });

    // 02 实际库存重开前后不变
    const inv = await page.evaluate(() => window.shishu.readModel({ view: 'inventory' }));
    assert.equal(inv.ok, true);
    const invMap = new Map(inv.data.products.map(p => [p.productId, p.actualPhysicalUnits]));
    assert.equal(invMap.get(productAId), 2, '02 A 实际库存为可信实盘同步值 2，重开前后不变');
    assert.equal(invMap.get(productBId), 0, '02 B 实际库存为已确认无货同步值 0，重开前后不变');

    // 旧版本详情仍为冻结只读快照
    await rows.nth(1).locator('[data-action="open-archive"]').click();
    await page.waitForSelector('#records .tab-row');
    await page.click('[data-action="records-tab"][data-tab="scan"]');
    await page.waitForSelector('#records .scan-flow-table');
    assert.equal(await page.locator('#records .scan-flow-table tbody tr').count(), 2, '旧版本扫码冻结仍为 2 条');
    assert.equal(await page.locator('#records .records-toolbar [data-action="records-reopen"]').count(), 0);
    await page.click('[data-action="records-tab"][data-tab="summary"]');
    await page.waitForFunction(() => document.querySelector('#records .ledger-review h2')?.textContent.includes('差异汇总'));
    assert.match(await page.locator('#records .ledger-review').innerText(), /600\.00|-600/);

    // 最小窗口尺寸检查：11 列列表操作按钮可见、页面无横向溢出遮控件
    await page.click('[data-action="records-list"]');
    await page.waitForSelector('#records .records-11col table');
    await page.setViewportSize({ width: 1024, height: 680 });
    await page.waitForTimeout(200);
    const overflow = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
    assert.ok(overflow.sw <= overflow.cw + 1, `1024 宽不应整页横向溢出：${JSON.stringify(overflow)}`);
    assert.ok(await rows.nth(0).locator('[data-action="records-continue"]').isVisible(), '最小宽度下活动轮按钮仍可见');
    await page.screenshot({ path: path.join(evidenceDir, '06-records-1024x680.png'), fullPage: true });

    assert.deepEqual(first.errors, [], `控制台/页面错误：${first.errors.join('; ')}`);
    await first.app.close();
    first = null;

    // 重启持久化：同 userDataDir 再启动，列表仍为 2 条，最新活动重开置顶、旧版本只读
    second = await launchApp(userDataDir);
    const page2 = second.page;
    await openRecords(page2);
    const rows2 = page2.locator('#records .records-11col tbody tr.record-row');
    await rows2.first().waitFor({ state: 'visible' });
    assert.equal(await rows2.count(), 2, '重启后重开版本与旧版本均持久化');
    assert.match(await rows2.nth(0).innerText(), /重开/);
    assert.match(await rows2.nth(0).innerText(), /扫码中/);
    assert.match(await rows2.nth(1).innerText(), /已结束/);
    await page2.screenshot({ path: path.join(evidenceDir, '06-records-after-restart.png'), fullPage: true });
    assert.deepEqual(second.errors, [], `重启控制台/页面错误：${second.errors.join('; ')}`);
    assert.deepEqual(unexpectedDialogs, [], `不应出现意外原生弹窗：${unexpectedDialogs.join('; ')}`);
  } finally {
    if (first) await first.app.close().catch(() => {});
    if (second) await second.app.close().catch(() => {});
  }
});
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const ExcelJS = require('exceljs');
const BetterSqlite3 = require('better-sqlite3');
const { _electron: electron } = require('playwright');
const { DatabaseManager } = require('../../src/main/database.js');

const root = path.join(__dirname, '..', '..');
const csvLedger = [
  '条码,货号,商品名称,账面库存,零售价,进货价',
  '100,SKU-1,商品一,5.000,10.125,3.335',
  '200,SKU-2,商品二,1.000,2.00,1.00'
].join('\n');

function seedSyntheticDatabase(userDataDir) {
  const filePath = path.join(userDataDir, 'shishu-inventory.sqlite');
  const manager = new DatabaseManager(filePath);
  const db = manager.db;
  const timestamp = '2026-12-22T10:00:00.000Z';
  db.prepare(`INSERT INTO category(category_id,name,sort_order,is_active,created_at,updated_at)
    VALUES ('CAT-1','合成分类',0,1,?,?)`).run(timestamp, timestamp);
  db.prepare(`INSERT INTO location(location_id,name,location_type,scene_ref,is_active,created_at,updated_at)
    VALUES ('LOC-A','货位 A','physical','scene-a',1,?,?), ('LOC-B','货位 B','physical','scene-b',1,?,?)`)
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
  db.prepare(`INSERT INTO product_location_balance(product_id,location_id,quantity_units,updated_at)
    VALUES ('P-1','LOC-A',2,?), ('P-1','LOC-B',3,?)`).run(timestamp, timestamp);
  manager.close();
  return filePath;
}

async function invoke(page, command, fields, expectedRevision) {
  const response = await page.evaluate(({ command, fields, expectedRevision }) => window.shishu[command]({
    ...fields,
    requestId: `e2e-${command}-${crypto.randomUUID()}`,
    expectedRevision
  }), { command, fields, expectedRevision });
  assert.equal(response?.ok, true, `${command} Electron IPC 应成功：${JSON.stringify(response?.error)}`);
  return response;
}

function stockRows(workbook, filePath) {
  return workbook.xlsx.readFile(filePath).then(() => {
    const sheet = workbook.getWorksheet('库存明细');
    assert.ok(sheet, `${path.basename(filePath)} 必须含库存明细 sheet`);
    const headers = sheet.getRow(1).values.slice(1).map(String);
    return Array.from({ length: sheet.rowCount - 1 }, (_, index) => {
      const row = sheet.getRow(index + 2);
      return Object.fromEntries(headers.map((header, column) => [header, row.getCell(column + 1).text]));
    }).filter(row => row['商品ID']);
  });
}

test('内部联调 E2E（canonical-ui，非原六页产品 E2E）：结轮历史、归档删除、货位导出、合成库 reset', { timeout: 90000 }, async () => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shishu-canonical-e2e-'));
  const databasePath = seedSyntheticDatabase(userDataDir);
  const gaps = [];
  const check = (condition, message) => { if (!condition) gaps.push(message); };
  let app;
  try {
    app = await electron.launch({
      args: [root, `--user-data-dir=${userDataDir}`, '--no-sandbox'],
      cwd: root,
      env: { ...process.env, ELECTRON_DISABLE_SANDBOX: '1' },
      timeout: 25000
    });
    const page = await app.firstWindow();
    await page.goto(`${pathToFileURL(path.join(root, 'index.html')).href}?canonical=1`);
    await page.waitForSelector('#canonical-app');
    assert.ok(fs.existsSync(databasePath), 'Electron 必须使用当前测试创建的临时 SQLite 文件');
    assert.equal(await page.evaluate(() => typeof window.shishu), 'object', '隔离 preload 应暴露真实 IPC bridge');

    const views = [
      ['workbench', '卖场工作台'], ['inventory', '实际库存'], ['scan', '扫码录入'],
      ['ledger', '账面库存'], ['reconcile', '差异对账'], ['records', '盘点记录']
    ];
    for (const [view, heading] of views) {
      await page.locator(`#canonical-app nav.canonical-nav [data-cview="${view}"]`).click();
      await page.locator('#canonical-app h1').waitFor();
      assert.equal(await page.locator('#canonical-app h1').innerText(), heading, `${view} UI 页面应可打开`);
    }

    const beforeRound = await page.evaluate(() => window.shishu.readModel({ view: 'inventory' }));
    assert.equal(beforeRound.ok, true);
    const beforeP1 = beforeRound.data.products.find(product => product.productId === 'P-1');
    check(beforeP1?.actualPhysicalUnits === 5,
      '无活动轮次 inventory readModel 未呈现 inventory_balance 的 P-1=5 长期余额');

    const preview = await page.evaluate(csv => window.shishu.previewLedger({
      fileName: 'synthetic-e2e.csv', fileData: new TextEncoder().encode(csv)
    }), csvLedger);
    assert.equal(preview.ok, true, `真实 Electron previewLedger 应成功：${JSON.stringify(preview.error)}`);
    let revision = preview.revision;
    const commit = await invoke(page, 'commitLedger', {
      previewToken: preview.data.previewToken, roundName: '隔离 E2E 合成轮次'
    }, revision);
    revision = commit.revision;
    const roundId = commit.data.roundId;
    const loaded = await page.evaluate(roundId => window.shishu.readRound({ roundId }), roundId);
    assert.equal(loaded.ok, true, `真实 Electron readRound 应成功：${JSON.stringify(loaded.error)}`);
    const scanLoaded = await page.evaluate(roundId => window.shishu.readModel({ view: 'scan', roundId }), roundId);
    const scopeId = scanLoaded.data.availableScopes[0].scopeId;

    for (const [locationId, quantity] of [['LOC-A', 2], ['LOC-B', 3]]) {
      const count = await invoke(page, 'adjustCount', {
        roundId, scopeId, productId: 'P-1', locationId, action: 'set-total', quantity
      }, revision);
      revision = count.revision;
    }
    const reconcile = await page.evaluate(roundId => window.shishu.readModel({ view: 'reconcile', roundId }), roundId);
    assert.equal(reconcile.ok, true);
    const p1 = reconcile.data.products.find(product => product.productId === 'P-1');
    assert.ok(p1?.reviewFingerprint, '真实 IPC 对账读模型应提供当前审核指纹');
    const review = await invoke(page, 'reviewItem', {
      roundId, productId: 'P-1', status: 'approved', reviewFingerprint: p1.reviewFingerprint
    }, revision);
    revision = review.revision;
    const movement = await invoke(page, 'recordMovement', {
      roundId, scopeId, productId: 'P-2', movementType: 'other', quantity: 1,
      locationId: null, sourceLocationId: null, targetLocationId: null,
      physicalAt: '2026-12-22T10:01:00.000Z', ledgerAt: '2026-12-22T10:01:00.000Z',
      evidenceNote: '仅供隔离 Electron E2E 的合成事件'
    }, revision);
    revision = movement.revision;

    await page.locator('#canonical-app nav.canonical-nav [data-cview="workbench"]').click();
    page.once('dialog', dialog => dialog.accept());
    await page.locator('#canonical-app [data-finish]').click();
    await page.waitForFunction(() => !document.querySelector('#canonical-app [data-finish]'), null, { timeout: 15000 });
    const afterFinish = await page.evaluate(() => window.shishu.readModel({ view: 'inventory' }));
    assert.equal(afterFinish.ok, true);
    revision = afterFinish.revision;
    const finishedP1 = afterFinish.data.products.find(product => product.productId === 'P-1');
    check(finishedP1?.actualPhysicalUnits === 5,
      'finishRound 后无活动轮次 inventory readModel 未呈现已同步的 P-1=5 长期余额');

    const renamed = await invoke(page, 'updateProduct', { productId: 'P-1', patch: { productName: '当前主档改名' } }, revision);
    revision = renamed.revision;
    const adjustment = await invoke(page, 'adjustInventoryBalance', {
      productId: 'P-1', locationId: 'LOC-A', deltaUnits: 1, reason: '仅供隔离 E2E 验证轮次外库存 posting'
    }, revision);
    revision = adjustment.revision;
    const currentAfterMutations = await page.evaluate(() => window.shishu.readModel({ view: 'inventory' }));
    assert.equal(currentAfterMutations.ok, true);
    revision = currentAfterMutations.revision;
    const currentP1 = currentAfterMutations.data.products.find(product => product.productId === 'P-1');
    check(currentP1?.productName === '当前主档改名', '当前库存页应反映最新商品主档');
    check(currentP1?.actualPhysicalUnits === 6, '结轮后手动修正应只改变长期 actual，合成库余额应为 6');

    const frozen = await page.evaluate(roundId => window.shishu.readRound({ roundId }), roundId);
    check(frozen.ok === true, `结轮后 readRound 应返回冻结历史：${JSON.stringify(frozen.error)}`);
    const archive = frozen.data?.archive || {};
    const requiredViews = ['workbench', 'inventory', 'scan', 'ledger', 'reconcile', 'records'];
    const requiredEventGroups = ['countEvents', 'serviceEvents', 'businessEvents', 'reviewEvents',
      'locationTransferEvents', 'noteEvents', 'inventoryBalanceEvents'];
    const pageSnapshots = archive.pageSnapshots;
    check(pageSnapshots && !Array.isArray(pageSnapshots), '冻结 RoundArchiveSnapshot 缺少 pageSnapshots 对象');
    if (pageSnapshots && typeof pageSnapshots === 'object') {
      check(JSON.stringify(Object.keys(pageSnapshots).sort()) === JSON.stringify([...requiredViews].sort()),
        'pageSnapshots 必须恰好覆盖六个 canonical 页面');
      for (const view of requiredViews) check(pageSnapshots[view]?.round?.state === 'completed', `${view} 未冻结结轮时状态`);
    }
    check(Array.isArray(archive.productSnapshots), '冻结 RoundArchiveSnapshot 缺少 productSnapshots');
    if (Array.isArray(archive.productSnapshots)) check(archive.productSnapshots.some(product =>
      product.productId === 'P-1' && product.productName === '商品一'), 'productSnapshots 未保留结轮时商品身份');
    check(archive.events && typeof archive.events === 'object', '冻结 RoundArchiveSnapshot 缺少 events 集合');
    for (const group of requiredEventGroups) check(Array.isArray(archive.events?.[group]), `冻结 events 缺少 ${group} 数组`);
    const frozenReview = archive.events?.reviewEvents?.find(event => event.productId === 'P-1');
    const frozenReviewId = frozenReview?.eventId;
    check(Boolean(frozenReviewId), '六页冻结事件中未包含 P-1 review event');

    const historical = await page.evaluate(roundId => window.shishu.readModel({ view: 'records', roundId }), roundId);
    check(historical.ok === true, `历史 records readModel 应可读取冻结轮次：${JSON.stringify(historical.error)}`);
    if (historical.ok) {
      const historicalP1 = historical.data.products.find(product => product.productId === 'P-1');
      check(historicalP1?.productName === '商品一', '历史读模型不得从当前主档重算商品名称');
      check(historicalP1?.actualPhysicalUnits === 5, '历史读模型不得被结轮后 actual 修正覆盖');
    }

    const expectedEventIds = [
      frozen.data?.reviewEvents?.find(event => event.productId === 'P-1')?.eventId,
      frozen.data?.businessEvents?.find(event => event.productId === 'P-2')?.eventId
    ].filter(Boolean);
    const liveReviewMarker = 'CURRENT-ONLY-REVIEW-STATE';
    const reviewMutationDb = new BetterSqlite3(databasePath);
    try {
      const mutation = reviewMutationDb.prepare(`UPDATE review_event SET review_status='rejected',
        review_fingerprint=?, mark=?, tags_json=?, note=?, reviewer=? WHERE review_id=?`).run(
        `${liveReviewMarker}-FINGERPRINT`, `${liveReviewMarker}-MARK`, JSON.stringify([liveReviewMarker]),
        `${liveReviewMarker}-NOTE`, `${liveReviewMarker}-USER`, frozenReview?.reviewId
      );
      check(mutation.changes === 1, '隔离库应能制造结轮后 live review 与冻结审核事件不同的对照状态');
    } finally { reviewMutationDb.close(); }

    const roundWorkbookExport = await page.evaluate(({ roundId, revision }) => window.shishu.exportReport({
      kind: 'round-workbook', roundId, confirmed: true,
      requestId: `e2e-round-workbook-${crypto.randomUUID()}`, expectedRevision: revision
    }), { roundId, revision });
    check(roundWorkbookExport?.ok === true, `round-workbook 应成功导出：${JSON.stringify(roundWorkbookExport?.error)}`);
    if (roundWorkbookExport?.ok) {
      revision = roundWorkbookExport.revision;
      const roundWorkbook = new ExcelJS.Workbook();
      await roundWorkbook.xlsx.readFile(roundWorkbookExport.data.filePath);
      const reviewSheet = roundWorkbook.getWorksheet('审核记录');
      const worksheetNames = roundWorkbook.worksheets.map(worksheet => worksheet.name);
      check(reviewSheet?.rowCount > 1, `round-workbook 未导出审核记录工作表；实际工作表：${JSON.stringify(worksheetNames)}`);
      const reviewHeaders = reviewSheet?.getRow(1).values.slice(1).map(value => String(value ?? '')) || [];
      check(JSON.stringify(reviewHeaders) === JSON.stringify(['事件ID', '商品ID', '事件类型', '数量', '状态', '原始记录']),
        `审核记录工作表列标题或审核字段结构不符合导出契约；实际列：${JSON.stringify(reviewHeaders)}`);
      const frozenReviewRow = reviewSheet && frozenReviewId
        ? Array.from({ length: reviewSheet.rowCount - 1 }, (_, index) => reviewSheet.getRow(index + 2))
          .find(row => row.getCell(1).text === frozenReviewId)
        : null;
      check(Boolean(frozenReviewRow), '审核记录工作表未包含冻结 review eventId 对应行');
      if (frozenReviewRow && frozenReview) {
        check(frozenReviewRow.getCell(2).text === frozenReview.productId, '审核记录商品 ID 未保留冻结值');
        check(frozenReviewRow.getCell(3).text === String(frozenReview.reviewStatus), '审核记录事件类型未保留冻结 reviewStatus');
        check(frozenReviewRow.getCell(5).text === String(frozenReview.reviewStatus), '审核记录状态未保留冻结 reviewStatus');
        let exportedReviewEvent = null;
        try { exportedReviewEvent = JSON.parse(frozenReviewRow.getCell(6).text); } catch {}
        check(Boolean(exportedReviewEvent), '审核记录原始记录列不是可解析的冻结审核事件 JSON');
        if (exportedReviewEvent) {
          const auditFields = ['eventId', 'reviewId', 'productId', 'reviewStatus', 'decision',
            'reviewBasisFingerprint', 'reviewFingerprint', 'evidenceRevision', 'mark', 'tags',
            'reason', 'reviewNote', 'reviewer', 'occurredAt', 'requestId'];
          for (const field of auditFields) check(Object.hasOwn(frozenReview, field), `冻结审核事件缺少字段 ${field}`);
          check(JSON.stringify(exportedReviewEvent) === JSON.stringify(frozenReview),
            '审核记录原始数据必须完整等于结轮冻结 events.reviewEvents 对象');
          check(!JSON.stringify(exportedReviewEvent).includes(liveReviewMarker),
            '审核记录不得读取结轮后的当前 review 状态');
          check(frozenReviewRow.getCell(1).text === frozenReview.eventId,
            '审核记录 eventId 列必须等于冻结事件 eventId');
        }
      }
    }

    await page.locator('#canonical-app nav.canonical-nav [data-cview="records"]').click();
    await page.locator(`#canonical-app [data-archive="${roundId}"]`).click();
    const historyLog = page.locator('#canonical-app .canonical-history-log');
    await historyLog.waitFor({ timeout: 5000 }).catch(() => {});
    if (await historyLog.count()) {
      const historyText = await historyLog.innerText();
      const historyContent = await page.locator('#canonical-app .canonical-content').innerText();
      check(historyContent.includes('商品一') && !historyContent.includes('当前主档改名'),
        '历史页应呈现冻结商品名称，而非读取当前商品主档');
      check(historyText.includes('历史操作 / 审核流水'), '历史只读页未呈现操作/审核流水区');
      for (const eventId of expectedEventIds) check(historyText.includes(eventId), `历史只读页未显示冻结事件 ${eventId}`);
    } else {
      check(false, '历史详情页未渲染冻结历史流水区');
    }

    page.once('dialog', dialog => dialog.accept());
    await page.locator(`#canonical-app [data-delete-archive="${roundId}"]`).click();
    await page.waitForFunction(id => !document.querySelector(`#canonical-app [data-archive="${id}"]`), roundId, { timeout: 15000 });

    await page.locator('#canonical-app nav.canonical-nav [data-cview="inventory"]').click();
    const exportSpecs = [
      { value: '__all__', marker: '全部货位', expected: [['LOC-A', 'P-1', '3'], ['LOC-B', 'P-1', '3'], ['__unassigned__', 'P-2', '3']] },
      { value: '__unassigned__', marker: '未分配货位', expected: [['__unassigned__', 'P-2', '3']] },
      { value: 'LOC-A', marker: '货位 A', expected: [['LOC-A', 'P-1', '3']] }
    ];
    const exportFiles = [];
    for (const spec of exportSpecs) {
      const summary = page.locator('#canonical-app details.canonical-stock-tools > summary');
      if (!(await page.locator('#canonical-app details.canonical-stock-tools').evaluate(node => node.open))) await summary.click();
      const form = page.locator('#canonical-app form[data-export-stock]');
      await form.locator('select[name="locationId"]').selectOption(spec.value);
      await form.locator('button[type="submit"]').click();
      await page.waitForFunction(() => document.querySelector('#canonical-app [data-feedback]')?.textContent?.includes('已导出：'), null, { timeout: 20000 });
      const directory = path.join(userDataDir, 'exports');
      const matching = fs.existsSync(directory) ? fs.readdirSync(directory).filter(name => name.endsWith('.xlsx') && name.includes(`-${spec.marker}-`)) : [];
      assert.ok(matching.length, `UI 导出菜单选择 ${spec.value} 应在隔离目录生成 Excel`);
      const filePath = path.join(directory, matching[matching.length - 1]);
      const workbook = new ExcelJS.Workbook();
      const rows = await stockRows(workbook, filePath);
      const actual = rows.map(row => [row['货位ID'], row['商品ID'], row['实际库存(件)']]).sort();
      assert.deepEqual(actual, spec.expected.sort(), `${spec.value} UI 导出 Excel 内容应匹配所选货位`);
      exportFiles.push(filePath);
    }

    const postingObserver = new BetterSqlite3(databasePath, { readonly: true });
    try {
      const manualPosting = postingObserver.prepare('SELECT round_id,event_type FROM inventory_balance_event WHERE request_id=?').get(adjustment.requestId);
      assert.equal(manualPosting?.round_id, null, '轮次外修正 posting 不得绑定历史轮次');
      assert.equal(manualPosting?.event_type, 'manual-adjustment');
      assert.ok(postingObserver.prepare('SELECT 1 FROM stock_adjustment_event WHERE request_id=?').get(adjustment.requestId),
        '轮次外修正必须保留为 stock_adjustment_event');
    } finally { postingObserver.close(); }

    await page.locator('#canonical-app nav.canonical-nav [data-cview="inventory"]').click();
    const resetDetails = page.locator('#canonical-app details.canonical-stock-tools');
    if (!(await resetDetails.evaluate(node => node.open))) await resetDetails.locator('summary').click();
    page.once('dialog', dialog => dialog.accept());
    await page.locator('#canonical-app [data-reset]').click();
    const observer = new BetterSqlite3(databasePath, { readonly: true });
    try {
      const deadline = Date.now() + 15000;
      while (Date.now() < deadline && observer.prepare('SELECT COUNT(*) AS n FROM inventory_round').get().n !== 0) {
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      assert.equal(observer.prepare('SELECT COUNT(*) AS n FROM inventory_round').get().n, 0,
        'UI reset 应清理当前合成轮次');
      assert.deepEqual(observer.prepare('SELECT product_id,quantity_units FROM inventory_balance ORDER BY product_id').all(), [
        { product_id: 'P-1', quantity_units: 6 }, { product_id: 'P-2', quantity_units: 3 }
      ], 'UI reset 不得删除或改写长期实际库存');
      assert.equal(observer.prepare('SELECT COUNT(*) AS n FROM ledger_snapshot').get().n, 1,
        'UI reset 不得删除账簿快照');
      assert.equal(observer.prepare('SELECT quantity_units FROM inventory_balance WHERE product_id=?').get('P-1').quantity_units, 6);
      assert.deepEqual(observer.pragma('foreign_key_check'), []);
    } finally { observer.close(); }
    const afterReset = await page.evaluate(() => window.shishu.readModel({ view: 'inventory' }));
    assert.equal(afterReset.ok, true);
    const resetP1 = afterReset.data.products.find(product => product.productId === 'P-1');
    check(resetP1?.actualPhysicalUnits === 6,
      'resetOperationalData 后无活动轮次 inventory readModel 未呈现保留的 P-1=6 长期余额');

    assert.deepEqual(gaps, [], `Electron UI E2E 的库存/历史展示缺口：${gaps.join('；')}`);
    assert.equal(exportFiles.length, 3, '全量、未分配与指定货位三种 UI 导出均应完成');
  } finally {
    if (app) await app.close().catch(() => {});
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

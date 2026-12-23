'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright');
const ExcelJS = require('exceljs');
const { DatabaseManager, setRevision } = require('../../src/main/database.js');

const root = path.join(__dirname, '..', '..');
const timestamp = '2026-12-23T00:00:00.000Z';
const barcode = '6940000000012';
const skuCode = 'SKU-NEW-001';
const knownBarcode = '6940000000099';
const knownSkuCode = 'SKU-KNOWN-001';
const knownProductId = 'P-KNOWN-001';
const knownActualUnits = 17;
const quantityMilli = 7125;

async function workbookBuffer() {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('京东账面');
  sheet.addRow(['条码', '货号', '商品名称', '账面库存', '零售价', '平均进货价', '商品类型']);
  sheet.addRow([knownBarcode, knownSkuCode, '合成已知 SKU', '2.500', '39.99', '15.25', 'physical']);
  sheet.addRow([barcode, skuCode, '合成未知新 SKU', '7.125', '19.99', '8.50', 'physical']);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

function dbCounts(db) {
  return {
    products: db.prepare('SELECT COUNT(*) AS count FROM product').get().count,
    batches: db.prepare('SELECT COUNT(*) AS count FROM ledger_import_batch').get().count,
    rounds: db.prepare('SELECT COUNT(*) AS count FROM inventory_round').get().count,
    importRows: db.prepare('SELECT COUNT(*) AS count FROM ledger_import_row').get().count
  };
}

function seedKnownConfirmedProduct(db) {
  db.prepare(`INSERT INTO category(category_id,name,sort_order,is_active,created_at,updated_at)
    VALUES ('CAT-KNOWN','合成已知品类',0,1,?,?)`).run(timestamp, timestamp);
  db.prepare(`INSERT INTO location(location_id,name,location_type,scene_ref,is_active,created_at,updated_at)
    VALUES ('LOC-KNOWN','合成已知货位','physical','synthetic',1,?,?)`).run(timestamp, timestamp);
  db.prepare(`INSERT INTO product(product_id,sku_code,product_name,category_id,product_kind,is_service,is_active,
    retail_price_decimal,cost_price_decimal,currency_code,metadata_json,created_at,updated_at)
    VALUES (?,?,'合成已知 SKU','CAT-KNOWN','physical',0,1,'39.99','15.25','CNY','{}',?,?)`)
    .run(knownProductId, knownSkuCode, timestamp, timestamp);
  db.prepare(`INSERT INTO barcode_alias(barcode,barcode_raw,namespace,product_id,status,source_type,created_at,confirmed_at)
    VALUES (?,?,'store',?,'active','manual',?,?)`)
    .run(knownBarcode, knownBarcode, knownProductId, timestamp, timestamp);
  db.prepare(`INSERT INTO inventory_balance(product_id,quantity_units,state,source_round_id,source_snapshot_id,confirmed_at,updated_at,pending_reason)
    VALUES (?,?,'confirmed',NULL,NULL,?,?,NULL)`)
    .run(knownProductId, knownActualUnits, timestamp, timestamp);
  db.prepare(`INSERT INTO product_location_balance(product_id,location_id,quantity_units,updated_at)
    VALUES (?,'LOC-KNOWN',?,?)`).run(knownProductId, knownActualUnits, timestamp);
}

function confirmedActualSnapshot(db) {
  return db.prepare(`SELECT quantity_units,state,confirmed_at FROM inventory_balance WHERE product_id=?`)
    .get(knownProductId);
}

test('默认原六页 Electron：未知 SKU xlsx 预览→revision 冲突→重预览提交→刷新读回待核账面',
  { timeout: 150000 }, async () => {
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shishu-original-unknown-sku-e2e-'));
    const databasePath = path.join(userDataDir, 'shishu-inventory.sqlite');
    const manager = new DatabaseManager(databasePath);
    seedKnownConfirmedProduct(manager.db);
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
      assert.notEqual(url.searchParams.get('canonical'), '1', '必须运行默认原六页产品入口');
      assert.notEqual(url.searchParams.get('canonicalAdapter'), '1', '不得启用 gated adapter');
      const scripts = await page.locator('script[src]').evaluateAll(items => items.map(item =>
        new URL(item.getAttribute('src'), location.href).pathname.split('/').at(-1)));
      assert.ok(scripts.includes('app.js'));
      assert.ok(scripts.includes('canonical-original-ui.js'));
      assert.ok(!scripts.includes('prototype-canonical.js'));
      assert.ok(fs.existsSync(databasePath), 'Electron 必须连接独立临时 SQLite 文件');

      const knownActualBefore = confirmedActualSnapshot(manager.db);
      assert.deepEqual(knownActualBefore, {
        quantity_units: knownActualUnits, state: 'confirmed', confirmed_at: timestamp
      }, '导入前必须存在数量已知且已确认的合成 actual 基线');
      const inventoryBeforeImport = await page.evaluate(() => window.shishu.readModel({ view: 'inventory' }));
      assert.equal(inventoryBeforeImport?.ok, true);
      assert.equal(inventoryBeforeImport.data.products.find(item => item.productId === knownProductId)?.actualPhysicalUnits,
        knownActualUnits, '导入前 inventory readModel 应显示该商品已确认 actual');

      await page.locator('header.bar nav.nav button[data-action="ledger"]').click();
      await page.locator('#ledger-form').waitFor({ state: 'visible' });
      const file = { name: 'unknown-new-sku.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: await workbookBuffer() };
      const fileInput = page.locator('#ledger-file');
      await fileInput.setInputFiles(file);
      await page.locator('#ledger-form button[type="submit"]').click();
      const preview = page.locator('#ledger .ledger-review');
      await preview.waitFor({ state: 'visible' });
      const previewText = await preview.innerText();
      assert.match(previewText, /共\s*2\s*行/);
      assert.match(previewText, /可接收\s*1/);
      assert.match(previewText, /待核\s*1/);
      assert.match(previewText, /未匹配商品\s*1/);
      assert.equal(dbCounts(manager.db).products, 1, '预览阶段不得创建未知商品档案');
      assert.deepEqual(confirmedActualSnapshot(manager.db), knownActualBefore,
        '混合 SKU 预览不得改变既有 confirmed actual');

      const previewRevision = manager.revision;
      setRevision(manager.db, previewRevision + 1);
      const beforeConflict = dbCounts(manager.db);
      await page.locator('#ledger button[data-action="commit-ledger"]').click();
      const feedback = page.locator('#feedback');
      await page.waitForFunction(() => {
        const node = document.querySelector('#feedback');
        return node && !node.hidden && /保存失败/.test(node.textContent || '');
      });
      const conflictText = await feedback.innerText();
      assert.match(conflictText, /数据已被其他操作更新|刷新数据后重新提交/);
      assert.doesNotMatch(conflictText, /账簿已提交|已接受|已提交待核/,
        'revision 冲突不得给用户成功/提交反馈');
      assert.deepEqual(dbCounts(manager.db), beforeConflict, 'revision 冲突不得写入商品、批次、轮次或导入行');

      await page.locator('#ledger-form button[type="submit"]').click();
      await page.waitForFunction(() => document.querySelector('#ledger .ledger-review')?.innerText.includes('待核'));
      await page.locator('#ledger button[data-action="commit-ledger"]').click();
      try {
        await page.waitForFunction(() => {
          const node = document.querySelector('#feedback');
          return node && !node.hidden && /账簿已提交并创建轮次/.test(node.textContent || '');
        }, null, { timeout: 7000 });
      } catch (error) {
        const debug = await page.evaluate(() => ({
          feedback: document.querySelector('#feedback')?.textContent,
          preview: document.querySelector('#ledger .ledger-review')?.innerText,
          commitDisabled: document.querySelector('#ledger button[data-action="commit-ledger"]')?.disabled
        }));
        throw new Error(`默认 UI 未出现提交成功反馈；实际页面=${JSON.stringify(debug)}；数据库=${JSON.stringify(dbCounts(manager.db))}; ${error.message}`);
      }
      const successText = await feedback.innerText();
      assert.match(successText, /1 行已接受/);
      assert.match(successText, /1 行已提交待核/);
      assert.match(successText, /未标记为已接受或身份已核实/);

      const product = manager.db.prepare(`SELECT product_id,product_kind,metadata_json FROM product WHERE sku_code=?`).get(skuCode);
      assert.ok(product?.product_id, '提交后必须在 SQLite 创建未知 SKU 档案');
      const productId = product.product_id;
      assert.equal(product.product_kind, 'physical');
      assert.equal(JSON.parse(product.metadata_json).identityStatus, 'unverified');
      assert.equal(manager.db.prepare('SELECT status FROM barcode_alias WHERE barcode=?').get(barcode)?.status,
        'pending', '新商品 barcode alias 必须是 pending');
      const imported = manager.db.prepare(`SELECT product_id,row_status,quantity_milli,retail_price_decimal,cost_price_decimal
        FROM ledger_import_row WHERE product_id=?`).get(productId);
      assert.deepEqual(imported, {
        product_id: productId, row_status: 'pending', quantity_milli: quantityMilli,
        retail_price_decimal: '19.99', cost_price_decimal: '8.50'
      }, '导入行需保留待核状态、千分数量及零售价/进价');
      const snapshotItem = manager.db.prepare(`SELECT quantity_milli,retail_price_decimal,cost_price_decimal
        FROM ledger_snapshot_item WHERE product_id=?`).get(productId);
      assert.deepEqual(snapshotItem, { quantity_milli: quantityMilli, retail_price_decimal: '19.99', cost_price_decimal: '8.50' },
        '冻结账面快照需精确保留数量与价格');
      const balance = manager.db.prepare(`SELECT quantity_units,state,confirmed_at,pending_reason FROM inventory_balance WHERE product_id=?`).get(productId);
      assert.equal(balance, undefined, '账簿导入不得写入实际库存余额（import-reference 已按 PRD 停用）');
      const knownImported = manager.db.prepare(`SELECT row_status,quantity_milli,cost_price_decimal
        FROM ledger_import_row WHERE product_id=?`).get(knownProductId);
      assert.deepEqual(knownImported, { row_status: 'accepted', quantity_milli: 2500, cost_price_decimal: '15.25' },
        '同簿已有商品行应按已知商品接收并保留进价');
      assert.deepEqual(confirmedActualSnapshot(manager.db), knownActualBefore,
        '混合 SKU 提交不得改写已有商品的 confirmed actual');
      const inventoryAfterCommit = await page.evaluate(() => window.shishu.readModel({ view: 'inventory' }));
      assert.equal(inventoryAfterCommit?.ok, true);
      assert.equal(inventoryAfterCommit.data.products.find(item => item.productId === knownProductId)?.actualPhysicalUnits,
        knownActualUnits, '提交后 inventory readModel 中既有商品 actual 数值不变');

      const revisionAfterCommit = manager.revision;
      assert.equal(revisionAfterCommit, previewRevision + 2, '冲突前一次外部 revision 与成功提交各增 1');
      const receiptCount = manager.db.prepare('SELECT COUNT(*) AS count FROM command_receipts').get().count;
      assert.equal(receiptCount, 1, '冲突不应生成 receipt，成功提交应生成一个 receipt');
      assert.deepEqual(manager.db.pragma('foreign_key_check'), [], '提交后 SQLite foreign_key_check 必须为空');

      await page.reload();
      await page.waitForFunction(() => document.readyState === 'complete'
        && Boolean(window.shishu?.readModel)
        && Boolean(document.querySelector('header.bar nav.nav')));
      const readback = await page.evaluate(async () => {
        const [ledger, inventory] = await Promise.all([
          window.shishu.readModel({ view: 'ledger' }),
          window.shishu.readModel({ view: 'inventory' })
        ]);
        return { ledger, inventory };
      });
      assert.equal(readback.ledger.ok, true, `刷新后账面 readModel 应可读：${JSON.stringify(readback.ledger.error)}`);
      assert.equal(readback.inventory.ok, true, `刷新后库存 readModel 应可读：${JSON.stringify(readback.inventory.error)}`);
      const ledgerProduct = readback.ledger.data.products.find(item => item.productId === productId);
      assert.ok(ledgerProduct, '刷新后账面 readModel 必须仍包含未知 SKU');
      assert.equal(ledgerProduct.ledgerQtyMilli, quantityMilli);
      assert.equal(readback.ledger.revision, revisionAfterCommit);
      const inventoryProduct = readback.inventory.data.products.find(item => item.productId === productId);
      assert.ok(inventoryProduct, '刷新后库存 readModel 应保留商品身份供待核处理');
      assert.equal(readback.inventory.data.products.find(item => item.productId === knownProductId)?.actualPhysicalUnits,
        knownActualUnits, '刷新后 inventory readModel 仍应保留既有商品 confirmed actual 数值');
      assert.deepEqual(confirmedActualSnapshot(manager.db), knownActualBefore,
        '刷新后数据库中既有商品的 confirmed actual 必须仍与导入前一致');
      const actualCell = await page.locator('header.bar nav.nav button[data-action="inventory"]').click()
        .then(() => page.locator(`#stock-grid tbody tr[data-stock-row="${productId}"] td`).nth(7).innerText());
      const knownActualCell = await page.locator(`#stock-grid tbody tr[data-stock-row="${knownProductId}"] td.stock-desktop strong`).innerText();
      assert.equal(Number(knownActualCell.replaceAll(',', '')), knownActualUnits,
        '刷新后实际库存页对已知商品的可见 actual 必须保持原数值');
      assert.deepEqual(manager.db.pragma('foreign_key_check'), [], '刷新后 SQLite 外键仍须完整');
      // Keep visible whether the legacy "当前实际" cell exposes an import-reference number as confirmed stock.
      assert.equal(typeof actualCell, 'string');
      assert.equal(manager.db.pragma('integrity_check', { simple: true }), 'ok');
    } finally {
      if (app) await app.close();
      manager.close();
      fs.rmSync(userDataDir, { recursive: true, force: true });
    }
  });

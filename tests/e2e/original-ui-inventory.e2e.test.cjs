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
const productCount = 42;

function seedSyntheticInventory(userDataDir) {
  const databasePath = path.join(userDataDir, 'shishu-inventory.sqlite');
  const manager = new DatabaseManager(databasePath);
  const db = manager.db;
  db.prepare(`INSERT INTO category(category_id,name,sort_order,is_active,created_at,updated_at)
    VALUES ('CAT-A','合成分类 A',0,1,?,?), ('CAT-B','合成分类 B',1,1,?,?)`)
    .run(timestamp, timestamp, timestamp, timestamp);
  db.prepare(`INSERT INTO location(location_id,name,location_type,scene_ref,is_active,created_at,updated_at)
    VALUES ('LOC-A','合成货位 A','physical','scene-a',1,?,?), ('LOC-B','合成货位 B','physical','scene-b',1,?,?)`)
    .run(timestamp, timestamp, timestamp, timestamp);

  const insertProduct = db.prepare(`INSERT INTO product(product_id,sku_code,product_name,category_id,product_kind,
    is_service,is_active,retail_price_decimal,cost_price_decimal,currency_code,metadata_json,created_at,updated_at)
    VALUES (?, ?, ?, ?, 'physical',0,1,'10.00','5.00','CNY','{}',?,?)`);
  const insertBarcode = db.prepare(`INSERT INTO barcode_alias(barcode,barcode_raw,namespace,product_id,status,source_type,created_at,confirmed_at)
    VALUES (?,?,'store',?,'active','manual',?,?)`);
  const insertBalance = db.prepare(`INSERT INTO inventory_balance(product_id,quantity_units,state,source_round_id,source_snapshot_id,confirmed_at,updated_at,pending_reason)
    VALUES (?,?,'confirmed',NULL,NULL,?,?,NULL)`);
  const insertLocationBalance = db.prepare(`INSERT INTO product_location_balance(product_id,location_id,quantity_units,updated_at)
    VALUES (?,?,?,?)`);

  for (let index = 1; index <= productCount; index += 1) {
    const suffix = String(index).padStart(2, '0');
    const productId = `P-${suffix}`;
    const skuCode = `SKU-${suffix}`;
    const barcode = `BAR-${suffix}`;
    const categoryId = index <= productCount / 2 ? 'CAT-A' : 'CAT-B';
    const locationId = index % 2 === 1 ? 'LOC-A' : 'LOC-B';
    insertProduct.run(productId, skuCode, `合成商品 ${suffix}`, categoryId, timestamp, timestamp);
    insertBarcode.run(barcode, barcode, productId, timestamp, timestamp);
    insertBalance.run(productId, index, timestamp, timestamp);
    insertLocationBalance.run(productId, locationId, index, timestamp);
  }

  return { databasePath, manager };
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
  const url = new URL(page.url());
  assert.notEqual(url.searchParams.get('canonical'), '1', '库存页 E2E 必须运行默认原六页产品入口');
  assert.notEqual(url.searchParams.get('canonicalAdapter'), '1', '不得启用 gated prototype adapter');
  assert.ok(fs.existsSync(databasePath), 'Electron 必须连接本测试创建的临时 SQLite 数据库');
  const scripts = await page.locator('script[src]').evaluateAll(items => items.map(item =>
    new URL(item.getAttribute('src'), location.href).pathname.split('/').at(-1)));
  assert.ok(scripts.includes('app.js'), '默认 UI 必须加载原六页交互入口 app.js');
  assert.ok(scripts.includes('canonical-original-ui.js'), '库存数据应由默认原六页 renderer/bridge 呈现');
  assert.ok(scripts.includes('scene.js'), '默认原六页必须保留原 2.5D scene.js');
  assert.ok(!scripts.includes('prototype-canonical.js'), '默认产品路径不得加载 gated prototype-canonical.js');
  assert.equal(await page.locator('#canonical-app').count(), 0, '默认产品路径不得显示内部 canonical 界面');
  return { app, page };
}

function databaseState(manager) {
  const db = manager.db;
  return {
    revision: manager.revision,
    balanceRows: db.prepare('SELECT COUNT(*) AS count FROM inventory_balance').get().count,
    balanceUnits: db.prepare('SELECT COALESCE(SUM(quantity_units),0) AS total FROM inventory_balance').get().total,
    postingRows: db.prepare('SELECT COUNT(*) AS count FROM inventory_balance_event').get().count,
    businessRows: db.prepare('SELECT COUNT(*) AS count FROM business_event').get().count
  };
}

async function stockRowIds(page) {
  return page.locator('#stock-grid tbody tr[data-stock-row]').evaluateAll(rows =>
    rows.map(row => row.getAttribute('data-stock-row')));
}

test('默认 Electron 原六页库存：SQLite 数据、原布局、筛选分页与待接操作禁用',
  { timeout: 150000 }, async () => {
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shishu-original-inventory-e2e-'));
    const { databasePath, manager } = seedSyntheticInventory(userDataDir);
    let app;
    const pageErrors = [];
    try {
      const launched = await launchDefaultProductUi(userDataDir, databasePath);
      app = launched.app;
      const { page } = launched;
      page.on('pageerror', error => pageErrors.push(error.message));

      const inventoryNav = page.locator('header.bar nav.nav button[data-action="inventory"]');
      assert.equal(await inventoryNav.count(), 1, '原六页导航必须提供实际库存入口');
      await inventoryNav.click();
      await page.locator('#inventory #stock-grid').waitFor({ state: 'visible' });
      await page.waitForFunction(() => document.querySelectorAll('#stock-grid tbody tr[data-stock-row]').length === 20);

      const originalLayout = await page.evaluate(() => {
        const ids = ['inventory-title', 'stock-grid', 'stock-location', 'stock-page-size'];
        return {
          ids: Object.fromEntries(ids.map(id => [id, Boolean(document.getElementById(id))])),
          header: document.querySelector('#inventory .stock-screen-head h1')?.textContent?.trim(),
          hasDashboard: Boolean(document.querySelector('#inventory .inventory-dashboard')),
          hasSearch: Boolean(document.querySelector('#inventory form#inventory-search')),
          hasCategoryFilters: Boolean(document.querySelector('#inventory .cat-row[aria-label="一级分类筛选"]') && document.querySelector('#inventory .cat-row[aria-label="二级分类筛选"]')),
          hasTools: Boolean(document.querySelector('#inventory details.stock-tools')),
          hasAdjustmentForm: Boolean(document.querySelector('#inventory form#inventory-adjust-form')),
          headers: [...document.querySelectorAll('#stock-grid thead th')].slice(0, 8).map(cell => cell.textContent.trim()),
          tableDisplay: getComputedStyle(document.querySelector('#stock-grid')).display,
          regionLabel: document.querySelector('#inventory .stock-table[role="region"]')?.getAttribute('aria-label')
        };
      });
      assert.deepEqual(originalLayout.ids, {
        'inventory-title': true, 'stock-grid': true, 'stock-location': true, 'stock-page-size': true
      });
      assert.equal(originalLayout.header, '实际库存', '库存页应保留原有页面标题');
      assert.equal(originalLayout.hasDashboard, true, '库存页应保留原 dashboard 双栏布局容器');
      assert.equal(originalLayout.hasSearch, true, '原搜索控件应保留');
      assert.equal(originalLayout.hasCategoryFilters, true, '原品类筛选区应保留');
      assert.equal(originalLayout.hasTools, true, '原更多/设置面板应保留');
      assert.equal(originalLayout.hasAdjustmentForm, true, '已接的长期实际库存调整表单应保留');
      assert.deepEqual(originalLayout.headers, ['序号', '条码', '款号', '品名', '品类', '货位', '账面数量', '当前实际']);
      assert.equal(originalLayout.tableDisplay, 'table', '原库存表应按表格布局呈现');
      assert.equal(originalLayout.regionLabel, '实际库存列表', '库存表应保留原可访问区域名称');

      const pageSize = page.locator('#stock-page-size');
      assert.equal(await pageSize.inputValue(), '20', '默认库存列表应按原布局每页显示 20 条');
      const pagerStatus = page.locator('#inventory .stock-pager [role="status"]');
      assert.match(await pagerStatus.innerText(), /共\s*42\s*款/,
        'SQLite 合成数据应由库存 readModel 呈现为 42 款商品');
      assert.match(await pagerStatus.innerText(), /显示第\s*1–20\s*款/,
        '默认分页状态应说明当前展示范围');

      const pagedIds = new Set();
      const pageLengths = [];
      for (let pageNumber = 1; pageNumber <= 3; pageNumber += 1) {
        const ids = await stockRowIds(page);
        pageLengths.push(ids.length);
        for (const productId of ids) {
          assert.ok(!pagedIds.has(productId), `分页不应重复商品 ${productId}`);
          pagedIds.add(productId);
        }
        if (pageNumber < 3) {
          await page.locator('#inventory .stock-pagination')
            .getByRole('button', { name: String(pageNumber + 1), exact: true }).click();
          await page.waitForFunction(expectedPage =>
            document.querySelector(`#inventory [data-action="stock-page"][aria-current="page"]`)?.dataset.id === String(expectedPage),
          pageNumber + 1);
        }
      }
      assert.deepEqual(pageLengths, [20, 20, 2], '42 款商品应按 20/20/2 分页');
      assert.equal(pagedIds.size, productCount, '三页应无遗漏地呈现全部 42 款 SQLite 商品');

      await page.locator('#stock-page-size').selectOption('50');
      await page.locator('#inventory [data-action="stock-category-filter"][data-id=""]')
        .click();
      const categoryB = page.locator('#inventory [data-action="stock-category-filter"][data-id="CAT-B"]');
      await categoryB.click();
      let filteredIds = await stockRowIds(page);
      assert.equal(filteredIds.length, 21, '按 CAT-B 筛选应只呈现该分类的 21 款商品');
      assert.ok(filteredIds.every(productId => Number(productId.slice(2)) > 21),
        '品类筛选结果必须全部来自 CAT-B');

      await page.locator('#inventory [data-action="stock-category-filter"][data-id=""]')
        .click();
      await page.locator('#stock-location').selectOption('LOC-A');
      filteredIds = await stockRowIds(page);
      assert.equal(filteredIds.length, 21, '按 LOC-A 筛选应只呈现该货位的 21 款商品');
      assert.ok(filteredIds.every(productId => Number(productId.slice(2)) % 2 === 1),
        '货位筛选结果必须与 SQLite 中 LOC-A 分配一致');

      await page.locator('#inventory [data-action="stock-category-filter"][data-id="CAT-B"]')
        .click();
      filteredIds = await stockRowIds(page);
      assert.equal(filteredIds.length, 10, '品类与货位组合筛选应返回 CAT-B ∩ LOC-A 的 10 款商品');
      assert.ok(filteredIds.every(productId => Number(productId.slice(2)) > 21
        && Number(productId.slice(2)) % 2 === 1));

      const displayedProduct = await page.locator('#stock-grid tbody tr[data-stock-row="P-23"] td').allTextContents();
      assert.equal(displayedProduct[1].trim(), 'BAR-23', '条码列应读取 SQLite barcode_alias');
      assert.equal(displayedProduct[2].trim(), 'SKU-23', '款号列应读取 SQLite product.sku_code');
      assert.ok(displayedProduct[3].trim().startsWith('合成商品 23'),
        '品名列应读取 SQLite product.product_name，后续可含原移动端辅助信息');
      assert.equal(displayedProduct[4].trim(), '合成分类 B', '品类列应映射 category 表');
      assert.match(displayedProduct[5], /合成货位 A：23 件/, '货位列应映射真实 product_location_balance');
      assert.equal(displayedProduct[7].trim(), '23', '当前实际列应等于 SQLite inventory_balance 中的 23');
      assert.equal(manager.db.prepare('SELECT quantity_units FROM inventory_balance WHERE product_id=?')
        .get('P-23').quantity_units, 23, 'UI 数值所对应的 SQLite 实际库存应为 23');

      await page.locator('#stock-location').selectOption('__all__');
      await page.locator('#inventory [data-action="stock-category-filter"][data-id=""]')
        .click();
      await page.locator('#inventory details.stock-tools summary').click();

      const rowEditButtons = page.locator('#inventory #stock-grid button.stock-text-action');
      assert.ok(await rowEditButtons.count() > 0, '库存商品资料编辑入口应可见');
      assert.equal(await rowEditButtons.evaluateAll(buttons => buttons.every(button => button.disabled)), true,
        '库存页商品资料编辑未接 IPC，必须 disabled');
      const fileInputs = page.locator('#inventory .stock-tools-panel input[type="file"]');
      assert.equal(await fileInputs.count(), 2, '库存页保留导入与恢复两个文件入口');
      assert.equal(await fileInputs.evaluateAll(inputs => inputs.every(input => input.disabled)), true,
        '库存页导入与恢复入口未接 IPC，必须不可触发');

      const disabledToolButtons = await page.locator('#inventory .stock-tools-panel button').evaluateAll(buttons =>
        buttons.filter(button => !button.textContent.includes('按货位导出')
          && /导出 Excel|备份|管理货位|新增品类|工作台导出|恢复/.test(button.textContent || ''))
          .map(button => ({ text: button.textContent.trim(), disabled: button.disabled })));
      assert.ok(disabledToolButtons.length >= 7,
        `待接的库存/工作台导出、备份恢复、货位和品类操作应在原界面可见：${JSON.stringify(disabledToolButtons)}`);
      assert.equal(disabledToolButtons.every(button => button.disabled), true,
        `所有待接工具按钮都必须 disabled：${JSON.stringify(disabledToolButtons)}`);
      assert.equal(await page.locator('#inventory button[data-export]').isDisabled(), true,
        '原工作台通用导出入口必须 disabled');
      assert.equal(await page.locator('#inventory button[data-action="backup"]').isDisabled(), true,
        '原工作台备份入口必须 disabled');
      assert.equal(await page.locator('#inventory button[data-action="restore"]').isDisabled(), true,
        '原工作台恢复入口必须 disabled');
      assert.equal(await page.locator('#stock-sort option[value="large"]').isDisabled(), true,
        '差异最大优先尚无 readModel 排序字段，必须 disabled');
      assert.equal(await page.locator('#stock-sort option[value="small"]').isDisabled(), true,
        '差异最小优先尚无 readModel 排序字段，必须 disabled');
      assert.equal(await page.locator('#inventory form#inventory-export-form button[type="submit"]').isEnabled(), true,
        '按货位导出入口已接线，应与通用导出区分');
      assert.equal(await page.locator('#inventory form#inventory-adjust-form button[type="submit"]').isEnabled(), true,
        '长期 actual 调整入口已接线，应与待接商品资料编辑区分');

      const beforeDisabledAttempts = databaseState(manager);
      await page.evaluate(() => {
        const disabled = [...document.querySelectorAll(
          '#inventory .stock-row-actions button:disabled, #inventory .stock-tools-panel button:disabled'
        )];
        for (const control of disabled) control.click();
        for (const input of document.querySelectorAll('#inventory .stock-tools-panel input[type="file"]:disabled')) {
          input.dispatchEvent(new Event('change', { bubbles: true }));
        }
      });
      await page.waitForTimeout(100);
      assert.deepEqual(databaseState(manager), beforeDisabledAttempts,
        '尝试触发 disabled 控件不得改变 revision、actual、posting 或业务事件');
      assert.deepEqual(pageErrors, [], `禁用操作后默认 UI 不应出现脚本错误：${pageErrors.join('\n')}`);
      const visibleAlerts = await page.locator('#inventory [role="alert"]').allTextContents();
      assert.equal(visibleAlerts.filter(text => text.trim()).length, 0,
        `禁用控件不得产生误导性 UI 错误：${visibleAlerts.join(' / ')}`);
    } finally {
      if (app) await app.close();
      manager.close();
      fs.rmSync(userDataDir, { recursive: true, force: true });
    }
  });

'use strict';

// 第05页 差异对账：默认原六页入口（非 canonical=1）真实 Electron E2E。
// 使用独立临时 userDataDir 与独立临时 SQLite 文件，不触碰主工程用户数据。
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
const COLUMNS = [
  '序号', '条码', '款号', '品名', '品类', '账面数量', '实盘数量', '差异', '零售价',
  '差异金额', '进货价', '差异成本', '状态', '处理提示', '异常标注', '备注', '核对'
];
const TOP_SUMMARY_HEADERS = ['账面总件数', '实盘总件数', '差异总件数', '差异金额（零售）', '差异成本（进货）'];
const SUMMARY_HEADERS = ['品类', 'SKU数', '账面件数', '实盘件数', '差异件数', '差异金额（零售）', '差异成本（进货）'];

async function jdBuffer() {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('京东账面');
  ws.addRow(['条码/简码', '商品名称', '库存', '门店零售价(元)', '平均进货价', '货号', '商品类型', '店内末级品类']);
  const rows = [
    ['A001', '羽毛球拍甲', '4', '100.00', '60.00', 'SKU-A', '标品', '雷霆AXFORCE'],
    ['B002', '羽毛球拍乙', '5', '200.00', '120.00', 'SKU-B', '标品', '战戟HALBERTEC'],
    ['C003', '羽毛球服丙', '3', '80.00', '40.00', 'SKU-C', '标品', '男装'],
    ['D004', '羽毛球鞋丁', '6', '300.00', '180.00', 'SKU-D', '标品', '鞋类'],
    ['E005', '手胶缺零售戊', '2', '', '10.00', 'SKU-E', '标品', '配件'],
    ['G007', '护管服务己', '2', '50.00', '5.00', 'SKU-G', '非标品', '配件']
  ];
  for (const row of rows) ws.addRow(row);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

function seedRound(databasePath, dir) {
  const manager = new DatabaseManager(databasePath);
  const permissionService = createPermissionService({ databaseManager: manager });
  const domain = createDomainServices({ databaseManager: manager, permissionService });
  const bus = new CommandBus({
    databaseManager: manager, domain,
    systemHandlers: { editPermission: payload => permissionService.editPermission(payload) }
  });
  let seq = 0;
  const write = async (cmd, fields) => {
    const res = await bus.dispatch(cmd, { ...fields, requestId: `seed-${crypto.randomUUID()}`, expectedRevision: manager.revision });
    if (!res.ok) throw new Error(`${cmd} 失败: ${JSON.stringify(res.error)}`);
    return res;
  };
  return (async () => {
    const preview = await bus.dispatch('previewLedger', { fileName: 'reconcile05-e2e.xlsx', fileData: await jdBuffer() });
    if (!preview.ok) throw new Error(`预览失败: ${JSON.stringify(preview.error)}`);
    const committed = await write('commitLedger', { previewToken: preview.data.previewToken, roundName: '05隔离E2E盘点' });
    const roundId = committed.data.roundId;
    const scanModel = await bus.dispatch('readModel', { view: 'reconcile' });
    const scopeId = scanModel.data.availableScopes[0].scopeId;
    const scanTimes = async (barcode, n) => {
      for (let i = 0; i < n; i += 1) await write('scan', { roundId, scopeId, locationId: null, barcodeRaw: barcode });
    };
    await scanTimes('A001', 4);   // 相符
    await scanTimes('C003', 5);   // 盘盈 +2
    await scanTimes('D004', 4);   // 盘亏 -2
    await scanTimes('E005', 3);   // 盘盈 缺零售
    await scanTimes('S999', 1);   // 未关联陌生扫码
    manager.close();
    return { roundId };
  })();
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
    && Boolean(document.querySelector('header.bar nav.nav button[data-action="reconciliation"]')));
  return { app, page, errors };
}

async function readReconcile(page, roundId) {
  const res = await page.evaluate(id => window.shishu.readModel({ view: 'reconcile', ...(id ? { roundId: id } : {}) }), roundId || null);
  assert.equal(res?.ok, true, `readModel reconcile 失败：${JSON.stringify(res?.error)}`);
  return res.data;
}

async function waitModel(page, predicate, label, timeout = 15000) {
  const start = Date.now();
  let last = null;
  while (Date.now() - start < timeout) {
    last = await readReconcile(page);
    if (predicate(last)) return last;
    await new Promise(r => setTimeout(r, 120));
  }
  throw new Error(`等待 05 模型超时：${label}`);
}

async function openReconcileFrame(page) {
  await page.locator('header.bar nav.nav button[data-action="reconciliation"]').click();
  await page.waitForFunction(() => {
    const frame = document.querySelector('#reconcile-frame');
    return Boolean(frame && frame.src && frame.contentDocument && frame.contentDocument.querySelector('#head th'));
  }, null, { timeout: 20000 });
  const frame = page.frameLocator('#reconcile-frame');
  await frame.locator('#body tr[data-pid]').first().waitFor({ state: 'visible', timeout: 20000 });
  return frame;
}

test('默认原六页 05 差异对账：17 列、筛选、明细汇总、漏扫/陌生/标注备注、权限修正、门控、重启与归档冻结',
  { timeout: 240000 }, async () => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shishu-reconcile05-e2e-'));
  const databasePath = path.join(userDataDir, 'shishu-inventory.sqlite');
  const evidenceDir = process.env.RECONCILE_EVIDENCE_DIR || path.join(userDataDir, 'evidence');
  fs.mkdirSync(evidenceDir, { recursive: true });
  const { roundId } = await seedRound(databasePath, userDataDir);
  assert.ok(fs.existsSync(databasePath));

  let current = null;
  const unexpectedDialogs = [];
  try {
    current = await launchApp(userDataDir);
    let { app, page, errors } = current;
    page.on('dialog', dialog => {
      unexpectedDialogs.push(dialog.message());
      void dialog.dismiss().catch(() => {});
    });
    const url = new URL(page.url());
    assert.notEqual(url.searchParams.get('canonical'), '1', '必须运行默认原六页产品入口');

    let model = await readReconcile(page);
    const pidBySku = sku => model.products.find(r => r.skuCode === sku)?.productId;
    const pA = pidBySku('SKU-A'), pB = pidBySku('SKU-B'), pC = pidBySku('SKU-C');
    const pD = pidBySku('SKU-D'), pG = pidBySku('SKU-G');

    let frame = await openReconcileFrame(page);

    // 1. 17 列精确表头、每行 17 格、无导出按钮、桌面不默认横向滚动、表头不裁字
    await page.waitForFunction(expected => {
      const doc = document.querySelector('#reconcile-frame')?.contentDocument;
      const ths = doc ? [...doc.querySelectorAll('#head th')].map(th => th.textContent.trim()) : [];
      return ths.length === 17 && ths.every((v, i) => v === expected[i]) && doc.querySelectorAll('#body tr[data-pid]').length >= 7;
    }, COLUMNS, { timeout: 15000 });
    const tableMetrics = await page.evaluate(() => {
      const doc = document.querySelector('#reconcile-frame').contentDocument;
      const wrap = doc.querySelector('.wrap');
      const wrapRect = wrap.getBoundingClientRect();
      const table = wrap.querySelector('table');
      const rows = [...doc.querySelectorAll('#body tr[data-pid]')];
      const ths = [...doc.querySelectorAll('#head th')];
      const cols = [...doc.querySelectorAll('#cols col')];
      const thOverflow = ths.filter(th => th.scrollWidth > th.clientWidth + 2).map(th => th.textContent);
      const thVisible = ths.map((th, i) => {
        const r = th.getBoundingClientRect();
        const cs = doc.defaultView.getComputedStyle(th);
        return { i, display: cs.display, visibility: cs.visibility, width: r.width, left: r.left, right: r.right,
          fullyInWrap: r.width > 0 && r.left >= wrapRect.left - 1 && r.right <= wrapRect.right + 2 };
      });
      const colHidden = cols.filter(c => doc.defaultView.getComputedStyle(c).display === 'none').map((_, i) => i);
      const tdHidden = [];
      for (const tr of rows) {
        for (const [j, td] of [...tr.querySelectorAll('td')].entries()) {
          const r = td.getBoundingClientRect();
          const cs = doc.defaultView.getComputedStyle(td);
          if (cs.display === 'none' || r.width <= 0 || r.left < wrapRect.left - 1 || r.right > wrapRect.right + 2) tdHidden.push({ row: tr.dataset.pid, col: j + 1, display: cs.display, width: r.width });
        }
      }
      return {
        ths: ths.map(th => th.textContent.trim()),
        tdCounts: rows.map(tr => tr.querySelectorAll('td').length),
        thVisible, colHidden, tdHidden,
        wrapWidth: wrapRect.width,
        tableScroll: table.scrollWidth, wrapClient: wrap.clientWidth, wrapScroll: wrap.scrollWidth,
        docScroll: doc.documentElement.scrollWidth, innerWidth: doc.defaultView.innerWidth,
        thOverflow,
        exportVisible: [...doc.querySelectorAll('[data-export], #export-workbook')].some(el => !el.hidden && el.offsetParent !== null),
        upstreamText: doc.querySelector('#r05-upstream')?.textContent || ''
      };
    });
    assert.deepEqual(tableMetrics.ths, COLUMNS);
    assert.ok(tableMetrics.tdCounts.length >= 7 && tableMetrics.tdCounts.every(n => n === 17));
    assert.deepEqual(tableMetrics.colHidden, [], '17 个 colgroup 列均不得被 display:none 隐藏');
    assert.deepEqual(tableMetrics.tdHidden, [], '所有数据行的 17 个 td 均须可见且完整落在表格可视宽度内');
    assert.ok(tableMetrics.thVisible.every((t, i) => t.display !== 'none' && t.visibility !== 'hidden' && t.width > 0 && t.fullyInWrap
      && (i === 0 || t.left > tableMetrics.thVisible[i - 1].right - 1)),
      `17 个 th 必须从左到右依次可见且全部落在可视区（不许只在 DOM 存在）：${JSON.stringify(tableMetrics.thVisible)}`);
    assert.equal(tableMetrics.exportVisible, false, '05 不提供 Excel 导出入口');
    assert.ok(tableMetrics.tableScroll <= tableMetrics.wrapClient + 2 && tableMetrics.wrapScroll <= tableMetrics.wrapClient + 2,
      `桌面表格不应默认横向滚动：${JSON.stringify(tableMetrics)}`);
    assert.ok(tableMetrics.docScroll <= tableMetrics.innerWidth + 2, 'iframe 文档不应横向溢出');
    assert.deepEqual(tableMetrics.thOverflow, [], '17 列表头文字不应被裁切溢出');
    assert.match(tableMetrics.upstreamText, /03 扫码流水已接通|一致|未接入|未接通/, '上游连接状态必须明示');

    // 未解锁权限提示、扫码中阶段显隐
    assert.match(await frame.locator('#reconcile-permission-btn').innerText(), /仅查看/);
    await expectText(frame.locator('#r05-stage-toggle'), '扫完了');
    assert.equal(await frame.locator('footer button.end').isVisible(), false, '扫码中不显示结束盘点按钮');

    await page.screenshot({ path: path.join(evidenceDir, '05-01-detail-initial.png'), fullPage: true });

    // 2. 两级分类两排、状态筛选、只看异常、搜索
    await frame.locator('#r05-cat-l1 button', { hasText: '球拍' }).click();
    await frame.locator('#body tr[data-pid]').first().waitFor();
    await page.waitForFunction(() => document.querySelector('#reconcile-frame').contentDocument.querySelectorAll('#body tr[data-pid]').length === 2);
    await frame.locator('#r05-cat-l2 button', { hasText: '雷霆AXFORCE' }).click();
    await page.waitForFunction(() => document.querySelector('#reconcile-frame').contentDocument.querySelectorAll('#body tr[data-pid]').length === 1);
    await frame.locator('#r05-cat-l1 button', { hasText: '全部' }).click();
    await page.waitForFunction(() => document.querySelector('#reconcile-frame').contentDocument.querySelectorAll('#body tr[data-pid]').length >= 7);

    await frame.locator('.tab-row button[data-status="漏扫"]').click();
    await page.waitForFunction(pid => {
      const rows = [...document.querySelector('#reconcile-frame').contentDocument.querySelectorAll('#body tr[data-pid]')];
      return rows.length === 1 && rows[0].dataset.pid === pid;
    }, pB);
    await frame.locator('.tab-row button[data-status="all"]').click();

    await frame.locator('[data-scope-view="abnormal"]').click();
    assert.equal(await frame.locator(`tr[data-pid="${pA}"]`).count(), 0, '只看异常隐藏无标注相符行');
    await frame.locator('[data-scope-view="all"]').click();
    assert.equal(await frame.locator(`tr[data-pid="${pA}"]`).count(), 1);

    await frame.locator('#recon-search').fill('羽毛球服丙');
    await page.waitForFunction(pid => {
      const rows = [...document.querySelector('#reconcile-frame').contentDocument.querySelectorAll('#body tr[data-pid]')];
      return rows.length === 1 && rows[0].dataset.pid === pid;
    }, pC);
    await frame.locator('#recon-search').fill('');

    // 3. 明细/汇总切换与五项、七列表头
    await frame.locator('[data-tab="summary"]').click();
    await page.waitForFunction(() => {
      const doc = document.querySelector('#reconcile-frame').contentDocument;
      return !doc.querySelector('#r05-summary-panel').hidden && doc.querySelector('#r05-summary-panel thead');
    });
    const sumHeads = await page.evaluate(() => {
      const tables = [...document.querySelector('#reconcile-frame').contentDocument.querySelectorAll('#r05-summary-panel .r05-sum-table')];
      return tables.map(t => [...t.querySelectorAll('thead th')].map(th => th.textContent.trim()));
    });
    assert.deepEqual(sumHeads[0], TOP_SUMMARY_HEADERS);
    assert.deepEqual(sumHeads[sumHeads.length - 1], SUMMARY_HEADERS);
    const sumBottomCheck = await page.evaluate(() => {
      const doc = document.querySelector('#reconcile-frame').contentDocument;
      const win = doc.defaultView;
      const panel = doc.querySelector('#r05-summary-panel');
      panel.scrollTop = panel.scrollHeight;
      const tables = [...panel.querySelectorAll('.r05-sum-table')];
      const catTable = tables[tables.length - 1];
      const totalRow = catTable.querySelector('tr.r05-total-row');
      const pr = panel.getBoundingClientRect();
      const tr = totalRow.getBoundingClientRect();
      const headVisible = getComputedStyle(panel.querySelector('h2')).display !== 'none' && win.getComputedStyle(panel.querySelector('h2')).color !== 'rgba(0, 0, 0, 0)';
      return {
        h2Text: panel.querySelector('h2').textContent.trim(), headVisible,
        panelHeight: pr.height,
        totalInPanel: tr.height > 0 && tr.top >= pr.top - 1 && tr.bottom <= pr.bottom + 2,
        catThVisible: [...catTable.querySelectorAll('thead th')].every(th => win.getComputedStyle(th).display !== 'none' && th.getBoundingClientRect().width > 0)
      };
    });
    assert.equal(sumBottomCheck.headVisible, true, '汇总标题须可见');
    assert.ok(sumBottomCheck.panelHeight >= 200, `汇总面板可视高度过小：${sumBottomCheck.panelHeight}`);
    assert.equal(sumBottomCheck.catThVisible, true, '七列品类汇总表头均须可见');
    assert.equal(sumBottomCheck.totalInPanel, true, `滚动到底部后七列表合计行须在面板可视区内：${JSON.stringify(sumBottomCheck)}`);
    await page.screenshot({ path: path.join(evidenceDir, '05-02b-summary-bottom.png'), fullPage: true });
    await page.evaluate(() => { document.querySelector('#reconcile-frame').contentDocument.querySelector('#r05-summary-panel').scrollTop = 0; });
    await page.screenshot({ path: path.join(evidenceDir, '05-02-summary.png'), fullPage: true });
    await frame.locator('[data-tab="detail"]').click();

    // 4. 未关联陌生行补录关联（保留陌生属性）
    await frame.locator(`tr[data-pid="unmatched-stranger:S999"] button[data-act="register-stranger"]`).click();
    await frame.locator('#r05-stranger-form input[name="productName"]').fill('陌生补录球拍');
    await frame.locator('#r05-stranger-form input[name="skuCode"]').fill('SKU-S');
    await frame.locator('#r05-stranger-form button[type="submit"]').click();
    model = await waitModel(page, m => m.products.some(r => r.skuCode === 'SKU-S' && r.status === '陌生' && r.physicalQtyUnits === 1), '陌生补录关联完成');
    const pS = model.products.find(r => r.skuCode === 'SKU-S').productId;
    assert.equal(model.products.find(r => r.productId === pS).hasLedger, false);
    await frame.locator(`tr[data-pid="${pS}"]`).waitFor();

    // 5. 漏扫确认框：未勾选按钮禁用，勾选后确认记 0 并核对
    await frame.locator(`tr[data-pid="${pB}"] button[data-act="review-one"]`).click();
    await frame.locator('#ask[open]').waitFor();
    assert.equal(await frame.locator(`[data-missing-zero="${pB}"]`).isDisabled(), true, '未勾选无货确认前禁止提交记 0');
    await page.screenshot({ path: path.join(evidenceDir, '05-03-missing-dialog.png'), fullPage: true });
    await frame.locator('#r05-missing-zero-check').check();
    assert.equal(await frame.locator(`[data-missing-zero="${pB}"]`).isEnabled(), true);
    await frame.locator(`[data-missing-zero="${pB}"]`).click();
    model = await waitModel(page, m => {
      const b = m.products.find(r => r.productId === pB);
      return b?.physicalQtyUnits === 0 && b.status === '盘亏' && b.isReviewed === true;
    }, '漏扫确认无货记 0 并核对');
    await page.waitForFunction(pid => {
      const tr = document.querySelector('#reconcile-frame').contentDocument.querySelector(`tr[data-pid="${pid}"]`);
      return tr && tr.children[12].textContent.trim() === '盘亏' && tr.children[16].textContent.includes('已核对');
    }, pB);

    // 6. 异常标注与备注保存（不改变核对状态）
    await frame.locator(`select[data-mark-id="${pC}"]`).selectOption('疑似卖出');
    await waitModel(page, m => m.products.find(r => r.productId === pC)?.mark === '疑似卖出', '异常标注保存');
    await frame.locator(`input[data-note-id="${pA}"]`).fill('A 货架核对无误');
    await frame.locator(`input[data-note-id="${pA}"]`).press('Enter');
    await waitModel(page, m => m.products.find(r => r.productId === pA)?.note === 'A 货架核对无误', '备注保存');

    // 7. 阶段直接可逆切换（无确认弹窗）与结束门控拦截弹窗
    await frame.locator('#r05-stage-toggle').click();
    await page.waitForFunction(() => document.querySelector('#reconcile-frame').contentDocument.querySelector('footer button.end')?.offsetParent !== null);
    assert.equal(unexpectedDialogs.length, 0, '扫完了/还没扫完切换不得弹确认框');
    assert.equal((await readReconcile(page)).round.state, 'paused');
    assert.equal(await frame.locator('#r05-stage-toggle').innerText(), '还没扫完');

    // 已扫完仍可授权实盘修正：先把 C 实盘由 5 改为 6 需要解锁
    await frame.locator('footer button.end').click();
    await frame.locator('#ask[open] h2').filter({ hasText: '暂时不能结束盘点' }).waitFor();
    await page.screenshot({ path: path.join(evidenceDir, '05-04-gate-blocked.png'), fullPage: true });
    await frame.locator('#ask button[data-close-modal]').last().click();

    await frame.locator('#r05-stage-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#reconcile-frame').contentDocument.querySelector('#r05-stage-toggle')?.textContent || '').trim() === '扫完了');
    assert.equal((await readReconcile(page)).round.state, 'open');

    // 8. 授权修正：先弹解锁，首次设置密码 1234；把 G 属性确认为“服务”
    await frame.locator(`tr[data-pid="${pG}"] button[data-act="edit-row"]`).click();
    await frame.locator('#r05-unlock-form input[name="password"]').fill('1234');
    await frame.locator('#r05-unlock-form button[type="submit"]').click();
    await frame.locator('#r05-adjust-form').waitFor();
    assert.equal(await frame.locator(`#r05-adjust-form select[name="attribute"] option[value=""]`).isDisabled(), true, '属性未确认不得默认当实物');
    await frame.locator('#r05-adjust-form select[name="attribute"]').selectOption('服务');
    await frame.locator('#r05-adjust-form input[name="reason"]').fill('核实为穿线服务不计实物');
    await frame.locator('#r05-adjust-form button[type="submit"]').click();
    await waitModel(page, m => m.products.find(r => r.productId === pG)?.isServiceExcluded === true, 'G 属性改为服务');
    await page.waitForFunction(pid => {
      const tr = document.querySelector('#reconcile-frame').contentDocument.querySelector(`tr[data-pid="${pid}"]`);
      return tr && tr.children[16].textContent.includes('不计实物');
    }, pG);
    assert.match(await frame.locator('#reconcile-permission-btn').innerText(), /可修改/);

    // 已扫完后授权修正 C 实盘，且扫码事件数不增加
    await frame.locator('#r05-stage-toggle').click();
    await page.waitForFunction(() => (document.querySelector('#reconcile-frame').contentDocument.querySelector('#r05-stage-toggle')?.textContent || '').trim() === '还没扫完');
    await frame.locator(`tr[data-pid="${pC}"] button[data-act="edit-row"]`).click();
    await frame.locator('#r05-adjust-form').waitFor();
    await frame.locator('#r05-adjust-form input[name="physicalQty"]').fill('6');
    await frame.locator('#r05-adjust-form input[name="reason"]').fill('已扫完复核货架实际 6 件');
    await frame.locator('#r05-adjust-form button[type="submit"]').click();
    model = await waitModel(page, m => m.products.find(r => r.productId === pC)?.physicalQtyUnits === 6, '已扫完修正 C 实盘为 6');
    assert.equal(model.round.state, 'paused');
    // C 实盘从 5 改 6 后差异变化，若之前核对过应失效；此前未核对 C，现在点击 C 的核对按钮
    await frame.locator(`tr[data-pid="${pC}"] button[data-act="review-one"]`).click();
    await waitModel(page, m => m.products.find(r => r.productId === pC)?.isReviewed === true, 'C 核对完成');

    // 9. 重启软件：权限复位为锁定，但实盘确认、核对、备注、属性保留
    await app.close();
    current = await launchApp(userDataDir);
    app = current.app; page = current.page; errors.push(...current.errors);
    page.on('dialog', dialog => { unexpectedDialogs.push(dialog.message()); void dialog.dismiss().catch(() => {}); });
    frame = await openReconcileFrame(page);
    await page.waitForFunction(() => (document.querySelector('#reconcile-frame').contentDocument.querySelector('#reconcile-permission-btn')?.textContent || '').includes('仅查看'));
    model = await readReconcile(page);
    assert.equal(model.permission.unlocked, false);
    assert.equal(model.products.find(r => r.productId === pB).physicalQtyUnits, 0);
    assert.equal(model.products.find(r => r.productId === pB).isReviewed, true);
    assert.equal(model.products.find(r => r.productId === pA).note, 'A 货架核对无误');
    assert.equal(model.products.find(r => r.productId === pG).isServiceExcluded, true);

    // 10. 批量核对非漏扫异常 -> 门控通过 -> 结束盘点 -> 冻结只读
    await frame.locator('#r05-batch-review').click();
    await frame.locator('#ask[open]').waitFor();
    if (await frame.locator('#r05-do-batch-normal').count()) {
      await frame.locator('#r05-do-batch-normal').click();
    } else {
      await frame.locator('#ask button[data-close-modal]').last().click();
    }
    model = await waitModel(page, m => m.gateStatus?.canFinish === true, `门控通过（剩余原因见模型）`, 20000).catch(async err => {
      const m = await readReconcile(page);
      throw new Error(`${err.message}: ${JSON.stringify(m.gateStatus)}`);
    });
    assert.equal(model.gateStatus.canFinish, true);
    await frame.locator('footer button.end').click();
    await frame.locator('#r05-confirm-finish').waitFor();
    await frame.locator('#r05-confirm-finish').click();

    await page.waitForFunction(() => {
      const doc = document.querySelector('#reconcile-frame').contentDocument;
      return doc && (doc.querySelector('#r05-stage-label')?.textContent || '').includes('已结束');
    }, null, { timeout: 20000 });
    const frozen = await readReconcile(page, roundId);
    assert.equal(frozen.round.state, 'completed');
    assert.equal(frozen.gateStatus.isReadOnly, true);
    assert.equal(frozen.products.find(r => r.productId === pA).note, 'A 货架核对无误');
    assert.equal(await frame.locator('footer button.end').isVisible(), false, '已结束后不再显示结束盘点按钮');
    assert.equal(await frame.locator('input[data-note-id]:not([disabled])').count(), 0, '已结束后备注只读');
    assert.equal(await frame.locator('button[data-act="review-one"]').count(), 0, '已结束后无核对写按钮');
    await page.screenshot({ path: path.join(evidenceDir, '05-05-completed-frozen.png'), fullPage: true });

    assert.equal(unexpectedDialogs.length, 0, `不应出现非预期原生弹窗：${unexpectedDialogs.join(' | ')}`);
    assert.deepEqual(errors, [], `Electron 运行期间不得有 console.error 或 pageerror：${errors.join('\n')}`);

    fs.writeFileSync(path.join(evidenceDir, 'e2e-result.json'), JSON.stringify({
      ok: true, roundId, checkedColumns: tableMetrics.ths, columnWidths: tableMetrics.thVisible.map(t => Math.round(t.width)), topSummaryHeaders: TOP_SUMMARY_HEADERS, summaryHeaders: SUMMARY_HEADERS,
      noHorizontalScroll: tableMetrics.tableScroll <= tableMetrics.wrapClient + 2,
      consoleErrors: errors, unexpectedDialogs, completedState: frozen.round.state
    }, null, 2), 'utf8');
  } finally {
    if (current?.app) await current.app.close().catch(() => {});
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

async function expectText(locator, text) {
  const value = (await locator.innerText()).trim();
  assert.equal(value, text);
}

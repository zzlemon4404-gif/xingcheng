'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ExcelJS = require('exceljs');
const { DatabaseManager } = require('../../src/main/database.js');
const { CommandBus } = require('../../src/main/command-bus.js');
const mainDomain = require('../../src/domain/index.js');
const fallbackDomain = require('../../src/main/domain-adapter.js');

const now = '2026-12-23T00:00:00.000Z';
const expectedLedger = { quantityMilli: 7125, retail: '19.99', cost: '8.50' };

async function unknownSkuWorkbook() {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('京东账面');
  sheet.addRow(['条码', '货号', '商品名称', '库存数量', '零售价', '成本价', '商品类型']);
  sheet.addRow(['6940000000012', 'SKU-NEW-001', '合成未知新 SKU', '7.125', '19.99', '8.50', 'physical']);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

function fixture(t, implementation) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), `shishu-new-sku-${implementation}-`));
  const databaseManager = new DatabaseManager(path.join(directory, 'inventory.sqlite'));
  const db = databaseManager.db;
  let id = 0;
  const notifications = [];
  const domain = implementation === 'main'
    ? mainDomain.createDomainServices({ databaseManager, userDataPath: directory })
    : fallbackDomain.createDomainServices({ databaseManager, userDataPath: directory });
  const bus = new CommandBus({
    databaseManager,
    domain,
    createId: () => `${implementation}-${++id}`,
    now: () => now,
    onDataChanged: event => notifications.push(event)
  });
  t.after(() => {
    databaseManager.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  return { directory, databaseManager, db, bus, notifications };
}

async function createPreview(bus) {
  const fileData = await unknownSkuWorkbook();
  const preview = await bus.dispatch('previewLedger', { fileName: 'unknown-new-sku.xlsx', fileData });
  assert.equal(preview.ok, true, `未知 SKU 预览应成功：${JSON.stringify(preview.error)}`);
  assert.equal(preview.data.totalRows, 1);
  assert.equal(preview.data.acceptedRows, 0);
  assert.equal(preview.data.pendingRows, 1);
  assert.equal(preview.data.unknownProducts, 1);
  return preview;
}

function counts(db) {
  const tables = ['ledger_import_batch', 'ledger_snapshot', 'inventory_round', 'inventory_round_state',
    'product', 'barcode_alias', 'ledger_import_row', 'ledger_snapshot_item', 'inventory_balance',
    'inventory_balance_event', 'command_receipts', 'audit_log'];
  return Object.fromEntries(tables.map(table => [table,
    db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get().count]));
}

function zeroCounts(db) {
  return Object.fromEntries(Object.keys(counts(db)).map(table => [table, 0]));
}

function receiptRows(db) {
  return db.prepare(`SELECT request_id,command,resulting_revision,created_at,response_json
    FROM command_receipts ORDER BY request_id`).all().map(row => ({
    ...row,
    response: JSON.parse(row.response_json)
  }));
}

function auditRows(db) {
  return db.prepare(`SELECT request_id,command,created_at FROM audit_log ORDER BY request_id`).all();
}

for (const implementation of ['main', 'fallback']) {
  test(`${implementation} ledger writer：unknown physical SKU 全回滚后用同 previewToken/requestId 安全重试`, async t => {
    const { databaseManager, db, bus } = fixture(t, implementation);
    const preview = await createPreview(bus);
    const requestId = `req-${implementation}-unknown-sku-retry`;
    const commitPayload = {
      requestId,
      expectedRevision: databaseManager.revision,
      previewToken: preview.data.previewToken,
      roundName: '合成未知 SKU QA'
    };
    db.exec(`CREATE TRIGGER qa_inject_failure BEFORE INSERT ON ledger_snapshot_item
      BEGIN SELECT RAISE(ABORT, 'qa injected ledger snapshot failure'); END;`);
    const beforeRevision = databaseManager.revision;
    const failed = await bus.dispatch('commitLedger', commitPayload);
    assert.equal(failed.ok, false, '快照行故障注入必须使提交失败');
    assert.equal(databaseManager.revision, beforeRevision, '失败事务 revision 不得前进');
    assert.deepEqual(counts(db), {
      ledger_import_batch: 0, ledger_snapshot: 0, inventory_round: 0, inventory_round_state: 0,
      product: 0, barcode_alias: 0, ledger_import_row: 0, ledger_snapshot_item: 0,
      inventory_balance: 0, inventory_balance_event: 0, command_receipts: 0, audit_log: 0
    }, '失败事务必须整笔 rollback，不得留下 parent、FK row、receipt 或 audit');
    assert.deepEqual(db.pragma('foreign_key_check'), [], 'rollback 后 FK 检查必须干净');

    db.exec('DROP TRIGGER qa_inject_failure;');
    const committed = await bus.dispatch('commitLedger', commitPayload);
    assert.equal(committed.ok, true, `相同 previewToken/requestId 应可安全重试：${JSON.stringify(committed.error)}`);
    assert.equal(committed.requestId, requestId);
    assert.equal(committed.data.acceptedRows, 0);
    assert.equal(committed.data.pendingRows, 1);
    assert.equal(databaseManager.revision, beforeRevision + 1, '成功重试只提交一次 revision');

    const roundId = committed.data.roundId;
    const product = db.prepare(`SELECT product_id,product_kind,metadata_json FROM product WHERE sku_code='SKU-NEW-001'`).get();
    assert.ok(product?.product_id, '新商品 parent 必须已创建');
    assert.equal(product.product_kind, 'physical');
    assert.equal(JSON.parse(product.metadata_json).identityStatus, 'unverified');
    assert.equal(db.prepare('SELECT status FROM barcode_alias WHERE barcode=?').get('6940000000012')?.status,
      'pending', '未知条码 alias 必须保持 pending');
    const importRow = db.prepare(`SELECT product_id,row_status,quantity_milli,retail_price_decimal,cost_price_decimal
      FROM ledger_import_row`).get();
    assert.deepEqual(importRow, {
      product_id: product.product_id, row_status: 'pending', quantity_milli: expectedLedger.quantityMilli,
      retail_price_decimal: expectedLedger.retail, cost_price_decimal: expectedLedger.cost
    }, '导入行必须引用先创建的商品 FK，并保留待核状态、数量与价格');
    const snapshotItem = db.prepare(`SELECT source_row_id,quantity_milli,retail_price_decimal,cost_price_decimal
      FROM ledger_snapshot_item`).get();
    assert.equal(snapshotItem.quantity_milli, expectedLedger.quantityMilli);
    assert.equal(snapshotItem.retail_price_decimal, expectedLedger.retail);
    assert.equal(snapshotItem.cost_price_decimal, expectedLedger.cost);
    assert.ok(snapshotItem.source_row_id, '账面快照项应追溯到原导入行');
    const balance = db.prepare('SELECT quantity_units,state,confirmed_at,pending_reason FROM inventory_balance WHERE product_id=?').get(product.product_id);
    assert.equal(balance, undefined, '账簿导入不得写入长期库存余额（import-reference 已按 PRD 停用）');
    assert.deepEqual(db.pragma('foreign_key_check'), [], '成功提交后 FK 检查必须干净');

    const active = await bus.dispatch('readRound', { roundId });
    assert.equal(active.ok, true, `活动轮可无快照：${JSON.stringify(active.error)}`);
    assert.equal(active.data.roundId, roundId);
    assert.equal(active.data.state, 'open');
    assert.equal(Object.hasOwn(active.data, 'archiveSnapshot'), false, '活动轮无 snapshot 时 ReadRound 不应伪造字段');

    db.prepare("UPDATE inventory_round SET status='completed',finished_at=? WHERE round_id=?").run(now, roundId);
    const corrupt = await bus.dispatch('readRound', { roundId });
    assert.equal(corrupt.ok, false, '完成轮缺 versioned snapshot 必须 fail closed');
    assert.equal(corrupt.error.code, 'STORAGE');
  });

  test(`${implementation} commitLedger：同 requestId 并发重复 submit 只提交一次，成功后 token 消费`, async t => {
    const { databaseManager, db, bus, notifications } = fixture(t, implementation);
    const preview = await createPreview(bus);
    const requestId = `req-${implementation}-tail-failure-retry`;
    const commitPayload = {
      requestId,
      expectedRevision: databaseManager.revision,
      previewToken: preview.data.previewToken,
      roundName: '合成尾段回滚 QA'
    };
    const beforeRevision = databaseManager.revision;

    const [first, duplicate] = await Promise.all([
      bus.dispatch('commitLedger', commitPayload),
      bus.dispatch('commitLedger', commitPayload)
    ]);
    assert.equal(first.ok, true, `同 previewToken/requestId 修复后应成功：${JSON.stringify(first.error)}`);
    assert.equal(duplicate.ok, true);
    assert.deepEqual(duplicate, first, '并发重复 requestId 应返回同一持久化回执');
    assert.equal(databaseManager.revision, beforeRevision + 1, '同 requestId 只能推进一次 revision');
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM ledger_import_batch').get().count, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM inventory_round').get().count, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM command_receipts WHERE request_id=?').get(requestId).count, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM audit_log WHERE request_id=?').get(requestId).count, 1);
    assert.equal(notifications.length, 1, '只在一次成功提交后发出 refresh 通知');
    assert.equal(notifications[0].revision, beforeRevision + 1);
    assert.deepEqual(db.pragma('foreign_key_check'), []);

    const consumed = await bus.dispatch('commitLedger', {
      ...commitPayload, requestId: `${requestId}-token-probe`, expectedRevision: databaseManager.revision
    });
    assert.equal(consumed.ok, false);
    assert.equal(consumed.error.code, 'NOT_FOUND', '成功提交后 previewToken 应已消费');
    assert.equal(databaseManager.revision, beforeRevision + 1, 'token 探测不得再提交业务变化');
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM ledger_import_batch').get().count, 1);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM audit_log WHERE request_id=?').get(requestId).count, 1);
    assert.deepEqual(db.pragma('foreign_key_check'), []);
  });
}

for (const implementation of ['main', 'fallback']) {
  for (const tailTable of ['audit_log', 'command_receipts']) {
    test(`${implementation} CommandBus：${tailTable} 尾段失败须回滚并保留 previewToken 供同请求重试`, async t => {
      const { databaseManager, db, bus } = fixture(t, implementation);
      const preview = await createPreview(bus);
      const requestId = `req-${implementation}-${tailTable}-tail-retry`;
      const commitPayload = {
        requestId,
        expectedRevision: databaseManager.revision,
        previewToken: preview.data.previewToken,
        roundName: '合成未知 SKU 尾段故障 QA'
      };
      db.exec(`CREATE TRIGGER qa_tail_failure BEFORE INSERT ON ${tailTable}
        BEGIN SELECT RAISE(ABORT, 'qa injected ${tailTable} failure'); END;`);

      const beforeRevision = databaseManager.revision;
      const failed = await bus.dispatch('commitLedger', commitPayload);
      assert.equal(failed.ok, false, `${tailTable} 故障注入必须使 commitLedger 失败：${JSON.stringify(failed)}`);
      assert.equal(failed.error?.code, 'STORAGE', `${tailTable} 故障应映射为 STORAGE：${JSON.stringify(failed)}`);
      const afterInjectedFailure = {
        revision: databaseManager.revision,
        counts: counts(db),
        receipts: receiptRows(db),
        audits: auditRows(db),
        foreignKeyCheck: db.pragma('foreign_key_check'),
        previewTokenProbe: '尚未进行；下一步用同 token 重试'
      };
      t.diagnostic(`after ${tailTable} failure, before retry=${JSON.stringify(afterInjectedFailure)}`);
      assert.equal(afterInjectedFailure.revision, beforeRevision, '尾段失败事务 revision 不得前进');
      assert.deepEqual(afterInjectedFailure.counts, zeroCounts(db),
        `handler 写入、首笔失败 receipt、audit 均须随尾段事务完整回滚：${JSON.stringify(afterInjectedFailure)}`);
      assert.deepEqual(afterInjectedFailure.receipts, [], '首笔失败事务不得留下 command receipt');
      assert.deepEqual(afterInjectedFailure.audits, [], '首笔失败事务不得留下 audit row');
      assert.deepEqual(afterInjectedFailure.foreignKeyCheck, [], '尾段失败回滚后 FK 检查必须干净');

      db.exec('DROP TRIGGER qa_tail_failure;');
      const retried = await bus.dispatch('commitLedger', commitPayload);
      const afterRetry = {
        response: retried,
        revision: databaseManager.revision,
        counts: counts(db),
        receipts: receiptRows(db),
        audits: auditRows(db),
        foreignKeyCheck: db.pragma('foreign_key_check'),
        previewTokenProbe: retried.ok ? '同一 previewToken 可重试成功' : '同一 previewToken 被报告为不可用'
      };
      t.diagnostic(`after same-request retry=${JSON.stringify(afterRetry)}`);
      assert.equal(retried.ok, true,
        `同 requestId+previewToken 重试应成功；afterInjectedFailure=${JSON.stringify(afterInjectedFailure)}; afterRetry=${JSON.stringify(afterRetry)}`);
      assert.equal(retried.requestId, requestId);
      assert.equal(retried.data.pendingRows, 1);
      assert.equal(afterRetry.revision, beforeRevision + 1, '重试成功后 revision 恰好前进一次');
      assert.equal(afterRetry.receipts.length, 1, '成功重试只应产生一份 command receipt');
      assert.equal(afterRetry.receipts[0].request_id, requestId, '成功 receipt 必须来自同 requestId 重试');
      assert.equal(afterRetry.receipts[0].command, 'commitLedger');
      assert.equal(afterRetry.receipts[0].resulting_revision, beforeRevision + 1);
      assert.equal(afterRetry.receipts[0].response.ok, true, '唯一 receipt 必须是成功重试的回执');
      assert.equal(afterRetry.audits.length, 1, '成功重试只应产生一份 audit row');
      assert.equal(afterRetry.audits[0].request_id, requestId);
      assert.equal(afterRetry.counts.ledger_import_batch, 1, '成功重试只应提交一份账簿导入批次');
      assert.equal(afterRetry.counts.ledger_snapshot, 1, '成功重试只应提交一份冻结账面快照');
      assert.deepEqual(afterRetry.foreignKeyCheck, [], '成功重试后 FK 检查必须干净');
    });
  }
}

for (const implementation of ['main', 'fallback']) {
  test(`${implementation} CommandBus：deferred FK 只在真正 COMMIT 失败时 rollback 并保留 previewToken`, async t => {
    const { databaseManager, db, bus, notifications } = fixture(t, implementation);
    assert.equal(db.pragma('foreign_keys')[0].foreign_keys, 1, 'SQLite foreign_keys 必须启用');
    db.exec(`CREATE TABLE qa_commit_parent (id TEXT PRIMARY KEY);
      CREATE TABLE qa_commit_child (
        parent_id TEXT NOT NULL REFERENCES qa_commit_parent(id) DEFERRABLE INITIALLY DEFERRED
      );
      CREATE TRIGGER qa_deferred_fk_on_receipt AFTER INSERT ON command_receipts
      BEGIN INSERT INTO qa_commit_child(parent_id) VALUES ('missing-parent'); END;`);

    const preview = await createPreview(bus);
    const requestId = `req-${implementation}-deferred-commit-retry`;
    const commitPayload = {
      requestId,
      expectedRevision: databaseManager.revision,
      previewToken: preview.data.previewToken,
      roundName: '合成未知 SKU COMMIT 故障 QA'
    };
    const beforeRevision = databaseManager.revision;
    const failed = await bus.dispatch('commitLedger', commitPayload);
    const afterCommitFailure = {
      response: failed,
      inTransaction: db.inTransaction,
      revision: databaseManager.revision,
      counts: counts(db),
      receipts: receiptRows(db),
      audits: auditRows(db),
      deferredRows: db.prepare('SELECT COUNT(*) AS count FROM qa_commit_child').get().count,
      foreignKeyCheck: db.pragma('foreign_key_check'),
      notifications: notifications.length,
      previewTokenProbe: '尚未进行；下一步用同 token 重试'
    };
    t.diagnostic(`after deferred-FK COMMIT failure, before retry=${JSON.stringify(afterCommitFailure)}`);
    assert.equal(failed.ok, false, `deferred FK 应使真正 COMMIT 失败：${JSON.stringify(failed)}`);
    assert.equal(failed.error?.code, 'STORAGE');
    assert.equal(afterCommitFailure.inTransaction, false, 'COMMIT 失败后事务必须关闭');
    assert.equal(afterCommitFailure.revision, beforeRevision, 'COMMIT 失败 revision 不得前进');
    assert.deepEqual(afterCommitFailure.counts, zeroCounts(db), 'COMMIT 失败必须回滚全部业务表、receipt 与 audit');
    assert.deepEqual(afterCommitFailure.receipts, [], '首笔 COMMIT 失败 receipt 必须回滚');
    assert.deepEqual(afterCommitFailure.audits, [], '首笔 COMMIT 失败 audit 必须回滚');
    assert.equal(afterCommitFailure.deferredRows, 0, 'COMMIT 失败后 deferred FK 子行必须回滚');
    assert.deepEqual(afterCommitFailure.foreignKeyCheck, [], 'COMMIT 失败 rollback 后 FK 检查必须干净');
    assert.equal(afterCommitFailure.notifications, 0, '失败 COMMIT 不得发送提交通知');

    db.exec('DROP TRIGGER qa_deferred_fk_on_receipt;');
    const retried = await bus.dispatch('commitLedger', commitPayload);
    const afterRetry = {
      response: retried,
      revision: databaseManager.revision,
      counts: counts(db),
      receipts: receiptRows(db),
      audits: auditRows(db),
      deferredRows: db.prepare('SELECT COUNT(*) AS count FROM qa_commit_child').get().count,
      foreignKeyCheck: db.pragma('foreign_key_check'),
      notifications: notifications.length,
      previewTokenProbe: retried.ok ? '同一 previewToken 可重试成功' : '同一 previewToken 被报告为不可用'
    };
    t.diagnostic(`after same-request retry following deferred-FK COMMIT failure=${JSON.stringify(afterRetry)}`);
    assert.equal(retried.ok, true,
      `同 requestId+previewToken 必须可在 COMMIT rollback 后重试：${JSON.stringify(afterCommitFailure)}; ${JSON.stringify(afterRetry)}`);
    assert.equal(afterRetry.revision, beforeRevision + 1);
    assert.equal(afterRetry.receipts.length, 1, '成功重试应有且仅有一份成功 receipt');
    assert.equal(afterRetry.receipts[0].request_id, requestId);
    assert.equal(afterRetry.receipts[0].command, 'commitLedger');
    assert.equal(afterRetry.receipts[0].resulting_revision, beforeRevision + 1);
    assert.equal(afterRetry.receipts[0].response.ok, true);
    assert.equal(afterRetry.audits.length, 1, '成功重试应有且仅有一份 audit row');
    assert.equal(afterRetry.audits[0].request_id, requestId);
    assert.equal(afterRetry.counts.ledger_import_batch, 1);
    assert.equal(afterRetry.counts.ledger_snapshot, 1);
    assert.equal(afterRetry.deferredRows, 0);
    assert.deepEqual(afterRetry.foreignKeyCheck, []);
    assert.equal(afterRetry.notifications, 1, '成功 retry commit 后仅发送一次提交通知');
  });
}

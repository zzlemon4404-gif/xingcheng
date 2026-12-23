'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const BetterSqlite3 = require('better-sqlite3');
const initialSchema = require('../../src/main/migrations/001-initial-schema.js');
const archiveTombstoneSchema = require('../../src/main/migrations/002-archive-tombstone.js');
const { openDatabase } = require('../../src/main/database.js');

const MIGRATION_TIME = '2026-12-22T00:00:00.000Z';
const GUARDED_TABLES = [
  'ledger_import_batch', 'ledger_import_row', 'ledger_snapshot', 'ledger_snapshot_item',
  'product_location_balance', 'round_product_coverage', 'count_event', 'service_count_event',
  'business_event', 'location_transfer_event', 'inventory_balance', 'inventory_balance_event',
  'stock_adjustment_event', 'round_snapshot_item'
];

function createV2Database(filePath) {
  const db = new BetterSqlite3(filePath);
  db.pragma('foreign_keys = ON');
  db.exec(`CREATE TABLE schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at TEXT NOT NULL
  )`);
  for (const migration of [initialSchema, archiveTombstoneSchema]) {
    const apply = db.transaction(() => {
      migration.up(db);
      db.prepare('INSERT INTO schema_migrations(version, name, applied_at) VALUES (?, ?, ?)')
        .run(migration.version, migration.name, MIGRATION_TIME);
      db.pragma(`user_version = ${migration.version}`);
    });
    apply.immediate();
  }
  return db;
}

function seedLegacyInventoryAndDeletedArchive(db) {
  db.prepare(`INSERT INTO product(product_id, sku_code, product_name, product_kind, is_service, created_at, updated_at)
    VALUES ('P-SYNTH', 'SYN-001', 'Synthetic product', 'physical', 0, ?, ?)`).run(MIGRATION_TIME, MIGRATION_TIME);
  db.prepare(`INSERT INTO ledger_import_batch(batch_id, source_name, source_sha256, imported_at, row_count,
    accepted_row_count, pending_row_count, status, committed_at)
    VALUES ('B-SYNTH', 'synthetic.xlsx', 'synthetic-sha', ?, 1, 1, 0, 'committed', ?)`)
    .run(MIGRATION_TIME, MIGRATION_TIME);
  db.prepare(`INSERT INTO ledger_import_row(row_id, batch_id, row_number, raw_row_json, quantity_milli, row_status)
    VALUES ('ROW-SYNTH', 'B-SYNTH', 1, '{}', 42000, 'accepted')`).run();
  db.prepare(`INSERT INTO ledger_snapshot(snapshot_id, batch_id, created_at, row_count, snapshot_revision)
    VALUES ('LS-SYNTH', 'B-SYNTH', ?, 1, 1)`).run(MIGRATION_TIME);
  db.prepare(`INSERT INTO ledger_snapshot_item(snapshot_id, product_id, source_row_id, quantity_milli)
    VALUES ('LS-SYNTH', 'P-SYNTH', 'ROW-SYNTH', 42000)`).run();
  db.prepare(`INSERT INTO inventory_round(round_id, round_name, ledger_snapshot_id, status, started_at,
    finished_at, created_revision, finished_revision, finish_request_id)
    VALUES ('R-SYNTH', 'Synthetic archived round', 'LS-SYNTH', 'completed', ?, ?, 0, 1, 'REQ-FINISH')`)
    .run(MIGRATION_TIME, MIGRATION_TIME);
  const payload = JSON.stringify({
    roundId: 'R-SYNTH',
    state: 'completed',
    archiveSnapshot: { version: 1, roundId: 'R-SYNTH', events: [] }
  });
  db.prepare(`INSERT INTO round_snapshot(round_id, frozen_revision, frozen_at, round_payload_json, summary_json)
    VALUES ('R-SYNTH', 1, ?, ?, '{}')`).run(MIGRATION_TIME, payload);
  db.prepare(`INSERT INTO archive_deletion(archive_id, request_id, deleted_at)
    VALUES ('R-SYNTH', 'REQ-DELETE', ?)`).run(MIGRATION_TIME);
  db.prepare(`INSERT INTO product_location_balance(product_id, location_id, quantity_units, updated_at)
    VALUES ('P-SYNTH', '__unassigned__', 42, ?)`).run(MIGRATION_TIME);
  db.prepare(`INSERT INTO inventory_balance(product_id, quantity_units, state, source_round_id, source_snapshot_id, confirmed_at, updated_at)
    VALUES ('P-SYNTH', 42, 'confirmed', 'R-SYNTH', 'LS-SYNTH', ?, ?)`)
    .run(MIGRATION_TIME, MIGRATION_TIME);
  db.prepare(`INSERT INTO round_snapshot_item(round_id, product_id, ledger_quantity_milli, expected_quantity_milli,
    counted_quantity_units, coverage_state, difference_quantity_milli, review_state, stock_sync_state)
    VALUES ('R-SYNTH', 'P-SYNTH', 42000, 42000, 42, 'complete', 0, 'confirmed', 'synced')`).run();
  const posting = db.prepare(`INSERT INTO inventory_balance_event(balance_event_id, product_id, round_id,
    previous_quantity_units, new_quantity_units, event_type, request_id, created_at, details_json)
    VALUES (?, 'P-SYNTH', 'R-SYNTH', 41, 42, ?, ?, ?, '{}')`);
  for (let index = 0; index < 24; index += 1) {
    const eventType = index % 2 === 0 ? 'round-finish-sync' : 'manual-adjustment';
    const suffix = String(index).padStart(3, '0');
    posting.run(`POST-${suffix}`, eventType, `REQ-POST-${suffix}`, `2026-12-22T00:00:${suffix.slice(-2)}.${suffix}Z`);
  }
}

function sqliteObjects(db, type, prefix) {
  return db.prepare('SELECT name FROM sqlite_master WHERE type = ? AND name LIKE ? ORDER BY name')
    .all(type, `${prefix}%`).map(row => row.name);
}

function createTempDatabase(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'shishu-sqlite-v3-'));
  const filePath = path.join(directory, 'synthetic.sqlite');
  let db;
  t.after(() => {
    if (db?.open) db.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  return {
    filePath,
    get db() { return db; },
    set db(value) { db = value; }
  };
}

test('已注册 v1-v3 迁移在内存 SQLite 中创建索引、整数保护及既有 archive schema', t => {
  const db = openDatabase(':memory:');
  t.after(() => db.close());

  assert.equal(db.pragma('user_version', { simple: true }), 7);
  assert.deepEqual(db.prepare('SELECT version FROM schema_migrations ORDER BY version').all().map(row => row.version), [1, 2, 3, 4, 5, 6, 7]);

  const tableNames = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map(row => row.name));
  for (const table of ['location_transfer_event', 'round_product_coverage', 'archive_deletion', 'inventory_round_state']) {
    assert.ok(tableNames.has(table), `缺少 ${table}`);
  }
  assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type='view' AND name='visible_round_archive'").get());
  assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type='index' AND name='idx_balance_event_round_finish_posting'").get());

  const indexColumns = db.pragma('index_info(idx_balance_event_round_finish_posting)').map(row => row.name);
  assert.deepEqual(indexColumns, ['round_id', 'event_type', 'created_at', 'balance_event_id']);
  const triggers = sqliteObjects(db, 'trigger', 'trg_v3_');
  assert.equal(triggers.length, GUARDED_TABLES.length * 2);
  for (const table of GUARDED_TABLES) {
    assert.ok(triggers.includes(`trg_v3_${table}_integer_insert`), `缺少 ${table} INSERT integer guard`);
    assert.ok(triggers.includes(`trg_v3_${table}_integer_update`), `缺少 ${table} UPDATE integer guard`);
  }
});

test('隔离 v2 SQLite：迁移预检失败原子保留，修复后应用、重复打开并验证整数与 posting 查询', t => {
  const temp = createTempDatabase(t);
  temp.db = createV2Database(temp.filePath);
  seedLegacyInventoryAndDeletedArchive(temp.db);
  temp.db.prepare("UPDATE inventory_balance SET quantity_units = 42.5 WHERE product_id = 'P-SYNTH'").run();
  assert.equal(temp.db.prepare("SELECT typeof(quantity_units) AS type FROM inventory_balance WHERE product_id='P-SYNTH'").get().type, 'real');
  temp.db.close();
  temp.db = undefined;

  assert.throws(() => openDatabase(temp.filePath), /non-integer quantity history.*inventory_balance\.quantity_units/i);
  temp.db = new BetterSqlite3(temp.filePath);
  assert.deepEqual(temp.db.prepare('SELECT version FROM schema_migrations ORDER BY version').all().map(row => row.version), [1, 2]);
  assert.equal(temp.db.pragma('user_version', { simple: true }), 2);
  assert.equal(sqliteObjects(temp.db, 'index', 'idx_balance_event_round_finish_posting').length, 0);
  assert.equal(sqliteObjects(temp.db, 'trigger', 'trg_v3_').length, 0);
  assert.equal(temp.db.prepare("SELECT quantity_units FROM inventory_balance WHERE product_id='P-SYNTH'").get().quantity_units, 42.5);
  assert.deepEqual(temp.db.pragma('foreign_key_check'), []);

  temp.db.prepare("UPDATE inventory_balance SET quantity_units = 42 WHERE product_id = 'P-SYNTH'").run();
  temp.db.close();
  temp.db = openDatabase(temp.filePath);
  assert.equal(temp.db.pragma('user_version', { simple: true }), 7);
  assert.equal(temp.db.prepare("SELECT quantity_units FROM inventory_balance WHERE product_id='P-SYNTH'").get().quantity_units, 42);
  assert.equal(temp.db.prepare("SELECT quantity_units FROM product_location_balance WHERE product_id='P-SYNTH'").get().quantity_units, 42);
  assert.equal(temp.db.prepare("SELECT quantity_milli FROM ledger_snapshot_item WHERE product_id='P-SYNTH'").get().quantity_milli, 42000);
  assert.equal(temp.db.prepare("SELECT COUNT(*) AS count FROM archive_deletion WHERE archive_id='R-SYNTH'").get().count, 1);
  assert.equal(temp.db.prepare("SELECT COUNT(*) AS count FROM visible_round_archive WHERE archive_id='R-SYNTH'").get().count, 0);
  assert.deepEqual(temp.db.pragma('foreign_key_check'), []);

  temp.db.exec("UPDATE product_location_balance SET quantity_units = 42.0 WHERE product_id='P-SYNTH'");
  assert.equal(temp.db.prepare("SELECT typeof(quantity_units) AS type FROM product_location_balance WHERE product_id='P-SYNTH'").get().type, 'integer');
  assert.throws(() => temp.db.exec("UPDATE product_location_balance SET quantity_units = 42.5 WHERE product_id='P-SYNTH'"), /INTEGER storage/);
  temp.db.exec("UPDATE ledger_import_batch SET row_count = 1.0 WHERE batch_id='B-SYNTH'");
  assert.equal(temp.db.prepare("SELECT typeof(row_count) AS type FROM ledger_import_batch WHERE batch_id='B-SYNTH'").get().type, 'integer');
  assert.throws(() => temp.db.exec("UPDATE ledger_import_batch SET row_count = 1.5 WHERE batch_id='B-SYNTH'"), /INTEGER storage/);
  temp.db.exec("UPDATE inventory_balance_event SET previous_quantity_units = NULL WHERE balance_event_id='POST-000'");
  assert.equal(temp.db.prepare("SELECT typeof(previous_quantity_units) AS type FROM inventory_balance_event WHERE balance_event_id='POST-000'").get().type, 'null');
  assert.throws(() => temp.db.exec("UPDATE inventory_balance_event SET new_quantity_units = 42.5 WHERE balance_event_id='POST-000'"), /INTEGER storage/);
  assert.throws(() => temp.db.prepare(`INSERT INTO inventory_balance_event(balance_event_id, product_id, round_id,
    previous_quantity_units, new_quantity_units, event_type, request_id, created_at, details_json)
    VALUES ('POST-FRACTION', 'P-SYNTH', 'R-SYNTH', 41, 42.5, 'round-finish-sync', 'REQ-FRACTION', ?, '{}')`).run(MIGRATION_TIME), /INTEGER storage/);

  const plan = temp.db.prepare(`EXPLAIN QUERY PLAN SELECT balance_event_id FROM inventory_balance_event
    WHERE round_id=? AND event_type='round-finish-sync' ORDER BY created_at, balance_event_id`).all('R-SYNTH');
  const planText = plan.map(row => row.detail).join('\n');
  assert.match(planText, /idx_balance_event_round_finish_posting/);
  assert.doesNotMatch(planText, /USE TEMP B-TREE FOR ORDER BY/);
  assert.deepEqual(temp.db.pragma('foreign_key_check'), []);

  temp.db.close();
  temp.db = openDatabase(temp.filePath);
  assert.deepEqual(temp.db.prepare('SELECT version FROM schema_migrations ORDER BY version').all().map(row => row.version), [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(sqliteObjects(temp.db, 'trigger', 'trg_v3_').length, GUARDED_TABLES.length * 2);
  assert.deepEqual(temp.db.pragma('foreign_key_check'), []);
});

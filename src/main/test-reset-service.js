'use strict';

const { createHash } = require('node:crypto');
const { CommandError } = require('./errors');

const RESET_TABLES = Object.freeze([
  'inventory_round', 'inventory_round_state', 'round_snapshot', 'round_snapshot_item', 'round_scope',
  'round_product_coverage', 'product_location_balance', 'count_event', 'unmatched_resolution_event',
  'service_count_event', 'business_event', 'location_transfer_event',
  'review_event', 'inventory_balance_event', 'stock_adjustment_event',
  'archive_deletion', 'note_event'
]);

function rows(db, sql) { return db.prepare(sql).all(); }
function countRows(db, table) {
  if (!RESET_TABLES.includes(table)) throw new TypeError('reset count table is not allowlisted');
  return db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get().count;
}
function protectedState(db) {
  return {
    balances: rows(db, `SELECT product_id, quantity_units, state, source_snapshot_id,
      confirmed_at, updated_at, pending_reason FROM inventory_balance ORDER BY product_id`),
    ledgerBatches: rows(db, 'SELECT * FROM ledger_import_batch ORDER BY batch_id'),
    ledgerRows: rows(db, 'SELECT * FROM ledger_import_row ORDER BY row_id'),
    ledgerSnapshots: rows(db, 'SELECT * FROM ledger_snapshot ORDER BY snapshot_id'),
    ledgerItems: rows(db, 'SELECT * FROM ledger_snapshot_item ORDER BY snapshot_id, product_id'),
    products: rows(db, 'SELECT * FROM product ORDER BY product_id'),
    categories: rows(db, 'SELECT * FROM category ORDER BY category_id'),
    locations: rows(db, 'SELECT * FROM location ORDER BY location_id')
  };
}
function fingerprint(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}
function restoreProtectionTriggers(db) {
  db.exec(`
    CREATE TRIGGER IF NOT EXISTS trg_count_event_no_update BEFORE UPDATE ON count_event
      BEGIN SELECT RAISE(ABORT, 'count events are append-only'); END;
    CREATE TRIGGER IF NOT EXISTS trg_count_event_no_delete BEFORE DELETE ON count_event
      BEGIN SELECT RAISE(ABORT, 'count events are append-only'); END;
    CREATE TRIGGER IF NOT EXISTS trg_round_snapshot_no_delete BEFORE DELETE ON round_snapshot
      BEGIN SELECT RAISE(ABORT, 'round snapshots are immutable'); END;
    CREATE TRIGGER IF NOT EXISTS trg_round_snapshot_item_no_delete BEFORE DELETE ON round_snapshot_item
      BEGIN SELECT RAISE(ABORT, 'round snapshot items are immutable'); END;
  `);
}

function createTestResetService() {
  function resetOperationalData(payload, context) {
    if (payload.confirmed !== true) {
      throw new CommandError('VALIDATION', '执行测试清理前需要确认。', { field: 'confirmed', retryable: false });
    }
    const { db } = context;
    const before = fingerprint(protectedState(db));
    const removedCounts = Object.fromEntries(RESET_TABLES.map(table => [table, table === 'note_event'
      ? db.prepare("SELECT COUNT(*) AS count FROM note_event WHERE scope_type IN ('round','business-event','coverage')").get().count
      : countRows(db, table)]));

    db.prepare('UPDATE inventory_balance SET source_round_id = NULL WHERE source_round_id IS NOT NULL').run();
    db.prepare('DELETE FROM inventory_balance_event').run();

    db.prepare('DELETE FROM unmatched_resolution_event').run();
    db.exec(`
      DROP TRIGGER IF EXISTS trg_count_event_no_update;
      DROP TRIGGER IF EXISTS trg_count_event_no_delete;
      UPDATE count_event SET event_type = 'restore' WHERE event_type = 'reverse';
      UPDATE count_event SET original_event_id = NULL WHERE original_event_id IS NOT NULL;
      DELETE FROM count_event;
    `);
    db.exec(`
      UPDATE business_event SET event_type = 'other' WHERE event_type = 'reverse';
      UPDATE business_event SET related_event_id = NULL WHERE related_event_id IS NOT NULL;
      UPDATE business_event SET reverses_event_id = NULL WHERE reverses_event_id IS NOT NULL;
      DELETE FROM business_event;
    `);
    db.prepare('DELETE FROM service_count_event').run();
    db.prepare('DELETE FROM location_transfer_event').run();
    db.prepare('DELETE FROM product_location_balance').run();
    db.prepare('DELETE FROM review_event').run();
    db.prepare('DELETE FROM stock_adjustment_event').run();
    db.prepare('DELETE FROM round_product_coverage').run();

    db.exec(`
      UPDATE note_event SET supersedes_note_id = NULL
        WHERE supersedes_note_id IN (
          SELECT note_id FROM note_event WHERE scope_type IN ('round', 'business-event', 'coverage')
        );
      DELETE FROM note_event WHERE scope_type IN ('round', 'business-event', 'coverage');
      DROP TRIGGER IF EXISTS trg_round_snapshot_no_delete;
      DROP TRIGGER IF EXISTS trg_round_snapshot_item_no_delete;
      DELETE FROM round_snapshot_item;
      DELETE FROM round_snapshot;
      DELETE FROM inventory_round_state;
      DELETE FROM round_scope;
      DELETE FROM inventory_round;
      DELETE FROM archive_deletion;
    `);
    restoreProtectionTriggers(db);

    const fkViolations = db.pragma('foreign_key_check');
    if (fkViolations.length) {
      throw new CommandError('STORAGE', '测试清理后检测到数据库关联错误；本次清理已回滚。', { retryable: true });
    }
    if (fingerprint(protectedState(db)) !== before) {
      throw new CommandError('STORAGE', '测试清理改变了实际库存、账面、商品/货位主档或场景引用；本次清理已回滚。', { retryable: true });
    }
    return {
      reset: true,
      removedCounts,
      preserved: {
        inventoryBalances: db.prepare('SELECT COUNT(*) AS count FROM inventory_balance').get().count,
        ledgerSnapshots: db.prepare('SELECT COUNT(*) AS count FROM ledger_snapshot').get().count,
        products: db.prepare('SELECT COUNT(*) AS count FROM product').get().count,
        locations: db.prepare('SELECT COUNT(*) AS count FROM location').get().count,
        sceneReferences: db.prepare('SELECT COUNT(*) AS count FROM location WHERE scene_ref IS NOT NULL').get().count
      }
    };
  }
  return { resetOperationalData };
}

module.exports = { RESET_TABLES, createTestResetService, fingerprint, protectedState };

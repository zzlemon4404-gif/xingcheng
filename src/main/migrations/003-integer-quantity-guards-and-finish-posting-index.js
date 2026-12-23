'use strict';

const QUANTITY_COLUMNS = [
  ['ledger_import_batch', ['row_count', 'accepted_row_count', 'pending_row_count']],
  ['ledger_import_row', ['quantity_milli']],
  ['ledger_snapshot', ['row_count']],
  ['ledger_snapshot_item', ['quantity_milli']],
  ['product_location_balance', ['quantity_units']],
  ['round_product_coverage', ['counted_quantity_units']],
  ['count_event', ['quantity_units']],
  ['service_count_event', ['quantity_units']],
  ['business_event', ['quantity_units']],
  ['location_transfer_event', ['physical_qty_units']],
  ['inventory_balance', ['quantity_units']],
  ['inventory_balance_event', ['previous_quantity_units', 'new_quantity_units']],
  ['stock_adjustment_event', ['delta_units', 'previous_quantity_units', 'new_quantity_units']],
  ['round_snapshot_item', ['ledger_quantity_milli', 'expected_quantity_milli', 'counted_quantity_units', 'difference_quantity_milli']]
];

function predicateFor(columns, qualifier = '') {
  return columns.map(column => {
    const field = `${qualifier}"${column}"`;
    return `(${field} IS NOT NULL AND typeof(${field}) <> 'integer')`;
  }).join(' OR ');
}

function rejectNonIntegerHistory(db) {
  const invalid = [];
  for (const [table, columns] of QUANTITY_COLUMNS) {
    const predicate = predicateFor(columns);
    const projection = columns.map(column => `typeof("${column}") AS "${column}"`).join(', ');
    const row = db.prepare(`SELECT ${projection} FROM "${table}" WHERE ${predicate} LIMIT 1`).get();
    if (!row) continue;
    for (const column of columns) {
      if (row[column] !== 'integer' && row[column] !== 'null') invalid.push(`${table}.${column}`);
    }
  }
  if (invalid.length) {
    throw new Error(`SQLite v3 migration refused non-integer quantity history: ${invalid.join(', ')}`);
  }
}

function installIntegerGuards(db) {
  for (const [table, columns] of QUANTITY_COLUMNS) {
    const predicate = predicateFor(columns, 'NEW.');
    const updateColumns = columns.map(column => `"${column}"`).join(', ');
    for (const operation of ['INSERT', 'UPDATE']) {
      const triggerName = `trg_v3_${table}_integer_${operation.toLowerCase()}`;
      const updateOf = operation === 'UPDATE' ? ` OF ${updateColumns}` : '';
      db.exec(`CREATE TRIGGER IF NOT EXISTS "${triggerName}"
        BEFORE ${operation}${updateOf} ON "${table}"
        WHEN ${predicate}
        BEGIN
          SELECT RAISE(ABORT, '${table} quantity values must use INTEGER storage');
        END;`);
    }
  }
}

module.exports = {
  version: 3,
  name: 'integer-quantity-guards-and-finish-posting-index',
  up(db) {
    rejectNonIntegerHistory(db);
    db.exec(`CREATE INDEX IF NOT EXISTS idx_balance_event_round_finish_posting
      ON inventory_balance_event(round_id, event_type, created_at, balance_event_id)`);
    installIntegerGuards(db);
  }
};

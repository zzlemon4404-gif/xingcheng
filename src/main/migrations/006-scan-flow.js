'use strict';

// 03 扫码录入：稳定递增序号的扫码流水，软删除/恢复、单次数量编辑与 05 对账联动。
module.exports = {
  version: 6,
  name: 'scan-flow',
  up(db) {
    db.exec(`
      CREATE TABLE scan_flow (
        entry_id TEXT PRIMARY KEY,
        round_id TEXT NOT NULL REFERENCES inventory_round(round_id) ON DELETE RESTRICT,
        seq INTEGER NOT NULL CHECK (seq > 0),
        event_id TEXT,
        barcode_raw TEXT NOT NULL,
        product_id TEXT,
        quantity INTEGER NOT NULL CHECK (quantity >= 0),
        note TEXT,
        occurred_at TEXT NOT NULL,
        deleted_at TEXT,
        source TEXT NOT NULL DEFAULT 'scan',
        created_at TEXT NOT NULL,
        UNIQUE(round_id, seq)
      );
      CREATE INDEX idx_scan_flow_round_seq ON scan_flow(round_id, seq);
    `);
  }
};

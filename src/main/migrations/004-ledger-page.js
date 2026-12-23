'use strict';

// 04 账面库存：分类关键词/推荐确认/合并去向，以及字段级修改留痕。只增列增表，不改旧数据。
module.exports = {
  version: 4,
  name: 'ledger-page-categories-and-edit-log',
  up(db) {
    db.exec(`
      ALTER TABLE category ADD COLUMN keywords TEXT NOT NULL DEFAULT '';
      ALTER TABLE category ADD COLUMN confirmed INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE category ADD COLUMN merged_into TEXT;
      CREATE TABLE ledger_edit_log (
        sequence INTEGER PRIMARY KEY AUTOINCREMENT,
        request_id TEXT NOT NULL,
        round_id TEXT,
        product_id TEXT,
        field TEXT NOT NULL,
        before_value TEXT,
        after_value TEXT,
        reason TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX idx_ledger_edit_log_product ON ledger_edit_log(product_id, sequence);
      CREATE TABLE ledger_current_item (
        round_id TEXT NOT NULL REFERENCES inventory_round(round_id) ON DELETE RESTRICT,
        product_id TEXT NOT NULL REFERENCES product(product_id) ON DELETE RESTRICT,
        quantity_milli INTEGER NOT NULL CHECK (quantity_milli >= 0),
        updated_at TEXT NOT NULL,
        PRIMARY KEY(round_id, product_id)
      );
    `);
  }
};

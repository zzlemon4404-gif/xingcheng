'use strict';

// 04 页遗留项：异常行明确跳过确认、分类关键词自动匹配状态。只增列，不改写旧数据。
function ensureColumn(db, table, column, definition) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all().map(item => item.name);
  if (!columns.includes(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}
module.exports = {
  version: 5,
  name: 'ledger-issue-skip-and-category-auto-match',
  up(db) {
    ensureColumn(db, 'category', 'auto_matched_to', 'TEXT');
    ensureColumn(db, 'ledger_import_row', 'skip_confirmed_at', 'TEXT');
    ensureColumn(db, 'ledger_import_row', 'skip_reason', 'TEXT');
  }
};

'use strict';

// 分类生命周期：分类变更审计表 + 一级默认顺序（球拍/服装/鞋/羽毛球线/配件/其他）与同级 sort_order 归一。
const DEFAULT_L1_ORDER = ['球拍', '服装', '鞋', '羽毛球线', '配件', '其他'];

module.exports = {
  version: 7,
  name: 'category-lifecycle-order-and-audit',
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS category_change_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        request_id TEXT,
        category_id TEXT,
        action TEXT NOT NULL,
        summary TEXT NOT NULL,
        details_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_category_change_log_cat ON category_change_log(category_id, id);
    `);
    const now = new Date().toISOString();
    const l1Rows = db.prepare('SELECT category_id, name, sort_order FROM category WHERE is_active=1 AND parent_id IS NULL').all();
    const orderedL1 = l1Rows.slice().sort((a, b) => {
      const ia = DEFAULT_L1_ORDER.indexOf(a.name), ib = DEFAULT_L1_ORDER.indexOf(b.name);
      const wa = ia === -1 ? 1000 : ia, wb = ib === -1 ? 1000 : ib;
      return wa - wb || a.sort_order - b.sort_order || String(a.name).localeCompare(String(b.name), 'zh-CN');
    });
    const updateOrder = db.prepare('UPDATE category SET sort_order=?, updated_at=? WHERE category_id=?');
    orderedL1.forEach((row, index) => updateOrder.run((index + 1) * 10, now, row.category_id));

    const parents = db.prepare("SELECT DISTINCT parent_id FROM category WHERE is_active=1 AND parent_id IS NOT NULL").all();
    for (const { parent_id: parentId } of parents) {
      const children = db.prepare('SELECT category_id, name, sort_order FROM category WHERE is_active=1 AND parent_id=? ORDER BY sort_order, name, category_id').all(parentId);
      children.forEach((row, index) => updateOrder.run((index + 1) * 10, now, row.category_id));
    }
  }
};

module.exports.DEFAULT_L1_ORDER = DEFAULT_L1_ORDER;

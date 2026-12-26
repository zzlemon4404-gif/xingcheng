'use strict';
// 京东账面：预览 + 按条码建档/继承 + 两级分类。人工确认字段(metadata.manual)不被重复导入覆盖。
const X = require('./ledger-import');
const { Decimal, CommandError } = X;
const L1 = {
  球拍: ['雷霆AXFORCE','力量型HYPERPOWER','锋影BLADEX','战戟HALBERTEC','风暴WINDSTORM','控制型HYPERCONTROL','网球拍','胜利羽毛球拍'],
  服装: ['男装','女装','男裤','女裤女裙','童装','男套装','女套装','紧身衣','羽绒','儿童套装'],
  鞋: ['鞋类','匹克球鞋','童鞋','尤尼克斯鞋'], 羽毛球线: ['羽毛球线','大盘线','L10'], 配件: ['配件','包类','球类','帽子','羽毛球']
};
async function previewJd(fileData, fileName) {
  const ExcelJS = require('exceljs');
  const book = new ExcelJS.Workbook();
  try { await book.xlsx.load(fileData); } catch { throw new CommandError('VALIDATION', '无法读取该 .xlsx 文件。'); }
  const sheet = book.worksheets[0];
  if (!sheet) throw new CommandError('VALIDATION', '工作簿没有工作表。');
  const headers = [];
  sheet.getRow(1).eachCell({ includeEmpty: true }, (cell, i) => { headers[i - 1] = X.cellText(cell.value); });
  const keys = Array.from(headers, X.headerKey);
  const columnOf = name => keys.indexOf(X.headerKey(name)) + 1;
  if (!columnOf(X.JD_COLUMNS.barcode) && !columnOf(X.JD_OPTIONAL.category)) return null;
  const missing = Object.values(X.JD_COLUMNS).filter(name => !columnOf(name));
  if (missing.length) throw new CommandError('VALIDATION', `缺少关键字段：${missing.join('、')}。未导入任何数据。`);
  const rows = [];
  for (let n = 2; n <= sheet.rowCount; n += 1) { const r = X.parseRow(sheet.getRow(n), n, headers, columnOf); if (r) rows.push(r); }
  if (!rows.length) throw new CommandError('VALIDATION', '工作表没有数据行。');
  const seen = new Map();
  for (const row of rows) {
    const code = row.normalized.barcode;
    if (!code) continue;
    const first = seen.get(code);
    if (!first) { seen.set(code, row); continue; }
    const same = JSON.stringify(first.normalized) === JSON.stringify(row.normalized);
    for (const item of same ? [row] : [first, row]) {
      item.status = same ? 'duplicate' : 'invalid';
      item.issues.push({ code: same ? 'DUPLICATE_ROW' : 'DUPLICATE_CONFLICT', message: `条码重复（第 ${first.rowNumber}、${row.rowNumber} 行）${same ? '' : '且内容冲突'}。` });
    }
  }
  const count = status => rows.filter(row => row.status === status).length;
  return {
    format: 'jd', previewToken: X.randomUUID(), sourceName: fileName, exportedAt: null, totalRows: rows.length,
    acceptedRows: count('accepted'), pendingRows: 0, duplicateRows: count('duplicate'), invalidRows: count('invalid'), unknownProducts: 0,
    rowIssues: rows.flatMap(row => row.issues.map(issue => ({ rowNumber: row.rowNumber, ...issue }))), rows
  };
}
const DEFAULT_L1_ORDER = ['球拍', '服装', '鞋', '羽毛球线', '配件', '其他'];
function category(db, now, name, parentId, source, confirmed = 1, autoMatchedTo = null) {
  const CategoryService = require('../domain/category-service');
  if (source) {
    const active = db.prepare('SELECT category_id FROM category WHERE source_name=? AND is_active=1 ORDER BY rowid DESC LIMIT 1').get(source);
    if (active) return active.category_id;
    // L-007：已删除/合并的 JD 二级来源重导入不复活；若指定过迁移/合并目标则由目标承接。
    const inactive = db.prepare('SELECT merged_into FROM category WHERE source_name=? AND is_active=0 ORDER BY rowid DESC LIMIT 1').get(source);
    if (inactive) {
      if (inactive.merged_into && db.prepare('SELECT 1 FROM category WHERE category_id=? AND is_active=1').get(inactive.merged_into)) {
        return inactive.merged_into;
      }
      return null;
    }
    // 首次出现的 JD 二级来源：避免与父级一级同名（如「羽毛球线/羽毛球线」），同名已有活跃二级则复用。
    const parentRow = parentId ? db.prepare('SELECT name FROM category WHERE category_id=? AND is_active=1').get(parentId) : null;
    if (parentRow && parentRow.name === name) return null;
    const existingSame = db.prepare('SELECT category_id FROM category WHERE parent_id=? AND name=? AND is_active=1 LIMIT 1').get(parentId, name);
    if (existingSame) {
      db.prepare('UPDATE category SET source_name=COALESCE(source_name,?), updated_at=? WHERE category_id=?').run(source, now, existingSame.category_id);
      return existingSame.category_id;
    }
    const subId = `CAT-${X.randomUUID()}`;
    const sortOrder = CategoryService.insertSortOrderFor(db, parentId, name);
    db.prepare('INSERT INTO category(category_id,name,parent_id,sort_order,is_active,source_name,confirmed,auto_matched_to,created_at,updated_at) VALUES (?,?,?,?,1,?,?,?,?,?)')
      .run(subId, name, parentId, sortOrder, source, confirmed, autoMatchedTo, now, now);
    return subId;
  }
  const found = db.prepare("SELECT category_id FROM category WHERE name=? AND parent_id IS NULL AND is_active=1").get(name);
  if (found) return found.category_id;
  const id = `CAT-${X.randomUUID()}`;
  const sortOrder = CategoryService.insertSortOrderFor(db, null, name);
  db.prepare('INSERT INTO category(category_id,name,parent_id,sort_order,is_active,source_name,confirmed,auto_matched_to,created_at,updated_at) VALUES (?,?,NULL,?,1,NULL,?,NULL,?,?)')
    .run(id, name, sortOrder, confirmed, now, now);
  CategoryService.normalizeSiblingOrder(db, null);
  return id;
}
// PRD §3：人工确认的关键词规则优先于默认推荐表；多匹配保留待处理冲突，不擅自覆盖。
function keywordParent(db, name) {
  const rules = db.prepare(`SELECT category_id AS categoryId, keywords FROM category
    WHERE is_active=1 AND parent_id IS NULL AND confirmed=1 AND TRIM(keywords)!=''`).all()
    .map(item => ({ categoryId: item.categoryId, words: String(item.keywords).split(/[,，、;；|]/).map(w => w.trim()).filter(Boolean) }));
  const hits = rules.filter(rule => rule.words.some(word => name.includes(word) || word.includes(name)))
    .map(rule => rule.categoryId);
  const unique = Array.from(new Set(hits));
  return { parentId: unique.length === 1 ? unique[0] : null, conflict: unique.length > 1 ? `CONFLICT:${unique.join(',')}` : null };
}
const cents = v => (v == null ? null : Decimal.quantityPriceCents(1000, v));
function buildImportItems(db, now, preview) {
  const products = [], ledgerItems = [];
  for (const row of preview.rows.filter(r => r.status === 'accepted')) {
    const d = row.normalized;
    const old = db.prepare('SELECT product.* FROM barcode_alias JOIN product USING(product_id) WHERE barcode_alias.barcode=?').get(d.barcode);
    const meta = old ? JSON.parse(old.metadata_json || '{}') : {};
    const manual = meta.manual || {};
    const keyword = d.categoryPath ? keywordParent(db, d.categoryPath) : { parentId: null, conflict: null };
    const matchedL1 = keyword.parentId ? db.prepare('SELECT name FROM category WHERE category_id=?').get(keyword.parentId)?.name : null;
    const top = matchedL1 || Object.keys(L1).find(k => L1[k].includes(d.categoryPath)) || '其他';
    let categoryId = old?.category_id ?? null;
    if (!manual.categoryId && d.categoryPath) {
      const parentId = category(db, now, top, null, null);
      const subId = category(db, now, d.categoryPath, parentId, d.categoryPath, 0, keyword.conflict || (keyword.parentId || null));
      categoryId = subId || parentId;
    }
    if (categoryId && !db.prepare('SELECT 1 FROM category WHERE category_id=? AND is_active=1').get(categoryId)) categoryId = null;
    const path = categoryId ? db.prepare("SELECT CASE WHEN p.name IS NULL THEN c.name ELSE p.name||'/'||c.name END AS path FROM category c LEFT JOIN category p ON p.category_id=c.parent_id WHERE c.category_id=?").get(categoryId)?.path ?? null : null;
    // 标品算实物；非标品(服务/护管等)待人工确认
    const kind = old && old.product_kind !== 'unknown' ? old.product_kind : d.goodsType === '标品' ? 'physical' : 'unknown';
    const name = manual.productName ? old.product_name : d.productName;
    const sku = manual.skuCode ? old.sku_code : d.skuCode ?? old?.sku_code ?? null;
    const retail = manual.retail ? old.retail_price_decimal : d.retailPriceDecimal;
    const cost = manual.cost ? old.cost_price_decimal : d.costPriceDecimal;
    const identityStatus = kind === 'unknown' ? 'unverified' : 'verified';
    const nextMeta = JSON.stringify({ ...meta, barcode: d.barcode, newEntry: false, hasLedger: true, goodsType: manual.goodsType ? meta.goodsType : d.goodsType, identityStatus, categoryPath: path,
      memberPriceDecimal: manual.member ? meta.memberPriceDecimal : d.memberPriceDecimal });
    const productId = old?.product_id ?? `P-${X.randomUUID()}`;
    if (!old) {
      db.prepare("INSERT INTO product(product_id,product_name,product_kind,is_service,currency_code,created_at,updated_at) VALUES (?,?,?,?,'CNY',?,?)")
        .run(productId, name, kind, kind === 'service' ? 1 : 0, now, now);
      db.prepare("INSERT INTO barcode_alias(barcode,barcode_raw,namespace,product_id,status,source_type,created_at) VALUES (?,?,'store',?,'active','jd-ledger',?)")
        .run(d.barcode, d.barcode, productId, now);
    }
    db.prepare('UPDATE product SET product_name=?,sku_code=?,category_id=?,product_kind=?,is_service=?,retail_price_decimal=?,cost_price_decimal=?,retail_price_cents=?,cost_price_cents=?,metadata_json=?,updated_at=? WHERE product_id=?')
      .run(name, sku, categoryId, kind, kind === 'service' ? 1 : 0, retail, cost, cents(retail), cents(cost), nextMeta, now, productId);
    const item = { productId, barcode: d.barcode, barcodeAliases: [], skuCode: sku, productName: name, categoryId, categoryPath: path, productKind: kind, identityStatus };
    products.push(item);
    ledgerItems.push({ ...item, bookQtyMilli: d.bookQtyMilli, retailPriceDecimal: retail, costPriceDecimal: cost, currencyCode: 'CNY', rawRow: row.rawRow });
  }
  return { products, ledgerItems };
}
module.exports = { previewJd, buildImportItems };

// 提交京东账面：建档 + 批次/原始行/快照/轮次。不写 02 实际库存。
function commitJd(database, entry, payload, context, persistRoundState) {
  const { createHash } = require('node:crypto');
  const { createRound } = require('../domain/inventory');
  const { preview } = entry;
  if (!preview.acceptedRows) throw new CommandError('VALIDATION', '没有可导入的有效行。');
  const now = context.now();
  const items = buildImportItems(database, now, preview);
  const locations = database.prepare("SELECT location_id AS locationId, name, location_type AS locationType, scene_ref AS sceneRef FROM location WHERE is_active=1 AND location_type!='unassigned'").all();
  const [roundId, batchId, snapshotId, scopeId] = [1, 2, 3, 4].map(() => context.createId());
  const round = createRound({ roundId, snapshotId, roundName: payload.roundName || entry.fileName, ...items,
    locations, locationIds: locations.map(l => l.locationId), scopes: [{ scopeId, scopeType: 'custom', label: '全店盘点', status: 'open' }],
    startedAt: now, revision: context.revision });
  database.prepare("INSERT INTO ledger_import_batch(batch_id,source_name,source_sha256,imported_at,row_count,accepted_row_count,pending_row_count,status,mapping_json,committed_at) VALUES (?,?,?,?,?,?,0,'committed','{}',?)")
    .run(batchId, entry.fileName, createHash('sha256').update(entry.bytes).digest('hex'), now, preview.totalRows, preview.acceptedRows, now);
  database.prepare('INSERT INTO ledger_snapshot(snapshot_id,batch_id,created_at,row_count,snapshot_revision) VALUES (?,?,?,?,?)')
    .run(snapshotId, batchId, now, items.ledgerItems.length, context.revision + 1);
  database.prepare("INSERT INTO inventory_round(round_id,round_name,ledger_snapshot_id,status,scope_type,scope_json,started_at,created_revision) VALUES (?,?,?,'open','all-store',?,?,?)")
    .run(roundId, round.roundName, snapshotId, JSON.stringify({ confirmedScopeIds: [] }), round.startedAt, context.revision + 1);
  const addRow = database.prepare('INSERT INTO ledger_import_row(row_id,batch_id,row_number,raw_row_json,raw_barcode,barcode_preserved,product_id,quantity_decimal,quantity_milli,retail_price_decimal,cost_price_decimal,source_category,row_status,issue_json) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
  let index = 0;
  const addItem = database.prepare('INSERT INTO ledger_snapshot_item(snapshot_id,product_id,source_row_id,quantity_milli,retail_price_cents,cost_price_cents,retail_price_decimal,cost_price_decimal,currency_code,source_category,product_fields_json) VALUES (?,?,?,?,?,?,?,?,?,?,?)');
  for (const row of preview.rows) {
    const item = row.status === 'accepted' ? items.ledgerItems[index++] : null;
    const rowId = context.createId(), d = row.normalized;
    addRow.run(rowId, batchId, row.rowNumber, JSON.stringify(row.rawRow), d.barcode, d.barcode, item?.productId ?? null,
      row.rawRow['库存'] ?? null, d.bookQtyMilli, d.retailPriceDecimal, d.costPriceDecimal, d.categoryPath, row.status, JSON.stringify(row.issues));
    if (item) addItem.run(snapshotId, item.productId, rowId, item.bookQtyMilli, cents(item.retailPriceDecimal), cents(item.costPriceDecimal),
      item.retailPriceDecimal, item.costPriceDecimal, 'CNY', item.categoryPath, JSON.stringify({ productName: item.productName, barcode: item.barcode }));
  }
  persistRoundState(database, round, context);
  return { roundId, snapshotId, acceptedRows: preview.acceptedRows, pendingRows: 0,
    excludedDuplicateRows: preview.duplicateRows, excludedInvalidRows: preview.invalidRows };
}
module.exports.commitJd = commitJd;

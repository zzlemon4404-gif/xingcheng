'use strict';

const { randomUUID } = require('node:crypto');
const { decimalToMilli, parseDecimal } = require('../domain/decimal');
const { createRound } = require('../domain/inventory');
const { failure, success } = require('../domain/contracts');

const DEFAULT_ALIASES = Object.freeze({
  barcode: ['barcode', '条码', '商品条码', 'ean', 'upc'],
  skuCode: ['sku', 'skuCode', '货号', '商品编码', '商品编号'],
  productName: ['name', 'productName', '商品名称', '品名'],
  bookQty: ['bookQty', 'quantity', '库存数量', '账面库存', '数量'],
  retailPrice: ['retailPrice', '零售价', '售价', '销售价'],
  costPrice: ['costPrice', '成本价', '进价', '平均进货价'],
  categoryPath: ['category', 'categoryPath', '分类', '品类'],
  productKind: ['productKind', '商品类型', '商品种类']
});

function clone(value) { return structuredClone(value); }
function decimalText(value) {
  if (value == null || value === '') return null;
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}
function normalizedHeader(value) {
  return String(value ?? '').normalize('NFKC').trim().toLocaleLowerCase().replace(/[\s_\-·.]/g, '');
}
function makeHeaderMap(row, mapping = {}) {
  const headers = Object.keys(row || {});
  const byNormalized = new Map(headers.map(key => [normalizedHeader(key), key]));
  const output = {};
  for (const field of Object.keys(DEFAULT_ALIASES)) {
    const mapped = mapping[field];
    if (mapped != null && Object.prototype.hasOwnProperty.call(row, mapped)) {
      output[field] = mapped;
      continue;
    }
    const aliases = [mapped, ...DEFAULT_ALIASES[field]].filter(Boolean);
    output[field] = aliases.map(alias => byNormalized.get(normalizedHeader(alias))).find(Boolean) ?? null;
  }
  return output;
}
function catalogKeys(catalog) {
  const keys = new Set();
  for (const product of catalog || []) {
    if (product.skuCode) keys.add(`sku:${String(product.skuCode).trim()}`);
    if (product.barcode) keys.add(`barcode:${String(product.barcode).trim()}`);
    for (const alias of product.barcodeAliases || []) keys.add(`barcode:${String(alias).trim()}`);
  }
  return keys;
}
function catalogIndex(catalog) {
  const index = new Map();
  for (const product of catalog || []) {
    if (product.skuCode) index.set(`sku:${String(product.skuCode).trim()}`, product);
    if (product.barcode) index.set(`barcode:${String(product.barcode).trim()}`, product);
    for (const alias of product.barcodeAliases || []) index.set(`barcode:${String(alias).trim()}`, product);
  }
  return index;
}
function readMapped(row, headerMap, field) {
  const key = headerMap[field];
  return key == null ? null : row[key] ?? null;
}

/** Pure preview: source rows stay intact; no catalog or stock is written. */
function previewLedgerRows(inputRows, { mapping = {}, catalog = null, previewToken = randomUUID() } = {}) {
  if (!Array.isArray(inputRows)) throw new TypeError('inputRows 必须是对象数组');
  if (inputRows.length === 0) return {
    previewToken, sourceName: null, exportedAt: null, totalRows: 0, acceptedRows: 0,
    pendingRows: 0, duplicateRows: 0, invalidRows: 0, unknownProducts: 0, rowIssues: [], rows: []
  };
  const headerMap = makeHeaderMap(inputRows[0], mapping);
  const knownCatalog = catalogKeys(catalog);
  const byCatalogKey = catalogIndex(catalog);
  const seen = new Map();
  let unknownProducts = 0;
  const rowIssues = [];
  const rows = inputRows.map((sourceRow, index) => {
    const rawRow = clone(sourceRow);
    const barcode = readMapped(sourceRow, headerMap, 'barcode');
    const skuCode = readMapped(sourceRow, headerMap, 'skuCode');
    const productName = readMapped(sourceRow, headerMap, 'productName');
    const quantityRaw = decimalText(readMapped(sourceRow, headerMap, 'bookQty'));
    const retailPriceRaw = decimalText(readMapped(sourceRow, headerMap, 'retailPrice'));
    const costPriceRaw = decimalText(readMapped(sourceRow, headerMap, 'costPrice'));
    const productKindRaw = readMapped(sourceRow, headerMap, 'productKind');
    const issues = [];
    let bookQtyMilli = null;
    if (quantityRaw == null) issues.push({ code: 'MISSING_QUANTITY', message: '账面数量缺失。' });
    else {
      try {
        const parsed = parseDecimal(quantityRaw);
        if (parsed.coefficient < 0n) throw new RangeError('negative');
        bookQtyMilli = decimalToMilli(quantityRaw);
      } catch {
        issues.push({ code: 'INVALID_QUANTITY', message: '账面数量须为非负且最多三位小数。' });
      }
    }
    for (const [field, value] of [['retailPrice', retailPriceRaw], ['costPrice', costPriceRaw]]) {
      if (value == null) continue;
      try {
        if (parseDecimal(value).coefficient < 0n) throw new RangeError('negative');
      } catch {
        issues.push({ code: 'INVALID_PRICE', field, message: '价格须为非负十进制数。' });
      }
    }
    const productKey = skuCode != null && String(skuCode).trim() ? `sku:${String(skuCode).trim()}` :
      barcode != null && String(barcode).trim() ? `barcode:${String(barcode).trim()}` : null;
    if (!productKey) issues.push({ code: 'MISSING_PRODUCT_ID', message: '条码或商品编码至少填写一项。' });
    const productKind = ['physical', 'service', 'unknown'].includes(productKindRaw) ? productKindRaw : null;
    if (productKindRaw != null && productKind == null) issues.push({ code: 'INVALID_PRODUCT_KIND', message: '商品类型须为 physical/service/unknown。' });
    const matchedProduct = productKey ? byCatalogKey.get(productKey) : null;
    if (catalog && productKey && !knownCatalog.has(productKey)) {
      unknownProducts += 1;
      issues.push({ code: 'UNKNOWN_PRODUCT', message: '商品身份需核实。' });
    }
    const priorRowNumber = productKey ? seen.get(productKey) : null;
    const duplicate = priorRowNumber != null;
    if (productKey && !duplicate) seen.set(productKey, index + 2);
    const invalid = issues.some(issue => issue.code.startsWith('INVALID_') || issue.code === 'MISSING_PRODUCT_ID');
    const status = invalid ? 'invalid' : duplicate ? 'duplicate' : issues.length ? 'pending' : 'accepted';
    if (duplicate) issues.push({ code: 'DUPLICATE_ROW', message: `与第 ${priorRowNumber} 行重复。` });
    for (const issue of issues) rowIssues.push({ rowNumber: index + 2, ...issue });
    return {
      rowNumber: index + 2,
      status,
      rawRow,
      normalized: {
        barcode: barcode == null ? null : String(barcode),
        skuCode: skuCode == null ? null : String(skuCode),
        productName: productName == null ? null : String(productName),
        bookQtyMilli,
        retailPriceDecimal: retailPriceRaw,
        costPriceDecimal: costPriceRaw,
        categoryPath: readMapped(sourceRow, headerMap, 'categoryPath') == null ? null : String(readMapped(sourceRow, headerMap, 'categoryPath')),
        productKind: matchedProduct?.productKind ?? productKind,
        productId: matchedProduct?.productId ?? null,
        categoryId: matchedProduct?.categoryId ?? null,
        locationIds: matchedProduct?.locationIds ?? [],
        locationKnowledge: matchedProduct?.locationKnowledge ?? 'unknown'
      },
      issues
    };
  });
  return {
    previewToken, sourceName: null, exportedAt: null, totalRows: rows.length,
    acceptedRows: rows.filter(row => row.status === 'accepted').length,
    pendingRows: rows.filter(row => row.status === 'pending').length,
    duplicateRows: rows.filter(row => row.status === 'duplicate').length,
    invalidRows: rows.filter(row => row.status === 'invalid').length,
    unknownProducts, rowIssues, rows
  };
}

async function previewLedgerFile(fileData, { fileName = 'ledger.xlsx', mapping = {}, catalog = null, previewToken } = {}) {
  let ExcelJS;
  try { ExcelJS = require('exceljs'); }
  catch { throw new Error('ExcelJS 未安装；项目运行依赖中已声明 exceljs。'); }
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Buffer.isBuffer(fileData) ? fileData : Buffer.from(fileData));
  const sheet = workbook.worksheets[0];
  if (!sheet) throw new Error('工作簿没有可读取的工作表。');
  const headerRow = sheet.getRow(1);
  const headers = headerRow.values.slice(1).map((value, index) => String(value ?? `COLUMN_${index + 1}`));
  const rows = [];
  for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber += 1) {
    const row = sheet.getRow(rowNumber);
    if (row.values.slice(1).every(value => value == null || value === '')) continue;
    const raw = {};
    headers.forEach((header, index) => { raw[header] = row.getCell(index + 1).value; });
    rows.push(raw);
  }
  const preview = previewLedgerRows(rows, { mapping, catalog, previewToken });
  return { ...preview, sourceName: fileName, exportedAt: new Date().toISOString() };
}

function acceptedLedgerItems(preview) {
  return preview.rows.filter(row => row.status === 'accepted').map(row => ({
    ...clone(row.normalized), rawRow: clone(row.rawRow)
  }));
}

function commitLedgerPreview(preview, { roundId, roundName, snapshotId = preview?.previewToken,
  locationIds = [], locations = [], categories = [], scopes = [], previousActualInventory = {},
  startedAt = new Date(), revision = 0, createId = () => randomUUID() } = {}) {
  if (!preview || !Array.isArray(preview.rows) || !preview.previewToken) return failure('VALIDATION', '导入预览不存在或已失效。', revision);
  if (typeof roundId !== 'string' || !roundId.trim()) return failure('VALIDATION', '新轮次 roundId 必填。', revision);
  const eligible = preview.rows.filter(row => row.status === 'accepted' || row.status === 'pending');
  if (!eligible.length) return failure('VALIDATION', '没有可提交的有效或待核账簿行。', revision);
  const products = [];
  const ledgerItems = [];
  for (const row of eligible) {
    const normalized = row.normalized;
    const productId = normalized.productId || `UNMATCHED-${createId()}`;
    const matched = normalized.productId != null;
    const kind = ['physical', 'service'].includes(normalized.productKind) ? normalized.productKind : 'unknown';
    products.push({
      productId, barcode: normalized.barcode ?? '', skuCode: normalized.skuCode,
      productName: normalized.productName, categoryId: matched ? normalized.categoryId : null,
      categoryPath: normalized.categoryPath, productKind: kind,
      identityStatus: matched && kind !== 'unknown' ? 'verified' : 'unverified',
      locationIds: matched ? normalized.locationIds : [],
      locationKnowledge: matched ? normalized.locationKnowledge : 'unknown'
    });
    ledgerItems.push({
      productId, barcode: normalized.barcode ?? '', skuCode: normalized.skuCode,
      productName: normalized.productName, categoryId: matched ? normalized.categoryId : null,
      categoryPath: normalized.categoryPath, productKind: kind, bookQtyMilli: normalized.bookQtyMilli,
      retailPriceDecimal: normalized.retailPriceDecimal, costPriceDecimal: normalized.costPriceDecimal,
      rawRow: row.rawRow
    });
  }
  try {
    const round = createRound({ roundId, snapshotId, roundName: roundName || preview.sourceName || '账簿盘点',
      ledgerItems, products, locationIds, locations, categories, scopes, previousActualInventory, startedAt, revision });
    return success({ round, acceptedRows: preview.acceptedRows, pendingRows: preview.pendingRows,
      committedRows: eligible.length, excludedDuplicateRows: preview.duplicateRows, excludedInvalidRows: preview.invalidRows }, revision);
  } catch (error) {
    return failure('VALIDATION', error.message || '账簿无法提交。', revision);
  }
}

module.exports = { acceptedLedgerItems, commitLedgerPreview, previewLedgerFile, previewLedgerRows };

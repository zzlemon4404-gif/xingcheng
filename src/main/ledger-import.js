'use strict';

// 京东「导出商品详情」解析：按表头名读取，异常行隔离，空价格不当 0。纯预览，不写库。
const { randomUUID } = require('node:crypto');
const Decimal = require('../domain/decimal');
const { CommandError } = require('./errors');

const JD_COLUMNS = { barcode: '条码/简码', productName: '商品名称', bookQty: '库存', retail: '门店零售价(元)', cost: '平均进货价' };
const JD_OPTIONAL = { goodsType: '商品类型', member: '门店会员价(元)', style: '货号', category: '店内末级品类' };
const headerKey = value => String(value ?? '').normalize('NFKC').replace(/\s/g, '');

function cellText(value) {
  if (value == null) return '';
  if (typeof value === 'object') {
    if (Array.isArray(value.richText)) return value.richText.map(part => part.text).join('').trim();
    if ('result' in value) return cellText(value.result);
    if ('text' in value) return cellText(value.text);
    return '';
  }
  return String(value).trim();
}
// 返回 null 表示空值；格式错误或负数抛错
function decimalValue(text) {
  if (text === '' || text === '-') return null;
  const clean = text.replace(/,/g, '');
  if (Decimal.parseDecimal(clean).coefficient < 0n) throw new RangeError('negative');
  return clean;
}

function parseRow(row, rowNumber, headers, columnOf) {
  const rawRow = {};
  let filled = false;
  for (let column = 1; column <= headers.length; column += 1) {
    const text = cellText(row.getCell(column).value);
    if (text !== '') filled = true;
    rawRow[headers[column - 1] || `COLUMN_${column}`] = text;
  }
  if (!filled) return null;
  const read = name => (columnOf(name) ? cellText(row.getCell(columnOf(name)).value) : '');
  const issues = [];
  const issue = (code, message) => issues.push({ code, message });
  const barcode = read(JD_COLUMNS.barcode);
  const productName = read(JD_COLUMNS.productName);
  if (!barcode) issue('MISSING_BARCODE', '条码为空。');
  else if (typeof row.getCell(columnOf(JD_COLUMNS.barcode)).value === 'number') issue('NUMERIC_BARCODE', '条码是数值格式，前导零可能已丢失，请核对。');
  if (!productName) issue('MISSING_NAME', '商品名称为空。');
  let bookQtyMilli = null;
  try {
    const quantity = decimalValue(read(JD_COLUMNS.bookQty));
    if (quantity == null) issue('MISSING_QUANTITY', '库存数量为空。');
    else bookQtyMilli = Decimal.decimalToMilli(quantity);
  } catch { issue('INVALID_QUANTITY', `库存「${read(JD_COLUMNS.bookQty)}」须为非负、最多三位小数。`); }
  const price = (name, label) => {
    try {
      const value = decimalValue(read(name));
      if (value == null && columnOf(name) && name !== JD_OPTIONAL.member) issue('EMPTY_PRICE', `${label}为空，按“待补”处理（不当 0）。`);
      return value;
    } catch { issue('INVALID_PRICE', `${label}「${read(name)}」不是有效金额。`); return null; }
  };
  const normalized = {
    barcode, productName, skuCode: read(JD_OPTIONAL.style) || null, bookQtyMilli,
    retailPriceDecimal: price(JD_COLUMNS.retail, '零售价'), costPriceDecimal: price(JD_COLUMNS.cost, '进货价'),
    memberPriceDecimal: price(JD_OPTIONAL.member, '会员价'),
    goodsType: read(JD_OPTIONAL.goodsType) || null, categoryPath: read(JD_OPTIONAL.category) || null
  };
  const blocking = issues.some(item => !['NUMERIC_BARCODE', 'EMPTY_PRICE'].includes(item.code));
  return { rowNumber, status: blocking ? 'invalid' : 'accepted', rawRow, normalized, issues };
}
module.exports = { JD_COLUMNS, JD_OPTIONAL, headerKey, cellText, decimalValue, parseRow, randomUUID, CommandError, Decimal };

'use strict';

const fs = require('node:fs/promises');
const { calculateRowModel, makeReadModel } = require('../domain/inventory');
const { centsToString } = require('../domain/decimal');

function exportRow(round, productReadModel, productSnapshot = null, frozenRow = null, frozenLedgerItem = null, useArchiveSnapshot = false) {
  const row = useArchiveSnapshot ? frozenRow : frozenRow || round.archive?.rows?.find(item => item.productId === productReadModel.productId) ||
    calculateRowModel(round, productReadModel.productId);
  const ledger = useArchiveSnapshot ? frozenLedgerItem || {} : frozenLedgerItem || round.ledgerItems[productReadModel.productId] || {};
  const attributes = productReadModel.productAttributes || productSnapshot || {};
  return {
    productId: productReadModel.productId,
    productKind: productReadModel.productKind,
    productName: productReadModel.productName,
    skuCode: productReadModel.skuCode,
    barcode: productReadModel.barcode,
    brand: attributes.brand ?? null,
    modelCode: attributes.modelCode ?? attributes.model_code ?? null,
    color: attributes.color ?? null,
    size: attributes.size ?? null,
    specification: attributes.specification ?? null,
    categoryId: productReadModel.categoryId,
    categoryName: productReadModel.categoryName,
    ledgerQtyMilli: productReadModel.ledgerQtyMilli,
    expectedQtyMilli: productReadModel.expectedQtyMilli,
    countedPhysicalUnits: productReadModel.countedPhysicalUnits,
    actualPhysicalUnits: productReadModel.actualPhysicalUnits,
    differenceQtyMilli: productReadModel.differenceQtyMilli,
    retailPriceDecimal: ledger.retailPriceDecimal ?? null,
    costPriceDecimal: ledger.costPriceDecimal ?? null,
    retailPriceCents: productReadModel.retailPriceCents,
    costPriceCents: productReadModel.costPriceCents,
    retailDifferenceCents: row?.retailDiffCents ?? null,
    costDifferenceCents: row?.costDiffCents ?? null,
    coverageState: productReadModel.coverageState,
    reviewState: productReadModel.reviewState,
    pendingReasons: [...productReadModel.pendingReasons],
    locationBreakdown: structuredClone(productReadModel.locationBreakdown),
    rawLedgerRow: ledger.rawRow == null ? null : structuredClone(ledger.rawRow)
  };
}

function buildReport(round, { kind = 'round-summary', filters = {} } = {}) {
  const archiveSnapshot = round.archiveSnapshot || null;
  if (round.state === 'completed') {
    const requiredViews = ['workbench', 'inventory', 'scan', 'ledger', 'reconcile', 'records'];
    const requiredEvents = ['countEvents', 'serviceEvents', 'businessEvents', 'reviewEvents',
      'locationTransferEvents', 'noteEvents', 'inventoryBalanceEvents'];
    const completeSnapshot = archiveSnapshot?.snapshotVersion === 1 &&
      archiveSnapshot.roundId === round.roundId && Array.isArray(archiveSnapshot.productSnapshots) &&
      requiredViews.every(view => archiveSnapshot.pageSnapshots?.[view]) &&
      requiredEvents.every(group => Array.isArray(archiveSnapshot.events?.[group]));
    if (!completeSnapshot) {
      throw new Error('已结束轮次缺少完整的 version 1 冻结快照，无法导出历史报告。');
    }
  }
  const frozen = archiveSnapshot?.pageSnapshots?.records || null;
  let read;
  if (frozen) {
    read = structuredClone(frozen);
    read.products = (read.products || []).filter(product => {
      if (filters.productKind && product.productKind !== filters.productKind) return false;
      if (filters.categoryId && product.categoryId !== filters.categoryId) return false;
      if (filters.categoryPath && product.categoryPath !== filters.categoryPath) return false;
      if (filters.query) {
        const query = String(filters.query).toLocaleLowerCase();
        const searchable = `${product.barcode || ''} ${product.productName || ''} ${product.categoryPath || ''} ${product.skuCode || ''} ${product.productId || ''}`;
        if (!searchable.toLocaleLowerCase().includes(query)) return false;
      }
      return true;
    });
    read.filtersApplied = { ...filters };
    const visibleIds = new Set(read.products.map(product => product.productId));
    read.coverageByLocation = (read.coverageByLocation || []).filter(item => visibleIds.has(item.productId));
  } else read = makeReadModel(round, round.state === 'completed' ? 'records' : 'workbench', { filters });
  if (read?.ok === false) throw new Error(read.error?.message || '无法构建该轮报告');
  const productSnapshotById = new Map((archiveSnapshot?.productSnapshots || []).map(item => [item.productId, item]));
  const frozenRows = archiveSnapshot?.pageSnapshots?.records?.rows || [];
  const frozenRowById = new Map(frozenRows.map(row => [row.productId, row]));
  const frozenLedgerItems = archiveSnapshot?.pageSnapshots?.ledger?.ledgerItems || {};
  const rows = read.products.map(product => exportRow(round, product, productSnapshotById.get(product.productId),
    frozenRowById.get(product.productId), frozenLedgerItems[product.productId], Boolean(archiveSnapshot)));
  const report = {
    kind,
    sourceRevision: round.revision,
    round: structuredClone(read.round),
    summary: structuredClone(read.summary),
    filtersApplied: structuredClone(read.filtersApplied),
    rows,
    ...(archiveSnapshot ? { archiveSnapshot: structuredClone(archiveSnapshot) } : {})
  };
  if (kind === 'round-workbook') {
    const events = archiveSnapshot?.events || {};
    const frozenReviews = archiveSnapshot?.events?.reviewEvents || [];
    report.events = {
      count: structuredClone(events.countEvents || []),
      business: structuredClone(events.businessEvents || []),
      service: structuredClone(events.serviceEvents || []),
      unmatched: structuredClone(archiveSnapshot?.pageSnapshots?.scan?.unknownScanEvents || []),
      review: structuredClone(frozenReviews.map(event => ({
        ...event,
        eventId: event.eventId ?? event.reviewId ?? event.event_id ?? event.review_id,
        productId: event.productId ?? event.product_id ?? null
      }))),
      locationTransfer: structuredClone(events.locationTransferEvents || []),
      notes: structuredClone(events.noteEvents || []),
      balance: structuredClone(events.inventoryBalanceEvents || []),
      operations: structuredClone([
        ...(events.countEvents || []).map(event => ({ ...event, operationType: 'count' })),
        ...(events.businessEvents || []).map(event => ({ ...event, operationType: 'business' })),
        ...(events.serviceEvents || []).map(event => ({ ...event, operationType: 'service' })),
        ...(events.reviewEvents || []).map(event => ({ ...event, operationType: 'review' })),
        ...(events.locationTransferEvents || []).map(event => ({ ...event, operationType: 'location-transfer' })),
        ...(events.inventoryBalanceEvents || []).map(event => ({ ...event, operationType: 'inventory-balance' })),
        ...(events.noteEvents || []).map(event => ({ ...event, operationType: 'note' })),
        ...(archiveSnapshot?.pageSnapshots?.scan?.unknownScanEvents || []).map(event => ({ ...event, operationType: 'unknown-scan' }))
      ])
    };
  }
  return report;
}

function displayCents(cents) { return cents == null ? '' : centsToString(cents); }
function csvCell(value) {
  if (value == null) return '';
  const text = Array.isArray(value) || (typeof value === 'object') ? JSON.stringify(value) : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
const DETAIL_COLUMNS = [
  ['productId', '商品ID'], ['productKind', '商品类型'], ['productName', '商品名称'], ['skuCode', '货号'], ['barcode', '条码'],
  ['brand', '品牌'], ['modelCode', '型号'], ['color', '颜色'], ['size', '尺码'], ['specification', '规格'],
  ['categoryName', '分类'], ['ledgerQtyMilli', '账面数量(千分单位)'], ['expectedQtyMilli', '应有数量(千分单位)'],
  ['countedPhysicalUnits', '实盘数量(件)'], ['actualPhysicalUnits', '原实际库存(件)'], ['differenceQtyMilli', '差异数量(千分单位)'],
  ['retailPriceDecimal', '原始零售价'], ['costPriceDecimal', '原始成本价'], ['retailDifferenceCents', '零售金额差异(元)'],
  ['costDifferenceCents', '成本金额差异(元)'], ['coverageState', '覆盖状态'], ['reviewState', '审核状态'],
  ['pendingReasons', '待核原因'], ['locationBreakdown', '货位明细']
];

function reportToCsv(report) {
  const header = DETAIL_COLUMNS.map(([, label]) => csvCell(label)).join(',');
  const body = report.rows.map(row => DETAIL_COLUMNS.map(([key]) => {
    if (key === 'retailDifferenceCents' || key === 'costDifferenceCents') return csvCell(displayCents(row[key]));
    return csvCell(row[key]);
  }).join(','));
  return `${[header, ...body].join('\r\n')}\r\n`;
}

function summaryRows(summary) {
  return Object.entries(summary).map(([key, value]) => [key, value]);
}

async function createExcelBuffer(report) {
  let ExcelJS;
  try { ExcelJS = require('exceljs'); }
  catch { throw new Error('ExcelJS 未安装；项目运行依赖中已声明 exceljs。'); }
  const workbook = new ExcelJS.Workbook();
  workbook.creator = '拾数盘点';
  workbook.subject = '库存盘点报告';
  workbook.properties.date1904 = false;
  const summarySheet = workbook.addWorksheet('汇总');
  summarySheet.columns = [{ header: '指标', key: 'key', width: 32 }, { header: '数值', key: 'value', width: 24 }];
  summarySheet.addRow({ key: '盘点轮次', value: report.round.name });
  summarySheet.addRow({ key: '轮次状态', value: report.round.state });
  for (const [key, value] of summaryRows(report.summary)) {
    const printable = key.endsWith('Cents') ? displayCents(value) : value;
    summarySheet.addRow({ key, value: printable == null ? '待定' : printable });
  }
  const detailSheet = workbook.addWorksheet('明细');
  detailSheet.addRow(DETAIL_COLUMNS.map(([, label]) => label));
  detailSheet.getRow(1).font = { bold: true };
  for (const row of report.rows) {
    detailSheet.addRow(DETAIL_COLUMNS.map(([key]) => {
      if (key === 'retailDifferenceCents' || key === 'costDifferenceCents') return displayCents(row[key]);
      if (key === 'locationBreakdown' || key === 'pendingReasons') return JSON.stringify(row[key]);
      return row[key] ?? '';
    }));
  }
  detailSheet.views = [{ state: 'frozen', ySplit: 1 }];
  if (report.events) {
    const eventSheetNames = {
      count: '盘点流水', business: '营业变动', service: '服务项流水', unmatched: '陌生扫码',
      review: '审核记录', locationTransfer: '货位转移', notes: '备注', balance: 'actual同步', operations: '操作流水'
    };
    for (const [sheetName, events] of Object.entries(report.events)) {
      const sheet = workbook.addWorksheet((eventSheetNames[sheetName] || sheetName).slice(0, 31));
      sheet.addRow(['事件ID', '商品ID', '事件类型', '数量', '状态', '原始记录']);
      for (const event of events) sheet.addRow([
        event.eventId ?? event.reviewId ?? event.noteId ?? event.balance_event_id ?? event.review_id ?? event.note_id ?? event.event_id ?? '',
        event.productId ?? event.product_id ?? event.resolvedProductId ?? '',
        event.operationType ?? event.movementType ?? event.eventType ?? event.event_type ?? event.reviewStatus ?? event.review_status ?? '',
        event.physicalQtyUnits ?? event.quantityUnits ?? event.quantity_units ?? event.newQuantityUnits ?? event.new_quantity_units ?? '',
        event.status ?? event.reviewStatus ?? event.review_status ?? event.decision ?? '', JSON.stringify(event)
      ]);
    }
  }
  return workbook.xlsx.writeBuffer();
}

async function writeExcelFile(report, filePath) {
  const buffer = await createExcelBuffer(report);
  await fs.writeFile(filePath, Buffer.from(buffer));
  return filePath;
}

module.exports = { buildReport, createExcelBuffer, displayCents, exportRow, reportToCsv, writeExcelFile };

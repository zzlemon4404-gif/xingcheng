'use strict';

const fs = require('node:fs/promises');
const { calculateRowModel, makeReadModel } = require('../domain/inventory');
const Decimal = require('../domain/decimal');
const { centsToString } = Decimal;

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

function buildReport(round, { kind = 'round-summary', filters = {}, scope = {} } = {}) {
  const exportTemplate = kind === 'round-workbook' && scope?.template === 'records-six' ? 'records-six' : null;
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
  if (exportTemplate) {
    report.exportTemplate = exportTemplate;
    report.reconcileSnapshot = round.reconcileSnapshot ? structuredClone(round.reconcileSnapshot) : null;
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

function milliToText(milli) {
  if (milli == null || !Number.isFinite(Number(milli))) return '';
  const value = Number(milli);
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(Math.trunc(value));
  const whole = Math.floor(abs / 1000);
  const frac = String(abs % 1000).padStart(3, '0').replace(/0+$/, '');
  return `${sign}${whole}${frac ? `.${frac}` : ''}`;
}
function safeCentsText(cents) { return cents == null ? '' : displayCents(cents); }
const RECONCILE_HEADERS = ['序号', '条码', '款号', '品名', '品类', '账面数量', '实盘数量', '差异', '零售价', '差异金额', '进货价', '差异成本', '状态', '处理提示', '异常标注', '备注', '核对'];
const LEDGER_HEADERS = ['序号', '条码', '款号', '品名', '品类', '商品类型', '属性', '账面数量', '零售价', '会员价', '进货价', '备注'];
const SCAN_HEADERS = ['序号', '条码', '款号', '品名', '品类', '账面数量', '本次数量', '同码累计', '当前差异', '零售价', '进货价', '状态', '备注', '时间'];

function reconcileRowsForWorkbook(report) {
  const snapshot = report.reconcileSnapshot || null;
  const archive = report.archiveSnapshot || null;
  if (snapshot && Array.isArray(snapshot.products)) return snapshot.products;
  const page = archive?.pageSnapshots?.reconcile;
  if (Array.isArray(page?.products)) return page.products;
  return null;
}
function reconcileRowToExport(row) {
  const mark = [row.mark, ...(Array.isArray(row.tags) ? row.tags : [])].filter(Boolean).join('、');
  const check = row.isReviewed ? '已核对' : row.requiresReview ? '待核对' : '无需核对';
  return [
    row.rowNumber ?? '', row.barcode || '—', row.skuCode || '—', row.productName || '—',
    row.categoryPath || [row.categoryLevel1, row.categoryLevel2].filter(Boolean).join(' / ') || '未分类',
    milliToText(row.displayBookQtyMilli ?? row.bookQtyMilli), row.physicalQtyUnits == null ? '未核实' : row.physicalQtyUnits,
    milliToText(row.differenceQtyMilli), safeCentsText(row.retailPriceCents), safeCentsText(row.retailDifferenceCents),
    safeCentsText(row.costPriceCents), safeCentsText(row.costDifferenceCents), row.status || '',
    row.processingHint || '', mark, row.note || '', check
  ];
}
function ledgerExportRows(report) {
  const archive = report.archiveSnapshot || null;
  const page = archive?.pageSnapshots?.ledger;
  const profiles = new Map((archive?.productSnapshots || []).map(item => [item.productId, item]));
  if (page && Array.isArray(page.products)) {
    return page.products.map((product, index) => {
      const ledger = page.ledgerItems?.[product.productId] || {};
      const profile = product.productAttributes || profiles.get(product.productId) || {};
      const meta = profile.metadata || {};
      const kind = product.productKind;
      const goodsType = meta.goodsType ?? '';
      const attribute = meta.attribute ?? (kind === 'service' ? '服务' : kind === 'unknown' ? '其他' : '实物');
      const memberCents = meta.memberPriceDecimal != null ? Decimal.quantityPriceCents(1000, meta.memberPriceDecimal) : null;
      return [
        index + 1, product.barcode || '—', product.skuCode || ledger.skuCode || '—', product.productName || '未命名商品',
        product.categoryPath || product.categoryName || ledger.sourceCategory || '未填品类',
        kind === 'service' ? '服务' : kind === 'physical' ? '实物' : kind === 'unknown' ? '未知' : (kind || '—'),
        attribute || '—', milliToText(product.ledgerQtyMilli),
        safeCentsText(product.retailPriceCents ?? (ledger.retailPriceDecimal != null ? Decimal.quantityPriceCents(1000, ledger.retailPriceDecimal) : null)),
        safeCentsText(memberCents),
        safeCentsText(product.costPriceCents ?? (ledger.costPriceDecimal != null ? Decimal.quantityPriceCents(1000, ledger.costPriceDecimal) : null)),
        meta.note ?? ledger.note ?? ''
      ];
    });
  }
  return report.rows.map((row, index) => [
    index + 1, row.barcode || '—', row.skuCode || '—', row.productName || '—', row.categoryName || row.categoryPath || '未填品类',
    row.productKind === 'service' ? '服务' : row.productKind === 'physical' ? '实物' : (row.productKind || '—'), '—',
    milliToText(row.ledgerQtyMilli), safeCentsText(row.retailPriceCents), '', safeCentsText(row.costPriceCents),
    row.rawLedgerRow?.note ?? ''
  ]);
}
function scanExportRows(report) {
  const archive = report.archiveSnapshot || null;
  const flow = archive?.pageSnapshots?.scan?.scanFlow;
  if (Array.isArray(flow)) {
    return flow.slice().sort((a, b) => (a.seq || 0) - (b.seq || 0)).map(entry => [
      entry.seq ?? '', entry.barcodeRaw || '', entry.skuCode || '—', entry.productName || '—',
      entry.categoryPath || '未分类', milliToText(entry.bookQtyMilli), entry.quantity ?? 0, entry.cumulativeQty ?? 0,
      milliToText(entry.differenceQtyMilli), safeCentsText(entry.retailPriceCents), safeCentsText(entry.costPriceCents),
      entry.status || (entry.deletedAt ? '已删除' : ''), entry.note || '', entry.occurredAt || ''
    ]);
  }
  const products = new Map((report.rows || []).map(row => [row.productId, row]));
  const events = archive?.events?.countEvents || [];
  return events.map((event, index) => {
    const product = products.get(event.productId) || {};
    return [
      index + 1, event.barcodeRaw || '', product.skuCode || '—', product.productName || '—', product.categoryName || '',
      '', event.physicalQtyUnits ?? event.quantityUnits ?? '', '', '', safeCentsText(product.retailPriceCents), safeCentsText(product.costPriceCents),
      event.eventType || '', '', event.occurredAt || event.recordedAt || ''
    ];
  });
}
function addSheet(workbook, name, headers, rows) {
  const sheet = workbook.addWorksheet(name);
  sheet.addRow(headers);
  sheet.getRow(1).font = { bold: true };
  for (const row of rows) sheet.addRow(row);
  sheet.views = [{ state: 'frozen', ySplit: 1 }];
  for (let index = 0; index < headers.length; index += 1) {
    const width = Math.min(42, Math.max(10, String(headers[index]).length * 2 + 4, ...rows.slice(0, 200).map(row => String(row[index] ?? '').length + 2)));
    sheet.getColumn(index + 1).width = width;
  }
  return sheet;
}
function createRecordsSixWorkbook(report, ExcelJS) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = '羽落星城盘点';
  workbook.subject = '盘点轮次记录工作簿';
  workbook.properties.date1904 = false;
  const round = report.round || {};
  const archive = report.archiveSnapshot || {};
  const reconcileRows = reconcileRowsForWorkbook(report);
  const summary = report.reconcileSnapshot?.reconcileSummary || null;

  const guide = workbook.addWorksheet('使用说明');
  guide.addRow(['项目', '内容']);
  guide.getRow(1).font = { bold: true };
  const guideRows = [
    ['报告名称', `${round.name || round.roundName || '盘点轮次'} · 记录工作簿`],
    ['盘点轮次', round.roundId || archive.roundId || ''],
    ['轮次状态', '已结束（历史只读冻结版本）'],
    ['生成时间', new Date().toISOString()],
    ['数据来源', '本工作簿全部取自该轮次结束时的冻结归档快照，不读取结轮后的主档、审核或实际库存变化。'],
    ['工作表：账面库存', '04 账面库存冻结表，12 列：条码、款号、品名、品类、商品类型、属性、账面数量、零售价、会员价、进货价、备注。'],
    ['工作表：扫码录入', '03 扫码流水冻结表，按序号升序导出，包含已删除流水及其状态。'],
    ['工作表：差异比对', '05 差异对账冻结明细，17 列与页面一致；实盘未核实时显示“未核实”，不伪造为 0。'],
    ['工作表：异常项', '从差异比对中筛出的非服务项异常：盘盈、盘亏、漏扫、陌生、未处理、带标注相符或需核对项。'],
    ['工作表：差异汇总', '05 分类汇总：合计、盘盈合计、盘亏合计、分类汇总、漏扫/陌生/服务排除/属性待确认项。'],
    ['口径：数量', '数量单位为件；账面/实盘保留三位小数精度，显示时去掉无意义尾零。'],
    ['口径：金额', '金额单位为元（保留两位小数）；空值表示未提供或待核，不以 0 代替。'],
    ['口径：差异', '差异 = 实盘 - 账面；差异金额 = 差异数量 × 零售价；差异成本 = 差异数量 × 进货价；缺价项不计入金额小计并单独标注待补价数量。'],
    ['提示', '历史版本只读保留；若需修改请由 06 盘点记录页授权重开生成新版本，新版本不会覆盖本工作簿对应的旧版本。']
  ];
  for (const row of guideRows) guide.addRow(row);
  guide.columns = [{ width: 24 }, { width: 100 }];

  addSheet(workbook, '账面库存', LEDGER_HEADERS, ledgerExportRows(report));
  addSheet(workbook, '扫码录入', SCAN_HEADERS, scanExportRows(report));
  const reconcileSheet = addSheet(workbook, '差异比对', RECONCILE_HEADERS, (reconcileRows || []).map(reconcileRowToExport));
  const abnormalRows = reconcileRows
    ? reconcileRows.filter(row => !row.isServiceExcluded && (row.status !== '相符' || row.requiresReview || row.mark || (Array.isArray(row.tags) && row.tags.length))).map(reconcileRowToExport)
    : (report.rows || []).filter(row => row.productKind !== 'service' && (row.coverageState !== 'complete' || (row.differenceQtyMilli != null && row.differenceQtyMilli !== 0))).map((row, index) => [
      index + 1, row.barcode || '—', row.skuCode || '—', row.productName || '—', row.categoryName || '',
      milliToText(row.ledgerQtyMilli), row.countedPhysicalUnits == null ? '未核实' : row.countedPhysicalUnits,
      milliToText(row.differenceQtyMilli), safeCentsText(row.retailPriceCents), safeCentsText(row.retailDifferenceCents),
      safeCentsText(row.costPriceCents), safeCentsText(row.costDifferenceCents),
      row.coverageState || '', '', row.reviewState === 'approved' ? '' : '待核对', '', row.reviewState === 'approved' ? '已核对' : '待核对'
    ]);
  addSheet(workbook, '异常项', RECONCILE_HEADERS, abnormalRows);

  const summarySheet = workbook.addWorksheet('差异汇总');
  summarySheet.columns = [{ width: 30 }, { width: 12 }, { width: 14 }, { width: 14 }, { width: 12 }, { width: 22 }, { width: 22 }];
  const amountCell = (cents, pending) => `${safeCentsText(cents)}${pending ? `（待补价${pending}项）` : ''}`;
  const pushRow = values => summarySheet.addRow(values);
  pushRow(['差异汇总', `口径：${summary?.scopeLabel || '整轮实物'}`]);
  summarySheet.getRow(1).font = { bold: true };
  const headerRow = ['项目', 'SKU数', '账面件数', '实盘件数', '差异件数', '零售差异金额(元)', '进货差异成本(元)'];
  pushRow(headerRow); summarySheet.getRow(2).font = { bold: true };
  if (summary?.totals) {
    const totals = summary.totals;
    pushRow(['合计', totals.skuCount, totals.bookUnits, totals.physicalUnits, totals.differenceUnits ?? summary.totalRow?.differenceUnits ?? '',
      amountCell(totals.retailDifferenceCents, totals.retailPendingCount), amountCell(totals.costDifferenceCents, totals.costPendingCount)]);
    const gain = summary.gainLoss?.gain, loss = summary.gainLoss?.loss;
    if (gain) pushRow(['盘盈合计', gain.skuCount, gain.bookUnits, gain.physicalUnits, gain.differenceUnits ?? '',
      amountCell(gain.retailDifferenceCents, gain.retailPendingCount), amountCell(gain.costDifferenceCents, gain.costPendingCount)]);
    if (loss) pushRow(['盘亏合计', loss.skuCount, loss.bookUnits, loss.physicalUnits, loss.differenceUnits ?? '',
      amountCell(loss.retailDifferenceCents, loss.retailPendingCount), amountCell(loss.costDifferenceCents, loss.costPendingCount)]);
    pushRow([]);
    pushRow(['分类汇总', 'SKU数', '账面件数', '实盘件数', '差异件数', '零售差异金额(元)', '进货差异成本(元)']);
    const catHeaderIndex = summarySheet.rowCount; summarySheet.getRow(catHeaderIndex).font = { bold: true };
    for (const row of summary.rows || []) {
      pushRow([row.categoryLabel, row.skuCount, row.bookUnits, row.physicalUnits, row.differenceUnits,
        amountCell(row.retailDifferenceCents, row.retailPendingCount), amountCell(row.costDifferenceCents, row.costPendingCount)]);
    }
    if (summary.totalRow) {
      const row = summary.totalRow;
      pushRow(['合计', row.skuCount, row.bookUnits, row.physicalUnits, row.differenceUnits,
        amountCell(row.retailDifferenceCents, row.retailPendingCount), amountCell(row.costDifferenceCents, row.costPendingCount)]);
    }
    pushRow([]);
    pushRow(['待处理 / 排除项', 'SKU数', '数量说明', '', '', '', '']);
    summarySheet.getRow(summarySheet.rowCount).font = { bold: true };
    pushRow(['漏扫未核实', summary.unconfirmedMissing?.skuCount ?? 0, `账面 ${summary.unconfirmedMissing?.bookUnits ?? 0} 件`]);
    pushRow(['陌生商品', summary.strangers?.skuCount ?? 0, `实盘 ${summary.strangers?.physicalUnits ?? 0} 件（不混入普通盘盈）`]);
    pushRow(['服务 / 排除项', summary.serviceExcluded?.skuCount ?? 0, `账面 ${summary.serviceExcluded?.bookUnits ?? 0} 件`]);
    pushRow(['属性待确认', summary.pendingAttribute?.skuCount ?? 0, '商品类型/属性未确认，不混入合计']);
  } else {
    pushRow(['缺差异汇总数据', '', '', '', '', '', '']);
    pushRow(['说明', '该归档缺少 reconcileSnapshot，无法生成分类汇总；请查看差异比对冻结明细。']);
  }
  return workbook.xlsx.writeBuffer();
}

async function createExcelBuffer(report) {
  let ExcelJS;
  try { ExcelJS = require('exceljs'); }
  catch { throw new Error('ExcelJS 未安装；项目运行依赖中已声明 exceljs。'); }
  if (report.exportTemplate === 'records-six') return createRecordsSixWorkbook(report, ExcelJS);
  const workbook = new ExcelJS.Workbook();
  workbook.creator = '羽落星城盘点';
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

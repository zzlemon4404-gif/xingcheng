'use strict';

// 第05页 差异对账：PRD v2.0 §6 定版口径。
// 门店级实盘以 coverageCells 的 quantity 与 05 持久化确认标记为准，不依赖货位 complete 标志
// （JD 导入商品 locationKnowledge 为 unknown，原生 coverageState.complete 恒为 false）。
const { createHash } = require('node:crypto');
const Inventory = require('./inventory');
const Decimal = require('./decimal');
const { CommandError } = require('../main/errors');

const SOURCE = 'reconcile';
const MILLI = 1000;
const COLUMNS = Object.freeze([
  '序号', '条码', '款号', '品名', '品类', '账面数量', '实盘数量', '差异', '零售价',
  '差异金额', '进货价', '差异成本', '状态', '处理提示', '异常标注', '备注', '核对'
]);
const STATUSES = Object.freeze(['相符', '盘盈', '盘亏', '漏扫', '陌生', '未处理']);
const MARK_OPTIONS = Object.freeze(['特别标注', '疑似卖出', '回架核对', '少货待查', '多货待查', '待确认']);

function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
}
function hash(value) { return createHash('sha256').update(stableStringify(value)).digest('hex'); }
function parseJson(text, fallback) {
  try { return text == null ? fallback : JSON.parse(text); } catch { return fallback; }
}
function cleanDecimal(value) { return value === undefined || value === null || value === '' ? null : String(value); }
function priceCentsOf(decimal) { return decimal == null ? null : Decimal.quantityPriceCents(MILLI, decimal); }
function amountCents(diffMilli, decimal) { return diffMilli == null || decimal == null ? null : Decimal.quantityPriceCents(diffMilli, decimal); }
function unitsFromMilli(milli) { return milli == null ? null : Number((milli / MILLI).toFixed(3)); }
function hasTable(database, name) {
  return Boolean(database.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(name));
}
function categoryMaps(database) {
  const list = database.prepare(`SELECT category_id AS categoryId, name, parent_id AS parentId, sort_order AS sortOrder
    FROM category WHERE is_active=1 ORDER BY sort_order, name`).all();
  const byId = new Map(list.map(item => [item.categoryId, item]));
  const pathOf = id => {
    const names = [];
    let cursor = byId.get(id);
    const seen = new Set();
    while (cursor && !seen.has(cursor.categoryId)) {
      seen.add(cursor.categoryId);
      names.unshift(cursor.name);
      cursor = cursor.parentId ? byId.get(cursor.parentId) : null;
    }
    return names.length ? names.join('/') : null;
  };
  const pairOf = (id, fallbackPath) => {
    const names = [];
    let cursor = byId.get(id);
    const seen = new Set();
    while (cursor && !seen.has(cursor.categoryId)) {
      seen.add(cursor.categoryId);
      names.unshift({ id: cursor.categoryId, name: cursor.name });
      cursor = cursor.parentId ? byId.get(cursor.parentId) : null;
    }
    if (!names.length) {
      const parts = String(fallbackPath || '').split('/').filter(Boolean);
      return { level1Id: null, level1: parts[0] || '未分类', level2Id: null, level2: parts.length > 1 ? parts[parts.length - 1] : null, path: fallbackPath || null };
    }
    const root = names[0];
    const leaf = names[names.length - 1];
    return {
      level1Id: root.id, level1: root.name,
      level2Id: names.length > 1 ? leaf.id : null,
      level2: names.length > 1 ? names.slice(1).map(item => item.name).join('/') : null,
      path: names.map(item => item.name).join('/')
    };
  };
  return { list, byId, pathOf, pairOf, tree: list.map(item => ({ ...item, path: pathOf(item.categoryId), level: item.parentId ? 2 : 1 })) };
}
function loadFlowQuantities(database) {
  if (!hasTable(database, 'scan_flow')) return { present: false, byProduct: new Map() };
  const byProduct = new Map();
  for (const row of database.prepare('SELECT product_id, quantity FROM scan_flow WHERE deleted_at IS NULL').all()) {
    if (row.product_id) byProduct.set(row.product_id, (byProduct.get(row.product_id) || 0) + row.quantity);
  }
  return { present: true, byProduct };
}
function cellsForProduct(round, productId) {
  // 按 locationId 去重，兼容历史覆盖记录键差异。
  const byLocation = new Map();
  for (const cell of Object.values(round.coverageCells || {})) {
    if (cell.productId !== productId) continue;
    const key = cell.locationId == null ? '__unassigned__' : String(cell.locationId);
    const prior = byLocation.get(key);
    if (!prior) { byLocation.set(key, cell); continue; }
    const priorTime = String(prior.lastCountAt || '');
    const nextTime = String(cell.lastCountAt || '');
    if ((cell.physicalQtyUnits !== null && prior.physicalQtyUnits === null) || nextTime >= priorTime) byLocation.set(key, cell);
  }
  return [...byLocation.values()];
}
function computeRowFingerprint(basis) {
  return hash({
    productId: basis.productId, hasLedger: basis.hasLedger, bookQtyMilli: basis.bookQtyMilli,
    physicalQtyUnits: basis.physicalQtyUnits, status: basis.status,
    retailPriceDecimal: basis.retailPriceDecimal, costPriceDecimal: basis.costPriceDecimal,
    productKind: basis.productKind, identityStatus: basis.identityStatus, attribute: basis.attribute,
    categoryId: basis.categoryId, categoryPath: basis.categoryPath,
    productName: basis.productName, skuCode: basis.skuCode, barcode: basis.barcode
  });
}
function processingHint(row, roundState) {
  const scanning = roundState === 'open';
  const qty = row.physicalQtyUnits == null ? null : Math.abs(unitsFromMilli(row.differenceQtyMilli) || 0);
  let text = '';
  if (row.status === '相符') {
    text = row.implicitZero ? '账面为 0 且未扫到，数量一致' : row.reviewState === 'invalidated' ? '数量一致；商品信息或价格已变，请重新核对' : '数量一致';
  } else if (row.status === '盘盈') {
    text = scanning ? `超账面 ${qty ?? ''} 件：检查多扫、重复扫` : `多货 ${qty ?? ''} 件：核实串码、来源或营业漏记后核对`;
  } else if (row.status === '盘亏') {
    text = row.confirmedMissing ? '已确认无货记 0，计入盘亏，请核对' : scanning ? `少 ${qty ?? ''} 件：检查是否漏扫` : `少货 ${qty ?? ''} 件：核实少货、回架或漏扫后核对`;
  } else if (row.status === '漏扫') {
    text = scanning ? '一次没扫到：去扫码页补扫，或确认无货后点核对' : '未扫到：核实无货还是漏扫；确认无货点核对，有货补扫或修正';
  } else if (row.status === '陌生') {
    text = row.strangerKind === 'new-entry' ? '新补录商品，保留陌生属性，不自动加账面'
      : row.strangerKind === 'no-ledger-known' ? '已知档案本轮无账面，核实来源，不自动并入盘盈'
        : '未知条码，未入本轮账面；补录或核对后保留陌生属性';
  } else if (row.isServiceExcluded) {
    text = '服务/课程项，不计入实物差异与实物汇总';
  } else {
    text = `属性未确认为实物（当前：${row.attribute || '待确认'}），请授权确认属性后核对`;
  }
  if (row.reviewState === 'invalidated') text += '；核对依据已变化需重核';
  else if (row.isReviewed && !['相符', '服务'].includes(row.status) && !(row.status === '未处理' && row.isServiceExcluded)) text += '；已核对';
  if (row.missingRetailPrice && !row.isServiceExcluded) text += '；零售价待补';
  if (row.missingCostPrice && !row.isServiceExcluded) text += '；进货价待补';
  if (row.openHoldUnits > 0) text += `；待核实挂单 ${row.openHoldUnits} 件（未扣减）`;
  if (row.confirmedSaleUnits > 0) text += `；已确认销售 ${row.confirmedSaleUnits} 件`;
  if (row.pendingReasons?.length) text += '；营业变动需核实';
  if (row.flowMismatch && !row.confirmedSaleUnits) text += '；原扫码合计与有效实盘不同';
  return text;
}
function buildRow(pid, seq, context) {
  const { round, roundState, metaById, dbById, catInfo, flow } = context;
  const product = round.products[pid] || {};
  const dbRow = dbById.get(pid) || {};
  const meta = metaById.get(pid) || {};
  const ledger = round.ledgerItems[pid] || null;
  const hasLedger = Boolean(ledger && ledger.bookQtyMilli !== null && ledger.bookQtyMilli !== undefined);
  const originalBookQtyMilli = hasLedger ? ledger.bookQtyMilli : null;
  const bookQtyMilli = hasLedger ? Inventory.expectedQtyMilli(round, pid) : null;
  const displayBookMilli = hasLedger ? bookQtyMilli : 0;
  const movements = (round.businessEvents || []).filter(event => event.productId === pid);
  const openHoldUnits = movements.filter(event => event.movementType === 'hold' && event.resolutionState === 'open')
    .reduce((sum, event) => sum + (event.physicalQtyUnits || 0), 0);
  const confirmedSales = movements.filter(event => event.movementType === 'sale' && event.status === 'confirmed');
  const confirmedSaleUnits = confirmedSales.reduce((sum, event) => sum + (event.physicalQtyUnits || 0), 0);
  const pendingReasons = movements.filter(event => event.pendingReason || event.status === 'pending')
    .map(event => event.pendingReason || 'MOVEMENT_REQUIRES_REVIEW');
  const kind = dbRow.product_kind || product.productKind || 'unknown';
  const identityStatus = meta.identityStatus || product.identityStatus || (kind === 'unknown' ? 'unverified' : 'verified');
  const attribute = meta.attribute ?? (kind === 'service' ? '服务' : kind === 'physical' ? '实物' : null);
  const isServiceExcluded = kind === 'service' || attribute === '服务' || attribute === '课程';
  const categoryId = dbRow.category_id || product.categoryId || ledger?.categoryId || null;
  const fallbackPath = product.categoryPath || ledger?.categoryPath || meta.categoryPath || null;
  const cat = catInfo.pairOf(categoryId, fallbackPath);
  const productName = dbRow.product_name ?? ledger?.productName ?? product.productName ?? '未命名商品';
  const skuCode = dbRow.sku_code ?? product.skuCode ?? ledger?.skuCode ?? null;
  const barcode = String(product.barcode || ledger?.barcode || meta.barcode || '');
  const retailDecimal = cleanDecimal(ledger?.retailPriceDecimal ?? dbRow.retail_price_decimal ?? null);
  const costDecimal = cleanDecimal(ledger?.costPriceDecimal ?? dbRow.cost_price_decimal ?? null);

  const cells = cellsForProduct(round, pid);
  const knownCells = cells.filter(cell => Number.isSafeInteger(cell.physicalQtyUnits));
  const cellSum = knownCells.length ? knownCells.reduce((sum, cell) => sum + cell.physicalQtyUnits, 0) : null;
  const reconcileItem = (round.reconcileItems || {})[pid] || {};
  const hasCellCount = knownCells.some(cell => cell.physicalQtyUnits > 0) ||
    knownCells.some(cell => cell.physicalQtyUnits === 0 && cell.verifiedComplete) ||
    Boolean(reconcileItem.physicalConfirmed) || confirmedSales.some(event => event.isInCountProjection && cellSum !== null);

  const isStranger = !hasLedger || meta.newEntry === true;
  const unknownQty = (round.unknownScanEvents || [])
    .filter(event => event.productId === pid && !event.reversedByEventId)
    .reduce((sum, event) => sum + (event.physicalQtyUnits || 0), 0);
  const flowQty = flow.present ? (flow.byProduct.get(pid) ?? null) : null;

  let status, physicalQtyUnits = null, differenceQtyMilli = null, implicitZero = false, confirmedMissing = false;
  if (isStranger) {
    status = '陌生';
    const cellPhysical = knownCells.length ? (cellSum || 0) : 0;
    const combinedPhysical = cellPhysical + (unknownQty > 0 ? unknownQty : 0);
    physicalQtyUnits = combinedPhysical > 0 ? combinedPhysical
      : flowQty !== null && flowQty > 0 ? flowQty
        : (cellSum ?? (reconcileItem.physicalConfirmed ? 0 : null));
    differenceQtyMilli = physicalQtyUnits == null ? null : physicalQtyUnits * MILLI - displayBookMilli;
  } else if (isServiceExcluded) {
    status = '未处理';
    physicalQtyUnits = cellSum;
  } else if (kind !== 'physical' || identityStatus !== 'verified' || attribute === '其他') {
    status = '未处理';
    physicalQtyUnits = cellSum;
  } else if (!hasCellCount) {
    if (bookQtyMilli === 0) {
      status = '相符';
      physicalQtyUnits = 0;
      implicitZero = true;
      differenceQtyMilli = 0;
    } else {
      status = '漏扫';
      physicalQtyUnits = null;
      differenceQtyMilli = null;
    }
  } else {
    physicalQtyUnits = cellSum;
    differenceQtyMilli = physicalQtyUnits * MILLI - bookQtyMilli;
    status = differenceQtyMilli < 0 ? '盘亏' : differenceQtyMilli > 0 ? '盘盈' : '相符';
    confirmedMissing = physicalQtyUnits === 0 && Boolean(reconcileItem.missingZeroConfirmedAt);
  }

  const review = (round.reviews || {})[pid] || null;
  const nativeFp = Inventory.basisFingerprint(round, pid);
  const basisCore = {
    productId: pid, hasLedger, bookQtyMilli, physicalQtyUnits, status,
    retailPriceDecimal: retailDecimal, costPriceDecimal: costDecimal,
    productKind: kind, identityStatus, attribute, categoryId,
    categoryPath: cat.path || fallbackPath, productName, skuCode, barcode
  };
  const fp05 = computeRowFingerprint(basisCore);
  const isReviewed = Boolean(review && review.reviewStatus === 'reviewed' &&
    (review.reconcileBasisFingerprint ? review.reconcileBasisFingerprint === fp05 : review.reviewBasisFingerprint === nativeFp));
  const reviewState = isReviewed ? 'approved'
    : (review && (review.reviewStatus === 'reviewed' || review.reviewStatus === 'stale')) ? 'invalidated' : 'none';
  const mark = reconcileItem.mark !== undefined ? reconcileItem.mark : (review?.mark ?? null) || null;
  const tags = Array.isArray(reconcileItem.tags) ? reconcileItem.tags : (Array.isArray(review?.tags) ? review.tags : []);
  const note = reconcileItem.note != null ? String(reconcileItem.note) : '';
  const strangerKind = !isStranger ? null : (meta.newEntry === true ? 'new-entry'
    : (identityStatus === 'verified' || (dbRow.product_kind && dbRow.product_kind !== 'unknown')) ? 'no-ledger-known' : 'unknown-barcode');
  const flowMismatch = flow.present && cellSum !== null && flowQty !== null && flowQty !== cellSum;
  const missingRetailPrice = retailDecimal == null;
  const missingCostPrice = costDecimal == null;
  const requiresReview = ['漏扫', '盘盈', '盘亏', '陌生'].includes(status) ||
    (status === '未处理' && !isServiceExcluded) || (status === '相符' && Boolean(mark));

  const row = {
    productId: pid, rowNumber: seq, barcode, skuCode, productName,
    categoryId, categoryPath: basisCore.categoryPath, categoryLevel1: cat.level1, categoryLevel2: cat.level2,
    categoryLevel1Id: cat.level1Id, categoryLevel2Id: cat.level2Id,
    hasLedger, implicitZero, bookQtyMilli, displayBookQtyMilli: displayBookMilli, ledgerQtyMilli: originalBookQtyMilli,
    originalBookQtyMilli, expectedQtyMilli: bookQtyMilli, openHoldUnits, confirmedSaleUnits,
    physicalQtyUnits, countedPhysicalUnits: physicalQtyUnits,
    differenceQtyMilli, physicalQtyMilli: physicalQtyUnits == null ? null : physicalQtyUnits * MILLI,
    retailPriceDecimal: retailDecimal, costPriceDecimal: costDecimal,
    retailPriceCents: priceCentsOf(retailDecimal), costPriceCents: priceCentsOf(costDecimal),
    retailDifferenceCents: amountCents(differenceQtyMilli, retailDecimal),
    costDifferenceCents: amountCents(differenceQtyMilli, costDecimal),
    missingRetailPrice, missingCostPrice,
    status, statusTag: status, productKind: kind, identityStatus, attribute, isServiceExcluded,
    strangerKind, newEntry: Boolean(meta.newEntry), confirmedMissing, missingUnconfirmed: status === '漏扫',
    mark, tags, note,
    reviewState, reviewStatus05: isReviewed ? 'reviewed' : reviewState === 'invalidated' ? 'stale' : 'unreviewed',
    isReviewed, reviewStatus: isReviewed ? 'reviewed' : reviewState === 'invalidated' ? 'stale' : 'unreviewed',
    reviewFingerprint: nativeFp, reconcileFingerprint: fp05, reviewedAt: isReviewed ? (review?.reviewedAt ?? null) : null,
    requiresReview, flowMismatch,
    pendingReasons
  };
  row.processingHint = processingHint(row, roundState);
  row.allowedActions = ['open', 'paused'].includes(roundState) ? ['reconcileReview', 'reconcileAnnotate'] : [];
  return row;
}
function computeSummary(inputRows, scopeLabel = '整轮实物') {
  const all = inputRows || [];
  const serviceRows = all.filter(row => row.isServiceExcluded);
  const strangerRows = all.filter(row => !row.isServiceExcluded && row.status === '陌生');
  const missingRows = all.filter(row => !row.isServiceExcluded && row.status === '漏扫');
  const pendingAttributeRows = all.filter(row => !row.isServiceExcluded && row.status === '未处理');
  const included = all.filter(row => !row.isServiceExcluded && ['相符', '盘盈', '盘亏'].includes(row.status));

  const packAmount = values => {
    const sum = Decimal.sumCents(values);
    return { cents: sum.knownSubtotalCents, pendingCount: sum.pendingCount };
  };
  const aggregate = (groupRows, label, meta = {}) => {
    const bookMilli = groupRows.reduce((s, r) => s + (r.bookQtyMilli ?? 0), 0);
    const physicalMilli = groupRows.reduce((s, r) => s + (r.physicalQtyMilli ?? 0), 0);
    const diffMilli = groupRows.reduce((s, r) => s + (r.differenceQtyMilli ?? 0), 0);
    const retail = packAmount(groupRows.map(r => r.retailDifferenceCents));
    const cost = packAmount(groupRows.map(r => r.costDifferenceCents));
    return {
      ...meta, categoryLabel: label, skuCount: groupRows.length,
      bookQtyMilli: bookMilli, bookUnits: unitsFromMilli(bookMilli),
      physicalQtyMilli: physicalMilli, physicalUnits: unitsFromMilli(physicalMilli),
      differenceQtyMilli: diffMilli, differenceUnits: unitsFromMilli(diffMilli),
      retailDifferenceCents: retail.cents, retailPendingCount: retail.pendingCount,
      costDifferenceCents: cost.cents, costPendingCount: cost.pendingCount
    };
  };
  const groups = new Map();
  for (const row of included) {
    const key = `${row.categoryLevel1 || '未分类'}|${row.categoryLevel2 || ''}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  const categoryRows = [...groups.values()].map(groupRows => {
    const first = groupRows[0];
    return aggregate(groupRows, first.categoryLevel2 ? `${first.categoryLevel1} / ${first.categoryLevel2}` : first.categoryLevel1, {
      level1: first.categoryLevel1, level2: first.categoryLevel2, categoryLevel1Id: first.categoryLevel1Id, categoryLevel2Id: first.categoryLevel2Id
    });
  }).sort((a, b) => a.categoryLabel.localeCompare(b.categoryLabel, 'zh-CN'));
  const total = aggregate(included, '合计');
  const gainRows = included.filter(r => (r.differenceQtyMilli || 0) > 0);
  const lossRows = included.filter(r => (r.differenceQtyMilli || 0) < 0);
  const missingBookMilli = missingRows.reduce((s, r) => s + (r.bookQtyMilli || 0), 0);

  return {
    scopeLabel,
    isWholeRound: scopeLabel === '整轮实物',
    totals: total,
    rows: categoryRows,
    totalRow: total,
    gainLoss: { gain: aggregate(gainRows, '盘盈合计'), loss: aggregate(lossRows, '盘亏合计'), net: total },
    unconfirmedMissing: {
      skuCount: missingRows.length, bookQtyMilli: missingBookMilli, bookUnits: unitsFromMilli(missingBookMilli),
      productIds: missingRows.map(r => r.productId)
    },
    strangers: {
      skuCount: strangerRows.length,
      physicalUnits: strangerRows.reduce((s, r) => s + (r.physicalQtyUnits || 0), 0),
      productIds: strangerRows.map(r => r.productId)
    },
    serviceExcluded: {
      skuCount: serviceRows.length,
      bookUnits: unitsFromMilli(serviceRows.reduce((s, r) => s + (r.bookQtyMilli || 0), 0))
    },
    pendingAttribute: {
      skuCount: pendingAttributeRows.length,
      productIds: pendingAttributeRows.map(r => r.productId)
    }
  };
}
function unresolvedStrangerRows(round) {
  const groups = new Map();
  for (const event of round.unknownScanEvents || []) {
    if (event.resolvedProductId) continue;
    if (event.productId && (round.products[event.productId] || round.ledgerItems[event.productId])) continue;
    if (!event.barcodeRaw) continue;
    const code = String(event.barcodeRaw);
    if (!groups.has(code)) groups.set(code, { barcode: code, qty: 0, eventIds: [] });
    const group = groups.get(code);
    group.qty += Number(event.physicalQtyUnits || 0);
    group.eventIds.push(event.eventId);
  }
  return [...groups.values()].map(group => {
    const reviewFingerprint = hash({ barcode: group.barcode, qty: group.qty, eventIds: [...group.eventIds].sort() });
    const row = {
      productId: `unmatched-stranger:${group.barcode}`, rowKey: `unmatched-stranger:${group.barcode}`,
      isUnresolvedStranger: true, unmatchedEventIds: [...group.eventIds],
      barcode: group.barcode, skuCode: null, productName: `未关联陌生条码 ${group.barcode}`,
      categoryId: null, categoryPath: null, categoryLevel1: '未分类', categoryLevel2: null,
      categoryLevel1Id: null, categoryLevel2Id: null,
      hasLedger: false, implicitZero: false, bookQtyMilli: null, displayBookQtyMilli: 0, ledgerQtyMilli: null,
      physicalQtyUnits: group.qty, countedPhysicalUnits: group.qty,
      differenceQtyMilli: group.qty * MILLI, physicalQtyMilli: group.qty * MILLI,
      retailPriceDecimal: null, costPriceDecimal: null, retailPriceCents: null, costPriceCents: null,
      retailDifferenceCents: null, costDifferenceCents: null, missingRetailPrice: true, missingCostPrice: true,
      status: '陌生', statusTag: '陌生', productKind: 'unknown', identityStatus: 'unverified', attribute: null,
      isServiceExcluded: false, strangerKind: 'unknown-barcode', newEntry: false, confirmedMissing: false,
      missingUnconfirmed: false, mark: null, tags: [], note: '',
      reviewState: 'none', reviewStatus05: 'unreviewed', isReviewed: false, reviewStatus: 'unreviewed',
      reviewFingerprint, reconcileFingerprint: reviewFingerprint, reviewedAt: null, requiresReview: true, flowMismatch: false, pendingReasons: []
    };
    row.processingHint = round.state === 'open'
      ? '未知条码尚未关联商品档案：点击「补录并关联」后保留陌生属性并核对'
      : '未知条码尚未关联商品档案：请先点「还没扫完」回扫码中补录关联后再核对';
    row.allowedActions = round.state === 'open' ? ['resolveUnmatched'] : [];
    return row;
  });
}
function allReconcileRows(database, round) {
  const metaById = new Map(database.prepare('SELECT product_id, metadata_json FROM product').all()
    .map(row => [row.product_id, parseJson(row.metadata_json, {})]));
  const dbById = new Map(database.prepare('SELECT * FROM product').all().map(row => [row.product_id, row]));
  const catInfo = categoryMaps(database);
  const flow = loadFlowQuantities(database);
  const ids = [...new Set([...(round.productIds || []), ...Object.keys(round.products || {}), ...Object.keys(round.ledgerItems || {})])]
    .filter(id => round.products[id] || round.ledgerItems[id]);
  const context = { round, roundState: round.state, metaById, dbById, catInfo, flow };
  return [...ids.map((pid, index) => buildRow(pid, index + 1, context)), ...unresolvedStrangerRows(round)]
    .map((row, index) => ({ ...row, rowNumber: index + 1 }));
}
function decorateReconcileModel(result, { database, round, permission = { unlocked: true, hasPassword: false } }) {
  const products = allReconcileRows(database, round);
  const flow = loadFlowQuantities(database);

  const legacyById = new Map((result.products || []).map(row => [row.productId, row]));
  result.products = products.map(row => ({ ...(legacyById.get(row.productId) || {}), ...row }));
  const catInfo = categoryMaps(database);
  result.categoryTree = catInfo.tree;
  result.categories = catInfo.list.map(({ categoryId, name, parentId }) => ({ categoryId, name, parentId }));
  result.columns = [...COLUMNS];
  result.statuses = [...STATUSES];
  result.markOptions = [...MARK_OPTIONS];
  result.reconcileSummary = computeSummary(products, '整轮实物');

  const requiredRows = products.filter(row => row.requiresReview);
  const requiredReviewed = requiredRows.filter(row => row.isReviewed).length;
  const unverifiedMissingCount = products.filter(row => row.status === '漏扫').length;
  const unreviewedRows = products.filter(row => row.requiresReview && !row.isReviewed);
  const unreviewedNonMissing = unreviewedRows.filter(row => row.status !== '漏扫');
  const unreviewedCounts = { 盘盈: 0, 盘亏: 0, 陌生: 0, 未处理: 0, 带标注相符: 0 };
  for (const row of unreviewedNonMissing) {
    if (row.status === '相符') unreviewedCounts.带标注相符 += 1;
    else if (Object.hasOwn(unreviewedCounts, row.status)) unreviewedCounts[row.status] += 1;
  }
  const roundState = round.state;
  const blockingReasons = [];
  if (roundState === 'open') blockingReasons.push('当前仍是「扫码中」，请先点击「扫完了」进入「已扫完」阶段。');
  if (unverifiedMissingCount > 0) blockingReasons.push(`还有 ${unverifiedMissingCount} 项漏扫未核实（确认无货后才能记 0，有货请补扫或授权修正）。`);
  if (unreviewedNonMissing.length > 0) {
    const detail = Object.entries(unreviewedCounts).filter(([, n]) => n > 0).map(([k, n]) => `${k} ${n}`).join('、');
    blockingReasons.push(`还有 ${unreviewedNonMissing.length} 项异常未核对或核对已失效（${detail}）。`);
  }
  result.reviewProgress = {
    requiredCount: requiredRows.length,
    requiredReviewedCount: requiredReviewed,
    requiredPendingCount: requiredRows.length - requiredReviewed,
    reviewedTotal: products.filter(row => row.isReviewed).length,
    unreviewedCount: products.filter(row => !row.isReviewed && !row.isServiceExcluded).length,
    serviceExcludedCount: products.filter(row => row.isServiceExcluded).length,
    percent: requiredRows.length ? Math.round((requiredReviewed / requiredRows.length) * 100) : 100,
    label: `核对进度：应核对已核 ${requiredReviewed} / ${requiredRows.length} 项`
  };
  result.gateStatus = {
    canFinish: roundState === 'paused' && blockingReasons.length === 0,
    roundState,
    stageLabel: roundState === 'open' ? '扫码中' : roundState === 'paused' ? '已扫完' : roundState === 'completed' ? '已结束' : roundState,
    unverifiedMissingCount,
    unreviewedExceptionCount: unreviewedNonMissing.length,
    unreviewedCounts,
    blockingReasons,
    canReview: ['open', 'paused'].includes(roundState),
    isReadOnly: !['open', 'paused'].includes(roundState)
  };
  const divergentRows = products.filter(row => row.flowMismatch);
  result.upstreamStatus = {
    upstream03Connected: false,
    flowTablePresent: flow.present,
    state: !flow.present ? 'canonical-only' : divergentRows.length ? 'diverged' : 'flow-consistent-unverified',
    divergentSkuCount: divergentRows.length,
    divergentProductIds: divergentRows.map(row => row.productId),
    message: !flow.present
      ? '当前分支使用已提交的 canonical 覆盖与 count_event 数据；03 新扫码流水表（未合并）尚未接入本分支，联动以合并后联调为准。'
      : divergentRows.length
        ? `03 流水与门店对账实盘有 ${divergentRows.length} 项合计差异（如 05 授权修正或 03 补录未回填）。05 明细与汇总以门店对账实盘为准；03 跨页自动回填接口尚未接通。`
        : '03 流水表已存在且当前合计一致；03 新扫码流水跨页联动尚未接通（待合并后联调验收，不标记为已接通）。'
  };
  result.permission = permission;
  // 兼容旧 readModel summary 位置：只保留必要汇总字段，05 汇总完整字段见 reconcileSummary。
  result.summary = {
    ...(result.summary || {}),
    totalSkus: products.length,
    ledgerQtyMilli: products.reduce((s, r) => s + (r.bookQtyMilli || 0), 0),
    completeCountPhysicalUnits: products.reduce((s, r) => s + (r.physicalQtyUnits || 0), 0),
    differenceQtyMilli: result.reconcileSummary.totals.differenceQtyMilli
  };
  return result;
}

// ---------- 05 写操作（仅在 payload.source === 'reconcile' 时进入） ----------

function failResult(round, code, message, field) {
  return { round, response: { ok: false, error: { code, message, ...(field ? { field } : {}), retryable: code === 'CONFLICT' || code === 'PERMISSION' }, revision: round.revision } };
}
function executeEnvelope(round, payload, command, fn) {
  const requestId = payload.requestId;
  if (typeof requestId !== 'string' || !requestId.trim() || requestId.length > 128) {
    return failResult(round, 'VALIDATION', 'requestId 必填且不能超过 128 个字符。');
  }
  if (!Number.isSafeInteger(payload.expectedRevision) || payload.expectedRevision < 0) {
    return failResult(round, 'VALIDATION', 'expectedRevision 必须是非负安全整数。');
  }
  const body = { ...payload };
  delete body.requestId; delete body.expectedRevision;
  const payloadFingerprint = hash({ command, body });
  const receipts = round.commandReceipts || {};
  if (receipts[requestId]) {
    if (receipts[requestId].payloadFingerprint !== payloadFingerprint) {
      return failResult(round, 'IDEMPOTENCY_KEY_REUSED', '同一 requestId 不能提交不同载荷。');
    }
    return { round, response: { ...structuredClone(receipts[requestId].response), replayed: true } };
  }
  if (payload.expectedRevision !== round.revision) {
    return failResult(round, 'CONFLICT', `版本已变化（当前 ${round.revision}），请重新读取后提交。`);
  }
  const draft = structuredClone(round);
  draft.commandReceipts = draft.commandReceipts || {};
  const outcome = fn(draft);
  if (!outcome.ok) return failResult(round, outcome.code, outcome.message, outcome.field);
  draft.revision += 1;
  const response = { ok: true, data: outcome.data, revision: draft.revision };
  draft.commandReceipts[requestId] = { payloadFingerprint, response: structuredClone(response) };
  return { round: draft, response };
}
function targetsFromPayload(payload, mode) {
  if (Array.isArray(payload.items)) {
    return payload.items.map(item => ({
      productId: item.productId,
      reviewFingerprint: item.reviewFingerprint ?? null
    }));
  }
  return [{ productId: payload.productId, reviewFingerprint: payload.reviewFingerprint ?? null }];
}
function applyPhysicalTarget(round, productId, targetUnits, { scopeId: preferredScope, reason, kind, requestId, now, createId }) {
  const product = round.products[productId];
  const cells = cellsForProduct(round, productId);
  const locationId = cells.length ? cells[0].locationId : null;
  let scopeId = preferredScope;
  const fits = id => {
    const scope = round.scopes.find(item => item.scopeId === id);
    if (!scope) return false;
    if (scope.productIds && !scope.productIds.includes(productId)) return false;
    if (scope.categoryId && !(product.categoryId === scope.categoryId || product.categoryPath === scope.categoryPath)) return false;
    if (scope.scopeType === 'location' && scope.locationId !== locationId) return false;
    return true;
  };
  if (!fits(scopeId)) {
    scopeId = round.scopes.find(s => ['open', 'queued', 'paused'].includes(s.status) && fits(s.scopeId))?.scopeId ||
      round.scopes.find(s => fits(s.scopeId))?.scopeId || round.scopes[0]?.scopeId || null;
  }
  const ts = typeof now === 'function' ? now() : new Date().toISOString();
  const targets = new Map(cells.map(cell => [cell.locationId ?? '__unassigned__', { locationId: cell.locationId, qty: 0, existing: cell }]));
  targets.set(locationId ?? '__unassigned__', { locationId, qty: targetUnits, existing: cells.find(c => (c.locationId ?? '__unassigned__') === (locationId ?? '__unassigned__')) || null });
  const eventIds = [];
  for (const entry of targets.values()) {
    const prev = entry.existing;
    const beforeQty = prev && Number.isSafeInteger(prev.physicalQtyUnits) ? prev.physicalQtyUnits : null;
    const eventType = targetUnits === 0 && (beforeQty === null || kind === 'missing-zero-confirm') ? 'confirm-zero' : 'set-total';
    const eventId = createId();
    const key = `${productId}\u0000${entry.locationId === null ? '\u0000unassigned' : entry.locationId}`;
    round.coverageCells[key] = {
      productId, locationId: entry.locationId, physicalQtyUnits: entry.qty, scopeId,
      coverageState: 'complete', verifiedComplete: true, completedAt: ts, lastCountAt: ts, lastEventId: eventId
    };
    const event = {
      eventId, requestId, occurredAt: ts, recordedAt: ts, originalEventId: null,
      eventType, productId, barcodeRaw: product.barcode || '', quantityMilli: entry.qty * MILLI,
      physicalQtyUnits: entry.qty, scopeId, locationId: entry.locationId,
      beforePhysicalQtyUnits: beforeQty, afterPhysicalQtyUnits: entry.qty,
      beforeVerifiedComplete: Boolean(prev?.verifiedComplete), afterVerifiedComplete: true,
      reason: reason || null, reviewStatus: 'confirmed', source: SOURCE, correctionKind: kind,
      scanCountImpact: 0
    };
    round.countEvents.push(event);
    eventIds.push(eventId);
  }
  round.reconcileItems = round.reconcileItems || {};
  round.reconcileItems[productId] = {
    ...(round.reconcileItems[productId] || {}),
    physicalConfirmed: true, adjustedAt: ts, lastCorrectionReason: reason || null, lastCorrectionEventIds: eventIds
  };
  return { scopeId, locationId, eventIds, physicalUnits: targetUnits };
}
function markReviewed(round, pid, payload, context, metaById, dbById, catInfo) {
  const fp = Inventory.basisFingerprint(round, pid);
  const row = buildRow(pid, 1, { round, roundState: round.state, metaById, dbById, catInfo, flow: { present: false, byProduct: new Map() } });
  const ts = context.now();
  const reconcileItem = round.reconcileItems[pid] || {};
  const mark = reconcileItem.mark !== undefined ? reconcileItem.mark : (payload.mark !== undefined ? payload.mark : (row.mark || null));
  const tags = reconcileItem.tags || (Array.isArray(payload.tags) ? payload.tags : row.tags) || [];
  round.reviews[pid] = {
    reviewStatus: 'reviewed', decision: 'approved',
    reviewBasisFingerprint: fp, reconcileBasisFingerprint: row.reconcileFingerprint,
    reconcileReviewed: true, reviewedAt: ts,
    reviewNote: payload.reason != null ? String(payload.reason) : (reconcileItem.note || null),
    mark: mark || null, tags: [...tags]
  };
  round.reviewEvents = round.reviewEvents || [];
  round.reviewEvents.push({
    eventId: context.createId(), requestId: payload.requestId, productId: pid,
    reviewStatus: 'reviewed', decision: 'approved', reviewBasisFingerprint: fp,
    reviewedAt: ts, occurredAt: ts, mark: mark || null, tags: [...tags],
    reviewNote: payload.reason != null ? String(payload.reason) : (reconcileItem.note || null)
  });
  return row;
}
function reviewHandler(command, database, round, payload, context) {
  if (!['open', 'paused'].includes(round.state)) return { code: 'ROUND_LOCKED', message: '已结束或作废轮次只读，不能修改核对、标注或备注。' };
  const mode = payload.mode || 'review';
  const metaById = new Map(database.prepare('SELECT product_id, metadata_json FROM product').all()
    .map(row => [row.product_id, parseJson(row.metadata_json, {})]));
  const dbById = new Map(database.prepare('SELECT * FROM product').all().map(row => [row.product_id, row]));
  const catInfo = categoryMaps(database);
  const flow = loadFlowQuantities(database);
  const buildCtx = { round, roundState: round.state, metaById, dbById, catInfo, flow };
  round.reconcileItems = round.reconcileItems || {};

  if (mode === 'annotate') {
    const pid = payload.productId;
    if (!pid || (!round.products[pid] && !round.ledgerItems[pid])) return { code: 'NOT_FOUND', message: '商品不在本轮快照中。' };
    const prev = round.reconcileItems[pid] || {};
    const mark = Object.hasOwn(payload, 'mark')
      ? (payload.mark == null || String(payload.mark).trim() === '' ? null : String(payload.mark).trim())
      : (prev.mark !== undefined ? prev.mark : (round.reviews[pid]?.mark ?? null));
    const tags = Array.isArray(payload.tags) ? [...new Set(payload.tags.map(String))] : (prev.tags || round.reviews[pid]?.tags || []);
    const note = Object.hasOwn(payload, 'note') ? String(payload.note ?? '') : (prev.note ?? '');
    round.reconcileItems[pid] = { ...prev, mark: mark || null, tags, note, updatedAt: context.now() };
    // 同步已有审核记录上的展示字段，但不改变 reviewStatus / reviewBasisFingerprint。
    if (round.reviews[pid]) { round.reviews[pid].mark = mark || null; round.reviews[pid].tags = [...tags]; }
    return { ok: true, data: { productId: pid, mode, mark: mark || null, tags, note } };
  }

  const targets = targetsFromPayload(payload, mode);
  if (!targets.length) return { code: 'VALIDATION', message: '没有可操作的商品。' };
  const seen = new Set();
  for (const item of targets) {
    if (!item.productId || (!round.products[item.productId] && !round.ledgerItems[item.productId])) {
      return { code: 'NOT_FOUND', message: `商品 ${item.productId || ''} 不在本轮快照中，本次未修改任何商品。` };
    }
    if (seen.has(item.productId)) continue;
    seen.add(item.productId);
  }

  if (mode === 'revoke') {
    const ts = context.now();
    const revoked = [];
    for (const item of targets) {
      const prev = round.reviews[item.productId];
      if (!prev || prev.reviewStatus !== 'reviewed') continue;
      delete round.reviews[item.productId];
      round.reconcileItems[item.productId] = { ...(round.reconcileItems[item.productId] || {}), reviewRevokedAt: ts };
      round.reviewEvents = round.reviewEvents || [];
      round.reviewEvents.push({
        eventId: context.createId(), requestId: payload.requestId, productId: item.productId,
        reviewStatus: 'pending', decision: 'pending', reviewBasisFingerprint: Inventory.basisFingerprint(round, item.productId),
        occurredAt: ts, reviewedAt: null, mark: prev.mark ?? null, tags: prev.tags || [], reason: payload.reason || '撤销核对', reviewNote: payload.reason || '撤销核对'
      });
      revoked.push(item.productId);
    }
    return { ok: true, data: { mode, revokedProductIds: revoked, revokedCount: revoked.length } };
  }

  // mode === 'review'：先全量预检，再统一写入，杜绝半批提交。
  const isBatch = Array.isArray(payload.items) && targets.length > 1;
  const prelim = targets.map(item => ({ ...item, row: buildRow(item.productId, 1, buildCtx) }));
  for (const item of prelim) {
    const nativeFp = item.row.isUnresolvedStranger ? item.row.reconcileFingerprint : Inventory.basisFingerprint(round, item.productId);
    if (item.reviewFingerprint && item.reviewFingerprint !== item.row.reconcileFingerprint && item.reviewFingerprint !== nativeFp) {
      return { code: 'CONFLICT', message: `商品「${item.row.productName}」核对依据已变化，请刷新后重试；本次未修改任何商品。` };
    }
  }
  const confirmMissingZero = payload.confirmMissingZero === true;
  if (!confirmMissingZero && !isBatch) {
    const missingTarget = prelim.find(item => item.row.status === '漏扫');
    if (missingTarget) {
      return { code: 'VALIDATION', message: '漏扫商品必须明确确认“无货”才能把实盘记为 0；若仓库有货请返回补扫或使用授权修正实盘。' };
    }
  }

  const reviewedProductIds = [], skippedMissingProductIds = [];
  for (const item of prelim) {
    if (item.row.status === '漏扫') {
      if (!confirmMissingZero) { skippedMissingProductIds.push(item.productId); continue; }
      applyPhysicalTarget(round, item.productId, 0, {
        scopeId: payload.scopeId, reason: payload.reason || '05漏扫核实无货', kind: 'missing-zero-confirm',
        requestId: payload.requestId, now: context.now, createId: context.createId
      });
      round.reconcileItems[item.productId] = {
        ...(round.reconcileItems[item.productId] || {}), missingZeroConfirmedAt: context.now(), physicalConfirmed: true
      };
      const afterZero = buildRow(item.productId, 1, { ...buildCtx, round });
      if (afterZero.physicalQtyUnits !== 0 || afterZero.status !== '盘亏') {
        return { code: 'CONFLICT', message: `商品「${item.row.productName}」实盘记 0 未能写入，本次未核对任何商品。` };
      }
    }
    markReviewed(round, item.productId, payload, context, metaById, dbById, catInfo);
    reviewedProductIds.push(item.productId);
  }
  return {
    ok: true,
    data: {
      mode, reviewedProductIds, reviewedCount: reviewedProductIds.length,
      skippedMissingProductIds, skippedMissingCount: skippedMissingProductIds.length,
      confirmedMissingZero: confirmMissingZero
    }
  };
}
function adjustHandler(database, round, payload, context) {
  if (!['open', 'paused'].includes(round.state)) return { code: 'ROUND_LOCKED', message: '只有扫码中或已扫完可以授权修正实盘；已结束轮次只读。' };
  const pid = payload.productId;
  const product = round.products[pid];
  if (!product) return { code: 'NOT_FOUND', message: '商品不在本轮快照中。' };
  const dbRow = database.prepare('SELECT product_kind, metadata_json FROM product WHERE product_id=?').get(pid);
  const kind = dbRow?.product_kind || product.productKind;
  const identityStatus = parseJson(dbRow?.metadata_json, {}).identityStatus || product.identityStatus || 'unverified';
  if (kind !== 'physical' || identityStatus !== 'verified') {
    return { code: 'VALIDATION', message: '仅实物且身份已确认的商品可直接修正实盘；请先补全商品属性或关联档案。' };
  }
  if (!['set-total', 'confirm-zero'].includes(payload.action)) {
    return { code: 'VALIDATION', message: '05 授权实盘修正支持将实盘设为指定总数（set-total）或确认无货（confirm-zero）。' };
  }
  const target = payload.action === 'confirm-zero' ? 0 : payload.quantity;
  if (!Number.isSafeInteger(target) || target < 0) return { code: 'VALIDATION', message: '实盘数量必须是大于等于 0 的整数。' };
  if (!payload.reason || !String(payload.reason).trim()) return { code: 'VALIDATION', message: '授权实盘修正必须填写原因。', field: 'reason' };
  const beforeRow = buildRow(pid, 1, {
    round, roundState: round.state,
    metaById: new Map([[pid, parseJson(database.prepare('SELECT metadata_json FROM product WHERE product_id=?').get(pid)?.metadata_json, {})]]),
    dbById: new Map(database.prepare('SELECT * FROM product WHERE product_id=?').all(pid).map(r => [r.product_id, r])),
    catInfo: categoryMaps(database), flow: loadFlowQuantities(database)
  });
  const result = applyPhysicalTarget(round, pid, target, {
    scopeId: payload.scopeId,
    reason: String(payload.reason).trim(), kind: 'physical-qty-correction',
    requestId: payload.requestId, now: context.now, createId: context.createId
  });
  return {
    ok: true,
    data: {
      productId: pid, previousPhysicalQtyUnits: beforeRow.physicalQtyUnits,
      physicalQtyUnits: result.physicalUnits, correctionKind: 'physical-qty-correction',
      scanCountImpact: 0, eventIds: result.eventIds, scopeId: result.scopeId, locationId: result.locationId,
      roundState: round.state
    }
  };
}

function executeReconcileCommand(command, before, payload, context) {
  const { database, permissionService, currentBalances } = context;
  if (command === 'finishRound') {
    const gate = preflightFinishGate(database, before);
    if (gate) return failResult(before, gate.code, gate.message);
    const result = Inventory.executeRoundCommand(before, 'finishRound', payload, {
      now: context.now, createId: context.createId, ...(currentBalances ? { currentBalances } : {})
    });
    if (!result.response.ok) return result;
    if (!result.response.replayed) result.round.reconcileSnapshot = buildFrozenReconcileSnapshot(database, result.round);
    return result;
  }
  return executeEnvelope(before, payload, command, draft => {
    if (command === 'reviewItem') return reviewHandler(command, database, draft, payload, context);
    if (command === 'adjustCount') {
      if (permissionService) permissionService.assert('editLedger');
      return adjustHandler(database, draft, payload, context);
    }
    return { code: 'VALIDATION', message: '05 不支持的命令分支。' };
  });
}

// finishRound 需要复用 Inventory.executeRoundCommand 的原子归档、库存同步和 commandReceipts，
// 因此在门控预检通过后由其执行；若 expectedRevision/幂等冲突由 Inventory 返回失败。
function preflightFinishGate(database, round) {
  const rows = allReconcileRows(database, round);
  const missing = rows.filter(r => r.status === '漏扫').length;
  const unreviewed = rows.filter(r => r.requiresReview && r.status !== '漏扫' && !r.isReviewed).length;
  if (round.state !== 'paused') {
    return { code: 'ROUND_LOCKED', message: round.state === 'open' ? '当前仍是「扫码中」，请先点击「扫完了」再结束盘点；数据未作修改。' : '当前轮次状态不允许结束盘点。' };
  }
  if (missing || unreviewed) {
    return { code: 'CONFLICT', message: `不能结束盘点：未核实漏扫 ${missing} 项，未核对或核对失效异常 ${unreviewed} 项。请先处理并核对；数据未作修改。` };
  }
  return null;
}
function buildFrozenReconcileSnapshot(database, finishedRound) {
  const base = Inventory.makeReadModel(finishedRound, 'reconcile', { filters: {} });
  return decorateReconcileModel(base && base.ok !== false ? base : { products: [], summary: {} }, {
    database, round: finishedRound, permission: { unlocked: false, hasPassword: false }
  });
}
function filterReconcileModel(snapshot, filters = {}) {
  const result = structuredClone(snapshot);
  let rows = result.products || [];
  if (filters.categoryId) {
    const catRows = databaseSafeTreeIds(snapshot.categoryTree || [], filters.categoryId);
    rows = rows.filter(row => catRows.has(row.categoryId) || row.categoryPath === filters.categoryId);
  }
  if (filters.query) {
    const q = String(filters.query).toLocaleLowerCase();
    rows = rows.filter(row => `${row.barcode} ${row.skuCode || ''} ${row.productName || ''} ${row.categoryPath || ''} ${row.productId}`.toLocaleLowerCase().includes(q));
  }
  result.products = rows;
  result.filtersApplied = { ...filters };
  if (Object.keys(filters).length) result.filteredSummary = computeSummary(rows, '筛选范围实物');
  return result;
}
function databaseSafeTreeIds(tree, rootId) {
  const ids = new Set([rootId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const item of tree) {
      if (item.parentId && ids.has(item.parentId) && !ids.has(item.categoryId)) { ids.add(item.categoryId); changed = true; }
    }
  }
  return ids;
}

function decorateEmptyReconcile(result) {
  result.columns = [...COLUMNS];
  result.statuses = [...STATUSES];
  result.markOptions = [...MARK_OPTIONS];
  result.categoryTree = result.categoryTree || [];
  result.reconcileSummary = computeSummary([], '整轮实物');
  result.reviewProgress = { requiredCount: 0, requiredReviewedCount: 0, requiredPendingCount: 0, reviewedTotal: 0, unreviewedCount: 0, serviceExcludedCount: 0, percent: 100, label: '核对进度：应核对已核 0 / 0 项' };
  result.gateStatus = { canFinish: false, roundState: null, stageLabel: '无活动轮次', unverifiedMissingCount: 0, unreviewedExceptionCount: 0, unreviewedCounts: { 盘盈: 0, 盘亏: 0, 陌生: 0, 未处理: 0, 带标注相符: 0 }, blockingReasons: ['当前没有正在进行的盘点轮次。'], canReview: false, isReadOnly: true };
  result.upstreamStatus = { upstream03Connected: false, flowTablePresent: false, state: 'canonical-only', divergentSkuCount: 0, divergentProductIds: [], message: '当前无活动轮次；03 新扫码流水联动仍待合并后联调。' };
  result.permission = { unlocked: false, hasPassword: false };
  return result;
}

module.exports = {
  SOURCE, COLUMNS, STATUSES, MARK_OPTIONS,
  decorateReconcileModel, decorateEmptyReconcile, computeSummary, buildRow,
  executeReconcileCommand, preflightFinishGate, buildFrozenReconcileSnapshot, filterReconcileModel
};

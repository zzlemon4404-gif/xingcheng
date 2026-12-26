'use strict';

const { createHash, randomUUID } = require('node:crypto');
const { ProductKind, ViewKey, failure, success } = require('./contracts');
const { parseDecimal, quantityPriceCents, sumCents } = require('./decimal');

const MILLI_PER_UNIT = 1000;
const INTERNAL_UNASSIGNED = '\u0000unassigned';
const COUNT_MODES = new Set(['append', 'setTotal', 'confirmZero', 'reverse', 'restore']);

function nonNegativeSafeInteger(value, name) {
  if (!Number.isSafeInteger(value) || value < 0) throw new TypeError(`${name} 必须是非负安全整数`);
  return value;
}
function iso(value, name = '时间') {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new TypeError(`${name} 必须是有效时间`);
  return date.toISOString();
}
function nowIso(options = {}) {
  const value = typeof options.now === 'function' ? options.now() : options.now ?? new Date();
  return iso(value, 'now');
}
function deepClone(value) { return structuredClone(value); }
function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}
function hash(value) { return createHash('sha256').update(stableJson(value)).digest('hex'); }
function newId(options = {}, prefix = 'EVT') {
  return typeof options.createId === 'function' ? options.createId() : `${prefix}-${randomUUID()}`;
}
function ok(data, revision = 0) { return success(data, revision); }
function err(code, message, revision = 0, details) { return failure(code, message, revision, details); }
function reject(code, message, revision, details) { return { ok: false, response: err(code, message, revision, details) }; }
function isString(value) { return typeof value === 'string' && value.trim().length > 0; }
function isLocationId(value) { return value === null || isString(value); }
function locKey(locationId) { return locationId === null ? INTERNAL_UNASSIGNED : locationId; }
function cellKey(productId, locationId) { return `${productId}\u0000${locKey(locationId)}`; }
function getCell(round, productId, locationId, create = false) {
  const key = cellKey(productId, locationId);
  if (!round.coverageCells[key] && create) {
    round.coverageCells[key] = {
      productId, locationId, physicalQtyUnits: null,
      scopeId: null, coverageState: 'unseen', verifiedComplete: false, completedAt: null,
      lastCountAt: null, lastEventId: null
    };
  }
  return round.coverageCells[key] || null;
}
function scopeById(round, scopeId) { return round.scopes.find(scope => scope.scopeId === scopeId) || null; }
function categoryMatches(product, categoryId) {
  return product.categoryId === categoryId || product.categoryPath === categoryId ||
    product.categoryPath?.startsWith(`${categoryId}/`);
}
function scopeContains(round, scopeId, product, locationId) {
  const scope = scopeById(round, scopeId);
  if (!scope) return false;
  if (scope.productIds && !scope.productIds.includes(product.productId)) return false;
  if (scope.categoryId && !categoryMatches(product, scope.categoryId)) return false;
  if (scope.scopeType === 'location' && scope.locationId !== locationId) return false;
  return true;
}
function validLocation(round, product, locationId) {
  if (locationId === null) return true;
  return round.locationIds.includes(locationId) || product.locationIds.includes(locationId);
}
function requiredLocations(round, product) {
  return product.locationIds.length ? [...new Set(product.locationIds)] : [null];
}
function productForBarcode(round, barcode) {
  const matches = Object.values(round.products).filter(product => product.barcode === barcode || product.barcodeAliases.includes(barcode));
  return matches.length === 1 ? matches[0] : null;
}
function inProductScope(round, productId) {
  return round.scopeProductIds === null || round.scopeProductIds.includes(productId);
}
function currentLedger(round, productId) { return round.ledgerItems[productId] || null; }
function expectedQtyMilli(round, productId) {
  const ledger = currentLedger(round, productId);
  if (!ledger || ledger.bookQtyMilli === null) return null;
  return ledger.bookQtyMilli + round.businessEvents.reduce((sum, event) =>
    sum + (event.productId === productId && event.status === 'confirmed' ? event.expectedDeltaMilli : 0), 0);
}
function pendingMovements(round, productId) {
  return round.businessEvents.filter(event => event.productId === productId &&
    (event.status === 'pending' || event.pendingReason));
}
function cellCoverage(round, product, locationId) {
  const cell = getCell(round, product.productId, locationId);
  const fallbackScopeId = round.scopes.find(scope => scopeContains(round, scope.scopeId, product, locationId))?.scopeId ?? null;
  const isUnassigned = locationId === null && product.locationKnowledge === 'known';
  if (!cell || cell.physicalQtyUnits === null) return { scopeId: fallbackScopeId, locationId, physicalQtyUnits: null,
    coverage: locationId === null && product.locationKnowledge === 'unknown' ? 'needs_review' : 'unseen',
    verifiedComplete: false, isUnassigned, completedAt: null };
  let coverage = cell.verifiedComplete ? 'complete' : 'partial';
  if (locationId === null && product.locationKnowledge === 'unknown') coverage = 'needs_review';
  else if (isUnassigned) coverage = 'partial';
  return { scopeId: cell.scopeId || fallbackScopeId, locationId, physicalQtyUnits: cell.physicalQtyUnits,
    coverage, verifiedComplete: coverage === 'complete' && cell.verifiedComplete, isUnassigned, completedAt: cell.completedAt };
}
function coverageByLocation(round, product) {
  return requiredLocations(round, product).map(locationId => cellCoverage(round, product, locationId));
}
function coverageState(round, product) {
  const byLocation = coverageByLocation(round, product);
  const hasCount = byLocation.some(item => item.physicalQtyUnits !== null);
  const full = byLocation.length > 0 && byLocation.every(item => item.coverage === 'complete');
  if (product.locationKnowledge === 'unknown') return { coverage: 'needs_review', hasCount, complete: false, byLocation };
  if (!hasCount) return { coverage: 'unseen', hasCount: false, complete: false, byLocation };
  return { coverage: full ? 'complete' : 'partial', hasCount: true, complete: full, byLocation };
}
function totalPhysical(round, product) {
  // 实盘合计须包含该商品所有已产生计数的货位格（含 03 新扫码流水的无货位计数格），
  // 不能只看已登记货位，否则有货位商品的扫码计数会被漏算。
  const cells = Object.values(round.coverageCells || {}).filter(cell => cell && cell.productId === product.productId);
  const known = cells.filter(cell => Number.isSafeInteger(cell.physicalQtyUnits));
  if (!known.length) return null;
  return known.reduce((sum, cell) => sum + cell.physicalQtyUnits, 0);
}
function basisFor(round, productId) {
  const product = round.products[productId];
  const ledger = round.ledgerItems[productId] || null;
  return {
    productId,
    productKind: product?.productKind || 'unknown',
    identityStatus: product?.identityStatus || 'unverified',
    barcode: product?.barcode || '',
    barcodeAliases: product ? [...product.barcodeAliases].sort() : [],
    skuCode: product?.skuCode ?? null,
    productName: product?.productName ?? null,
    categoryId: product?.categoryId ?? null,
    categoryPath: product?.categoryPath ?? null,
    locationKnowledge: product?.locationKnowledge || 'unknown',
    locationIds: product ? [...product.locationIds].sort() : [],
    locations: product ? coverageByLocation(round, product) : [],
    bookQtyMilli: ledger?.bookQtyMilli ?? null,
    retailPriceDecimal: ledger?.retailPriceDecimal ?? null,
    costPriceDecimal: ledger?.costPriceDecimal ?? null,
    movements: round.businessEvents.filter(event => event.productId === productId && event.movementType !== 'hold').map(event => ({
      eventId: event.eventId, eventType: event.eventType, status: event.status,
      quantityMilli: event.quantityMilli, expectedDeltaMilli: event.expectedDeltaMilli,
      sourceDocumentKey: event.sourceDocumentKey, originalEventId: event.originalEventId,
      scopeId: event.scopeId, locationId: event.locationId, pendingReason: event.pendingReason,
      movementType: event.movementType, ledgerAt: event.ledgerAt, physicalAt: event.physicalAt
    }))
  };
}
function basisFingerprint(round, productId) { return hash(basisFor(round, productId)); }
function invalidateReview(round, productId, beforeFingerprint, options) {
  const review = round.reviews[productId];
  if (review?.reviewStatus !== 'reviewed' || review.reviewBasisFingerprint !== beforeFingerprint ||
    basisFingerprint(round, productId) === beforeFingerprint) return;
  review.reviewStatus = 'stale';
  round.reviewEvents.push({
    eventId: newId(options, 'REVIEW'), requestId: options.requestId || null,
    productId, reviewStatus: 'stale', reviewBasisFingerprint: review.reviewBasisFingerprint,
    reviewedAt: review.reviewedAt, reviewNote: review.reviewNote,
    occurredAt: nowIso(options)
  });
}
function refreshCell(cell) {
  cell.coverageState = cell.verifiedComplete ? 'complete' : cell.physicalQtyUnits === null ? 'unseen' : 'partial';
}
function addCountEvent(round, event) { round.countEvents.push(event); return event; }

function createRound({
  roundId, snapshotId = null, roundName = '库存盘点', scopeType = 'all-store', ledgerItems = [], products = [], locationIds = [],
  locations = [], categories = [], scopes = [], scopeProductIds = null, previousActualInventory = {}, startedAt = new Date(), revision = 0
}) {
  if (!isString(roundId)) throw new TypeError('roundId 必填');
  const normalizedProducts = {};
  for (const item of products) {
    if (!isString(item.productId)) throw new TypeError('商品缺少 productId');
    const kind = ProductKind.includes(item.productKind) ? item.productKind : 'unknown';
    normalizedProducts[item.productId] = {
      productId: item.productId, barcode: String(item.barcode ?? ''),
      barcodeAliases: Array.isArray(item.barcodeAliases) ? item.barcodeAliases.map(String) : [],
      skuCode: item.skuCode ?? null, categoryId: item.categoryId ?? null,
      productName: item.productName == null ? null : String(item.productName),
      productKind: kind, categoryPath: item.categoryPath == null ? null : String(item.categoryPath),
      identityStatus: item.identityStatus === 'verified' ? 'verified' : 'unverified',
      locationIds: Array.isArray(item.locationIds) ? [...new Set(item.locationIds.filter(isString).map(String))] : [],
      locationKnowledge: item.locationKnowledge === 'known' || item.locationKnowledge === true ? 'known' : 'unknown'
    };
  }
  const normalizedLedger = {};
  for (const source of ledgerItems) {
    if (!isString(source.productId)) throw new TypeError('账面行缺少 productId');
    const bookQtyMilli = source.bookQtyMilli ?? null;
    if (bookQtyMilli !== null) nonNegativeSafeInteger(bookQtyMilli, 'bookQtyMilli');
    const price = field => {
      const value = source[field] ?? null;
      if (value !== null) {
        if (typeof value !== 'string') throw new TypeError(`${field} 必须保留原始十进制字符串`);
        const parsed = parseDecimal(value);
        if (parsed.coefficient < 0n) throw new RangeError(`${field} 不能为负数`);
      }
      return value;
    };
    normalizedLedger[source.productId] = {
      productId: source.productId,
      barcode: String(source.barcode ?? normalizedProducts[source.productId]?.barcode ?? ''),
      skuCode: source.skuCode ?? normalizedProducts[source.productId]?.skuCode ?? null,
      categoryId: source.categoryId ?? normalizedProducts[source.productId]?.categoryId ?? null,
      productName: source.productName ?? normalizedProducts[source.productId]?.productName ?? null,
      productKind: ProductKind.includes(source.productKind) ? source.productKind : normalizedProducts[source.productId]?.productKind ?? 'unknown',
      categoryPath: source.categoryPath ?? normalizedProducts[source.productId]?.categoryPath ?? null,
      bookQtyMilli, retailPriceDecimal: price('retailPriceDecimal'), costPriceDecimal: price('costPriceDecimal'),
      currencyCode: source.currencyCode || 'CNY', rawRow: source.rawRow === undefined ? null : deepClone(source.rawRow)
    };
    if (!normalizedProducts[source.productId]) {
      normalizedProducts[source.productId] = {
        productId: source.productId, barcode: String(source.barcode ?? ''), barcodeAliases: [],
        skuCode: source.skuCode ?? null, categoryId: source.categoryId ?? null,
        productName: source.productName ?? null, productKind: normalizedLedger[source.productId].productKind,
        categoryPath: source.categoryPath ?? null, identityStatus: source.identityStatus === 'verified' ? 'verified' : 'unverified',
        locationIds: [], locationKnowledge: source.locationKnowledge === 'known' || source.locationKnowledge === true ? 'known' : 'unknown'
      };
    }
  }
  const knownLocationIds = [...new Set([
    ...locationIds.filter(isString).map(String),
    ...Object.values(normalizedProducts).flatMap(product => product.locationIds)
  ])];
  const normalizedScopes = scopes.map(scope => {
    if (!isString(scope.scopeId)) throw new TypeError('盘点任务段缺少 scopeId');
    if (!['location', 'category', 'custom'].includes(scope.scopeType)) throw new TypeError('scopeType 必须是 location/category/custom');
    return {
      scopeId: scope.scopeId, roundId, scopeType: scope.scopeType,
      label: String(scope.label ?? scope.scopeId),
      status: ['queued', 'open', 'paused', 'completed', 'needs_review'].includes(scope.status) ? scope.status : 'open',
      locationId: scope.locationId ?? null,
      categoryId: scope.categoryId == null ? null : String(scope.categoryId),
      productIds: Array.isArray(scope.productIds) ? [...new Set(scope.productIds.map(String))] : null,
    };
  });
  const safeScopes = normalizedScopes.length ? normalizedScopes : [{
    scopeId: 'whole', roundId, scopeType: 'custom', label: '全店盘点', status: 'open',
    locationId: null, categoryId: null, productIds: null
  }];
  const allIds = [...new Set([...Object.keys(normalizedProducts), ...Object.keys(normalizedLedger)])];
  return {
    roundId, snapshotId, roundName: String(roundName), scopeType: String(scopeType), state: 'open', revision,
    startedAt: iso(startedAt, 'startedAt'), completedAt: null,
    locationIds: knownLocationIds, locations: deepClone(locations), categories: deepClone(categories), scopes: safeScopes,
    scopeProductIds: scopeProductIds == null ? null : [...new Set(scopeProductIds.map(String))],
    products: normalizedProducts, ledgerItems: normalizedLedger, productIds: allIds,
    coverageCells: {}, countEvents: [], businessEvents: [], serviceEvents: [], unknownScanEvents: [],
    reviewEvents: [], reviews: {}, commandReceipts: {},
    previousActualInventory: deepClone(previousActualInventory), archive: null
  };
}

function validateScopeLocation(round, scopeId, locationId, product) {
  if (!isString(scopeId)) return 'scopeId 必须是有效任务段标识。';
  if (!scopeById(round, scopeId)) return 'scopeId 不属于本轮盘点任务。';
  if (!isLocationId(locationId)) return 'locationId 必须是位置标识或 null。';
  if (!validLocation(round, product, locationId)) return 'locationId 不属于本轮已知货位。';
  if (!scopeContains(round, scopeId, product, locationId)) return '商品或位置不属于该盘点任务段。';
  return null;
}

function calculateRowModel(round, productId, { eventId, physicalTotals } = {}) {
  const product = round.products[productId];
  if (!product) return null;
  const ledger = currentLedger(round, productId);
  const coverage = coverageState(round, product);
  const pending = pendingMovements(round, productId);
  const identityKnown = product.identityStatus === 'verified' && product.productKind !== 'unknown';
  let displayedCoverage = coverage.coverage;
  if (!identityKnown) displayedCoverage = 'needs_review';
  if (pending.length) displayedCoverage = 'needs_review';
  const physicalQtyUnits = product.productKind === 'physical' && identityKnown ? (physicalTotals ? physicalTotals.get(productId) ?? null : totalPhysical(round, product)) : null;
  const bookQtyMilli = ledger?.bookQtyMilli ?? null;
  const expectedQty = expectedQtyMilli(round, productId);
  const canCompare = product.productKind === 'physical' && identityKnown && coverage.complete && pending.length === 0 && physicalQtyUnits !== null && expectedQty !== null;
  const diffQtyMilli = canCompare ? physicalQtyUnits * MILLI_PER_UNIT - expectedQty : null;
  const retailDiffCents = diffQtyMilli === null ? null : quantityPriceCents(diffQtyMilli, ledger?.retailPriceDecimal);
  const costDiffCents = diffQtyMilli === null ? null : quantityPriceCents(diffQtyMilli, ledger?.costPriceDecimal);
  const pendingReasons = [];
  if (!identityKnown) pendingReasons.push('IDENTITY_UNVERIFIED');
  if (product.productKind === 'unknown') pendingReasons.push('PRODUCT_KIND_UNRESOLVED');
  if (product.productKind === 'physical' && !coverage.complete) {
    if (coverage.coverage === 'needs_review') pendingReasons.push('LOCATION_NEEDS_REVIEW');
    else pendingReasons.push(coverage.hasCount ? 'INCOMPLETE_LOCATION_COVERAGE' : 'NOT_COUNTED');
  }
  if (bookQtyMilli === null) pendingReasons.push('LEDGER_BASELINE_UNKNOWN');
  for (const event of pending) pendingReasons.push(event.pendingReason || 'MOVEMENT_REQUIRES_REVIEW');
  if (diffQtyMilli !== null && ledger?.retailPriceDecimal == null) pendingReasons.push('RETAIL_PRICE_PENDING');
  if (diffQtyMilli !== null && ledger?.costPriceDecimal == null) pendingReasons.push('COST_PRICE_PENDING');
  const currentBasis = basisFingerprint(round, productId);
  const review = round.reviews[productId] || null;
  const reviewStatus = review?.reviewStatus === 'reviewed' && review.reviewBasisFingerprint === currentBasis
    ? 'reviewed' : review?.reviewStatus === 'blocked' ? 'blocked' : review ? 'stale' : 'unreviewed';
  const allowedActions = [];
  if (round.state === 'open' && inProductScope(round, productId)) {
    allowedActions.push('scan', 'adjustCount', 'recordMovement');
    if (product.productKind === 'service') allowedActions.push('recordServiceCount');
  }
  if (product.productKind === 'physical' && identityKnown && coverage.complete && pending.length === 0) allowedActions.push('reviewItem');
  return {
    productId, ...(eventId ? { eventId } : {}), barcode: ledger?.barcode || product.barcode || '',
    productName: ledger?.productName ?? product.productName ?? null,
    productKind: product.productKind, categoryPath: ledger?.categoryPath ?? product.categoryPath ?? null,
    bookQtyMilli, expectedQtyMilli: expectedQty, physicalQtyUnits,
    coverage: displayedCoverage, diffQtyMilli, retailDiffCents, costDiffCents,
    pendingReasons: [...new Set(pendingReasons)], allowedActions,
    reviewStatus, reviewBasisFingerprint: review?.reviewBasisFingerprint ?? null,
    reviewedAt: review?.reviewedAt ?? null, reviewNote: review?.reviewNote ?? null
  };
}

function calculateRound(round) {
  const physicalTotals = new Map();
  for (const cell of Object.values(round.coverageCells || {})) {
    if (Number.isSafeInteger(cell?.physicalQtyUnits)) {
      physicalTotals.set(cell.productId, (physicalTotals.get(cell.productId) ?? 0) + cell.physicalQtyUnits);
    }
  }
  const rows = round.productIds.map(productId => calculateRowModel(round, productId, { physicalTotals })).filter(Boolean);
  const physical = rows.filter(row => row.productKind === 'physical');
  const moneyRetail = sumCents(physical.map(row => row.retailDiffCents));
  const moneyCost = sumCents(physical.map(row => row.costDiffCents));
  return {
    roundId: round.roundId, state: round.state, revision: round.revision, rows,
    counts: {
      physicalProducts: physical.length,
      unseen: physical.filter(row => row.coverage === 'unseen').length,
      partial: physical.filter(row => row.coverage === 'partial').length,
      complete: physical.filter(row => row.coverage === 'complete').length,
      needsReview: physical.filter(row => row.coverage === 'needs_review' || row.pendingReasons.some(reason => reason.includes('MOVEMENT'))).length,
      serviceEvents: round.serviceEvents.length,
      serviceCount: round.serviceEvents.reduce((sum, event) => sum + event.physicalQtyUnits, 0),
      unknownScans: round.unknownScanEvents.length
    },
    money: { retail: moneyRetail, cost: moneyCost }
  };
}

function mutateScan(round, payload, options) {
  if (round.state !== 'open') return reject('ROUND_LOCKED', '本轮当前不能新增扫码。', round.revision);
  if (typeof payload.barcodeRaw !== 'string' || !payload.barcodeRaw.trim()) return reject('VALIDATION', '条码不能为空。', round.revision);
  const occurredAt = iso(payload.occurredAt || options.now?.() || new Date(), 'occurredAt');
  const product = productForBarcode(round, payload.barcodeRaw);
  const eventId = newId(options, 'COUNT');
  if (!product) {
    round.unknownScanEvents.push({ eventId, requestId: payload.requestId, occurredAt, recordedAt: nowIso(options),
      originalEventId: null, barcodeRaw: payload.barcodeRaw, productId: null, productKind: 'unknown',
      physicalQtyUnits: 1, scopeId: payload.scopeId, locationId: payload.locationId,
      reviewStatus: 'unreviewed', pendingReason: 'UNKNOWN_BARCODE' });
    return { ok: true, data: { eventId, productId: null, productKind: 'unknown', coverage: 'needs_review' } };
  }
  if (!inProductScope(round, product.productId)) return reject('OUT_OF_SCOPE', '商品不在本轮范围。', round.revision);
  const scopeError = validateScopeLocation(round, payload.scopeId, payload.locationId, product);
  if (scopeError) return reject('OUT_OF_SCOPE', scopeError, round.revision);
  if (product.productKind === 'service') {
    round.serviceEvents.push({ eventId, requestId: payload.requestId, occurredAt, recordedAt: nowIso(options),
      originalEventId: null, productId: product.productId, barcodeRaw: payload.barcodeRaw,
      physicalQtyUnits: 1, scopeId: payload.scopeId, locationId: payload.locationId, reviewStatus: 'unreviewed' });
    return { ok: true, data: { eventId, productId: product.productId, productKind: 'service', physicalQtyUnits: null } };
  }
  if (product.productKind !== 'physical' || product.identityStatus !== 'verified') {
    round.unknownScanEvents.push({ eventId, requestId: payload.requestId, occurredAt, recordedAt: nowIso(options),
      originalEventId: null, barcodeRaw: payload.barcodeRaw, productId: product.productId,
      productKind: product.productKind, physicalQtyUnits: 1, scopeId: payload.scopeId,
      locationId: payload.locationId, reviewStatus: 'unreviewed', pendingReason: 'IDENTITY_UNVERIFIED' });
    return { ok: true, data: { eventId, productId: product.productId, productKind: product.productKind, coverage: 'needs_review' } };
  }
  const before = basisFingerprint(round, product.productId);
  const cell = getCell(round, product.productId, payload.locationId, true);
  cell.scopeId = payload.scopeId;
  cell.physicalQtyUnits = (cell.physicalQtyUnits ?? 0) + 1;
  cell.verifiedComplete = false;
  cell.completedAt = null;
  cell.lastCountAt = occurredAt;
  cell.lastEventId = eventId;
  refreshCell(cell);
  round.countEvents.push({ eventId, requestId: payload.requestId, occurredAt, recordedAt: nowIso(options),
    originalEventId: null, eventType: 'scan', productId: product.productId, barcodeRaw: payload.barcodeRaw,
    quantityMilli: MILLI_PER_UNIT, physicalQtyUnits: 1, scopeId: payload.scopeId,
    locationId: payload.locationId, beforePhysicalQtyUnits: cell.physicalQtyUnits - 1,
    afterPhysicalQtyUnits: cell.physicalQtyUnits, reviewStatus: 'confirmed' });
  invalidateReview(round, product.productId, before, options);
  return { ok: true, data: { eventId, productId: product.productId, productKind: 'physical',
    physicalQtyUnits: totalPhysical(round, product), coverage: coverageState(round, product).coverage } };
}

function mutateAdjustCount(round, payload, options) {
  if (round.state !== 'open') return reject('ROUND_LOCKED', '本轮当前不能调整实盘。', round.revision);
  const product = round.products[payload.productId];
  if (!product) return reject('NOT_FOUND', '商品档案不存在。', round.revision);
  if (!inProductScope(round, product.productId)) return reject('OUT_OF_SCOPE', '商品不在本轮范围。', round.revision);
  if (product.productKind !== 'physical' || product.identityStatus !== 'verified') return reject('VALIDATION', '只有身份已核实的实物商品可记入实盘。', round.revision);
  const mode = payload.mode || ({ 'set-total': 'setTotal', 'confirm-zero': 'confirmZero' }[payload.action] || payload.action);
  const quantity = payload.quantity ?? payload.physicalQtyUnits;
  if (!COUNT_MODES.has(mode) || mode === 'restore') return reject('VALIDATION', '数量调整方式无效。', round.revision);
  const scopeError = validateScopeLocation(round, payload.scopeId, payload.locationId, product);
  if (scopeError) return reject('OUT_OF_SCOPE', scopeError, round.revision);
  const occurredAt = iso(payload.occurredAt || options.now?.() || new Date(), 'occurredAt');
  const eventId = newId(options, 'COUNT');
  const cell = getCell(round, product.productId, payload.locationId, true);
  const beforeFingerprint = basisFingerprint(round, product.productId);
  cell.scopeId = payload.scopeId;
  const previousQty = cell.physicalQtyUnits;
  const previousComplete = cell.verifiedComplete;
  let nextQty;
  let nextComplete = false;
  let target = null;

  if (mode === 'append') {
    const amount = nonNegativeSafeInteger(quantity, 'quantity');
    if (amount < 1) return reject('VALIDATION', '追加数量必须大于零。', round.revision);
    nextQty = (previousQty ?? 0) + amount;
  } else if (mode === 'setTotal') {
    nextQty = nonNegativeSafeInteger(quantity, 'quantity');
    nextComplete = true;
  } else if (mode === 'confirmZero') {
    nextQty = 0;
    nextComplete = true;
  } else if (mode === 'reverse') {
    target = round.countEvents.find(event => event.eventId === payload.originalEventId);
    if (!target || target.productId !== product.productId || target.locationId !== payload.locationId) return reject('NOT_FOUND', '原数量事件不存在或位置不匹配。', round.revision);
    if (target.reversedByEventId) return reject('DUPLICATE_SOURCE', '该事件已经冲销。', round.revision);
    if (cell.lastEventId !== target.eventId) return reject('CONFLICT', '原事件之后已有新的数量变化，不能直接冲销。', round.revision);
    nextQty = target.beforePhysicalQtyUnits;
    nextComplete = target.beforeVerifiedComplete;
    target.reversedByEventId = eventId;
  }

  const modeEvent = mode === 'setTotal' ? 'set-total' : mode === 'confirmZero' ? 'confirm-zero' : mode;
  const event = { eventId, requestId: payload.requestId, occurredAt, recordedAt: nowIso(options),
    originalEventId: mode === 'reverse' ? payload.originalEventId : null,
    eventType: modeEvent, productId: product.productId, barcodeRaw: product.barcode,
    quantityMilli: nextQty * MILLI_PER_UNIT, physicalQtyUnits: nextQty, scopeId: payload.scopeId,
    locationId: payload.locationId, beforePhysicalQtyUnits: previousQty,
    afterPhysicalQtyUnits: nextQty, beforeVerifiedComplete: previousComplete,
    afterVerifiedComplete: nextComplete, reason: payload.reason ?? null, reviewStatus: 'confirmed' };
  cell.physicalQtyUnits = nextQty;
  cell.verifiedComplete = nextComplete;
  cell.completedAt = nextComplete ? occurredAt : null;
  cell.lastCountAt = occurredAt;
  cell.lastEventId = eventId;
  refreshCell(cell);
  round.countEvents.push(event);
  invalidateReview(round, product.productId, beforeFingerprint, options);
  return { ok: true, data: { eventId, productId: product.productId,
    physicalQtyUnits: totalPhysical(round, product), coverage: coverageState(round, product).coverage } };
}

function mutateTransferLocation(round, payload, options) {
  if (round.state !== 'open') return reject('ROUND_LOCKED', '本轮当前不能转移货位库存。', round.revision);
  const product = round.products[payload.productId];
  if (!product) return reject('NOT_FOUND', '商品档案不存在。', round.revision);
  const { scopeId } = payload;
  const sourceLocationId = payload.fromLocationId ?? payload.sourceLocationId;
  const targetLocationId = payload.toLocationId ?? payload.targetLocationId;
  if ((scopeId != null && !scopeById(round, scopeId)) || !isLocationId(sourceLocationId) || !isLocationId(targetLocationId)) return reject('VALIDATION', '转移范围或位置无效。', round.revision);
  if (sourceLocationId === targetLocationId || !validLocation(round, product, sourceLocationId) || !validLocation(round, product, targetLocationId)) return reject('OUT_OF_SCOPE', '起止位置不属于本轮范围。', round.revision);
  const amount = nonNegativeSafeInteger(payload.physicalQtyUnits, 'physicalQtyUnits');
  if (amount < 1) return reject('VALIDATION', '转移数量必须大于零。', round.revision);
  const source = getCell(round, product.productId, sourceLocationId);
  if (!source || source.physicalQtyUnits === null || source.physicalQtyUnits < amount) return reject('VALIDATION', '来源位置确认数量不足。', round.revision);
  const before = basisFingerprint(round, product.productId);
  const target = getCell(round, product.productId, targetLocationId, true);
  const eventId = newId(options, 'COUNT');
  const occurredAt = iso(payload.occurredAt || options.now?.() || new Date(), 'occurredAt');
  source.physicalQtyUnits -= amount;
  source.scopeId = round.scopes.find(scope => scopeContains(round, scope.scopeId, product, sourceLocationId))?.scopeId ?? scopeId ?? source.scopeId;
  source.verifiedComplete = false;
  source.completedAt = null;
  refreshCell(source);
  source.lastCountAt = occurredAt;
  source.lastEventId = eventId;
  target.physicalQtyUnits = (target.physicalQtyUnits ?? 0) + amount;
  target.scopeId = round.scopes.find(scope => scopeContains(round, scope.scopeId, product, targetLocationId))?.scopeId ?? scopeId ?? target.scopeId;
  target.verifiedComplete = false;
  target.completedAt = null;
  target.lastCountAt = occurredAt;
  target.lastEventId = eventId;
  refreshCell(target);
  const locations = new Set(product.locationIds);
  if (sourceLocationId !== null && source.physicalQtyUnits === 0) locations.delete(sourceLocationId);
  if (targetLocationId !== null) locations.add(targetLocationId);
  product.locationIds = [...locations];
  round.countEvents.push({ eventId, requestId: payload.requestId, occurredAt, recordedAt: nowIso(options),
    originalEventId: null, eventType: 'transfer-location', productId: product.productId,
    barcodeRaw: product.barcode, quantityMilli: amount * MILLI_PER_UNIT, physicalQtyUnits: amount,
    scopeId, sourceLocationId, targetLocationId, reviewStatus: 'confirmed' });
  invalidateReview(round, product.productId, before, options);
  return { ok: true, data: { eventId, productId: product.productId, physicalQtyUnits: totalPhysical(round, product),
    coverage: coverageState(round, product).coverage } };
}

function applyMovementPhysicalProjection(round, product, quantity, occurredAt, locationId, direction, countedHoldSale = false) {
  const locations = requiredLocations(round, product);
  const countedAtExplicitLocation = countedHoldSale && Number.isSafeInteger(getCell(round, product.productId, locationId)?.physicalQtyUnits);
  const relevantCells = locations.map(location => getCell(round, product.productId, location)).filter(Boolean);
  const countedCells = relevantCells.filter(cell => cell.physicalQtyUnits !== null);
  if (!countedCells.length && !countedAtExplicitLocation) return { applied: false, pendingReason: null };
  if (countedHoldSale && locationId === null && !countedAtExplicitLocation) {
    const saleTime = Date.parse(occurredAt);
    if (countedCells.some(cell => Date.parse(cell.completedAt || cell.lastCountAt) <= saleTime)) {
      return { applied: false, pendingReason: 'SALE_LOCATION_UNCONFIRMED' };
    }
  }
  if (locationId === null && !countedAtExplicitLocation) {
    const time = Date.parse(occurredAt);
    const allCountsAfterMovement = Number.isFinite(time) && countedCells.every(cell => {
      const countTime = Date.parse(cell.completedAt || cell.lastCountAt);
      return Number.isFinite(countTime) && time < countTime;
    });
    if (allCountsAfterMovement) return { applied: false, pendingReason: null };
    for (const cell of countedCells) {
      const countTime = Date.parse(cell.completedAt || cell.lastCountAt);
      if (!Number.isFinite(countTime) || countTime <= time) {
        cell.verifiedComplete = false;
        cell.completedAt = null;
        refreshCell(cell);
      }
    }
    return { applied: false, pendingReason: null };
  }
  const cell = getCell(round, product.productId, locationId);
  if (!cell || cell.physicalQtyUnits === null) return { applied: false, pendingReason: null };
  const eventTime = Date.parse(occurredAt);
  const referenceTime = Date.parse(cell.completedAt || cell.lastCountAt);
  if (!Number.isFinite(referenceTime)) return { applied: false, pendingReason: 'COUNT_TIME_UNKNOWN' };
  if (eventTime < referenceTime || (eventTime === referenceTime && !countedHoldSale)) return { applied: false, pendingReason: null };
  if (!cell.verifiedComplete && !countedHoldSale) return { applied: false, pendingReason: 'MOVEMENT_DURING_PARTIAL_COVERAGE' };
  if (direction < 0 && cell.physicalQtyUnits < quantity) return { applied: false, pendingReason: 'PHYSICAL_QTY_UNDERFLOW' };
  cell.physicalQtyUnits += direction * quantity;
  cell.lastCountAt = occurredAt;
  return { applied: true, pendingReason: null };
}

function mutateRecordMovement(round, payload, options) {
  if (round.state !== 'open') return reject('ROUND_LOCKED', '本轮当前不能登记营业变动。', round.revision);
  const movementType = payload.movementType || payload.kind;
  const productId = payload.productId || productForBarcode(round, payload.barcodeRaw)?.productId;
  const product = round.products[productId];
  if (!product) return reject('NOT_FOUND', '商品档案不存在。', round.revision);
  if (!inProductScope(round, product.productId)) return reject('OUT_OF_SCOPE', '商品不在本轮范围。', round.revision);
  if (!['sale', 'return', 'receipt', 'transfer-in', 'transfer-out', 'loss', 'other', 'reverse'].includes(movementType)) {
    return reject('VALIDATION', movementType === 'internal-transfer' ? '货位转移请使用独立 transferLocation 命令。' : '营业变动类型无效。', round.revision);
  }
  const quantity = nonNegativeSafeInteger(payload.quantity ?? payload.physicalQtyUnits, 'quantity');
  if (quantity < 1) return reject('VALIDATION', '营业变动数量必须大于零。', round.revision);
  const occurredAt = iso(payload.physicalAt || payload.occurredAt || options.now?.() || new Date(), 'physicalAt');
  const ledgerAt = iso(payload.ledgerAt || occurredAt, 'ledgerAt');
  const scopeId = payload.scopeId ?? null;
  const locationId = payload.locationId ?? (movementType === 'transfer-in' ? payload.targetLocationId :
    movementType === 'transfer-out' ? payload.sourceLocationId : null) ?? null;
  if (scopeId !== null && !scopeById(round, scopeId)) return reject('OUT_OF_SCOPE', 'scopeId 不属于本轮盘点任务。', round.revision);
  if (!isLocationId(locationId) || !validLocation(round, product, locationId)) return reject('OUT_OF_SCOPE', 'locationId 不属于本轮已知货位。', round.revision);
  const sourceRef = payload.sourceDocumentKey || payload.sourceRef || null;
  const originalEventId = payload.originalEventId || null;
  if (sourceRef) {
    const duplicate = round.businessEvents.find(event => event.sourceDocumentKey === sourceRef);
    if (duplicate) return reject('DUPLICATE_SOURCE', '该来源单据已登记，请关联原事件而不是重复扣减。', round.revision, { eventId: duplicate.eventId });
  }
  if (movementType === 'sale' && originalEventId) {
    const hold = round.businessEvents.find(event => event.eventId === originalEventId && event.movementType === 'hold');
    if (!hold || hold.productId !== product.productId) return reject('VALIDATION', '挂单转销售必须关联同商品的原挂单事件。', round.revision);
    if (hold.resolutionState === 'cancelled') return reject('CONFLICT', '该挂单已取消，不能转为销售。', round.revision);
    const linkedSale = round.businessEvents.find(event => event.movementType === 'sale' && event.originalEventId === originalEventId && event.status === 'confirmed');
    if (linkedSale) return { ok: true, data: { eventId: linkedSale.eventId, duplicate: true, linkedToEventId: originalEventId, applied: false } };
    if (hold.quantityMilli !== quantity * MILLI_PER_UNIT) return reject('VALIDATION', '转销售数量必须与挂单数量一致。', round.revision);
  }
  let original = null;
  if (movementType === 'reverse') {
    original = round.businessEvents.find(event => event.eventId === originalEventId);
    if (!original || original.productId !== product.productId || original.status !== 'confirmed') return reject('NOT_FOUND', '可冲销的已确认营业事件不存在。', round.revision);
    if (original.reversedByEventId) return reject('DUPLICATE_SOURCE', '原营业事件已冲销。', round.revision);
    if (original.quantityMilli !== quantity * MILLI_PER_UNIT) return reject('VALIDATION', '冲销数量必须与原事件一致。', round.revision);
    if (round.businessEvents.some(event => event.originalEventId === originalEventId && event.movementType === 'reverse')) return reject('DUPLICATE_SOURCE', '原营业事件已冲销。', round.revision);
  }
  const eventId = payload.eventId || newId(options, 'BUSINESS');
  const direction = movementType === 'sale' || movementType === 'transfer-out' || movementType === 'loss' ? -1 :
    movementType === 'receipt' || movementType === 'transfer-in' ? 1 : movementType === 'reverse' ? -Math.sign(original.ledgerDeltaMilli) : 0;
  if (movementType === 'reverse') {
    if (original.quantityMilli !== quantity * MILLI_PER_UNIT) return reject('VALIDATION', '冲销数量必须与原事件一致。', round.revision);
    original.reversedByEventId = eventId;
  }
  const record = {
    eventId, requestId: payload.requestId, occurredAt, physicalAt: occurredAt, ledgerAt, recordedAt: nowIso(options),
    originalEventId, productId: product.productId, barcodeRaw: product.barcode,
    eventType: movementType === 'transfer-in' ? 'receipt' : movementType === 'transfer-out' ? 'loss' : movementType,
    movementType, quantityMilli: quantity * MILLI_PER_UNIT, physicalQtyUnits: quantity,
    scopeId, locationId, sourceLocationId: payload.sourceLocationId ?? null,
    targetLocationId: payload.targetLocationId ?? null, sourceDocumentKey: sourceRef,
    status: 'pending', expectedDeltaMilli: 0, ledgerDeltaMilli: 0, physicalDeltaUnits: 0,
    isInCountProjection: false, pendingReason: null, evidenceNote: payload.evidenceNote ?? null
  };
  const before = basisFingerprint(round, product.productId);
  if (movementType === 'return' || movementType === 'other') {
    record.status = 'pending';
    record.pendingReason = movementType === 'return' ? 'RETURN_POLICY_UNCONFIRMED' : 'MOVEMENT_RULE_UNCONFIRMED';
    round.businessEvents.push(record);
    invalidateReview(round, product.productId, before, options);
    return { ok: true, data: { eventId, status: 'pending', applied: false, pendingReason: record.pendingReason } };
  }
  if (product.productKind !== 'physical' || product.identityStatus !== 'verified') {
    record.status = 'pending';
    record.pendingReason = 'IDENTITY_UNVERIFIED';
    round.businessEvents.push(record);
    invalidateReview(round, product.productId, before, options);
    return { ok: true, data: { eventId, status: 'pending', applied: false } };
  }
  const expectedNow = expectedQtyMilli(round, product.productId);
  if (direction < 0 && expectedNow !== null && expectedNow < quantity * MILLI_PER_UNIT) {
    record.status = 'pending';
    record.pendingReason = 'EXPECTED_QTY_UNDERFLOW';
    round.businessEvents.push(record);
    invalidateReview(round, product.productId, before, options);
    return { ok: true, data: { eventId, status: 'pending', applied: false, pendingReason: record.pendingReason } };
  }
  record.status = 'confirmed';
  record.ledgerDeltaMilli = direction * quantity * MILLI_PER_UNIT;
  record.expectedDeltaMilli = record.ledgerDeltaMilli;
  if (payload.isInCountProjection === true) {
    record.isInCountProjection = true;
  } else if (direction !== 0 && payload.holdCountedInRound !== false) {
    const physical = applyMovementPhysicalProjection(round, product, quantity, occurredAt, locationId, direction,
      movementType === 'sale' && Boolean(originalEventId));
    if (payload.holdCountedInRound === true && !physical.applied && !physical.pendingReason) {
      return reject('CONFLICT', '未找到可扣减的本轮实盘，请核对成交商品是否已经扫码。', round.revision);
    }
    record.pendingReason = physical.pendingReason;
    record.isInCountProjection = physical.applied;
    record.physicalDeltaUnits = physical.applied ? direction * quantity : 0;
  }
  round.businessEvents.push(record);
  invalidateReview(round, product.productId, before, options);
  return { ok: true, data: { eventId, status: 'confirmed', applied: true,
    isInCountProjection: record.isInCountProjection, pendingReason: record.pendingReason } };
}

function mutateReviewItem(round, payload, options) {
  if (!['open', 'paused'].includes(round.state)) return reject('ROUND_LOCKED', '归档或作废轮次只读，不能修改审核。', round.revision);
  let productId = payload.productId;
  if (!productId && payload.eventId) {
    productId = round.countEvents.find(event => event.eventId === payload.eventId)?.productId ||
      round.businessEvents.find(event => event.eventId === payload.eventId)?.productId ||
      round.serviceEvents.find(event => event.eventId === payload.eventId)?.productId || null;
  }
  const product = round.products[productId];
  if (!product) return reject('NOT_FOUND', '商品不在本轮快照中。', round.revision);
  const row = calculateRowModel(round, product.productId);
  const currentFingerprint = basisFingerprint(round, product.productId);
  if (typeof payload.reviewFingerprint !== 'string' || payload.reviewFingerprint !== currentFingerprint) {
    return reject('CONFLICT', '审核依据已变化，请重新读取后再审核。', round.revision,
      { productId: product.productId, currentFingerprint });
  }
  const decision = payload.status;
  if (!['approved', 'rejected', 'pending'].includes(decision)) return reject('VALIDATION', '审核状态无效。', round.revision);
  const canApprove = product.productKind === 'physical' && product.identityStatus === 'verified' &&
    coverageState(round, product).complete && pendingMovements(round, product.productId).length === 0;
  if (decision === 'approved' && !canApprove) return reject('VALIDATION', '完整覆盖并处理待核营业变动后才能批准该商品。', round.revision,
    { productId: product.productId, pendingReasons: row.pendingReasons });
  const review = {
    reviewStatus: decision === 'approved' ? 'reviewed' : 'blocked', decision,
    reviewBasisFingerprint: currentFingerprint,
    reviewedAt: decision === 'approved' ? nowIso(options) : null,
    reviewNote: payload.reason == null ? null : String(payload.reason),
    mark: payload.mark ?? null, tags: Array.isArray(payload.tags) ? [...new Set(payload.tags.map(String))] : []
  };
  round.reviews[product.productId] = review;
  round.reviewEvents.push({ eventId: newId(options, 'REVIEW'), requestId: payload.requestId,
    productId: product.productId, ...deepClone(review), occurredAt: nowIso(options) });
  return { ok: true, data: { productId: product.productId, ...review } };
}

function recordServiceCount(round, payload, options = {}) {
  if (round.state !== 'open') return err('ROUND_LOCKED', '只有 open 轮次可以登记服务项。', round.revision);
  const product = round.products[payload.productId] || productForBarcode(round, payload.barcodeRaw);
  if (!product || product.productKind !== 'service') return reject('VALIDATION', '只能单独登记服务项数量。', round.revision);
  if (!inProductScope(round, product.productId)) return reject('OUT_OF_SCOPE', '服务项不在本轮范围。', round.revision);
  const scopeId = payload.scopeId ?? round.scopes.find(scope => scopeProductIds(round, scope).includes(product.productId) &&
    (scope.scopeType !== 'location'))?.scopeId ?? round.scopes[0]?.scopeId;
  if (!scopeById(round, scopeId)) return reject('OUT_OF_SCOPE', 'scopeId 不属于本轮盘点任务。', round.revision);
  const quantity = nonNegativeSafeInteger(payload.quantity ?? payload.physicalQtyUnits, 'quantity');
  if (!quantity) return reject('VALIDATION', '服务项数量必须大于零。', round.revision);
  const event = { eventId: newId(options, 'SERVICE'), requestId: payload.requestId,
    occurredAt: iso(payload.occurredAt || options.now?.() || new Date()), recordedAt: nowIso(options),
    originalEventId: null, productId: product.productId, barcodeRaw: payload.barcodeRaw || product.barcode,
    physicalQtyUnits: quantity, scopeId, locationId: null, note: payload.note ?? null, reviewStatus: 'confirmed' };
  round.serviceEvents.push(event);
  return { ok: true, data: { eventId: event.eventId, productId: product.productId, physicalQtyUnits: quantity } };
}

function mutateResolveUnmatched(round, payload, options = {}) {
  if (round.state !== 'open') return reject('ROUND_LOCKED', '只有 open 轮次可以核实陌生商品。', round.revision);
  const event = round.unknownScanEvents.find(item => item.eventId === payload.eventId);
  if (!event) return reject('NOT_FOUND', '陌生商品扫码流水不存在。', round.revision);
  if (event.resolvedProductId) return (event.resolvedProductId === payload.productId ||
    (!payload.productId && payload.newProduct && round.products[event.resolvedProductId]?.barcode === event.barcodeRaw))
    ? { ok: true, data: { eventId: event.eventId, productId: event.resolvedProductId, duplicate: true, posted: false } }
    : reject('DUPLICATE_SOURCE', '扫码流水已关联到其他商品。', round.revision);
  let productId = payload.productId;
  let product = productId ? round.products[productId] : null;
  const beforeFingerprint = product ? basisFingerprint(round, product.productId) : null;
  if (payload.newProduct) {
    if (product) return reject('VALIDATION', '新建商品和已有 productId 不能同时指定。', round.revision);
    if (!isString(payload.newProduct.productName) || !['physical', 'service'].includes(payload.newProduct.productKind)) {
      return reject('VALIDATION', '新建商品需提供名称和 physical/service 类型。', round.revision);
    }
    productId = isString(payload.newProduct.productId) ? payload.newProduct.productId : newId(options, 'PRODUCT');
    if (round.products[productId]) return reject('DUPLICATE_SOURCE', '新商品 productId 已存在。', round.revision);
    product = round.products[productId] = {
      productId, barcode: event.barcodeRaw, barcodeAliases: [], skuCode: payload.newProduct.skuCode ?? null,
      categoryId: payload.newProduct.categoryId ?? null, productName: String(payload.newProduct.productName),
      productKind: payload.newProduct.productKind, categoryPath: null, identityStatus: 'verified',
      locationIds: [], locationKnowledge: 'unknown'
    };
    round.ledgerItems[productId] = {
      productId, barcode: product.barcode, skuCode: product.skuCode, categoryId: product.categoryId,
      productName: product.productName, productKind: product.productKind, categoryPath: null,
      bookQtyMilli: null, retailPriceDecimal: null, costPriceDecimal: null, currencyCode: 'CNY', rawRow: null
    };
    round.productIds.push(productId);
  }
  if (!product) return reject('NOT_FOUND', '待关联商品档案不存在。', round.revision);
  if (product.productKind === 'unknown' || product.identityStatus !== 'verified') return reject('VALIDATION', '商品身份核实前不能正式关联。', round.revision);
  const conflictingProduct = productForBarcode(round, event.barcodeRaw);
  if (conflictingProduct && conflictingProduct.productId !== product.productId) return reject('DUPLICATE_SOURCE', '陌生条码已关联到其他商品。', round.revision);
  if (product.barcode !== event.barcodeRaw && !product.barcodeAliases.includes(event.barcodeRaw)) product.barcodeAliases.push(event.barcodeRaw);
  if (beforeFingerprint) invalidateReview(round, product.productId, beforeFingerprint, options);
  event.productId = product.productId;
  event.resolvedProductId = product.productId;
  event.resolvedAt = nowIso(options);
  event.reviewStatus = 'reviewed';
  return { ok: true, data: { eventId: event.eventId, productId: product.productId, posted: false, countEventCreated: false } };
}

function resolveUnknownScan(round, { eventId, productId, newProduct }, options = {}) {
  const outcome = mutateResolveUnmatched(round, { eventId, productId, newProduct }, options);
  return outcome.ok ? ok(outcome.data, round.revision) : outcome.response;
}

function mutateCreateHold(round, payload, options = {}) {
  if (round.state !== 'open') return reject('ROUND_LOCKED', '本轮当前不能创建挂单。', round.revision);
  const product = round.products[payload.productId];
  if (!product || product.productKind !== 'physical' || product.identityStatus !== 'verified') return reject('NOT_FOUND', '挂单需关联身份已核实的实物商品。', round.revision);
  if (!inProductScope(round, product.productId)) return reject('OUT_OF_SCOPE', '商品不在本轮范围。', round.revision);
  const quantity = nonNegativeSafeInteger(payload.quantity, 'quantity');
  if (!quantity) return reject('VALIDATION', '挂单数量必须大于零。', round.revision);
  const scopeId = payload.scopeId;
  const locationId = payload.locationId ?? null;
  const scopeError = validateScopeLocation(round, scopeId, locationId, product);
  if (scopeError) return reject('OUT_OF_SCOPE', scopeError, round.revision);
  const eventId = newId(options, 'HOLD');
  const occurredAt = iso(payload.occurredAt || options.now?.() || new Date(), 'occurredAt');
  const event = { eventId, requestId: payload.requestId, occurredAt, recordedAt: nowIso(options),
    eventType: 'hold', movementType: 'hold', productId: product.productId, barcodeRaw: product.barcode,
    quantityMilli: quantity * MILLI_PER_UNIT, physicalQtyUnits: quantity, scopeId, locationId,
    expectedDeltaMilli: 0, ledgerDeltaMilli: 0, physicalDeltaUnits: 0, isInCountProjection: false,
    status: 'confirmed', resolutionState: 'open', note: payload.note ?? null, pendingReason: null };
  round.businessEvents.push(event);
  return { ok: true, data: { holdEventId: eventId, eventId, status: 'open', posted: false } };
}

function mutateResolveHold(round, payload, options = {}) {
  if (round.state !== 'open') return reject('ROUND_LOCKED', '本轮当前不能处理挂单。', round.revision);
  const hold = round.businessEvents.find(event => event.eventId === payload.holdEventId && event.movementType === 'hold');
  if (!hold) return reject('NOT_FOUND', '挂单事件不存在。', round.revision);
  if (!['confirm-sale', 'cancel'].includes(payload.resolution)) return reject('VALIDATION', '挂单处理方式无效。', round.revision);
  if (hold.resolutionState !== 'open') {
    if (hold.resolutionState === (payload.resolution === 'cancel' ? 'cancelled' : 'sold')) {
      return { ok: true, data: { holdEventId: hold.eventId, resolutionState: hold.resolutionState, linkedSaleEventId: hold.linkedSaleEventId ?? null, duplicate: true } };
    }
    return reject('CONFLICT', '该挂单已处理，不能再次改写。', round.revision);
  }
  if (payload.resolution === 'cancel') {
    hold.resolutionState = 'cancelled';
    hold.resolvedAt = nowIso(options);
    hold.resolutionNote = payload.note ?? null;
    return { ok: true, data: { holdEventId: hold.eventId, resolutionState: 'cancelled', linkedSaleEventId: null } };
  }
  const existingSale = payload.saleEventId ? round.businessEvents.find(event => event.eventId === payload.saleEventId) : null;
  let saleEventId;
  if (existingSale) {
    if (existingSale.movementType !== 'sale' || existingSale.originalEventId !== hold.eventId || existingSale.productId !== hold.productId) {
      return reject('CONFLICT', 'saleEventId 未关联到该挂单。', round.revision);
    }
    saleEventId = existingSale.eventId;
  } else {
    const sale = mutateRecordMovement(round, {
      productId: hold.productId, movementType: 'sale', quantity: hold.physicalQtyUnits,
      scopeId: hold.scopeId, locationId: hold.locationId, originalEventId: hold.eventId,
      physicalAt: payload.physicalAt, ledgerAt: payload.physicalAt,
      holdCountedInRound: payload.countedInRound,
      sourceDocumentKey: payload.sourceDocumentKey, evidenceNote: payload.note,
      eventId: payload.saleEventId, requestId: payload.requestId
    }, options);
    if (!sale.ok) return sale;
    if (sale.data.pendingReason) {
      return reject('CONFLICT', '成交数量超出可核实的账面或实盘数量，请先核对商品和数量。', round.revision);
    }
    saleEventId = sale.data.eventId;
  }
  hold.resolutionState = 'sold';
  hold.resolvedAt = nowIso(options);
  hold.resolutionNote = payload.note ?? null;
  hold.linkedSaleEventId = saleEventId;
  return { ok: true, data: { holdEventId: hold.eventId, resolutionState: 'sold', linkedSaleEventId: saleEventId } };
}

function mutatePauseRound(round, payload, options = {}) {
  if (round.state !== 'open') return reject('ROUND_LOCKED', '只有 open 轮次可以暂停。', round.revision);
  round.state = 'paused';
  round.pausedAt = nowIso(options);
  return { ok: true, data: { roundId: round.roundId, state: round.state, pausedAt: round.pausedAt } };
}
function mutateResumeRound(round, payload, options = {}) {
  if (round.state !== 'paused') return reject('ROUND_LOCKED', '只有 paused 轮次可以继续。', round.revision);
  round.state = 'open';
  round.resumedAt = nowIso(options);
  return { ok: true, data: { roundId: round.roundId, state: round.state, resumedAt: round.resumedAt } };
}
function mutateVoidRound(round, payload, options = {}) {
  if (!['open', 'paused'].includes(round.state)) return reject('ROUND_LOCKED', '只有未完成轮次可以作废。', round.revision);
  if (!isString(payload.reason)) return reject('VALIDATION', '作废轮次必须填写原因。', round.revision);
  round.state = 'voided';
  round.voidedAt = nowIso(options);
  round.voidReason = String(payload.reason);
  return { ok: true, data: { roundId: round.roundId, state: round.state, voidedAt: round.voidedAt } };
}

function applyRoundCommand(round, command, payload, options = {}) {
  if (payload.roundId && payload.roundId !== round.roundId) return reject('NOT_FOUND', '盘点轮次不存在。', round.revision);
  if (command === 'pauseRound') return mutatePauseRound(round, payload, options);
  if (command === 'resumeRound') return mutateResumeRound(round, payload, options);
  if (command === 'voidRound') return mutateVoidRound(round, payload, options);
  if (command === 'scan') return mutateScan(round, payload, options);
  if (command === 'adjustCount') return mutateAdjustCount(round, payload, options);
  if (command === 'transferLocation') return mutateTransferLocation(round, payload, options);
  if (command === 'recordMovement') return mutateRecordMovement(round, payload, options);
  if (command === 'reviewItem') return mutateReviewItem(round, payload, options);
  if (command === 'recordServiceCount') return recordServiceCount(round, payload, options);
  if (command === 'createHold') return mutateCreateHold(round, payload, options);
  if (command === 'resolveHold') return mutateResolveHold(round, payload, options);
  if (command === 'resolveUnmatched') return mutateResolveUnmatched(round, payload, options);
  return reject('VALIDATION', `领域层不支持命令 ${command}。`, round.revision);
}

function executeRoundCommand(round, command, payload, options = {}) {
  const requestId = payload?.requestId;
  const expectedRevision = payload?.expectedRevision;
  if (!isString(requestId) || requestId.length > 128) return { round, response: err('VALIDATION', 'requestId 必填且不能超过 128 个字符。', round.revision) };
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) return { round, response: err('VALIDATION', 'expectedRevision 必须是非负安全整数。', round.revision) };
  const body = { ...payload };
  delete body.requestId;
  delete body.expectedRevision;
  const payloadFingerprint = hash({ command, body });
  const prior = round.commandReceipts[requestId];
  if (prior) {
    if (prior.payloadFingerprint !== payloadFingerprint) return { round, response: err('IDEMPOTENCY_KEY_REUSED', '同一 requestId 不能提交不同载荷。', round.revision) };
    return { round, response: { ...deepClone(prior.response), replayed: true } };
  }
  if (expectedRevision !== round.revision) return { round, response: err('CONFLICT', '版本已变化，请重新读取后提交。', round.revision,
    { expectedRevision, currentRevision: round.revision }) };
  if (round.state === 'completed' && command === 'finishRound') {
    return { round, response: err('ROUND_LOCKED', '已归档轮次只读，不能再次结束或修改。', round.revision) };
  }
  const draft = deepClone(round);
  if (command === 'finishRound') {
    const result = prepareFinishRound(draft, options.currentBalances ?? draft.previousActualInventory, {
      ...payload, requestId, now: options.now || (() => new Date().toISOString())
    });
    if (!result.ok) return { round, response: result };
    const finished = result.data.round;
    const response = ok({ roundId: finished.roundId, state: 'completed',
      syncedProductIds: result.data.syncedProductIds,
      preservedPendingProductIds: result.data.preservedPendingProductIds,
      excludedServiceProductIds: result.data.excludedServiceProductIds,
      finishedAt: result.data.finishedAt }, finished.revision);
    finished.commandReceipts[requestId] = { payloadFingerprint, response: deepClone(response) };
    return { round: finished, response };
  }
  const outcome = applyRoundCommand(draft, command, { ...body, requestId }, options);
  if (!outcome.ok) return { round, response: outcome.response };
  draft.revision += 1;
  const response = ok(outcome.data, draft.revision);
  draft.commandReceipts[requestId] = { payloadFingerprint, response: deepClone(response) };
  return { round: draft, response };
}

function setLedgerPrice(round, productId, { retailPriceDecimal, costPriceDecimal }, options = {}) {
  if (!['open', 'paused'].includes(round.state)) return err('ROUND_LOCKED', '归档或作废轮次的价格依据只读。', round.revision);
  const ledger = round.ledgerItems[productId];
  if (!ledger) return err('NOT_FOUND', '商品账面记录不存在。', round.revision);
  const before = basisFingerprint(round, productId);
  for (const [field, value] of Object.entries({ retailPriceDecimal, costPriceDecimal })) {
    if (value === undefined) continue;
    if (value !== null) {
      if (typeof value !== 'string' || parseDecimal(value).coefficient < 0n) return err('VALIDATION', `${field} 必须是非负十进制字符串或 null。`, round.revision);
    }
    ledger[field] = value;
  }
  invalidateReview(round, productId, before, options);
  return ok({ productId, retailPriceDecimal: ledger.retailPriceDecimal, costPriceDecimal: ledger.costPriceDecimal }, round.revision);
}

function scopeProductIds(round, scope) {
  return round.productIds.filter(productId => {
    const product = round.products[productId];
    if (scope.productIds && !scope.productIds.includes(productId)) return false;
    if (scope.categoryId && !categoryMatches(product, scope.categoryId)) return false;
    if (scope.categoryPath && !(product.categoryPath === scope.categoryPath || product.categoryPath?.startsWith(`${scope.categoryPath}/`))) return false;
    return true;
  });
}
function prepareFinishRound(round, currentBalances = {}, { confirmedScopeIds, confirmed: isConfirmed, scopeType = 'all-store', now = () => new Date().toISOString(), requestId } = {}) {
  if (scopeType !== 'all-store') return err('OUT_OF_SCOPE', '只能结束整轮，不能结束单个区域或品类。', round.revision);
  if (round.state === 'completed') {
    const postFinishActualInventory = deepClone(round.postFinishActualInventory ?? currentBalances);
    return ok({ alreadyCompleted: true, round: deepClone(round), archive: deepClone(round.archive),
      currentBalances: postFinishActualInventory, postFinishActualInventory }, round.revision);
  }
  if (!['open', 'paused'].includes(round.state)) return err('ROUND_LOCKED', '当前轮次不能结束。', round.revision);
  if (isConfirmed !== true) return err('VALIDATION', '整轮结束必须明确 confirmed: true。', round.revision);
  if (!Array.isArray(confirmedScopeIds)) return err('VALIDATION', 'finishRound 必须提供 confirmedScopeIds。', round.revision);
  if (confirmedScopeIds.length === 0) return err('VALIDATION', '至少确认一个盘点任务段后才能结束整轮。', round.revision);
  const confirmed = new Set(confirmedScopeIds);
  const unknownScope = [...confirmed].find(scopeId => !scopeById(round, scopeId));
  if (unknownScope) return err('OUT_OF_SCOPE', 'confirmedScopeIds 包含本轮未知任务段。', round.revision, { scopeId: unknownScope });
  const nextBalances = deepClone(currentBalances);
  const sync = [];
  const preserve = [];
  const rows = [];
  const confirmedScopeResults = [];
  for (const productId of round.productIds) {
    const product = round.products[productId];
    const row = calculateRowModel(round, productId);
    rows.push(row);
    if (product.productKind === 'service') {
      sync.push({ productId, action: 'exclude-service' });
      continue;
    }
    const applicableScopes = round.scopes.filter(scope => {
      if (!scopeProductIds(round, scope).includes(productId)) return false;
      if (scope.scopeType === 'location') return requiredLocations(round, product).includes(scope.locationId);
      if (scope.scopeType === 'category') return categoryMatches(product, scope.categoryId);
      return true;
    });
    const scopesConfirmed = applicableScopes.length > 0 && applicableScopes.every(scope => confirmed.has(scope.scopeId));
    const rowCurrentReview = row.reviewStatus === 'reviewed' && row.reviewBasisFingerprint === basisFingerprint(round, productId);
    const noPendingBusiness = pendingMovements(round, productId).length === 0;
    const allLocationsCovered = coverageState(round, product).complete;
    // PRD §8：结束盘点 → 02 只同步“已核对可信实盘”，未确认项保留原值。
    // 已知货位商品：全部货位覆盖 + 审核通过；JD 导入等 locationKnowledge=unknown 商品：
    // 以 05 核对记录（reviews 已核）或授权实盘确认（reconcileItems.physicalConfirmed）为准。
    const locationKnown = product.locationKnowledge === 'known';
    const reconcileItem = (round.reconcileItems || {})[productId] || {};
    // 账实相符（diff=0）按 05 定版「相符无需逐条核对」视为可信实盘，结束盘点时同步
    const matchedBook = row.physicalQtyUnits !== null && row.expectedQtyMilli !== null && row.physicalQtyUnits * MILLI_PER_UNIT === row.expectedQtyMilli;
    const reconcileTrusted = rowCurrentReview || reconcileItem.physicalConfirmed === true || matchedBook;
    const trustedPhysical = locationKnown ? allLocationsCovered && rowCurrentReview : reconcileTrusted;
    const canSync = inProductScope(round, productId) && product.productKind === 'physical' &&
      product.identityStatus === 'verified' && trustedPhysical &&
      row.physicalQtyUnits !== null && noPendingBusiness && scopesConfirmed;
    if (canSync) {
      nextBalances[productId] = { physicalQtyUnits: row.physicalQtyUnits, state: 'confirmed',
        sourceRoundId: round.roundId, updatedAt: iso(now(), 'updatedAt') };
      sync.push({ productId, action: 'update', physicalQtyUnits: row.physicalQtyUnits });
    } else {
      const reason = !inProductScope(round, productId) ? 'not-in-scope' :
        !noPendingBusiness ? 'unverified-movement' :
        !scopesConfirmed ? 'scope-not-confirmed' :
        row.physicalQtyUnits === null ? 'not-counted' :
        locationKnown ? (!allLocationsCovered ? row.coverage : !rowCurrentReview ? 'not-reviewed-or-stale' : 'not-eligible') :
        !reconcileTrusted ? 'not-reviewed-or-stale' : 'not-eligible';
      sync.push({ productId, action: 'preserve-previous', previous: deepClone(currentBalances[productId] ?? null), reason });
      preserve.push(productId);
    }
  }
  for (const scopeId of confirmed) confirmedScopeResults.push({ scopeId, confirmed: true });
  const completedAt = iso(now(), 'completedAt');
  const nextRound = deepClone(round);
  nextRound.state = 'completed';
  nextRound.completedAt = completedAt;
  nextRound.revision = round.revision + 1;
  nextRound.previousActualInventory = deepClone(round.previousActualInventory || {});
  nextRound.postFinishActualInventory = deepClone(nextBalances);
  nextRound.scopes = nextRound.scopes.map(scope => confirmed.has(scope.scopeId) ? { ...scope, status: 'completed' } : scope);
  const operationEvents = [
    ...round.countEvents.map(event => ({ ...deepClone(event), operationType: event.eventType === 'transfer-location' ? 'location-transfer' : 'count' })),
    ...round.businessEvents.map(event => ({ ...deepClone(event), operationType: 'business' })),
    ...round.serviceEvents.map(event => ({ ...deepClone(event), operationType: 'service' })),
    ...round.unknownScanEvents.map(event => ({ ...deepClone(event), operationType: 'unknown-scan' }))
  ].sort((a, b) => String(a.occurredAt || a.recordedAt || '').localeCompare(String(b.occurredAt || b.recordedAt || '')));
  nextRound.operationEvents = deepClone(operationEvents);
  nextRound.archive = {
    roundId: round.roundId, snapshotId: round.snapshotId, frozenAt: completedAt,
    revision: nextRound.revision, confirmedScopeIds: [...confirmed],
    products: deepClone(nextRound.products), locations: deepClone(nextRound.locations),
    categories: deepClone(nextRound.categories), scopes: deepClone(nextRound.scopes),
    productIds: deepClone(nextRound.productIds), locationIds: deepClone(nextRound.locationIds),
    ledgerItems: deepClone(nextRound.ledgerItems), coverageCells: deepClone(nextRound.coverageCells),
    previousActualInventory: deepClone(round.previousActualInventory || {}),
    postFinishActualInventory: deepClone(nextBalances), operationEvents: deepClone(operationEvents),
    rows: deepClone(rows), countEvents: deepClone(round.countEvents),
    businessEvents: deepClone(round.businessEvents), serviceEvents: deepClone(round.serviceEvents),
    unknownScanEvents: deepClone(round.unknownScanEvents), reviewEvents: deepClone(round.reviewEvents)
  };
  if (requestId) nextRound.finishRequestId = requestId;
  return ok({ round: nextRound, currentBalances: nextBalances, postFinishActualInventory: deepClone(nextBalances), archive: deepClone(nextRound.archive),
    sync, preserve, confirmedScopeResults,
    syncedProductIds: sync.filter(item => item.action === 'update').map(item => item.productId),
    preservedPendingProductIds: preserve,
    excludedServiceProductIds: sync.filter(item => item.action === 'exclude-service').map(item => item.productId),
    finishedAt: completedAt,
    pendingArchived: round.unknownScanEvents.length + round.businessEvents.filter(event => event.status === 'pending' || event.pendingReason).length }, nextRound.revision);
}

function safeIntegerSum(values) {
  const sum = values.reduce((total, value) => total + value, 0);
  return Number.isSafeInteger(sum) ? sum : null;
}

function actualQuantity(value) {
  if (value == null) return null;
  return Number.isSafeInteger(value) ? value : Number.isSafeInteger(value.physicalQtyUnits) ? value.physicalQtyUnits : null;
}

function toProductReadModel(round, row) {
  const product = round.products[row.productId];
  const ledger = round.ledgerItems[row.productId] || {};
  const category = round.categories.find(item => item.categoryId === product.categoryId);
  const review = round.reviews[row.productId] || null;
  const reviewState = row.reviewStatus === 'reviewed' ? 'approved' : row.reviewStatus === 'stale' ? 'invalidated' :
    review?.decision === 'rejected' ? 'rejected' : review?.decision === 'pending' || row.reviewStatus === 'blocked' ? 'pending' : 'none';
  const actualPhysicalUnits = actualQuantity(round.previousActualInventory?.[row.productId]);
  const locationBreakdown = coverageByLocation(round, product).map(item => ({
    locationId: item.locationId,
    locationName: item.locationId == null ? null : round.locations.find(location => location.locationId === item.locationId)?.name ?? null,
    physicalUnits: item.physicalQtyUnits ?? 0,
    coverageState: item.coverage,
    isUnassigned: item.isUnassigned === true
  }));
  return {
    productId: row.productId,
    productKind: row.productKind,
    productName: row.productName ?? '',
    skuCode: product.skuCode ?? ledger.skuCode ?? null,
    barcode: row.barcode || null,
    categoryId: product.categoryId ?? ledger.categoryId ?? null,
    categoryName: category?.name ?? category?.categoryName ?? null,
    ledgerQtyMilli: row.bookQtyMilli,
    expectedQtyMilli: row.expectedQtyMilli,
    countedPhysicalUnits: row.physicalQtyUnits,
    actualPhysicalUnits,
    differenceQtyMilli: row.diffQtyMilli,
    retailPriceCents: quantityPriceCents(MILLI_PER_UNIT, ledger.retailPriceDecimal),
    costPriceCents: quantityPriceCents(MILLI_PER_UNIT, ledger.costPriceDecimal),
    coverageState: row.coverage,
    reviewState,
    pendingReasons: [...row.pendingReasons],
    locationBreakdown,
    allowedActions: [...row.allowedActions]
  };
}

function makeReadModel(round, view, { filters = {}, generatedAt = new Date().toISOString() } = {}) {
  if (!ViewKey.includes(view)) return err('VALIDATION', 'view 不受支持。', round.revision);
  if (view === 'records' && round.state !== 'completed') return err('NOT_FOUND', '只有整轮归档后才能读取盘点记录。', round.revision);
  const allRows = calculateRound(round).rows;
  const physicalRows = allRows.filter(row => row.productKind === 'physical');
  const services = allRows.filter(row => row.productKind === 'service');
  const renderedRows = allRows.filter(row => {
    if (filters.productKind && row.productKind !== filters.productKind) return false;
    const product = round.products[row.productId];
    if (filters.categoryId && product.categoryId !== filters.categoryId) return false;
    if (filters.categoryPath && row.categoryPath !== filters.categoryPath) return false;
    if (filters.query) {
      const query = String(filters.query).toLocaleLowerCase();
      if (!`${row.barcode} ${row.productName || ''} ${row.categoryPath || ''} ${product.skuCode || ''}`.toLocaleLowerCase().includes(query)) return false;
    }
    return true;
  });
  const products = renderedRows.map(row => {
    const product = toProductReadModel(round, row);
    if (round.state === 'completed') {
      product.previousActualPhysicalUnits = actualQuantity(round.previousActualInventory?.[row.productId]);
      product.postFinishActualPhysicalUnits = actualQuantity(round.postFinishActualInventory?.[row.productId]);
      product.actualPhysicalUnits = product.postFinishActualPhysicalUnits;
    }
    return product;
  });
  const coverage = products.flatMap(product => product.locationBreakdown.map(location => ({
    roundId: round.roundId, productId: product.productId,
    scopeId: coverageByLocation(round, round.products[product.productId]).find(item => item.locationId === location.locationId)?.scopeId ?? null,
    locationId: location.locationId, coverageState: location.coverageState,
    isUnassigned: location.isUnassigned,
    verifiedComplete: location.coverageState === 'complete', physicalUnits: location.physicalUnits
  })));
  const retailValues = physicalRows.map(row => row.retailDiffCents);
  const costValues = physicalRows.map(row => row.costDiffCents);
  const retailTotal = sumCents(retailValues);
  const costTotal = sumCents(costValues);
  const ledgerValues = physicalRows.map(row => row.bookQtyMilli);
  const differenceValues = physicalRows.map(row => row.diffQtyMilli);
  const knownMoneyLines = retailValues.filter(Number.isSafeInteger).length + costValues.filter(Number.isSafeInteger).length;
  const pendingMoneyLines = retailTotal.pendingCount + costTotal.pendingCount;
  const summary = {
    totalSkus: allRows.length,
    physicalSkus: physicalRows.length,
    serviceSkus: services.length,
    unknownBarcodeEvents: round.unknownScanEvents.filter(event => !event.resolvedProductId).length,
    completeSkuCount: physicalRows.filter(row => row.coverage === 'complete').length,
    partialSkuCount: physicalRows.filter(row => row.coverage === 'partial').length,
    unseenSkuCount: physicalRows.filter(row => row.coverage === 'unseen').length,
    pendingSkuCount: physicalRows.filter(row => row.coverage === 'needs_review' || row.pendingReasons.length > 0 ||
      ['pending', 'rejected', 'invalidated'].includes(toProductReadModel(round, row).reviewState)).length,
    ledgerQtyMilli: ledgerValues.every(Number.isSafeInteger) ? safeIntegerSum(ledgerValues) : null,
    completeCountPhysicalUnits: safeIntegerSum(physicalRows.filter(row => row.coverage === 'complete' && row.physicalQtyUnits != null).map(row => row.physicalQtyUnits)) ?? 0,
    partialCountPhysicalUnits: safeIntegerSum(physicalRows.filter(row => row.coverage === 'partial' && row.physicalQtyUnits != null).map(row => row.physicalQtyUnits)) ?? 0,
    unassignedPhysicalUnits: safeIntegerSum(products.flatMap(product => product.locationBreakdown.filter(location => location.isUnassigned).map(location => location.physicalUnits))) ?? 0,
    differenceQtyMilli: differenceValues.every(Number.isSafeInteger) ? safeIntegerSum(differenceValues) : null,
    retailDifferenceCents: retailTotal.totalCents,
    costDifferenceCents: costTotal.totalCents,
    amountState: pendingMoneyLines === 0 ? 'known' : knownMoneyLines > 0 ? 'partial' : 'pending'
  };
  const availableActions = round.state === 'open' ? ['scan', 'adjustCount', 'transferLocation', 'recordMovement', 'createHold', 'resolveHold', 'recordServiceCount', 'reviewItem', 'finishRound', 'pauseRound', 'voidRound'] :
    round.state === 'paused' ? ['resumeRound', 'finishRound', 'voidRound'] : ['exportReport'];
  return {
    view,
    round: { roundId: round.roundId, name: round.roundName, state: round.state,
      startedAt: round.startedAt, ledgerSnapshotId: round.snapshotId, scopeType: round.scopeType },
    summary,
    products,
    categories: round.categories.map(item => ({ categoryId: item.categoryId, name: item.name ?? item.categoryName ?? '', sortOrder: item.sortOrder ?? 0 })),
    locations: round.locations.map(item => ({ locationId: item.locationId, name: item.name ?? '', locationType: item.locationType ?? 'shelf' })),
    availableScopes: round.scopes.map(scope => ({ scopeId: scope.scopeId, roundId: round.roundId,
      label: scope.label, scopeType: scope.scopeType, status: scope.status,
      locationId: scope.locationId ?? null, categoryId: scope.categoryId ?? null })),
    coverageByLocation: coverage,
    availableActions,
    filtersApplied: deepClone(filters)
  };
}
function pauseRound(round) {
  const outcome = mutatePauseRound(round, {}, {});
  return outcome.ok ? ok(outcome.data, round.revision) : outcome.response;
}
function resumeRound(round) {
  const outcome = mutateResumeRound(round, {}, {});
  return outcome.ok ? ok(outcome.data, round.revision) : outcome.response;
}

function voidRound(round, reason, options = {}) {
  const outcome = mutateVoidRound(round, { reason }, options);
  return outcome.ok ? ok(outcome.data, round.revision) : outcome.response;
}

function createInventoryState({ balances = {}, revision = 0, balanceEvents = [], commandReceipts = {} } = {}) {
  if (!Number.isSafeInteger(revision) || revision < 0) throw new TypeError('revision 必须是非负安全整数');
  return { revision, balances: deepClone(balances), balanceEvents: deepClone(balanceEvents), commandReceipts: deepClone(commandReceipts) };
}

function executeInventoryBalanceAdjustment(state, payload, options = {}) {
  const revision = state?.revision ?? 0;
  if (!isString(payload?.requestId) || payload.requestId.length > 128) return { state, response: err('VALIDATION', 'requestId 必填且不能超过 128 个字符。', revision) };
  if (!Number.isSafeInteger(payload.expectedRevision) || payload.expectedRevision < 0) return { state, response: err('VALIDATION', 'expectedRevision 必须是非负安全整数。', revision) };
  const body = { ...payload };
  delete body.requestId;
  delete body.expectedRevision;
  const payloadFingerprint = hash({ command: 'adjustInventoryBalance', body });
  const prior = state.commandReceipts?.[payload.requestId];
  if (prior) {
    if (prior.payloadFingerprint !== payloadFingerprint) return { state, response: err('IDEMPOTENCY_KEY_REUSED', '同一 requestId 不能提交不同载荷。', revision) };
    return { state, response: { ...deepClone(prior.response), replayed: true } };
  }
  if (payload.expectedRevision !== revision) return { state, response: err('CONFLICT', '版本已变化，请重新读取后提交。', revision,
    { expectedRevision: payload.expectedRevision, currentRevision: revision }) };
  if (!isString(payload.productId) || !isString(payload.reason) || !Number.isSafeInteger(payload.deltaUnits) || payload.deltaUnits === 0) {
    return { state, response: err('VALIDATION', '商品、非零整数 deltaUnits 与修正原因均为必填。', revision) };
  }
  const locationId = payload.locationId ?? null;
  if (!isLocationId(locationId)) return { state, response: err('VALIDATION', 'locationId 必须是位置标识或 null。', revision) };
  const draft = deepClone(state);
  const entry = draft.balances[payload.productId] == null ? { physicalQtyUnits: 0 } :
    Number.isSafeInteger(draft.balances[payload.productId]) ? { physicalQtyUnits: draft.balances[payload.productId] } : deepClone(draft.balances[payload.productId]);
  let beforeUnits;
  let afterUnits;
  if (locationId === null) {
    beforeUnits = entry.physicalQtyUnits ?? 0;
    afterUnits = beforeUnits + payload.deltaUnits;
    if (!Number.isSafeInteger(afterUnits) || afterUnits < 0) return { state, response: err('VALIDATION', '修正后实际库存不能为负数或超出安全整数范围。', revision) };
    entry.physicalQtyUnits = afterUnits;
  } else {
    const locations = entry.locationBalances ?? entry.locations ?? null;
    if (locations === null && (entry.physicalQtyUnits ?? 0) > 0) return { state, response: err('CONFLICT', '该商品缺少分货位实际库存基线，不能假设货位余量为零。', revision) };
    entry.locationBalances = locations || {};
    beforeUnits = entry.locationBalances[locationId] ?? 0;
    afterUnits = beforeUnits + payload.deltaUnits;
    if (!Number.isSafeInteger(afterUnits) || afterUnits < 0) return { state, response: err('VALIDATION', '修正后货位库存不能为负数或超出安全整数范围。', revision) };
    entry.locationBalances[locationId] = afterUnits;
    entry.physicalQtyUnits = safeIntegerSum(Object.values(entry.locationBalances));
    if (entry.physicalQtyUnits === null) return { state, response: err('VALIDATION', '货位库存合计超出安全整数范围。', revision) };
  }
  const event = { eventId: newId(options, 'BALANCE'), requestId: payload.requestId,
    productId: payload.productId, locationId, deltaUnits: payload.deltaUnits,
    beforeUnits, afterUnits, reason: String(payload.reason), occurredAt: nowIso(options) };
  draft.balances[payload.productId] = entry;
  draft.balanceEvents.push(event);
  draft.revision += 1;
  const response = ok({ balanceEventId: event.eventId, productId: event.productId,
    locationId, physicalQtyUnits: entry.physicalQtyUnits }, draft.revision);
  draft.commandReceipts[payload.requestId] = { payloadFingerprint, response: deepClone(response) };
  return { state: draft, response };
}

function adjustInventoryBalance(state, payload, options = {}) {
  return executeInventoryBalanceAdjustment(state, payload, options);
}

module.exports = {
  MILLI_PER_UNIT,
  adjustInventoryBalance,
  applyRoundCommand,
  basisFingerprint,
  calculateRound,
  calculateRowModel,
  coverageByLocation,
  createInventoryState,
  createRound,
  executeInventoryBalanceAdjustment,
  executeRoundCommand,
  makeReadModel,
  pauseRound,
  prepareFinishRound,
  recordServiceCount,
  requiredLocations,
  resolveUnknownScan,
  resumeRound,
  setLedgerPrice,
  voidRound
};

'use strict';

const { UNASSIGNED_LOCATION_ID } = require('../main/location-service');
const Decimal = require('./decimal');

const EMPTY_SUMMARY = {
  totalSkus: 0, physicalSkus: 0, serviceSkus: 0, unknownBarcodeEvents: 0,
  completeSkuCount: 0, partialSkuCount: 0, unseenSkuCount: 0, pendingSkuCount: 0,
  ledgerQtyMilli: null, completeCountPhysicalUnits: 0, partialCountPhysicalUnits: 0,
  unassignedPhysicalUnits: 0, differenceQtyMilli: null,
  retailDifferenceCents: null, costDifferenceCents: null, amountState: 'pending'
};

const MOVEMENT_TYPE_LABELS = Object.freeze({
  'round-finish-sync': '盘点同步',
  'manual-adjustment': '人工调整',
  'initial-import-reference': '初始导入参考',
  restore: '恢复'
});

function parseJson(value, fallback = null) {
  try { return value == null ? fallback : JSON.parse(value); } catch { return fallback; }
}

// 金额/单价必须用服务端定点 Decimal 计算，缺失价格不当零。
function resolvedPriceCents(cents, decimal) {
  if (cents != null && Number.isSafeInteger(Number(cents))) return Number(cents);
  if (decimal == null || decimal === '') return null;
  try {
    const value = Decimal.quantityPriceCents(1000, String(decimal));
    return Number.isSafeInteger(value) ? value : null;
  } catch { return null; }
}

function stockValueCents(units, cents, decimal) {
  if (!Number.isSafeInteger(units) || units <= 0) return null;
  if (decimal != null && decimal !== '') {
    try {
      const value = Decimal.quantityPriceCents(units * 1000, String(decimal));
      if (Number.isSafeInteger(value)) return value;
    } catch { /* fall through to integer cents */ }
  }
  if (cents == null) return null;
  const price = Number(cents);
  if (!Number.isSafeInteger(price)) return null;
  const total = units * price;
  return Number.isSafeInteger(total) ? total : null;
}

function ratioPercent(numeratorCents, denominatorCents) {
  if (!Number.isSafeInteger(numeratorCents) || !Number.isSafeInteger(denominatorCents) || denominatorCents <= 0) return null;
  const negative = numeratorCents < 0;
  const absolute = BigInt(negative ? -numeratorCents : numeratorCents) * 10000n;
  const divisor = BigInt(denominatorCents);
  let scaled = absolute / divisor;
  const remainder = absolute % divisor;
  if (remainder * 2n >= divisor) scaled += 1n;
  return Number(negative ? -scaled : scaled) / 100;
}

// PRD §8 顶部汇总：预计毛利=零售总货值−进货总成本，不是实际营收；缺失价格单列不当零。
function inventoryValuationSummary(products) {
  const stockProducts = products.filter(product => Number.isSafeInteger(product.actualPhysicalUnits));
  const held = stockProducts.filter(product => product.actualPhysicalUnits > 0);
  const retailValues = [];
  const costValues = [];
  let missingRetailPriceSkuCount = 0;
  let missingCostPriceSkuCount = 0;
  for (const product of held) {
    const retailCents = stockValueCents(product.actualPhysicalUnits, product.retailPriceCents, product.retailPriceDecimal);
    const costCents = stockValueCents(product.actualPhysicalUnits, product.costPriceCents, product.costPriceDecimal);
    if (retailCents == null) missingRetailPriceSkuCount += 1;
    if (costCents == null) missingCostPriceSkuCount += 1;
    retailValues.push(retailCents);
    costValues.push(costCents);
  }
  const retailSum = Decimal.sumCents(retailValues);
  const costSum = Decimal.sumCents(costValues);
  const retailValueCents = retailSum.pendingCount === 0 ? retailSum.totalCents : null;
  const costValueCents = costSum.pendingCount === 0 ? costSum.totalCents : null;
  const grossProfitCents = retailValueCents != null && costValueCents != null ? retailValueCents - costValueCents : null;
  return {
    inventorySkuCount: stockProducts.length,
    inventoryUnits: stockProducts.reduce((sum, product) => sum + product.actualPhysicalUnits, 0),
    retailValueCents, costValueCents, grossProfitCents,
    grossMarginPercent: grossProfitCents != null ? ratioPercent(grossProfitCents, retailValueCents) : null,
    missingRetailPriceSkuCount, missingCostPriceSkuCount,
    valuationState: held.length === 0 ? 'empty' : (retailValueCents != null && costValueCents != null ? 'complete' : 'partial')
  };
}

function latestConfirmedInventorySource(db) {
  return db.prepare(`SELECT event.round_id AS roundId, round.round_name AS name,
      COALESCE(round.finished_at, event.created_at) AS finishedAt, event.created_at AS syncedAt
    FROM inventory_balance_event AS event
    LEFT JOIN inventory_round AS round ON round.round_id = event.round_id
    WHERE event.event_type = 'round-finish-sync' AND event.round_id IS NOT NULL
    ORDER BY event.created_at DESC, event.balance_event_id DESC LIMIT 1`).get() || null;
}

// 库存变动记录：盘点同步 + 人工调整（+ 预留类型）；流水仅审计，当前库存始终读 inventory_balance 基线，不回放累加。
function listInventoryMovements(db, filters = {}) {
  const rows = db.prepare(`SELECT event.balance_event_id AS eventId, event.product_id AS productId,
      event.round_id AS roundId, event.previous_quantity_units AS previousQuantityUnits,
      event.new_quantity_units AS newQuantityUnits, event.event_type AS eventType,
      event.request_id AS requestId, event.created_at AS createdAt, event.details_json AS detailsJson,
      product.product_name AS productName, product.sku_code AS skuCode, product.category_id AS categoryId,
      category.name AS categoryName,
      (SELECT MIN(alias.barcode) FROM barcode_alias AS alias
        WHERE alias.product_id = event.product_id AND alias.status = 'active') AS barcode,
      round.round_name AS roundName, round.finished_at AS roundFinishedAt,
      adjustment.location_id AS adjustmentLocationId, adjustment.delta_units AS adjustmentDeltaUnits,
      adjustment.reason AS adjustmentReason, location.name AS adjustmentLocationName
    FROM inventory_balance_event AS event
    LEFT JOIN product ON product.product_id = event.product_id
    LEFT JOIN category ON category.category_id = product.category_id
    LEFT JOIN inventory_round AS round ON round.round_id = event.round_id
    LEFT JOIN stock_adjustment_event AS adjustment
      ON adjustment.request_id = event.request_id AND event.event_type = 'manual-adjustment'
    LEFT JOIN location ON location.location_id = adjustment.location_id
    ORDER BY event.created_at DESC, event.balance_event_id DESC LIMIT 5000`).all();
  const type = String(filters.movementType || '').trim();
  const roundFilter = String(filters.movementRoundId || '').trim();
  const from = String(filters.movementFrom || '').trim();
  const to = String(filters.movementTo || '').trim();
  const query = String(filters.movementQuery || '').trim().toLocaleLowerCase();
  const movements = [];
  for (const row of rows) {
    const details = parseJson(row.detailsJson, {}) || {};
    const manual = row.eventType === 'manual-adjustment';
    const deltaUnits = manual && Number.isSafeInteger(row.adjustmentDeltaUnits) ? row.adjustmentDeltaUnits :
      (Number.isSafeInteger(row.previousQuantityUnits) ? row.newQuantityUnits - row.previousQuantityUnits : row.newQuantityUnits);
    const locationName = manual ? (row.adjustmentLocationId == null ? '未分配货位' : row.adjustmentLocationName || row.adjustmentLocationId) : null;
    const note = manual ? (row.adjustmentReason || details.reason || '') :
      row.eventType === 'round-finish-sync' ? '结轮核定同步' :
      row.eventType === 'initial-import-reference' ? '初始导入参考（未确认为实盘）' :
      row.eventType === 'restore' ? (details.reason || '恢复') : '';
    const sourceLabel = row.roundId ? (row.roundName ? `${row.roundName} · ${row.roundId}` : row.roundId) :
      manual ? '人工调整' : '—';
    const movement = {
      eventId: row.eventId, eventType: row.eventType, typeLabel: MOVEMENT_TYPE_LABELS[row.eventType] || row.eventType,
      createdAt: row.createdAt, productId: row.productId, productName: row.productName || '未命名商品',
      skuCode: row.skuCode ?? null, barcode: row.barcode ?? null, categoryId: row.categoryId ?? null,
      categoryName: row.categoryName ?? null, categoryPath: null,
      previousQuantityUnits: row.previousQuantityUnits ?? null, deltaUnits, newQuantityUnits: row.newQuantityUnits,
      sourceRoundId: row.roundId ?? null, sourceRoundName: row.roundName ?? null, sourceLabel,
      locationId: manual ? (row.adjustmentLocationId ?? null) : null, locationName,
      reason: manual ? (row.adjustmentReason || details.reason || null) : null,
      note, requestId: row.requestId ?? null, details
    };
    if (type && movement.eventType !== type) continue;
    if (roundFilter === '__none__' ? Boolean(movement.sourceRoundId) : (roundFilter && String(movement.sourceRoundId || '') !== roundFilter)) continue;
    const day = String(movement.createdAt || '').slice(0, 10);
    if (from && day < from) continue;
    if (to && day > to) continue;
    if (query) {
      const searchable = `${movement.productName} ${movement.skuCode || ''} ${movement.barcode || ''} ${movement.categoryName || ''} ${movement.reason || ''} ${movement.sourceLabel} ${movement.typeLabel} ${movement.productId}`.toLocaleLowerCase();
      if (!searchable.includes(query)) continue;
    }
    movements.push(movement);
  }
  return movements;
}

function listVisibleInventoryBatches(db) {
  return db.prepare(`SELECT archive_id AS roundId, round_name AS name, frozen_revision AS frozenRevision,
      frozen_at AS frozenAt, finished_at AS finishedAt, summary_json AS summaryJson
    FROM visible_round_archive ORDER BY frozen_at DESC, archive_id DESC`).all().map(item => ({
    roundId: item.roundId, name: item.name, frozenRevision: item.frozenRevision,
    frozenAt: item.frozenAt, finishedAt: item.finishedAt, summary: parseJson(item.summaryJson, {}) || {}
  }));
}

function liveInventoryReadModel({ db, round, Inventory, filters = {} }) {
  const activeModel = round ? Inventory.makeReadModel(round, 'inventory') : null;
  if (activeModel?.ok === false) return activeModel;
  const roundProducts = new Map((activeModel?.products || []).map(product => [product.productId, product]));
  const productRows = db.prepare(`SELECT product.product_id AS productId, product.product_name AS productName,
      product.sku_code AS skuCode, product.product_kind AS productKind, product.category_id AS categoryId,
      product.source_category AS categoryPath, category.name AS categoryName,
      product.retail_price_cents AS retailPriceCents, product.cost_price_cents AS costPriceCents,
      product.retail_price_decimal AS retailPriceDecimal, product.cost_price_decimal AS costPriceDecimal,
      product.metadata_json AS metadataJson,
      barcodes.barcode,
      balance.quantity_units AS actualPhysicalUnits
    FROM product LEFT JOIN category ON category.category_id=product.category_id
    LEFT JOIN inventory_balance AS balance ON balance.product_id=product.product_id
    LEFT JOIN (
      SELECT product_id, MIN(barcode) AS barcode FROM barcode_alias WHERE status='active' GROUP BY product_id
    ) AS barcodes ON barcodes.product_id=product.product_id`).all();
  const allocationRows = db.prepare(`SELECT balance.product_id AS productId, balance.location_id AS locationId,
      balance.quantity_units AS physicalUnits, location.name AS locationName, location.location_type AS locationType
    FROM product_location_balance AS balance LEFT JOIN location ON location.location_id=balance.location_id
    ORDER BY balance.product_id, location.name`).all();
  const allocations = new Map();
  for (const item of allocationRows) {
    const list = allocations.get(item.productId) || [];
    list.push(item);
    allocations.set(item.productId, list);
  }

  const allProducts = [];
  for (const item of productRows) {
    const roundProduct = roundProducts.get(item.productId);
    if (item.actualPhysicalUnits == null && !roundProduct) continue;
    const actualUnits = item.actualPhysicalUnits == null ? null : Number(item.actualPhysicalUnits);
    const roundLocations = new Map((roundProduct?.locationBreakdown || []).map(location => [location.locationId, location]));
    const stockLocations = allocations.get(item.productId) || [];
    const allocatedUnits = stockLocations.reduce((sum, location) => sum + Number(location.physicalUnits || 0), 0);
    const locationBreakdown = stockLocations.map(location => {
      const isUnassigned = location.locationId === UNASSIGNED_LOCATION_ID || location.locationType === 'unassigned';
      const locationId = isUnassigned ? null : location.locationId;
      const roundLocation = roundLocations.get(locationId);
      return {
        locationId, locationName: isUnassigned ? null : location.locationName,
        physicalUnits: Number(location.physicalUnits),
        coverageState: roundLocation?.coverageState || 'unseen', isUnassigned
      };
    });
    if (actualUnits != null && actualUnits > allocatedUnits) {
      const remainder = actualUnits - allocatedUnits;
      const unassigned = locationBreakdown.find(location => location.isUnassigned);
      if (unassigned) unassigned.physicalUnits += remainder;
      else locationBreakdown.push({ locationId: null, locationName: null, physicalUnits: remainder,
        coverageState: roundLocations.get(null)?.coverageState || 'unseen', isUnassigned: true });
    }
    const meta = parseJson(item.metadataJson, {}) || {};
    const productKind = item.productKind || 'unknown';
    const attribute = meta.attribute ?? (productKind === 'service' ? '服务' : productKind === 'unknown' ? '其他' : '实物');
    const base = {
      productId: item.productId, productKind, productName: item.productName || '',
      skuCode: item.skuCode ?? null, barcode: item.barcode ?? null, categoryId: item.categoryId ?? null,
      categoryName: item.categoryName ?? null, categoryPath: item.categoryPath ?? null,
      goodsType: meta.goodsType ?? null, attribute, note: meta.note ?? null,
      ledgerQtyMilli: null, expectedQtyMilli: null, countedPhysicalUnits: null,
      actualPhysicalUnits: actualUnits, differenceQtyMilli: null,
      retailPriceCents: resolvedPriceCents(item.retailPriceCents, item.retailPriceDecimal),
      costPriceCents: resolvedPriceCents(item.costPriceCents, item.costPriceDecimal),
      memberPriceCents: resolvedPriceCents(null, meta.memberPriceDecimal),
      retailPriceDecimal: item.retailPriceDecimal ?? null, costPriceDecimal: item.costPriceDecimal ?? null,
      coverageState: 'unseen', reviewState: 'none', pendingReasons: [], locationBreakdown, allowedActions: []
    };
    allProducts.push(roundProduct ? {
      ...base,
      ledgerQtyMilli: roundProduct.ledgerQtyMilli,
      expectedQtyMilli: roundProduct.expectedQtyMilli,
      countedPhysicalUnits: roundProduct.countedPhysicalUnits,
      differenceQtyMilli: roundProduct.differenceQtyMilli,
      coverageState: roundProduct.coverageState,
      reviewState: roundProduct.reviewState,
      pendingReasons: [...roundProduct.pendingReasons],
      allowedActions: [...roundProduct.allowedActions],
      reviewFingerprint: Inventory.basisFingerprint(round, item.productId)
    } : base);
  }

  const matches = product => {
    if (filters.productKind && product.productKind !== filters.productKind) return false;
    if (filters.categoryId && product.categoryId !== filters.categoryId) return false;
    if (filters.categoryPath && product.categoryPath !== filters.categoryPath) return false;
    if (filters.query) {
      const query = String(filters.query).toLocaleLowerCase();
      const searchable = `${product.productName} ${product.skuCode || ''} ${product.barcode || ''} ${product.categoryName || ''} ${product.categoryPath || ''} ${product.productId}`;
      if (!searchable.toLocaleLowerCase().includes(query)) return false;
    }
    return true;
  };
  const products = allProducts.filter(matches);
  const physical = allProducts.filter(product => product.productKind === 'physical');
  const countByCoverage = state => physical.filter(product => product.coverageState === state).length;
  const source = latestConfirmedInventorySource(db);
  const summary = {
    ...EMPTY_SUMMARY,
    ...(activeModel?.summary || {}),
    totalSkus: allProducts.length,
    physicalSkus: physical.length,
    serviceSkus: allProducts.filter(product => product.productKind === 'service').length,
    completeSkuCount: countByCoverage('complete'),
    partialSkuCount: countByCoverage('partial'),
    unseenSkuCount: countByCoverage('unseen'),
    pendingSkuCount: physical.filter(product => product.coverageState === 'needs_review' || product.pendingReasons.length > 0 ||
      ['pending', 'rejected', 'invalidated'].includes(product.reviewState)).length,
    unassignedPhysicalUnits: physical.reduce((sum, product) => sum + product.locationBreakdown
      .filter(location => location.isUnassigned).reduce((subtotal, location) => subtotal + location.physicalUnits, 0), 0),
    ...inventoryValuationSummary(allProducts),
    sourceRoundId: source?.roundId ?? null,
    sourceRoundName: source?.name ?? null,
    sourceRoundDate: source?.finishedAt ?? null,
    sourceSyncedAt: source?.syncedAt ?? null
  };
  const categories = db.prepare('SELECT category_id AS categoryId, name, sort_order AS sortOrder FROM category WHERE is_active=1 ORDER BY sort_order, name').all();
  const locations = db.prepare("SELECT location_id AS locationId, name, location_type AS locationType, scene_ref AS sceneRef FROM location WHERE is_active=1 AND location_type!='unassigned' ORDER BY name").all();
  const visibleIds = new Set(products.map(product => product.productId));
  return {
    view: 'inventory',
    round: activeModel?.round ?? null,
    summary,
    products,
    categories,
    locations,
    availableScopes: activeModel?.availableScopes || [],
    coverageByLocation: (activeModel?.coverageByLocation || []).filter(item => visibleIds.has(item.productId)),
    availableActions: activeModel?.availableActions || ['commitLedger'],
    filtersApplied: { ...filters }
  };
}

module.exports = {
  EMPTY_SUMMARY, MOVEMENT_TYPE_LABELS, liveInventoryReadModel,
  listInventoryMovements, listVisibleInventoryBatches
};

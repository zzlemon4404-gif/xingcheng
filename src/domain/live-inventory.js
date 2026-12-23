'use strict';

const { UNASSIGNED_LOCATION_ID } = require('../main/location-service');

const EMPTY_SUMMARY = {
  totalSkus: 0, physicalSkus: 0, serviceSkus: 0, unknownBarcodeEvents: 0,
  completeSkuCount: 0, partialSkuCount: 0, unseenSkuCount: 0, pendingSkuCount: 0,
  ledgerQtyMilli: null, completeCountPhysicalUnits: 0, partialCountPhysicalUnits: 0,
  unassignedPhysicalUnits: 0, differenceQtyMilli: null,
  retailDifferenceCents: null, costDifferenceCents: null, amountState: 'pending'
};

function liveInventoryReadModel({ db, round, Inventory, filters = {} }) {
  const activeModel = round ? Inventory.makeReadModel(round, 'inventory') : null;
  if (activeModel?.ok === false) return activeModel;
  const roundProducts = new Map((activeModel?.products || []).map(product => [product.productId, product]));
  const productRows = db.prepare(`SELECT product.product_id AS productId, product.product_name AS productName,
      product.sku_code AS skuCode, product.product_kind AS productKind, product.category_id AS categoryId,
      product.source_category AS categoryPath, category.name AS categoryName,
      product.retail_price_cents AS retailPriceCents, product.cost_price_cents AS costPriceCents,
      (SELECT MIN(alias.barcode) FROM barcode_alias AS alias WHERE alias.product_id=product.product_id AND alias.status='active') AS barcode,
      balance.quantity_units AS actualPhysicalUnits
    FROM product LEFT JOIN category ON category.category_id=product.category_id
    LEFT JOIN inventory_balance AS balance ON balance.product_id=product.product_id`).all();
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
    const base = {
      productId: item.productId, productKind: item.productKind || 'unknown', productName: item.productName || '',
      skuCode: item.skuCode ?? null, barcode: item.barcode ?? null, categoryId: item.categoryId ?? null,
      categoryName: item.categoryName ?? null, categoryPath: item.categoryPath ?? null,
      ledgerQtyMilli: null, expectedQtyMilli: null, countedPhysicalUnits: null,
      actualPhysicalUnits: actualUnits, differenceQtyMilli: null,
      retailPriceCents: item.retailPriceCents == null ? null : Number(item.retailPriceCents),
      costPriceCents: item.costPriceCents == null ? null : Number(item.costPriceCents),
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
      .filter(location => location.isUnassigned).reduce((subtotal, location) => subtotal + location.physicalUnits, 0), 0)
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

module.exports = { liveInventoryReadModel };

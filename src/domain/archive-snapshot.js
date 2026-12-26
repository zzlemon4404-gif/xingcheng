'use strict';

const Inventory = require('./inventory');
const ScanFlow = require('./scan-flow');
const { liveInventoryReadModel } = require('./live-inventory');
const { CommandError } = require('../main/errors');

const VIEW_NAMES = ['workbench', 'inventory', 'scan', 'ledger', 'reconcile', 'records'];
const ARCHIVE_EVENT_GROUPS = [
  'countEvents', 'serviceEvents', 'businessEvents', 'reviewEvents', 'locationTransferEvents',
  'noteEvents', 'inventoryBalanceEvents', 'unknownScanEvents', 'operationEvents'
];
const PAGE_EVENT_FIELDS = ['events', ...ARCHIVE_EVENT_GROUPS];

function parseJson(value, fallback = null) {
  try { return value == null ? fallback : JSON.parse(value); } catch { return fallback; }
}
function actualQuantity(value) {
  if (value == null) return null;
  return Number.isSafeInteger(value) ? value : Number.isSafeInteger(value.physicalQtyUnits) ? value.physicalQtyUnits : null;
}

function operationEventsFor(round, events) {
  const combined = [
    ...(round.operationEvents || []),
    ...events.countEvents.map(event => ({ ...event, operationType: 'count' })),
    ...events.businessEvents.map(event => ({ ...event, operationType: 'business' })),
    ...events.serviceEvents.map(event => ({ ...event, operationType: 'service' })),
    ...(round.unknownScanEvents || []).map(event => ({ ...event, operationType: 'unknown-scan' })),
    ...events.reviewEvents.map(event => ({ ...event, operationType: 'review' })),
    ...events.locationTransferEvents.map(event => ({ ...event, operationType: 'location-transfer' })),
    ...events.noteEvents.map(event => ({ ...event, operationType: 'note' })),
    ...events.inventoryBalanceEvents.map(event => ({ ...event, operationType: 'inventory-balance' }))
  ];
  const byId = new Map();
  for (const event of combined) {
    const key = event.eventId || event.reviewId || event.noteId;
    if (key) byId.set(key, event);
  }
  const timeOf = event => event.occurredAt || event.physicalAt || event.recordedAt || event.createdAt || '';
  return [...byId.values()].sort((a, b) => String(timeOf(a)).localeCompare(String(timeOf(b))));
}

function normalizeArchiveSnapshot(snapshot, expectedRoundId) {
  if (!snapshot || snapshot.snapshotVersion !== 1 || typeof snapshot.roundId !== 'string' ||
    snapshot.archiveId !== snapshot.roundId || (expectedRoundId && snapshot.roundId !== expectedRoundId) ||
    typeof snapshot.finishedAt !== 'string' || typeof snapshot.ledgerSnapshotId !== 'string' ||
    !snapshot.pageSnapshots || !Array.isArray(snapshot.productSnapshots) ||
    !snapshot.events || typeof snapshot.events !== 'object') return null;

  const pageSnapshots = {};
  for (const view of VIEW_NAMES) {
    const page = snapshot.pageSnapshots[view];
    if (!page || typeof page !== 'object' || Array.isArray(page)) return null;
    pageSnapshots[view] = structuredClone(page);
  }
  const events = structuredClone(snapshot.events);
  for (const group of ARCHIVE_EVENT_GROUPS.slice(0, 7)) {
    if (!Array.isArray(events[group])) return null;
  }
  if (events.unknownScanEvents === undefined) {
    const legacyUnknownScanEvents = pageSnapshots.scan.unknownScanEvents;
    events.unknownScanEvents = Array.isArray(legacyUnknownScanEvents) ? legacyUnknownScanEvents : [];
  }
  if (!Array.isArray(events.unknownScanEvents)) return null;
  if (events.operationEvents === undefined) {
    const legacyOperationEvents = pageSnapshots.records.operationEvents;
    events.operationEvents = Array.isArray(legacyOperationEvents)
      ? legacyOperationEvents
      : operationEventsFor({ unknownScanEvents: events.unknownScanEvents }, events);
  }
  if (!Array.isArray(events.operationEvents)) return null;

  for (const page of Object.values(pageSnapshots)) {
    for (const field of PAGE_EVENT_FIELDS) delete page[field];
  }
  return { ...structuredClone(snapshot), pageSnapshots, events };
}

function filterArchivePage(pageSnapshot, filters = {}) {
  const result = structuredClone(pageSnapshot);
  result.products = (result.products || []).filter(product => {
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
  const visibleIds = new Set(result.products.map(product => product.productId));
  if (Array.isArray(result.coverageByLocation)) {
    result.coverageByLocation = result.coverageByLocation.filter(item => visibleIds.has(item.productId));
  }
  result.filtersApplied = { ...filters };
  return result;
}

function productSnapshotsFor(db, round) {
  const productIds = [...new Set(round.productIds || [])];
  if (!productIds.length) return [];
  const rows = db.prepare(`SELECT * FROM product WHERE product_id IN (${productIds.map(() => '?').join(',')}) ORDER BY product_id`)
    .all(...productIds);
  return rows.map(row => ({
    ...row,
    productId: row.product_id,
    skuCode: row.sku_code,
    productName: row.product_name,
    brand: row.brand,
    modelCode: row.model_code,
    color: row.color,
    size: row.size,
    specification: row.specification,
    categoryId: row.category_id,
    sourceCategory: row.source_category,
    productKind: row.product_kind,
    isService: Boolean(row.is_service),
    isActive: Boolean(row.is_active),
    retailPriceCents: row.retail_price_cents,
    costPriceCents: row.cost_price_cents,
    retailPriceDecimal: row.retail_price_decimal,
    costPriceDecimal: row.cost_price_decimal,
    currencyCode: row.currency_code,
    metadata: parseJson(row.metadata_json, {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }));
}

function archiveEventsFor(db, round, productSnapshots) {
  const roundId = round.roundId;
  const countEvents = db.prepare('SELECT * FROM count_event WHERE round_id=? ORDER BY recorded_at,event_id').all(roundId).map(row => ({
    ...row, eventId: row.event_id, roundId: row.round_id, scopeId: row.scope_id, productId: row.product_id,
    barcodeRaw: row.barcode_raw, eventType: row.event_type, quantityUnits: row.quantity_units,
    physicalQtyUnits: row.quantity_units, locationId: row.location_id, originalEventId: row.original_event_id,
    requestId: row.request_id, reviewStatus: row.review_status, pendingReason: row.pending_reason,
    occurredAt: row.occurred_at, recordedAt: row.recorded_at, details: parseJson(row.details_json, {})
  }));
  const serviceEvents = db.prepare('SELECT * FROM service_count_event WHERE round_id=? ORDER BY recorded_at,event_id').all(roundId).map(row => ({
    ...row, eventId: row.event_id, roundId: row.round_id, productId: row.product_id, barcodeRaw: row.barcode_raw,
    physicalQtyUnits: row.quantity_units, quantityUnits: row.quantity_units, requestId: row.request_id,
    reviewStatus: row.review_status, recordedAt: row.recorded_at, details: parseJson(row.details_json, {}), eventType: 'service-count'
  }));
  const businessEvents = db.prepare('SELECT * FROM business_event WHERE round_id=? ORDER BY recorded_at,event_id').all(roundId).map(row => ({
    ...row, eventId: row.event_id, roundId: row.round_id, scopeId: row.scope_id, productId: row.product_id,
    barcodeRaw: row.barcode_raw, movementType: row.event_type, eventType: row.event_type,
    physicalQtyUnits: row.quantity_units, quantityUnits: row.quantity_units, sourceType: row.source_type,
    sourceDocumentKey: row.source_document_key, relatedEventId: row.related_event_id,
    originalEventId: row.related_event_id, reversesEventId: row.reverses_event_id,
    physicalAt: row.physical_at, ledgerAt: row.ledger_at, recordedAt: row.recorded_at,
    isInCountProjection: Boolean(row.is_in_count_projection), locationId: row.location_id,
    resolutionState: parseJson(row.evidence_json, {}).resolutionState,
    resolvedAt: parseJson(row.evidence_json, {}).resolvedAt,
    linkedSaleEventId: parseJson(row.evidence_json, {}).linkedSaleEventId,
    pendingReason: row.pending_reason, evidence: parseJson(row.evidence_json, {}), requestId: row.request_id
  }));
  const reviewEvents = db.prepare('SELECT * FROM review_event WHERE round_id=? ORDER BY created_at,review_id').all(roundId).map(row => ({
    ...row, eventId: row.event_id || row.review_id, reviewId: row.review_id, productId: row.product_id,
    reviewStatus: row.review_status === 'invalidated' ? 'stale' : row.review_status === 'approved' ? 'reviewed' : row.review_status,
    decision: row.review_status === 'approved' ? 'approved' : row.review_status === 'rejected' ? 'rejected' : undefined,
    reviewBasisFingerprint: row.review_fingerprint || row.evidence_hash,
    reviewFingerprint: row.review_fingerprint || row.evidence_hash, evidenceRevision: row.evidence_revision,
    mark: row.mark, tags: parseJson(row.tags_json, []), reason: row.note, reviewNote: row.note,
    reviewer: row.reviewer, occurredAt: row.created_at, requestId: row.request_id
  }));
  const locationTransferEvents = db.prepare('SELECT * FROM location_transfer_event WHERE round_id=? ORDER BY created_at,event_id').all(roundId).map(row => ({
    ...row, eventId: row.event_id, requestId: row.request_id, productId: row.product_id,
    fromLocationId: row.from_location_id, toLocationId: row.to_location_id,
    physicalQtyUnits: row.physical_qty_units, roundId: row.round_id, scopeId: row.scope_id,
    createdAt: row.created_at, occurredAt: row.created_at, eventType: 'transfer-location', operationType: 'location-transfer'
  }));
  const inventoryBalanceEvents = db.prepare(`SELECT * FROM inventory_balance_event
    WHERE round_id=? AND event_type='round-finish-sync' ORDER BY created_at,balance_event_id`).all(roundId).map(row => ({
    ...row, eventId: row.balance_event_id, productId: row.product_id, roundId: row.round_id,
    previousQuantityUnits: row.previous_quantity_units, newQuantityUnits: row.new_quantity_units,
    eventType: row.event_type, requestId: row.request_id, createdAt: row.created_at, occurredAt: row.created_at,
    details: parseJson(row.details_json, {}), operationType: 'inventory-balance'
  }));
  const coverageIds = db.prepare('SELECT coverage_id FROM round_product_coverage WHERE round_id=? ORDER BY coverage_id')
    .all(roundId).map(row => row.coverage_id);

  const eventProductIds = [
    ...countEvents.map(event => event.product_id), ...serviceEvents.map(event => event.product_id),
    ...businessEvents.map(event => event.product_id), ...reviewEvents.map(event => event.product_id),
    ...locationTransferEvents.map(event => event.product_id), ...inventoryBalanceEvents.map(event => event.product_id)
  ].filter(Boolean);
  const productIds = [...new Set([...(round.productIds || []), ...eventProductIds])];
  const categoryIds = [...new Set([
    ...(round.categories || []).map(category => category.categoryId),
    ...productSnapshots.map(product => product.categoryId)
  ].filter(Boolean))];
  const businessEventIds = businessEvents.map(event => event.event_id);
  const noteClauses = ["(scope_type='round' AND scope_id=?)"];
  const noteParams = [roundId];
  const addNoteScope = (scopeType, ids) => {
    const uniqueIds = [...new Set(ids.filter(Boolean))];
    if (!uniqueIds.length) return;
    noteClauses.push(`(scope_type=? AND scope_id IN (${uniqueIds.map(() => '?').join(',')}))`);
    noteParams.push(scopeType, ...uniqueIds);
  };
  addNoteScope('product', productIds);
  addNoteScope('category', categoryIds);
  addNoteScope('coverage', coverageIds);
  addNoteScope('business-event', businessEventIds);
  const noteEvents = db.prepare(`SELECT * FROM note_event WHERE ${noteClauses.join(' OR ')} ORDER BY created_at,note_id`)
    .all(...noteParams).map(row => ({
      ...row, eventId: row.note_id, noteId: row.note_id, scopeType: row.scope_type, scopeId: row.scope_id,
      noteText: row.note_text, isDeleted: Boolean(row.is_deleted), requestId: row.request_id,
      createdAt: row.created_at, occurredAt: row.created_at, supersedesNoteId: row.supersedes_note_id,
      eventType: 'note', operationType: 'note'
    }));

  const events = {
    countEvents,
    serviceEvents,
    businessEvents,
    reviewEvents,
    locationTransferEvents,
    noteEvents,
    inventoryBalanceEvents,
    unknownScanEvents: structuredClone(round.unknownScanEvents || [])
  };
  events.operationEvents = operationEventsFor(round, events);
  return events;
}

function roundAtFinish(db, round, productSnapshots) {
  const snapshot = structuredClone(round);
  const profiles = new Map(productSnapshots.map(product => [product.productId, product]));
  for (const productId of snapshot.productIds || []) {
    const profile = profiles.get(productId);
    const product = snapshot.products[productId];
    if (!profile || !product) continue;
    Object.assign(product, {
      productName: profile.productName,
      skuCode: profile.skuCode,
      categoryId: profile.categoryId,
      productKind: profile.productKind,
      brand: profile.brand,
      modelCode: profile.modelCode,
      color: profile.color,
      size: profile.size,
      specification: profile.specification,
      categoryPath: profile.metadata?.categoryPath ?? profile.sourceCategory ?? product.categoryPath,
      productAttributes: structuredClone(profile)
    });
  }

  const categories = db.prepare('SELECT category_id,name,sort_order FROM category ORDER BY sort_order,name,category_id').all();
  const categoryById = new Map(categories.map(item => [item.category_id, item]));
  const categoryIds = new Set([
    ...(snapshot.categories || []).map(item => item.categoryId),
    ...productSnapshots.map(item => item.categoryId)
  ].filter(Boolean));
  snapshot.categories = [...categoryIds].map(categoryId => {
    const current = categoryById.get(categoryId);
    const prior = (round.categories || []).find(item => item.categoryId === categoryId);
    return {
      ...(prior || {}), categoryId,
      name: current?.name ?? prior?.name ?? prior?.categoryName ?? categoryId,
      sortOrder: current?.sort_order ?? prior?.sortOrder ?? 0
    };
  });

  const locations = db.prepare('SELECT location_id,name,location_type,scene_ref,is_active FROM location ORDER BY location_id').all();
  const locationById = new Map(locations.map(item => [item.location_id, item]));
  snapshot.locations = (round.locations || []).map(prior => {
    const current = locationById.get(prior.locationId);
    return current ? {
      ...prior, name: current.name, sceneRef: current.scene_ref ?? null,
      isActive: Boolean(current.is_active)
    } : structuredClone(prior);
  });
  return snapshot;
}

function pageSnapshotsFor(db, snapshotRound, productSnapshots) {
  const profileById = new Map(productSnapshots.map(product => [product.productId, product]));
  const frozenRows = structuredClone(snapshotRound.archive?.rows || []);
  const pageSnapshots = {};
  for (const view of VIEW_NAMES) {
    const page = view === 'inventory'
      ? liveInventoryReadModel({ db, round: snapshotRound, Inventory, filters: {} })
      : Inventory.makeReadModel(snapshotRound, view, { filters: {} });
    if (!page || page.ok === false) {
      throw new CommandError('STORAGE', `无法冻结 ${view} 页归档快照。`, { retryable: false });
    }
    page.locations = snapshotRound.locations.map(location => ({
      locationId: location.locationId, name: location.name ?? '',
      locationType: location.locationType ?? 'shelf', sceneRef: location.sceneRef ?? null
    }));
    page.categories = snapshotRound.categories.map(category => ({
      categoryId: category.categoryId, name: category.name ?? category.categoryName ?? '',
      sortOrder: category.sortOrder ?? 0
    }));
    page.products = page.products.map(product => ({
      ...product,
      categoryPath: snapshotRound.products[product.productId]?.categoryPath ?? null,
      productAttributes: structuredClone(profileById.get(product.productId) || {}),
      reviewFingerprint: Inventory.basisFingerprint(snapshotRound, product.productId),
      previousActualPhysicalUnits: actualQuantity(snapshotRound.previousActualInventory?.[product.productId]),
      postFinishActualPhysicalUnits: actualQuantity(snapshotRound.postFinishActualInventory?.[product.productId])
    }));
    page.rows = structuredClone(frozenRows);
    if (view === 'ledger') page.ledgerItems = structuredClone(snapshotRound.ledgerItems);
    if (view === 'scan') {
      ScanFlow.decorateScanModel(page, db, snapshotRound, {});
    }
    if (view === 'inventory' || view === 'records') {
      page.previousActualInventory = structuredClone(snapshotRound.previousActualInventory || {});
      page.postFinishActualInventory = structuredClone(snapshotRound.postFinishActualInventory || {});
    }
    if (view === 'records') {
      page.frozenRows = structuredClone(frozenRows);
    }
    pageSnapshots[view] = structuredClone(page);
  }
  return pageSnapshots;
}

function buildRoundArchiveSnapshot(db, round) {
  const productSnapshots = productSnapshotsFor(db, round);
  const events = archiveEventsFor(db, round, productSnapshots);
  const frozenRound = roundAtFinish(db, round, productSnapshots);
  const pageSnapshots = pageSnapshotsFor(db, frozenRound, productSnapshots);
  const finishedAt = round.completedAt || round.archive?.frozenAt;
  if (!finishedAt) throw new CommandError('STORAGE', '结轮时间缺失，无法冻结历史归档。', { retryable: false });
  return {
    snapshotVersion: 1,
    archiveId: round.roundId,
    roundId: round.roundId,
    finishedAt,
    ledgerSnapshotId: round.snapshotId,
    pageSnapshots,
    productSnapshots,
    events
  };
}

module.exports = { buildRoundArchiveSnapshot, normalizeArchiveSnapshot, filterArchivePage };

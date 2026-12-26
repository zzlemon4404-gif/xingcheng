'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const Inventory = require('./inventory');
const Jd = require('../main/ledger-jd');
const { previewLedgerFile, previewLedgerRows, commitLedgerPreview } = require('../import-export/ledger');
const { buildReport, createExcelBuffer, reportToCsv } = require('../import-export/report');
const Decimal = require('./decimal');
const { centsToString } = Decimal;
const { getRevision } = require('../main/database');
const { CommandError } = require('../main/errors');
const { createArchiveService } = require('../main/archive-service');
const { createTestResetService } = require('../main/test-reset-service');
const { UNASSIGNED_LOCATION_ID, createLocationService } = require('../main/location-service');
const { liveInventoryReadModel, listInventoryMovements, listVisibleInventoryBatches } = require('./live-inventory');
const { buildRoundArchiveSnapshot, normalizeArchiveSnapshot, filterArchivePage } = require('./archive-snapshot');
const ScanFlow = require('./scan-flow');
const CategoryService = require('./category-service');
const Reconcile = require('./reconcile');
const Records = require('./records');

const EMPTY_SUMMARY = Object.freeze({
  totalSkus: 0, physicalSkus: 0, serviceSkus: 0, unknownBarcodeEvents: 0,
  completeSkuCount: 0, partialSkuCount: 0, unseenSkuCount: 0, pendingSkuCount: 0,
  ledgerQtyMilli: 0, completeCountPhysicalUnits: 0, partialCountPhysicalUnits: 0,
  unassignedPhysicalUnits: 0, differenceQtyMilli: 0, retailDifferenceCents: 0,
  costDifferenceCents: 0, amountState: 'known'
});
const ROUND_COMMANDS = new Set([
  'pauseRound', 'resumeRound', 'voidRound', 'scan', 'adjustCount', 'transferLocation', 'recordMovement',
  'recordServiceCount', 'createHold', 'resolveHold', 'reviewItem', 'resolveUnmatched', 'finishRound'
]);
const PREVIEW_LIMIT = 50;

function json(value) { return JSON.stringify(value); }
function parseJson(value, fallback = null) {
  try { return value == null ? fallback : JSON.parse(value); } catch { return fallback; }
}
function isoNow(context) { return context.now(); }
// PRD §3：一级分类关键词自动匹配未确认的 JD 二级分类；人工确认优先，多匹配记为冲突待处理。
function applyCategoryKeywordRules(db, now) {
  const rules = db.prepare(`SELECT category_id AS categoryId, keywords FROM category
    WHERE is_active=1 AND parent_id IS NULL AND confirmed=1 AND TRIM(keywords)!=''`).all()
    .map(item => ({ categoryId: item.categoryId, words: String(item.keywords).split(/[,，、;；|]/).map(word => word.trim()).filter(Boolean) }))
    .filter(item => item.words.length);
  const candidates = db.prepare(`SELECT category_id AS categoryId, name, parent_id AS parentId FROM category
    WHERE is_active=1 AND parent_id IS NOT NULL AND confirmed=0`).all();
  const update = db.prepare('UPDATE category SET parent_id=?,auto_matched_to=?,updated_at=? WHERE category_id=?');
  let matched = 0, conflicts = 0;
  for (const item of candidates) {
    const hits = rules.filter(rule => rule.words.some(word => item.name.includes(word) || word.includes(item.name)));
    const ids = Array.from(new Set(hits.map(rule => rule.categoryId)));
    if (ids.length === 1) {
      update.run(ids[0], ids[0], now, item.categoryId);
      if (item.parentId !== ids[0]) matched += 1;
    } else if (ids.length > 1) {
      update.run(item.parentId, `CONFLICT:${ids.join(',')}`, now, item.categoryId);
      conflicts += 1;
    } else update.run(item.parentId, null, now, item.categoryId);
  }
  return { matched, conflicts };
}
function emptyReadModel(db, view, filters = {}) {
  const activeCats = CategoryService.listActiveCategories(db).map(({ categoryId, name, parentId, sortOrder, path }) => ({ categoryId, name, parentId, sortOrder, path }));
  const base = {
    view, round: null, summary: { ...EMPTY_SUMMARY }, products: [],
    categories: activeCats.map(item => ({ ...item })), categoryTree: activeCats.map(item => ({ ...item })),
    locations: db.prepare("SELECT location_id AS locationId, name, location_type AS locationType, scene_ref AS sceneRef FROM location WHERE is_active = 1 AND location_type != 'unassigned' ORDER BY name").all(),
    availableScopes: [], coverageByLocation: [], availableActions: ['commitLedger'], filtersApplied: { ...filters },
    ...(view === 'records' ? { availableArchives: Records.legacyArchiveEntries(db) } : {})
  };
  return view === 'reconcile' ? Reconcile.decorateEmptyReconcile(base) : base;
}
function roundRow(db, roundId) {
  if (roundId) return db.prepare('SELECT * FROM inventory_round WHERE round_id = ?').get(roundId) || null;
  return db.prepare("SELECT * FROM inventory_round WHERE status IN ('open', 'paused') ORDER BY started_at DESC LIMIT 1").get() || null;
}
function latestVisibleArchive(db) {
  return db.prepare('SELECT archive_id AS round_id FROM visible_round_archive ORDER BY frozen_at DESC, archive_id DESC LIMIT 1').get() || null;
}
function balancesForRound(db, round) {
  const balances = {};
  for (const row of db.prepare(`SELECT balance.product_id, balance.quantity_units, balance.state, balance.source_round_id,
      balance.source_snapshot_id, balance.confirmed_at, balance.updated_at, balance.pending_reason
    FROM inventory_balance AS balance JOIN product ON product.product_id = balance.product_id
    WHERE product.product_id IN (${round.productIds.map(() => '?').join(',') || "''"})`).all(...round.productIds)) {
    balances[row.product_id] = {
      physicalQtyUnits: row.quantity_units, state: row.state, sourceRoundId: row.source_round_id,
      sourceSnapshotId: row.source_snapshot_id, confirmedAt: row.confirmed_at,
      updatedAt: row.updated_at, pendingReason: row.pending_reason
    };
  }
  return balances;
}
function eventTime(event) { return event.occurredAt || event.recordedAt || event.createdAt || ''; }
function mergeReviewEvents(existing = [], incoming = []) {
  const events = new Map();
  for (const event of [...existing, ...incoming]) {
    const key = event.eventId || event.reviewId;
    if (key && !events.has(key)) events.set(key, event);
  }
  return [...events.values()].sort((a, b) => String(eventTime(a)).localeCompare(String(eventTime(b))));
}
function databaseReviewEvents(db, roundId) {
  return db.prepare(`SELECT review_id, product_id, event_id, review_status, evidence_revision, evidence_hash,
      review_fingerprint, mark, tags_json, note, reviewer, created_at, request_id
    FROM review_event WHERE round_id = ? ORDER BY created_at, review_id`).all(roundId).map(row => ({
    eventId: row.event_id || row.review_id, reviewId: row.review_id, productId: row.product_id,
    reviewStatus: row.review_status === 'invalidated' ? 'stale' : row.review_status === 'approved' ? 'reviewed' : row.review_status,
    decision: row.review_status === 'approved' ? 'approved' : row.review_status === 'rejected' ? 'rejected' : undefined,
    reviewBasisFingerprint: row.review_fingerprint || row.evidence_hash,
    reviewFingerprint: row.review_fingerprint || row.evidence_hash, evidenceRevision: row.evidence_revision,
    mark: row.mark, tags: parseJson(row.tags_json, []), reason: row.note, reviewNote: row.note,
    reviewer: row.reviewer, occurredAt: row.created_at, requestId: row.request_id
  }));
}
function databaseRoundEventCollections(db, round) {
  const roundId = round.roundId;
  const countEvents = db.prepare('SELECT * FROM count_event WHERE round_id = ? ORDER BY recorded_at, event_id').all(roundId).map(row => ({
    ...row, eventId: row.event_id, roundId: row.round_id, scopeId: row.scope_id, productId: row.product_id,
    barcodeRaw: row.barcode_raw, eventType: row.event_type, quantityUnits: row.quantity_units,
    physicalQtyUnits: row.quantity_units, locationId: row.location_id, originalEventId: row.original_event_id,
    requestId: row.request_id, reviewStatus: row.review_status, pendingReason: row.pending_reason,
    occurredAt: row.occurred_at, recordedAt: row.recorded_at, details: parseJson(row.details_json, {})
  }));
  const serviceEvents = db.prepare('SELECT * FROM service_count_event WHERE round_id = ? ORDER BY recorded_at, event_id').all(roundId).map(row => ({
    ...row, eventId: row.event_id, roundId: row.round_id, productId: row.product_id, barcodeRaw: row.barcode_raw,
    physicalQtyUnits: row.quantity_units, quantityUnits: row.quantity_units, requestId: row.request_id,
    reviewStatus: row.review_status, recordedAt: row.recorded_at, details: parseJson(row.details_json, {}), eventType: 'service-count'
  }));
  const businessEvents = db.prepare('SELECT * FROM business_event WHERE round_id = ? ORDER BY recorded_at, event_id').all(roundId).map(row => ({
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
  const reviewEvents = databaseReviewEvents(db, roundId);
  const locationTransferEvents = db.prepare('SELECT * FROM location_transfer_event WHERE round_id = ? ORDER BY created_at, event_id').all(roundId).map(row => ({
    ...row, eventId: row.event_id, requestId: row.request_id, productId: row.product_id,
    fromLocationId: row.from_location_id, toLocationId: row.to_location_id,
    physicalQtyUnits: row.physical_qty_units, roundId: row.round_id, scopeId: row.scope_id,
    createdAt: row.created_at, occurredAt: row.created_at, eventType: 'transfer-location', operationType: 'location-transfer'
  }));
  const inventoryBalanceEvents = db.prepare(`SELECT * FROM inventory_balance_event
    WHERE round_id = ? AND event_type = 'round-finish-sync' ORDER BY created_at, balance_event_id`).all(roundId).map(row => ({
    ...row, eventId: row.balance_event_id, productId: row.product_id, roundId: row.round_id,
    previousQuantityUnits: row.previous_quantity_units, newQuantityUnits: row.new_quantity_units,
    eventType: row.event_type, requestId: row.request_id, createdAt: row.created_at, occurredAt: row.created_at,
    details: parseJson(row.details_json, {}), operationType: 'inventory-balance'
  }));
  const coverageIds = db.prepare('SELECT coverage_id FROM round_product_coverage WHERE round_id = ?').all(roundId).map(row => row.coverage_id);
  const scopes = [
    ['round', [roundId]], ['product', round.productIds || []],
    ['category', (round.categories || []).map(item => item.categoryId)],
    ['coverage', coverageIds], ['business-event', businessEvents.map(event => event.eventId)]
  ].filter(([, ids]) => ids.length);
  const noteWhere = scopes.map(([type, ids]) => `(scope_type = ? AND scope_id IN (${ids.map(() => '?').join(',')}))`).join(' OR ');
  const noteArgs = scopes.flatMap(([type, ids]) => [type, ...ids]);
  const noteEvents = noteWhere ? db.prepare(`SELECT * FROM note_event WHERE (${noteWhere})
    AND created_at >= ? AND created_at <= ? ORDER BY created_at, note_id`).all(...noteArgs, round.startedAt, round.completedAt).map(row => ({
    ...row, eventId: row.note_id, noteId: row.note_id, scopeType: row.scope_type, scopeId: row.scope_id,
    noteText: row.note_text, isDeleted: Boolean(row.is_deleted), requestId: row.request_id,
    createdAt: row.created_at, occurredAt: row.created_at, supersedesNoteId: row.supersedes_note_id,
    eventType: 'note', operationType: 'note'
  })) : [];
  return { countEvents, serviceEvents, businessEvents, reviewEvents, locationTransferEvents, noteEvents, inventoryBalanceEvents };
}
function roundOperationEvents(round, collections) {
  const roundEvents = [
    ...collections.countEvents.map(event => ({ ...event, operationType: event.eventType === 'transfer-location' ? 'location-transfer' : 'count' })),
    ...collections.businessEvents.map(event => ({ ...event, operationType: 'business' })),
    ...collections.serviceEvents.map(event => ({ ...event, operationType: 'service' })),
    ...(round.unknownScanEvents || []).map(event => ({ ...event, operationType: 'unknown-scan' }))
  ];
  const combined = [
    ...collections.locationTransferEvents, ...collections.inventoryBalanceEvents,
    ...collections.noteEvents, ...round.operationEvents || [], ...roundEvents
  ];
  const unique = new Map();
  for (const event of combined) {
    const key = event.operationType === 'location-transfer' && event.requestId
      ? `transfer-request:${event.requestId}` : `event:${event.eventId || `${event.operationType}:${eventTime(event)}`}`;
    if (!unique.has(key)) unique.set(key, event);
  }
  return [...unique.values()].sort((a, b) => String(eventTime(a)).localeCompare(String(eventTime(b))));
}
function overlayDatabaseEvidence(db, round) {
  const rows = db.prepare('SELECT product_id, location_id, coverage_state, counted_quantity_units, verified_complete, scope_id FROM round_product_coverage WHERE round_id = ?').all(round.roundId);
  for (const row of rows) {
    const locationId = row.location_id;
    const key = `${row.product_id}\u0000${locationId === null ? '\u0000unassigned' : locationId}`;
    const cell = round.coverageCells[key];
    if (!cell) continue;
    cell.coverageState = row.coverage_state;
    cell.verifiedComplete = Boolean(row.verified_complete);
    if (row.coverage_state === 'needs_review') cell.verifiedComplete = false;
  }
  const latestReviews = new Map();
  for (const review of db.prepare(`SELECT product_id, review_status, review_fingerprint, note, created_at
    FROM review_event WHERE round_id = ? ORDER BY created_at, rowid`).all(round.roundId)) {
    latestReviews.set(review.product_id, review);
  }
  const collections = databaseRoundEventCollections(db, round);
  round.reviewEvents = mergeReviewEvents(round.reviewEvents || [], collections.reviewEvents);
  for (const review of latestReviews.values()) {
    if (review.review_status === 'invalidated') {
      const current = round.reviews[review.product_id];
      if (current) current.reviewStatus = 'stale';
    }
  }
  round.operationEvents = roundOperationEvents(round, collections);
  round.locationTransferEvents = collections.locationTransferEvents;
  round.inventoryBalanceEvents = collections.inventoryBalanceEvents;
  round.noteEvents = collections.noteEvents;
  if (round.state === 'completed' && round.archive) {
    round.archive.reviewEvents = structuredClone(round.reviewEvents);
    round.archive.operationEvents = structuredClone(round.operationEvents);
  }
}
function loadRound(db, roundId) {
  const row = roundRow(db, roundId);
  if (!row) return null;
  const stored = db.prepare('SELECT state_json FROM inventory_round_state WHERE round_id = ?').get(row.round_id);
  const snapshot = row.status === 'completed'
    ? db.prepare('SELECT round_payload_json FROM round_snapshot WHERE round_id = ?').get(row.round_id)
    : null;
  if (row.status === 'completed' && !snapshot?.round_payload_json) {
    throw new CommandError('STORAGE', '归档快照不存在，无法读取历史详情。', { retryable: false });
  }
  const round = parseJson(row.status === 'completed' ? snapshot.round_payload_json : stored?.state_json);
  if (!round) throw new CommandError('STORAGE', '盘点轮次数据无法读取。', { retryable: true });
  if (row.status === 'completed') {
    const archiveSnapshot = normalizeArchiveSnapshot(round.archiveSnapshot, row.round_id);
    if (round.state !== 'completed' || !archiveSnapshot) {
      throw new CommandError('STORAGE', '归档缺少完整的冻结快照，无法读取历史详情。', { retryable: false });
    }
    round.archiveSnapshot = archiveSnapshot;
    round.revision = round.archive?.revision ?? snapshot?.frozen_revision ?? round.revision;
  } else {
    round.revision = getRevision(db);
    overlayDatabaseEvidence(db, round);
  }
  return round;
}
function activeRoundOrFail(db, roundId) {
  const round = loadRound(db, roundId);
  if (!round) throw new CommandError('NOT_FOUND', '当前没有可用的盘点轮次。', { field: 'roundId', retryable: false });
  return round;
}
function ensureProduct(db, product, ledger, context) {
  const existing = db.prepare('SELECT product_id FROM product WHERE product_id = ?').get(product.productId);
  const meta = {
    barcodeAliases: product.barcodeAliases || [], categoryPath: ledger?.categoryPath ?? product.categoryPath ?? null,
    locationIds: product.locationIds || [], locationKnowledge: product.locationKnowledge || 'unknown',
    identityStatus: product.identityStatus || 'unverified'
  };
  if (!existing) {
    const now = isoNow(context);
    const kind = ['physical', 'service', 'unknown'].includes(product.productKind) ? product.productKind : 'unknown';
    db.prepare(`INSERT INTO product(
      product_id, sku_code, product_name, category_id, source_category, product_kind, is_service,
      retail_price_cents, cost_price_cents, retail_price_decimal, cost_price_decimal, currency_code,
      metadata_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(product.productId, product.skuCode ?? null, product.productName || '待核实商品', product.categoryId ?? null,
        ledger?.categoryPath ?? product.categoryPath ?? null, kind, kind === 'service' ? 1 : 0,
        null, null, ledger?.retailPriceDecimal ?? null, ledger?.costPriceDecimal ?? null,
        ledger?.currencyCode || 'CNY', json(meta), now, now);
  }
  const barcodes = [...new Set([product.barcode, ...(product.barcodeAliases || [])].filter(value => typeof value === 'string' && value.length))];
  for (const barcode of barcodes) {
    db.prepare(`INSERT INTO barcode_alias(barcode, barcode_raw, namespace, product_id, status, source_type, created_at, confirmed_at)
      VALUES (?, ?, 'store', ?, ?, 'manual', ?, ?)
      ON CONFLICT(barcode) DO UPDATE SET product_id = excluded.product_id, status = excluded.status, confirmed_at = excluded.confirmed_at`)
      .run(barcode, barcode, product.productId, product.identityStatus === 'verified' ? 'active' : 'pending', isoNow(context),
        product.identityStatus === 'verified' ? isoNow(context) : null);
  }
}
function syncScopes(db, round, context) {
  for (const scope of round.scopes) {
    if (scope.locationId != null && !db.prepare('SELECT 1 FROM location WHERE location_id = ?').get(scope.locationId)) {
      throw new CommandError('NOT_FOUND', '盘点任务段引用的货位不存在。', { field: 'locationId', retryable: false });
    }
    if (scope.categoryId != null && !db.prepare('SELECT 1 FROM category WHERE category_id = ?').get(scope.categoryId)) {
      throw new CommandError('NOT_FOUND', '盘点任务段引用的分类不存在。', { field: 'categoryId', retryable: false });
    }
    db.prepare(`INSERT INTO round_scope(scope_id, round_id, scope_type, scope_ref, label, status, location_id, category_id, evidence_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, '{}', ?)
      ON CONFLICT(scope_id) DO UPDATE SET label=excluded.label, status=excluded.status, location_id=excluded.location_id, category_id=excluded.category_id`)
      .run(scope.scopeId, round.roundId, scope.scopeType, scope.locationId ?? scope.categoryId ?? null,
        scope.label, scope.status, scope.locationId ?? null, scope.categoryId ?? null, round.startedAt || isoNow(context));
  }
}
function syncCoverage(db, round, context) {
  const upsert = db.prepare(`INSERT INTO round_product_coverage(
      coverage_id, round_id, scope_id, product_id, location_id, coverage_state, counted_quantity_units,
      is_unassigned, verified_complete, evidence_json, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(coverage_id) DO UPDATE SET scope_id=excluded.scope_id, coverage_state=excluded.coverage_state,
      counted_quantity_units=excluded.counted_quantity_units, is_unassigned=excluded.is_unassigned,
      verified_complete=excluded.verified_complete, evidence_json=excluded.evidence_json, updated_at=excluded.updated_at`);
  for (const productId of round.productIds) {
    const product = round.products[productId];
    if (!product || product.productKind !== 'physical') continue;
    for (const item of Inventory.coverageByLocation(round, product)) {
      const locationKey = item.locationId ?? '';
      const coverageId = `${round.roundId}:${productId}:${locationKey}`;
      const scopeId = item.scopeId;
      if (!scopeId) {
        db.prepare('DELETE FROM round_product_coverage WHERE coverage_id = ?').run(coverageId);
        continue;
      }
      if (item.locationId != null && !db.prepare('SELECT 1 FROM location WHERE location_id = ?').get(item.locationId)) continue;
      upsert.run(coverageId, round.roundId, scopeId, productId, item.locationId, item.coverage,
        item.physicalQtyUnits ?? 0, item.isUnassigned ? 1 : 0, item.verifiedComplete ? 1 : 0,
        json({ lastEventId: item.lastEventId ?? null, completedAt: item.completedAt ?? null }), isoNow(context));
    }
  }
}
function persistRoundState(db, round, context, { writeRound = true } = {}) {
  db.prepare(`INSERT INTO inventory_round_state(round_id, state_json, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(round_id) DO UPDATE SET state_json=excluded.state_json, updated_at=excluded.updated_at`)
    .run(round.roundId, json(round), isoNow(context));
  if (writeRound) {
    db.prepare(`UPDATE inventory_round SET status=?, paused_at=?, finished_at=?, voided_at=?, void_reason=?,
        finished_revision=?, finish_request_id=? WHERE round_id=?`)
      .run(round.state, round.pausedAt ?? null, round.completedAt ?? null, round.voidedAt ?? null,
        round.voidReason ?? null, round.state === 'completed' ? round.revision : null,
        round.finishRequestId ?? null, round.roundId);
  }
  syncScopes(db, round, context);
  syncCoverage(db, round, context);
}
function eventSet(events) { return new Set((events || []).map(event => event.eventId)); }
function persistCountEvent(db, round, event, context) {
  const scopeId = event.scopeId || round.scopes[0]?.scopeId;
  if (!scopeId) return;
  const eventType = ['scan', 'append', 'set-total', 'confirm-zero', 'reverse', 'restore', 'location-delete', 'location-restore'].includes(event.eventType)
    ? event.eventType : 'append';
  db.prepare(`INSERT OR IGNORE INTO count_event(
    event_id, round_id, scope_id, product_id, barcode_raw, event_type, quantity_units, location_id,
    original_event_id, request_id, review_status, pending_reason, occurred_at, recorded_at, details_json
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(event.eventId, round.roundId, scopeId, event.productId ?? null, event.barcodeRaw || '', eventType,
      event.physicalQtyUnits ?? 0, event.locationId ?? null, event.originalEventId ?? null,
      event.requestId || context.requestId, event.reviewStatus === 'reviewed' ? 'confirmed' : event.reviewStatus || 'confirmed',
      event.pendingReason ?? null, event.occurredAt || isoNow(context), event.recordedAt || isoNow(context), json(event));
}
function persistBusinessEvent(db, round, event, context) {
  const type = ['sale', 'hold', 'return', 'receipt', 'transfer-in', 'transfer-out', 'loss', 'other', 'reverse'].includes(event.movementType)
    ? event.movementType : event.eventType;
  const status = ['pending', 'confirmed', 'void', 'superseded'].includes(event.status) ? event.status : 'pending';
  db.prepare(`INSERT OR IGNORE INTO business_event(
    event_id, round_id, scope_id, product_id, barcode_raw, event_type, status, quantity_units, source_type,
    source_document_key, related_event_id, reverses_event_id, physical_at, ledger_at, recorded_at,
    is_in_count_projection, location_id, pending_reason, evidence_json, request_id
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'manual', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(event.eventId, round.roundId, event.scopeId ?? null, event.productId ?? null, event.barcodeRaw ?? null, type,
      status, Math.floor((event.quantityMilli ?? 0) / 1000), event.sourceDocumentKey ?? null,
      event.movementType === 'reverse' ? null : event.originalEventId ?? null,
      event.movementType === 'reverse' ? event.originalEventId ?? null : null,
      event.physicalAt ?? event.occurredAt ?? null, event.ledgerAt ?? null, event.recordedAt || isoNow(context),
      event.isInCountProjection ? 1 : 0, event.locationId ?? null, event.pendingReason ?? null,
      json(event), event.requestId || context.requestId);
}
function persistReviewEvent(db, round, event, context) {
  if (!event.productId) return;
  const status = event.reviewStatus === 'stale' ? 'invalidated' :
    event.reviewStatus === 'reviewed' ? (event.decision === 'rejected' ? 'rejected' : 'approved') : 'pending';
  const fingerprint = event.reviewBasisFingerprint || event.reviewFingerprint || '';
  db.prepare(`INSERT OR IGNORE INTO review_event(
    review_id, round_id, product_id, event_id, review_status, evidence_revision, evidence_hash,
    review_fingerprint, mark, tags_json, note, reviewer, created_at, request_id
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'local-user', ?, ?)`)
    .run(event.eventId || context.createId(), round.roundId, event.productId, event.eventId ?? null, status,
      getRevision(db), fingerprint || 'unavailable', fingerprint, event.mark ?? null, json(event.tags || []),
      event.reason ?? event.reviewNote ?? null, event.occurredAt || isoNow(context), event.requestId || context.requestId);
}
function persistNewEvents(db, before, after, context) {
  const oldCounts = eventSet(before.countEvents);
  for (const event of after.countEvents || []) if (!oldCounts.has(event.eventId)) persistCountEvent(db, after, event, context);
  const oldUnknown = eventSet(before.unknownScanEvents);
  for (const event of after.unknownScanEvents || []) if (!oldUnknown.has(event.eventId)) {
    persistCountEvent(db, after, { ...event, eventType: 'scan', reviewStatus: event.reviewStatus === 'unreviewed' ? 'pending' : event.reviewStatus }, context);
  }
  const oldBusiness = eventSet(before.businessEvents);
  for (const event of after.businessEvents || []) {
    if (!oldBusiness.has(event.eventId)) persistBusinessEvent(db, after, event, context);
    else if (event.movementType === 'hold') {
      const old = before.businessEvents.find(item => item.eventId === event.eventId);
      if (old.resolutionState !== event.resolutionState) {
        db.prepare('UPDATE business_event SET evidence_json=? WHERE event_id=?').run(json(event), event.eventId);
      }
    }
  }
  const oldService = eventSet(before.serviceEvents);
  for (const event of after.serviceEvents || []) if (!oldService.has(event.eventId)) {
    db.prepare(`INSERT OR IGNORE INTO service_count_event(event_id, round_id, product_id, barcode_raw, quantity_units, request_id, review_status, recorded_at, details_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(event.eventId, after.roundId, event.productId ?? null, event.barcodeRaw || '', event.physicalQtyUnits ?? 0,
        event.requestId || context.requestId, event.reviewStatus || 'confirmed', event.recordedAt || isoNow(context), json(event));
  }
  const oldReviews = eventSet(before.reviewEvents);
  for (const event of after.reviewEvents || []) if (!oldReviews.has(event.eventId)) persistReviewEvent(db, after, event, context);
  const oldResolved = new Map((before.unknownScanEvents || []).map(event => [event.eventId, event.resolvedProductId || null]));
  for (const event of after.unknownScanEvents || []) {
    const prior = oldResolved.get(event.eventId);
    if (!prior && event.resolvedProductId) {
      const product = after.products[event.resolvedProductId];
      if (product) ensureProduct(db, product, after.ledgerItems[event.resolvedProductId], context);
      db.prepare(`INSERT OR IGNORE INTO unmatched_resolution_event(resolution_id, count_event_id, product_id, request_id, identity_fingerprint, created_at)
        VALUES (?, ?, ?, ?, ?, ?)`)
        .run(context.createId(), event.eventId, event.resolvedProductId, context.requestId,
          Inventory.basisFingerprint(after, event.resolvedProductId), isoNow(context));
    }
  }
}
function insertSnapshot(db, round, finishData, context) {
  const collections = databaseRoundEventCollections(db, round);
  round.countEvents = collections.countEvents;
  round.serviceEvents = collections.serviceEvents;
  round.businessEvents = collections.businessEvents;
  round.reviewEvents = collections.reviewEvents;
  round.locationTransferEvents = collections.locationTransferEvents;
  round.inventoryBalanceEvents = collections.inventoryBalanceEvents;
  round.noteEvents = collections.noteEvents;
  round.operationEvents = roundOperationEvents(round, collections);
  const archiveSnapshot = buildRoundArchiveSnapshot(db, round);
  round.archiveSnapshot = structuredClone(archiveSnapshot);
  finishData.archiveSnapshot = structuredClone(archiveSnapshot);
  db.prepare('UPDATE inventory_round_state SET state_json = ? WHERE round_id = ?').run(json(round), round.roundId);
  const read = archiveSnapshot.pageSnapshots.records;
  const archive = round.archive || {};
  db.prepare(`INSERT INTO round_snapshot(round_id, frozen_revision, frozen_at, round_payload_json, summary_json)
    VALUES (?, ?, ?, ?, ?)`)
    .run(round.roundId, round.revision, archive.frozenAt || round.completedAt || isoNow(context), json(round), json(read.summary));
  const syncActions = new Map((finishData.sync || []).map(item => [item.productId, item.action]));
  const productSnapshotById = new Map(archiveSnapshot.productSnapshots.map(item => [item.productId, item]));
  const postingByProductId = new Map(archiveSnapshot.events.inventoryBalanceEvents.map(item => [item.product_id, item.balance_event_id]));
  const insertItem = db.prepare(`INSERT INTO round_snapshot_item(
    round_id, product_id, ledger_quantity_milli, expected_quantity_milli, counted_quantity_units,
    coverage_state, difference_quantity_milli, review_state, stock_sync_state, retail_price_cents,
    cost_price_cents, currency_code, product_fields_json
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  for (const row of read.products) {
    const ledger = round.ledgerItems[row.productId] || {};
    const product = round.products[row.productId] || {};
    const productAttributes = productSnapshotById.get(row.productId) || null;
    const action = syncActions.get(row.productId);
    const stockState = product.productKind === 'service' ? 'service-excluded' :
      action === 'update' ? 'synced' : product.identityStatus !== 'verified' ? 'unknown-code-pending' :
      action === 'preserve-previous' ? 'preserved-pending' : 'not-in-scope';
    insertItem.run(round.roundId, row.productId, row.ledgerQtyMilli ?? 0, row.expectedQtyMilli,
      row.countedPhysicalUnits, row.productKind === 'service' ? 'service' : row.coverageState,
      row.differenceQtyMilli, row.reviewState, stockState, row.retailPriceCents, row.costPriceCents,
      ledger.currencyCode || 'CNY', json({ ...product, productAttributes, locationBreakdown: row.locationBreakdown,
        pendingReasons: row.pendingReasons, balancePostingEventId: postingByProductId.get(row.productId) || null }));
  }
}
function applyFinishBalances(db, round, finishData, context) {
  const sync = new Set(finishData.syncedProductIds || []);
  const event = db.prepare(`INSERT INTO inventory_balance_event(
    balance_event_id, product_id, round_id, previous_quantity_units, new_quantity_units, event_type, request_id, created_at, details_json
  ) VALUES (?, ?, ?, ?, ?, 'round-finish-sync', ?, ?, ?)`);
  const update = db.prepare(`INSERT INTO inventory_balance(
    product_id, quantity_units, state, source_round_id, source_snapshot_id, confirmed_at, updated_at, pending_reason
  ) VALUES (?, ?, 'confirmed', ?, ?, ?, ?, NULL)
  ON CONFLICT(product_id) DO UPDATE SET quantity_units=excluded.quantity_units, state='confirmed',
    source_round_id=excluded.source_round_id, source_snapshot_id=excluded.source_snapshot_id,
    confirmed_at=excluded.confirmed_at, updated_at=excluded.updated_at, pending_reason=NULL`);
  for (const productId of sync) {
    const value = round.postFinishActualInventory?.[productId];
    const quantity = Number.isSafeInteger(value) ? value : value?.physicalQtyUnits;
    if (!Number.isSafeInteger(quantity) || quantity < 0) {
      throw new CommandError('STORAGE', `已核定商品 ${productId} 缺少有效的结轮后实际库存；本次事务已回滚。`, { retryable: false });
    }
    const previous = db.prepare('SELECT quantity_units FROM inventory_balance WHERE product_id = ?').get(productId)?.quantity_units ?? null;
    update.run(productId, quantity, round.roundId, round.snapshotId, round.completedAt, isoNow(context));
    event.run(context.createId(), productId, round.roundId, previous, quantity, context.requestId, isoNow(context),
      json({ source: 'round-finish-sync', finishRound: true, snapshotId: round.snapshotId }));
  }
}
function rowsFromDelimited(text, delimiter) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') { cell += '"'; i += 1; }
      else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === delimiter) { row.push(cell); cell = ''; }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i += 1;
      row.push(cell); cell = '';
      if (row.some(value => value !== '')) rows.push(row);
      row = [];
    } else cell += char;
  }
  row.push(cell);
  if (row.some(value => value !== '')) rows.push(row);
  if (!rows.length) return [];
  const headers = rows.shift();
  return rows.map(values => Object.fromEntries(headers.map((header, index) => [header, values[index] ?? ''])));
}
function actualLocations(db, locationId) {
  const where = locationId === undefined ? '' : 'AND balance.location_id = ?';
  const args = locationId === undefined ? [] : [locationId === null ? UNASSIGNED_LOCATION_ID : locationId];
  return db.prepare(`WITH location_balances AS (
      SELECT product_id, location_id, quantity_units FROM product_location_balance
      UNION ALL
      SELECT balance.product_id, '__unassigned__', balance.quantity_units - COALESCE(SUM(assigned.quantity_units), 0)
      FROM inventory_balance AS balance
      LEFT JOIN product_location_balance AS assigned ON assigned.product_id = balance.product_id
      GROUP BY balance.product_id, balance.quantity_units
      HAVING balance.quantity_units > COALESCE(SUM(assigned.quantity_units), 0)
    )
    SELECT product.product_id AS productId, product.product_name AS productName,
      product.sku_code AS skuCode,
      (SELECT MIN(alias.barcode) FROM barcode_alias AS alias WHERE alias.product_id = product.product_id AND alias.status = 'active') AS barcode,
      category.name AS categoryName, location.location_id AS locationId, location.name AS locationName,
      balance.quantity_units AS quantityUnits
    FROM location_balances AS balance
    JOIN product ON product.product_id = balance.product_id
    JOIN location ON location.location_id = balance.location_id
    LEFT JOIN category ON category.category_id = product.category_id
    WHERE product.product_kind != 'service' ${where}
    ORDER BY product.product_name, location.name`).all(...args);
}
function csvForStock(rows) {
  const columns = [
    ['productId', '商品ID'], ['productName', '商品名称'], ['skuCode', '货号'], ['barcode', '条码'],
    ['categoryName', '分类'], ['locationId', '货位ID'], ['locationName', '货位'], ['quantityUnits', '实际库存(件)']
  ];
  const escape = value => {
    if (value == null) return '';
    const text = String(value);
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return `${columns.map(([, label]) => escape(label)).join(',')}\r\n${rows.map(row => columns.map(([key]) => escape(row[key])).join(',')).join('\r\n')}\r\n`;
}
async function stockExcelBuffer(rows, selectedLocationName) {
  const ExcelJS = require('exceljs');
  const workbook = new ExcelJS.Workbook();
  workbook.creator = '羽落星城盘点';
  workbook.subject = '按货位实际库存';
  const summarySheet = workbook.addWorksheet('货位汇总');
  summarySheet.columns = [{ width: 28 }, { width: 16 }, { width: 20 }];
  summarySheet.addRow(['导出范围', selectedLocationName]);
  summarySheet.addRow(['货位', '商品款数', '实际库存(件)']);
  summarySheet.getRow(2).font = { bold: true };
  const byLocation = new Map();
  const allProducts = new Set();
  let totalUnits = 0;
  for (const row of rows) {
    const key = row.locationId;
    if (!byLocation.has(key)) byLocation.set(key, { name: row.locationName, products: new Set(), quantity: 0 });
    const location = byLocation.get(key);
    location.products.add(row.productId);
    location.quantity += row.quantityUnits;
    allProducts.add(row.productId);
    totalUnits += row.quantityUnits;
  }
  for (const location of byLocation.values()) summarySheet.addRow([location.name, location.products.size, location.quantity]);
  summarySheet.addRow(['合计', allProducts.size, totalUnits]);
  summarySheet.getColumn(3).numFmt = '0';

  const detailSheet = workbook.addWorksheet('库存明细');
  detailSheet.columns = [
    { header: '商品ID', key: 'productId', width: 28 }, { header: '商品名称', key: 'productName', width: 28 },
    { header: '货号', key: 'skuCode', width: 18 }, { header: '条码', key: 'barcode', width: 20 },
    { header: '分类', key: 'categoryName', width: 18 }, { header: '货位ID', key: 'locationId', width: 22 },
    { header: '货位', key: 'locationName', width: 20 }, { header: '实际库存(件)', key: 'quantityUnits', width: 16 }
  ];
  detailSheet.getRow(1).font = { bold: true };
  for (const row of rows) detailSheet.addRow(row);
  detailSheet.autoFilter = { from: 'A1', to: 'H1' };
  detailSheet.views = [{ state: 'frozen', ySplit: 1 }];
  detailSheet.getColumn('quantityUnits').numFmt = '0';
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

// 活动态统一分类投影：顺序、parentId、路径全部来自 SQLite 分类表；历史归档分支不走这里。
function applyUnifiedCategoryProjection(result, database) {
  if (!result || result.ok === false) return result;
  const list = CategoryService.listActiveCategories(database);
  const pathMap = CategoryService.pathOfRows(list);
  result.categories = list.map(({ categoryId, name, parentId, sortOrder, path }) => ({ categoryId, name, parentId, sortOrder, path }));
  result.categoryTree = list.map(item => ({ ...item }));
  for (const product of result.products || []) {
    const info = product.categoryId ? pathMap.get(product.categoryId) : null;
    product.categoryPath = info ? info.path : null;
    if (info) product.categoryName = info.path;
    else if (!product.categoryId) product.categoryName = null;
  }
  for (const entry of result.scanFlow || []) {
    const info = entry.categoryId ? pathMap.get(entry.categoryId) : null;
    entry.categoryPath = info ? info.path : null;
  }
  for (const item of result.ledgerItems || []) {
    const info = item.categoryId ? pathMap.get(item.categoryId) : null;
    item.categoryPath = info ? info.path : null;
  }
  for (const movement of result.movements || []) {
    const info = movement.categoryId ? pathMap.get(movement.categoryId) : null;
    movement.categoryPath = info ? info.path : null;
    if (info) movement.categoryName = info.path;
  }
  if (result.view === 'ledger') {
    result.categoryChangeLogs = database.prepare(`SELECT id, category_id AS categoryId, action, summary, details_json AS detailsJson, created_at AS createdAt
      FROM category_change_log ORDER BY id DESC LIMIT 30`).all().map(row => ({ ...row, details: parseJson(row.detailsJson, {}) }));
  }
  return result;
}

function createDomainServices({ databaseManager, permissionService }) {
  const previews = new Map();
  const archive = createArchiveService();
  const reset = createTestResetService();
  const locations = createLocationService();
  const db = () => databaseManager.db;
  const assertWrite = command => { if (permissionService) permissionService.assert(command); };

  function getCurrentRound(roundId) { return loadRound(db(), roundId); }
  function buildBatchComparison(database, currentProducts, batchId) {
    const batch = database.prepare('SELECT batch_id AS batchId, source_name AS sourceName, imported_at AS importedAt FROM ledger_import_batch WHERE batch_id=?').get(batchId);
    if (!batch) return null;
    const snapshot = database.prepare('SELECT snapshot_id AS snapshotId FROM ledger_snapshot WHERE batch_id=? ORDER BY created_at DESC, rowid DESC LIMIT 1').get(batchId);
    if (!snapshot) return { ...batch, snapshotId: null, rows: [], summary: { added: 0, removed: 0, quantityChanged: 0, priceChanged: 0, unchanged: 0 } };
    const before = new Map(database.prepare(`SELECT product_id AS productId, quantity_milli AS qtyMilli,
      retail_price_cents AS retailCents, cost_price_cents AS costCents, product_fields_json AS fieldsJson
      FROM ledger_snapshot_item WHERE snapshot_id=?`).all(snapshot.snapshotId).map(row => [row.productId, row]));
    const after = new Map(currentProducts.map(product => [product.productId, product]));
    const rows = [];
    const summary = { added: 0, removed: 0, quantityChanged: 0, priceChanged: 0, unchanged: 0 };
    for (const id of new Set([...before.keys(), ...after.keys()])) {
      const b = before.get(id), a = after.get(id);
      let status = 'unchanged';
      if (!b) { status = 'added'; summary.added += 1; }
      else if (!a) { status = 'removed'; summary.removed += 1; }
      else {
        const qtyChanged = (b.qtyMilli ?? 0) !== (a.ledgerQtyMilli ?? 0);
        const priceChanged = (b.retailCents ?? null) !== (a.retailPriceCents ?? null) || (b.costCents ?? null) !== (a.costPriceCents ?? null);
        if (qtyChanged && priceChanged) { status = 'quantity-and-price'; summary.quantityChanged += 1; summary.priceChanged += 1; }
        else if (qtyChanged) { status = 'quantity'; summary.quantityChanged += 1; }
        else if (priceChanged) { status = 'price'; summary.priceChanged += 1; }
        else summary.unchanged += 1;
      }
      if (status !== 'unchanged') {
        const fields = b ? parseJson(b.fieldsJson, {}) : {};
        rows.push({ productId: id, barcode: a?.barcode ?? fields.barcode ?? null,
          productName: a?.productName ?? fields.productName ?? null,
          beforeQtyMilli: b?.qtyMilli ?? null, afterQtyMilli: a?.ledgerQtyMilli ?? null,
          beforeRetailCents: b?.retailCents ?? null, afterRetailCents: a?.retailPriceCents ?? null,
          beforeCostCents: b?.costCents ?? null, afterCostCents: a?.costPriceCents ?? null, status });
      }
    }
    return { ...batch, snapshotId: snapshot.snapshotId, summary, rows };
  }
  function decorateLedgerModel(result, database, round, filters = {}) {
    // D-002: 04 账面只列有账面行的商品，排除扫码产生的陌生商品行
    result.products = (result.products || []).filter(product => Boolean(round.ledgerItems[product.productId]));
    const metaById = new Map(database.prepare('SELECT product_id, metadata_json FROM product').all()
      .map(row => [row.product_id, parseJson(row.metadata_json, {})]));
    const categoryTree = database.prepare(`SELECT category_id AS categoryId, name, parent_id AS parentId,
      keywords, confirmed, source_name AS sourceName, sort_order AS sortOrder, auto_matched_to AS autoMatchedTo
      FROM category WHERE is_active = 1 ORDER BY sort_order, name`).all();
    const catById = new Map(categoryTree.map(item => [item.categoryId, item]));
    const pathOf = id => {
      const names = [];
      let cursor = catById.get(id);
      const seen = new Set();
      while (cursor && !seen.has(cursor.categoryId)) {
        seen.add(cursor.categoryId);
        names.unshift(cursor.name);
        cursor = cursor.parentId ? catById.get(cursor.parentId) : null;
      }
      return names.length ? names.join('/') : null;
    };
    result.categoryTree = categoryTree.map(item => ({ ...item, path: pathOf(item.categoryId) }));
    result.products = result.products.map(product => {
      const meta = metaById.get(product.productId) || {};
      return {
        ...product,
        goodsType: meta.goodsType ?? null,
        attribute: meta.attribute ?? (product.productKind === 'service' ? '服务' : product.productKind === 'unknown' ? '其他' : '实物'),
        memberPriceCents: meta.memberPriceDecimal != null ? Decimal.quantityPriceCents(1000, meta.memberPriceDecimal) : null,
        note: meta.note ?? null,
        categoryPath: pathOf(product.categoryId) ?? product.categoryName ?? null,
        manual: meta.manual ?? {}
      };
    });
    result.permission = permissionService ? permissionService.status() : { unlocked: true, hasPassword: false };
    result.importBatches = database.prepare(`SELECT b.batch_id AS batchId, b.source_name AS sourceName,
      b.imported_at AS importedAt, b.committed_at AS committedAt, b.row_count AS rowCount,
      b.accepted_row_count AS acceptedRowCount, b.pending_row_count AS pendingRowCount, b.status,
      (SELECT COUNT(*) FROM ledger_import_row r WHERE r.batch_id = b.batch_id AND r.row_status IN ('invalid','duplicate')) AS excludedRows,
      (SELECT COUNT(*) FROM ledger_import_row r WHERE r.batch_id = b.batch_id AND r.issue_json != '[]') AS issueRows,
      (SELECT COUNT(*) FROM ledger_import_row r WHERE r.batch_id = b.batch_id AND r.row_status IN ('invalid','duplicate') AND r.skip_confirmed_at IS NOT NULL) AS skippedRows,
      (SELECT COUNT(*) FROM ledger_import_row r WHERE r.batch_id = b.batch_id AND r.row_status IN ('invalid','duplicate') AND r.skip_confirmed_at IS NULL) AS unskippedRows,
      (SELECT s.snapshot_id FROM ledger_snapshot s WHERE s.batch_id = b.batch_id ORDER BY s.created_at DESC LIMIT 1) AS snapshotId
      FROM ledger_import_batch b ORDER BY b.imported_at DESC, b.rowid DESC`).all();
    result.importIssues = database.prepare(`SELECT r.batch_id AS batchId, b.source_name AS sourceName,
      r.row_number AS rowNumber, r.row_status AS rowStatus, r.raw_barcode AS barcode, r.issue_json AS issueJson,
      r.skip_confirmed_at AS skipConfirmedAt, r.skip_reason AS skipReason
      FROM ledger_import_row r LEFT JOIN ledger_import_batch b ON b.batch_id = r.batch_id
      WHERE r.issue_json != '[]' ORDER BY r.row_number LIMIT 200`).all()
      .map(item => ({ ...item, issues: parseJson(item.issueJson, []) }));
    result.editLogs = database.prepare(`SELECT sequence, request_id AS requestId, round_id AS roundId,
      product_id AS productId, field, before_value AS beforeValue, after_value AS afterValue,
      reason, created_at AS createdAt FROM ledger_edit_log ORDER BY sequence DESC LIMIT 500`).all();
    if (filters.batchId) result.batchComparison = buildBatchComparison(database, result.products, filters.batchId);
  }
  function readModel(payload) {
    const database = db();
    if (payload.view === 'records' && !payload.roundId) {
      const filters = payload.filters || {};
      const list = Records.buildRecordsList(database, { loadRound, filters });
      const base = emptyReadModel(database, 'records', filters);
      base.permission = permissionService ? permissionService.status() : { unlocked: true, hasPassword: false };
      base.round = list.activeRound ? { roundId: list.activeRound.roundId, name: list.activeRound.name, state: list.activeRound.state, startedAt: list.activeRound.startedAt } : null;
      base.availableArchives = Records.legacyArchiveEntries(database);
      base.rounds = list.rounds;
      base.records = list.rounds;
      base.activeRoundId = list.activeRoundId;
      base.reopenableRoundId = list.reopenableRoundId;
      return base;
    }
    const row = payload.roundId ? roundRow(database, payload.roundId) : payload.view === 'records'
      ? (latestVisibleArchive(database) && roundRow(database, latestVisibleArchive(database).round_id))
      : roundRow(database);
    if (payload.view === 'inventory' && !payload.roundId) {
      const activeRound = row ? loadRound(database, row.round_id) : null;
      const f = payload.filters || {};
      const live = liveInventoryReadModel({ db: database, round: activeRound, Inventory, filters: { ...f, categoryId: undefined, categoryPath: undefined } });
      if (live && live.ok !== false) {
        live.permission = permissionService ? permissionService.status() : { unlocked: true, hasPassword: false };
        // 02 变动流水与批次列表属于实时读模型；归档快照只冻结 inventory 页本身。
        live.movements = listInventoryMovements(database, f);
        live.inventoryBatches = listVisibleInventoryBatches(database);
        applyUnifiedCategoryProjection(live, database);
        if (f.categoryId || f.categoryPath) {
          const list = CategoryService.listActiveCategories(database);
          const chainMap = new Map(list.map(item => [item.categoryId, CategoryService.pathOfRows(list).get(item.categoryId)?.chain || [item.categoryId]]));
          live.products = (live.products || []).filter(p => (!f.categoryId || (p.categoryId && (chainMap.get(p.categoryId) || []).includes(f.categoryId))) && (!f.categoryPath || p.categoryPath === f.categoryPath));
        }
      }
      return live;
    }
    if (!row) {
      const empty = emptyReadModel(database, payload.view, payload.filters || {});
      empty.permission = permissionService ? permissionService.status() : { unlocked: true, hasPassword: false };
      if (payload.view === 'ledger') empty.categoryChangeLogs = database.prepare(`SELECT id, category_id AS categoryId, action, summary, details_json AS detailsJson, created_at AS createdAt FROM category_change_log ORDER BY id DESC LIMIT 30`).all().map(item => ({ ...item, details: parseJson(item.detailsJson, {}) }));
      return empty;
    }
    const round = loadRound(database, row.round_id);
    if (!round) return emptyReadModel(database, payload.view, payload.filters || {});
    const filters = payload.filters || {};
    if (round.state === 'completed') {
      if (payload.view === 'reconcile' && round.reconcileSnapshot) {
        const result = Reconcile.filterReconcileModel(round.reconcileSnapshot, filters);
        result.archiveSnapshot = structuredClone(round.archiveSnapshot);
        result.permission = permissionService ? permissionService.status() : { unlocked: false, hasPassword: false };
        return result;
      }
      const pageSnapshot = round.archiveSnapshot?.pageSnapshots?.[payload.view];
      if (!pageSnapshot) throw new CommandError('STORAGE', `归档缺少 ${payload.view} 页冻结快照。`, { retryable: false });
      const result = filterArchivePage(pageSnapshot, filters);
      result.archiveSnapshot = structuredClone(round.archiveSnapshot);
      if (payload.view === 'records') {
        result.frozenRows = structuredClone(round.archiveSnapshot.pageSnapshots.records.rows || []);
        result.availableArchives = Records.legacyArchiveEntries(database);
      }
      return result;
    }
    const result = Inventory.makeReadModel(round, payload.view, { filters });
    if (result?.ok === false) return result;
    if (payload.view !== 'records') result.locations = database.prepare("SELECT location_id AS locationId, name, location_type AS locationType, scene_ref AS sceneRef FROM location WHERE is_active = 1 AND location_type != 'unassigned' ORDER BY name").all();
    result.products = result.products.map(product => ({ ...product, reviewFingerprint: Inventory.basisFingerprint(round, product.productId) }));
    if (payload.view === 'ledger' && round.state !== 'completed') decorateLedgerModel(result, database, round, filters);
    const scanHelpers = { Inventory, parseJson, isoNow, json, Decimal, centsToString, permissionService, editLedger };
    if (payload.view === 'scan') {
      ScanFlow.decorateScanModel(result, database, round, scanHelpers);
      const events = databaseRoundEventCollections(database, round);
      result.events = {
        ...events,
        countEvents: structuredClone(round.countEvents || events.countEvents),
        serviceEvents: structuredClone(round.serviceEvents || events.serviceEvents),
        businessEvents: structuredClone(round.businessEvents || events.businessEvents)
      };
    }
    if (payload.view === 'reconcile') {
      ScanFlow.decorateReconcileModel(result, database, round, scanHelpers);
      Reconcile.decorateReconcileModel(result, {
        database, round,
        permission: permissionService ? permissionService.status() : { unlocked: true, hasPassword: false }
      });
      applyUnifiedCategoryProjection(result, database);
      if (Object.keys(filters).length) {
        const filtered = Reconcile.filterReconcileModel(result, filters);
        return { ...result, products: filtered.products, filtersApplied: filtered.filtersApplied, filteredSummary: filtered.filteredSummary };
      }
      return result;
    }
    applyUnifiedCategoryProjection(result, database);
    return result;
  }
  function readRound(payload) {
    const round = loadRound(db(), payload.roundId);
    if (!round) throw new CommandError('NOT_FOUND', '盘点轮次不存在。', { field: 'roundId', retryable: false });
    const archiveSnapshot = round.state === 'completed'
      ? normalizeArchiveSnapshot(round.archiveSnapshot, round.roundId)
      : round.archiveSnapshot;
    if (round.state === 'completed' && !archiveSnapshot) {
      throw new CommandError('STORAGE', '已完成轮次缺少完整的 version 1 冻结快照。', { retryable: false });
    }
    return {
      roundId: round.roundId,
      state: round.state,
      ...(archiveSnapshot ? { archiveSnapshot: structuredClone(archiveSnapshot) } : {})
    };
  }
  async function previewLedger(payload) {
    const database = db();
    const catalog = database.prepare(`SELECT product.product_id AS productId, product.sku_code AS skuCode,
      product.product_name AS productName, product.category_id AS categoryId, product.product_kind AS productKind,
      product.metadata_json, product.is_active, product.retail_price_decimal AS retailPriceDecimal,
      product.cost_price_decimal AS costPriceDecimal, barcode_alias.barcode
      FROM product LEFT JOIN barcode_alias ON barcode_alias.product_id = product.product_id AND barcode_alias.status = 'active'
      WHERE product.is_active = 1 ORDER BY product.product_id`).all().reduce((items, row) => {
      let product = items.find(item => item.productId === row.productId);
      if (!product) {
        const meta = parseJson(row.metadata_json, {});
        const locations = database.prepare('SELECT location_id, quantity_units FROM product_location_balance WHERE product_id = ? AND quantity_units > 0').all(row.productId);
        product = { productId: row.productId, skuCode: row.skuCode, productName: row.productName, categoryId: row.categoryId,
          productKind: row.productKind, identityStatus: 'verified', locationIds: locations.filter(item => item.location_id !== UNASSIGNED_LOCATION_ID).map(item => item.location_id),
          locationKnowledge: locations.length ? 'known' : meta.locationKnowledge || 'unknown', barcodeAliases: [] };
        items.push(product);
      }
      if (row.barcode) {
        if (!product.barcode) product.barcode = row.barcode;
        else if (product.barcode !== row.barcode) product.barcodeAliases.push(row.barcode);
      }
      return items;
    }, []);
    let preview;
    const bytes = Buffer.isBuffer(payload.fileData) ? payload.fileData : Buffer.from(payload.fileData.buffer || payload.fileData, payload.fileData.byteOffset || 0, payload.fileData.byteLength);
    if (/\.(csv|tsv|txt)$/i.test(payload.fileName)) {
      const delimiter = /\.tsv$/i.test(payload.fileName) ? '\t' : ',';
      const sourceRows = rowsFromDelimited(bytes.toString('utf8').replace(/^\uFEFF/, ''), delimiter);
      preview = previewLedgerRows(sourceRows, { mapping: payload.mapping || {}, catalog });
      preview = { ...preview, sourceName: payload.fileName, exportedAt: new Date().toISOString() };
    } else {
      preview = (await Jd.previewJd(bytes, payload.fileName)) ?? await previewLedgerFile(bytes, { fileName: payload.fileName, mapping: payload.mapping || {}, catalog });
    }
    previews.set(preview.previewToken, { preview, fileName: payload.fileName, bytes, createdAt: Date.now() });
    while (previews.size > PREVIEW_LIMIT) previews.delete(previews.keys().next().value);
    return Object.fromEntries(['previewToken', 'sourceName', 'exportedAt', 'totalRows', 'acceptedRows', 'pendingRows', 'duplicateRows', 'invalidRows', 'unknownProducts', 'rowIssues'].map(key => [key, preview[key]]));
  }
  function commitLedger(payload, context) {
    const entry = previews.get(payload.previewToken);
    if (!entry || Date.now() - entry.createdAt > 30 * 60 * 1000) throw new CommandError('NOT_FOUND', '账簿预览已过期，请重新选择文件。', { field: 'previewToken', retryable: false });
    const database = db();
    if (database.prepare("SELECT 1 FROM inventory_round WHERE status IN ('open','paused')").get()) {
      throw new CommandError('CONFLICT', '当前有未结束的盘点轮次；请先完成或作废后再提交新账簿。', { retryable: false });
    }
    if (entry.preview.format === 'jd') {
      const result = Jd.commitJd(database, entry, payload, context, persistRoundState);
      const consume = () => previews.delete(payload.previewToken);
      if (context.onCommit) context.onCommit(consume); else consume();
      return result;
    }
    const categories = database.prepare('SELECT category_id AS categoryId, name, sort_order AS sortOrder FROM category WHERE is_active=1 ORDER BY sort_order, name').all();
    const locations = database.prepare("SELECT location_id AS locationId, name, location_type AS locationType, scene_ref AS sceneRef FROM location WHERE is_active=1 AND location_type!='unassigned' ORDER BY name").all();
    const locationIds = locations.map(location => location.locationId);
    const previousActualInventory = {};
    const balanceRows = database.prepare('SELECT product_id, quantity_units, state, source_round_id, source_snapshot_id, updated_at FROM inventory_balance').all();
    for (const row of balanceRows) previousActualInventory[row.product_id] = {
      physicalQtyUnits: row.quantity_units, state: row.state, sourceRoundId: row.source_round_id,
      sourceSnapshotId: row.source_snapshot_id, updatedAt: row.updated_at
    };
    const roundId = context.createId();
    const batchId = context.createId();
    const snapshotId = context.createId();
    const scopeId = context.createId();
    const made = commitLedgerPreview(entry.preview, {
      roundId, snapshotId, roundName: payload.roundName || entry.fileName, locationIds, locations, categories,
      scopes: [{ scopeId, scopeType: 'custom', label: '全店盘点', status: 'open', locationId: null, categoryId: null }],
      previousActualInventory, startedAt: isoNow(context), revision: context.revision, createId: context.createId
    });
    if (!made.ok) return { ok: false, error: made.error };
    const round = made.data.round;
    const digest = createHash('sha256').update(entry.fileName + ':' + entry.preview.previewToken).digest('hex');
    database.prepare(`INSERT INTO ledger_import_batch(batch_id, source_name, source_sha256, imported_at, row_count,
      accepted_row_count, pending_row_count, status, mapping_json, committed_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'committed', '{}', ?)`)
      .run(batchId, entry.fileName, digest, isoNow(context), entry.preview.totalRows, entry.preview.acceptedRows,
        entry.preview.pendingRows, isoNow(context));
    database.prepare(`INSERT INTO ledger_snapshot(snapshot_id, batch_id, created_at, exported_at, row_count, snapshot_revision)
      VALUES (?, ?, ?, ?, ?, ?)`)
      .run(snapshotId, batchId, isoNow(context), entry.preview.exportedAt, round.productIds.length, context.revision + 1);
    database.prepare(`INSERT INTO inventory_round(round_id,round_name,ledger_snapshot_id,status,scope_type,scope_json,started_at,created_revision)
      VALUES (?,?,?,'open','all-store',?,?,?)`)
      .run(roundId, round.roundName, snapshotId, json({ confirmedScopeIds: [] }), round.startedAt, context.revision + 1);
    for (const productId of round.productIds) {
      ensureProduct(database, round.products[productId], round.ledgerItems[productId], context);
    }
    const insertRow = database.prepare(`INSERT INTO ledger_import_row(row_id,batch_id,row_number,raw_row_json,raw_barcode,barcode_preserved,
      product_id,quantity_decimal,quantity_milli,retail_price_decimal,cost_price_decimal,source_category,row_status,issue_json)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    const eligibleRows = entry.preview.rows.filter(row => row.status === 'accepted' || row.status === 'pending');
    eligibleRows.forEach((row, index) => {
      const productId = made.data.round.productIds[index];
      insertRow.run(context.createId(), batchId, row.rowNumber, json(row.rawRow), row.normalized.barcode,
        row.normalized.barcode, productId, row.normalized.bookQtyMilli == null ? null : String(row.normalized.bookQtyMilli / 1000),
        row.normalized.bookQtyMilli, row.normalized.retailPriceDecimal, row.normalized.costPriceDecimal,
        row.normalized.categoryPath, row.status, json(row.issues));
    });
    for (const productId of round.productIds) {
      const product = round.products[productId], ledger = round.ledgerItems[productId];
      const sourceRow = eligibleRows[round.productIds.indexOf(productId)];
      const rowId = sourceRow ? database.prepare('SELECT row_id FROM ledger_import_row WHERE batch_id=? AND row_number=?').get(batchId, sourceRow.rowNumber)?.row_id : null;
      const priceCents = value => value == null ? null : Decimal.centsToSafeNumber(Decimal.roundToScale(Decimal.parseDecimal(String(value)), 2));
      database.prepare(`INSERT INTO ledger_snapshot_item(snapshot_id,product_id,source_row_id,quantity_milli,retail_price_cents,
        cost_price_cents,retail_price_decimal,cost_price_decimal,currency_code,source_category,product_fields_json)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
        .run(snapshotId, productId, rowId, ledger.bookQtyMilli ?? 0, priceCents(ledger.retailPriceDecimal), priceCents(ledger.costPriceDecimal),
          ledger.retailPriceDecimal, ledger.costPriceDecimal, ledger.currencyCode || 'CNY', ledger.categoryPath,
          json({ ...product, ledgerQtyMilli: ledger.bookQtyMilli }));
    }
    // PRD §4/§8：账簿导入只建立本轮账面，不写 02 实际库存，也不产生库存 posting。
    persistRoundState(database, round, context);
    const consumePreview = () => previews.delete(payload.previewToken);
    if (typeof context.onCommit === 'function') context.onCommit(consumePreview);
    else consumePreview();
    return { roundId, snapshotId, committedRows: made.data.committedRows, acceptedRows: made.data.acceptedRows,
      pendingRows: made.data.pendingRows, excludedDuplicateRows: made.data.excludedDuplicateRows,
      excludedInvalidRows: made.data.excludedInvalidRows };
  }
  function roundCommand(command) {
    return (payload, context) => {
      const database = db();
      const before = activeRoundOrFail(database, payload.roundId);
      before.revision = context.revision;
      // 旧计数命令拥有自己的货位覆盖及审核契约。当前扫码流程始终经过 05 结盘门控。
      const hasScanFlow = command === 'finishRound' &&
        Boolean(database.prepare('SELECT 1 FROM scan_flow WHERE round_id=? LIMIT 1').get(before.roundId));
      const currentFinish = command === 'finishRound' &&
        (hasScanFlow || before.state === 'paused' || !before.countEvents.length);
      const reconcileBranch = currentFinish || (payload.source === Reconcile.SOURCE &&
        (command === 'reviewItem' || command === 'adjustCount' || command === 'finishRound'));
      const options = {
        now: context.now, createId: context.createId,
        ...(command === 'finishRound' ? { currentBalances: balancesForRound(database, before) } : {})
      };
      const result = reconcileBranch
        ? Reconcile.executeReconcileCommand(command, before, payload, { ...options, database, permissionService })
        : Inventory.executeRoundCommand(before, command, payload, options);
      if (!result.response.ok) return result.response;
      const after = result.round;
      for (const productId of after.productIds) {
        if (!before.products[productId] && after.products[productId]) ensureProduct(database, after.products[productId], after.ledgerItems[productId], context);
      }
      persistNewEvents(database, before, after, context);
      if (command === 'adjustCount' && !reconcileBranch && payload.action === 'append') {
        const previousEventIds = eventSet(before.countEvents);
        const event = after.countEvents.find(item => !previousEventIds.has(item.eventId));
        if (event) ScanFlow.recordManualAppend(database, after, event, context);
      }
      persistRoundState(database, after, context);
      if (command === 'finishRound') {
        applyFinishBalances(database, after, result.response.data, context);
        insertSnapshot(database, after, result.response.data, context);
      }
      return result.response;
    };
  }
  function adjustInventoryBalance(payload, context) {
    assertWrite('adjustInventoryBalance');
    const database = db();
    const product = database.prepare('SELECT product_id, product_kind, is_active FROM product WHERE product_id=?').get(payload.productId);
    if (!product) throw new CommandError('NOT_FOUND', '商品不存在。', { field: 'productId', retryable: false });
    if (!product.is_active || product.product_kind !== 'physical') throw new CommandError('VALIDATION', '僅可修正有效實物商品的实际库存。', { field: 'productId', retryable: false });
    const locId = payload.locationId == null ? UNASSIGNED_LOCATION_ID : payload.locationId;
    if (!database.prepare('SELECT 1 FROM location WHERE location_id=? AND is_active=1').get(locId)) throw new CommandError('NOT_FOUND', '货位不存在或已停用。', { field: 'locationId', retryable: false });
    const before = database.prepare('SELECT quantity_units FROM product_location_balance WHERE product_id=? AND location_id=?').get(payload.productId, locId)?.quantity_units ?? 0;
    const distributed = database.prepare('SELECT COUNT(*) AS count FROM product_location_balance WHERE product_id=?').get(payload.productId).count;
    const oldBalance = database.prepare('SELECT quantity_units FROM inventory_balance WHERE product_id=?').get(payload.productId)?.quantity_units ?? 0;
    if (distributed === 0 && oldBalance > 0) throw new CommandError('CONFLICT', '当前实际库存尚未分配到货位，先完成货位分配再按货位修正。', { field: 'locationId', retryable: false });
    const after = before + payload.deltaUnits;
    if (!Number.isSafeInteger(after) || after < 0) throw new CommandError('VALIDATION', '修正后货位库存不能为负数。', { field: 'deltaUnits', retryable: false });
    const total = oldBalance + payload.deltaUnits;
    if (!Number.isSafeInteger(total) || total < 0) throw new CommandError('VALIDATION', '修正后实际库存不能为负数。', { field: 'deltaUnits', retryable: false });
    database.prepare(`INSERT INTO product_location_balance(product_id,location_id,quantity_units,updated_at) VALUES(?,?,?,?)
      ON CONFLICT(product_id,location_id) DO UPDATE SET quantity_units=excluded.quantity_units,updated_at=excluded.updated_at`)
      .run(payload.productId, locId, after, isoNow(context));
    database.prepare(`INSERT INTO inventory_balance(product_id,quantity_units,state,source_round_id,source_snapshot_id,confirmed_at,updated_at,pending_reason)
      VALUES(?,?,'confirmed',NULL,NULL,?,?,NULL)
      ON CONFLICT(product_id) DO UPDATE SET quantity_units=excluded.quantity_units,state='confirmed',source_round_id=NULL,source_snapshot_id=NULL,confirmed_at=excluded.confirmed_at,updated_at=excluded.updated_at,pending_reason=NULL`)
      .run(payload.productId, total, isoNow(context), isoNow(context));
    const adjustmentEventId = context.createId();
    const balanceEventId = context.createId();
    database.prepare(`INSERT INTO stock_adjustment_event(event_id,request_id,product_id,location_id,delta_units,previous_quantity_units,new_quantity_units,reason,created_at)
      VALUES(?,?,?,?,?,?,?,?,?)`).run(adjustmentEventId, payload.requestId, payload.productId, payload.locationId ?? null, payload.deltaUnits, before, after, payload.reason, isoNow(context));
    database.prepare(`INSERT INTO inventory_balance_event(balance_event_id,product_id,previous_quantity_units,new_quantity_units,event_type,request_id,created_at,details_json)
      VALUES(?,?,?,?,'manual-adjustment',?,?,?)`).run(balanceEventId, payload.productId, oldBalance, total, payload.requestId, isoNow(context), json({ locationId: payload.locationId ?? null, reason: payload.reason, deltaUnits: payload.deltaUnits }));
    return { balanceEventId, adjustmentEventId, productId: payload.productId, locationId: payload.locationId ?? null, physicalQtyUnits: total };
  }
  function updateProduct(payload, context) {
    assertWrite('updateProduct');
    const database = db();
    const current = database.prepare('SELECT * FROM product WHERE product_id=?').get(payload.productId);
    if (!current) throw new CommandError('NOT_FOUND', '商品档案不存在。', { field: 'productId', retryable: false });
    const patch = payload.patch;
    const cols = { productName: 'product_name', skuCode: 'sku_code', brand: 'brand', modelCode: 'model_code', color: 'color',
      size: 'size', specification: 'specification', categoryId: 'category_id', productKind: 'product_kind',
      retailPriceCents: 'retail_price_cents', costPriceCents: 'cost_price_cents', currencyCode: 'currency_code' };
    for (const [key, column] of Object.entries(cols)) if (Object.hasOwn(patch, key)) {
      if (key === 'productKind') {
        database.prepare(`UPDATE product SET ${column}=?, is_service=?, updated_at=? WHERE product_id=?`)
          .run(patch[key], patch[key] === 'service' ? 1 : 0, isoNow(context), payload.productId);
      } else database.prepare(`UPDATE product SET ${column}=?, updated_at=? WHERE product_id=?`).run(patch[key], isoNow(context), payload.productId);
    }
    if (Object.hasOwn(patch, 'retailPriceCents')) database.prepare('UPDATE product SET retail_price_decimal=? WHERE product_id=?').run(patch.retailPriceCents == null ? null : centsToString(patch.retailPriceCents), payload.productId);
    if (Object.hasOwn(patch, 'costPriceCents')) database.prepare('UPDATE product SET cost_price_decimal=? WHERE product_id=?').run(patch.costPriceCents == null ? null : centsToString(patch.costPriceCents), payload.productId);
    const round = loadRound(database);
    if (round && ['open', 'paused'].includes(round.state) && round.products[payload.productId]) {
      const product = round.products[payload.productId];
      const ledgerItem = round.ledgerItems[payload.productId] || null;
      const oldFingerprint = Inventory.basisFingerprint(round, payload.productId);
      for (const [key, value] of Object.entries(patch)) {
        if (key === 'retailPriceCents') {
          const text = value == null ? null : centsToString(value);
          if (round.ledgerItems[payload.productId]) round.ledgerItems[payload.productId].retailPriceDecimal = text;
          product.retailPriceDecimal = text;
        } else if (key === 'costPriceCents') {
          const text = value == null ? null : centsToString(value);
          if (round.ledgerItems[payload.productId]) round.ledgerItems[payload.productId].costPriceDecimal = text;
          product.costPriceDecimal = text;
        }
        else if (key === 'productName') { product.productName = value; if (ledgerItem && ledgerItem.productName !== undefined) ledgerItem.productName = value; }
        else if (key === 'skuCode') { product.skuCode = value; if (ledgerItem && ledgerItem.skuCode !== undefined) ledgerItem.skuCode = value; }
        else if (key === 'categoryId') product.categoryId = value;
        else if (key === 'productKind') product.productKind = value;
        else product[key] = value;
      }
      if (round.reviews[payload.productId]?.reviewStatus === 'reviewed' && Inventory.basisFingerprint(round, payload.productId) !== oldFingerprint) {
        round.reviews[payload.productId].reviewStatus = 'stale';
        round.reviewEvents.push({ eventId: context.createId(), requestId: payload.requestId, productId: payload.productId,
          reviewStatus: 'stale', reviewBasisFingerprint: round.reviews[payload.productId].reviewBasisFingerprint,
          reviewedAt: round.reviews[payload.productId].reviewedAt, occurredAt: isoNow(context) });
      }
      round.revision = context.revision + 1;
      persistNewEvents(database, { ...round, reviewEvents: round.reviewEvents.slice(0, -1) }, round, context);
      persistRoundState(database, round, context);
    }
    return { productId: payload.productId, updated: Object.keys(patch) };
  }
  function updateCategory(payload, context) {
    assertWrite('updateCategory');
    const database = db();
    const now = isoNow(context);
    const round = loadRound(database);
    return CategoryService.applyUpdateCategory(database, {
      payload, context, now, round, persistRoundState, applyKeywordRules: applyCategoryKeywordRules
    });
  }
  function editLedger(payload, context, activeRound = null) {
    assertWrite('editLedger');
    const database = db();
    const current = database.prepare('SELECT * FROM product WHERE product_id=?').get(payload.productId);
    if (!current) throw new CommandError('NOT_FOUND', '商品档案不存在。', { field: 'productId', retryable: false });
    const round = activeRound || loadRound(database);
    if (!round || !['open', 'paused'].includes(round.state)) {
      throw new CommandError('CONFLICT', '当前没有可修改账面数量的活动盘点轮次。', { retryable: false });
    }
    const ledgerItem = round.ledgerItems?.[payload.productId];
    if (!ledgerItem) throw new CommandError('NOT_FOUND', '该商品不在当前账面中。', { field: 'productId', retryable: false });
    const patch = payload.patch || {};
    if (patch.categoryId && !database.prepare('SELECT 1 FROM category WHERE category_id=? AND is_active=1').get(patch.categoryId)) {
      throw new CommandError('NOT_FOUND', '指定品类不存在。', { field: 'patch.categoryId', retryable: false });
    }
    const meta = parseJson(current.metadata_json, {});
    const manual = { ...(meta.manual || {}) };
    const now = isoNow(context);
    const log = (field, before, after) => {
      const b = before == null ? null : String(before);
      const a = after == null ? null : String(after);
      if (b === a) return;
      database.prepare(`INSERT INTO ledger_edit_log(request_id,round_id,product_id,field,before_value,after_value,reason,created_at)
        VALUES (?,?,?,?,?,?,?,?)`).run(payload.requestId, round.roundId, payload.productId, field, b, a, payload.reason || null, now);
    };
    const productPatch = {};
    const nextMeta = { ...meta, manual };
    if (patch.productName !== undefined) {
      productPatch.product_name = patch.productName; manual.productName = true; log('品名', current.product_name, patch.productName);
      if (round.products[payload.productId]) round.products[payload.productId].productName = patch.productName;
      if (ledgerItem) ledgerItem.productName = patch.productName;
    }
    if (patch.skuCode !== undefined) {
      productPatch.sku_code = patch.skuCode || null; manual.skuCode = true; log('款号', current.sku_code, patch.skuCode);
      if (round.products[payload.productId]) round.products[payload.productId].skuCode = patch.skuCode || null;
      if (ledgerItem) ledgerItem.skuCode = patch.skuCode || null;
    }
    if (patch.categoryId !== undefined) {
      productPatch.category_id = patch.categoryId || null; manual.categoryId = true;
      log('品类', current.category_id, patch.categoryId);
      if (round.products[payload.productId]) round.products[payload.productId].categoryId = patch.categoryId || null;
    }
    if (patch.goodsType !== undefined) { nextMeta.goodsType = patch.goodsType; manual.goodsType = true; log('商品类型', meta.goodsType, patch.goodsType); }
    if (patch.attribute !== undefined) {
      const kind = patch.attribute === '实物' ? 'physical' : ['服务', '课程'].includes(patch.attribute) ? 'service' : 'unknown';
      productPatch.product_kind = kind;
      productPatch.is_service = kind === 'service' ? 1 : 0;
      if (round.products[payload.productId]) round.products[payload.productId].productKind = kind;
      nextMeta.attribute = patch.attribute;
      nextMeta.identityStatus = kind === 'unknown' ? 'unverified' : 'verified';
      manual.attribute = true;
      log('属性', meta.attribute, patch.attribute);
    }
    if (patch.retailPriceCents !== undefined) {
      const text = patch.retailPriceCents == null ? null : centsToString(patch.retailPriceCents);
      productPatch.retail_price_cents = patch.retailPriceCents;
      productPatch.retail_price_decimal = text;
      ledgerItem.retailPriceDecimal = text;
      manual.retail = true;
      log('零售价', current.retail_price_decimal, text);
    }
    if (patch.costPriceCents !== undefined) {
      const text = patch.costPriceCents == null ? null : centsToString(patch.costPriceCents);
      productPatch.cost_price_cents = patch.costPriceCents;
      productPatch.cost_price_decimal = text;
      ledgerItem.costPriceDecimal = text;
      manual.cost = true;
      log('进货价', current.cost_price_decimal, text);
    }
    if (patch.memberPriceCents !== undefined) {
      const text = patch.memberPriceCents == null ? null : centsToString(patch.memberPriceCents);
      nextMeta.memberPriceDecimal = text;
      manual.member = true;
      log('会员价', meta.memberPriceDecimal, text);
    }
    if (patch.note !== undefined) { nextMeta.note = patch.note || null; manual.note = true; log('备注', meta.note, patch.note); }
    if (patch.bookQtyMilli !== undefined) {
      database.prepare(`INSERT INTO ledger_current_item(round_id,product_id,quantity_milli,updated_at) VALUES (?,?,?,?)
        ON CONFLICT(round_id,product_id) DO UPDATE SET quantity_milli=excluded.quantity_milli, updated_at=excluded.updated_at`)
        .run(round.roundId, payload.productId, patch.bookQtyMilli, now);
      log('账面数量', ledgerItem.bookQtyMilli, patch.bookQtyMilli);
      ledgerItem.bookQtyMilli = patch.bookQtyMilli;
    }
    productPatch.metadata_json = JSON.stringify(nextMeta);
    productPatch.updated_at = now;
    const assignments = Object.keys(productPatch).map(key => `${key}=?`).join(',');
    database.prepare(`UPDATE product SET ${assignments} WHERE product_id=?`).run(...Object.values(productPatch), payload.productId);
    round.revision = context.revision + 1;
    if (!activeRound) persistRoundState(database, round, context);
    return { productId: payload.productId, updated: Object.keys(patch) };
  }
  function updateEditLogReason(payload, context) {
    const database = db();
    const row = database.prepare('SELECT sequence, product_id AS productId, field, reason FROM ledger_edit_log WHERE sequence=?').get(payload.sequence);
    if (!row) throw new CommandError('NOT_FOUND', '改动记录不存在。', { field: 'sequence', retryable: false });
    database.prepare('UPDATE ledger_edit_log SET reason=? WHERE sequence=?').run(payload.reason, payload.sequence);
    return { sequence: row.sequence, productId: row.productId, field: row.field, reason: payload.reason };
  }
  function skipLedgerIssue(payload, context) {
    const database = db();
    const row = database.prepare(`SELECT row_id, batch_id, row_number, row_status, issue_json, skip_confirmed_at
      FROM ledger_import_row WHERE batch_id=? AND row_number=?`).get(payload.batchId, payload.rowNumber);
    if (!row) throw new CommandError('NOT_FOUND', '导入异常行不存在。', { field: 'rowNumber', retryable: false });
    if (!['invalid', 'duplicate'].includes(row.row_status)) throw new CommandError('CONFLICT', '该行不是被排除的异常行，无需跳过确认。', { retryable: false });
    const now = isoNow(context);
    database.prepare('UPDATE ledger_import_row SET skip_confirmed_at=?, skip_reason=? WHERE row_id=?')
      .run(now, payload.reason || '操作员确认跳过', row.row_id);
    return { batchId: payload.batchId, rowNumber: payload.rowNumber, rowStatus: row.row_status, skipConfirmedAt: now,
      issues: parseJson(row.issue_json, []) };
  }
  function scanEntry(payload, context) {
    const database = db();
    const round = loadRound(database);
    if (!round) throw new CommandError('NOT_FOUND', '当前没有可用的盘点轮次。', { retryable: false });
    const helpers = { Inventory, parseJson, isoNow, json, Decimal, centsToString, permissionService, editLedger, persistCountEvent };
    if (payload.roundId && payload.roundId !== round.roundId) {
      throw new CommandError('CONFLICT', '扫码所选轮次已变化，本笔未保存。', { retryable: false });
    }
    const result = ScanFlow.applyScanEntry(database, round, payload, context, helpers);
    round.revision = context.revision + 1;
    persistRoundState(database, round, context);
    return result;
  }
  function editScanEntry(payload, context) {
    const database = db();
    const round = loadRound(database);
    if (!round) throw new CommandError('NOT_FOUND', '当前没有可用的盘点轮次。', { retryable: false });
    const helpers = { Inventory, parseJson, isoNow, json, Decimal, centsToString, permissionService, editLedger, persistCountEvent };
    const result = ScanFlow.applyEditScanEntry(database, round, payload, context, helpers);
    round.revision = context.revision + 1;
    persistRoundState(database, round, context);
    return result;
  }
  function deleteScanEntry(payload, context) {
    const database = db();
    const round = loadRound(database);
    if (!round) throw new CommandError('NOT_FOUND', '当前没有可用的盘点轮次。', { retryable: false });
    const helpers = { Inventory, parseJson, isoNow, json, Decimal, centsToString, permissionService, editLedger, persistCountEvent };
    const result = ScanFlow.applyDeleteScanEntry(database, round, payload, context, helpers, false);
    round.revision = context.revision + 1;
    persistRoundState(database, round, context);
    return result;
  }
  function deleteStrangerScans(payload, context) {
    const database = db();
    const round = loadRound(database);
    const pid = payload.productId;
    if (!round || round.roundId !== payload.roundId || !['open','paused'].includes(round.state)) {
      throw new CommandError('ROUND_LOCKED','当前轮次已变化或结束，不能删除扫码。');
    }
    if (payload.confirmed !== true || !round.products[pid] || round.ledgerItems[pid]) {
      throw new CommandError('VALIDATION','只允许删除本轮无账面的陌生商品扫码。');
    }
    const entries = database.prepare("SELECT * FROM scan_flow WHERE round_id=? AND product_id=? AND deleted_at IS NULL ORDER BY seq").all(round.roundId,pid);
    if (!entries.length) throw new CommandError('NOT_FOUND','没有可删除的本轮扫码。');
    const ids = new Set(entries.map(e=>e.event_id));
    if (entries.some(e=>e.source==='manual-count') ||
        (round.unknownScanEvents || []).some(e=>e.productId===pid && !e.reversedByEventId && !ids.has(e.eventId)) ||
        (round.businessEvents || []).some(e=>e.productId===pid && !['void','superseded'].includes(e.status))) {
      throw new CommandError('CONFLICT','该商品含手动盘点或营业记录，请先单独处理，未删除任何数据。');
    }
    const helpers = { Inventory, parseJson, isoNow, json, Decimal, centsToString, permissionService, editLedger, persistCountEvent };
    for (const entry of entries) ScanFlow.applyDeleteScanEntry(database,round,{...payload,entryId:entry.entry_id},context,helpers,false,true);
    const remaining = Object.values(round.coverageCells || {}).some(cell=>cell.productId===pid && cell.physicalQtyUnits>0);
    if (remaining) throw new CommandError('CONFLICT','该商品仍有非扫码实盘记录；本次操作已取消。');
    const review=round.reviews[pid];
    if(review?.reviewStatus==='reviewed'){
      review.reviewStatus='stale';
      const ev={eventId:context.createId(),requestId:context.requestId,productId:pid,reviewStatus:'stale',
        reviewBasisFingerprint:review.reviewBasisFingerprint,reviewedAt:review.reviewedAt,reviewNote:review.reviewNote,occurredAt:context.now()};
      round.reviewEvents.push(ev);persistReviewEvent(database,round,ev,context);
    }
    round.deletedStrangerScans ||= {};
    round.deletedStrangerScans[pid]=true;
    round.revision=context.revision+1;
    persistRoundState(database,round,context);
    return {roundId:round.roundId,productId:pid,deletedCount:entries.length,quantity:entries.reduce((n,e)=>n+e.quantity,0)};
  }
  function restoreScanEntry(payload, context) {
    const database = db();
    const round = loadRound(database);
    if (!round) throw new CommandError('NOT_FOUND', '当前没有可用的盘点轮次。', { retryable: false });
    const helpers = { Inventory, parseJson, isoNow, json, Decimal, centsToString, permissionService, editLedger, persistCountEvent };
    const result = ScanFlow.applyDeleteScanEntry(database, round, payload, context, helpers, true);
    round.revision = context.revision + 1;
    persistRoundState(database, round, context);
    return result;
  }
  function updateNote(payload, context) {
    const database = db();
    const id = context.createId();
    if (payload.supersedesNoteId) {
      const prior = database.prepare('SELECT scope_type,scope_id FROM note_event WHERE note_id=?').get(payload.supersedesNoteId);
      if (!prior || prior.scope_type !== payload.scopeType || prior.scope_id !== payload.scopeId) throw new CommandError('NOT_FOUND', '要替换的备注不存在或范围不匹配。', { field: 'supersedesNoteId', retryable: false });
    }
    database.prepare('INSERT INTO note_event(note_id,scope_type,scope_id,note_text,request_id,created_at,supersedes_note_id) VALUES(?,?,?,?,?,?,?)')
      .run(id, payload.scopeType, payload.scopeId, payload.noteText, payload.requestId, isoNow(context), payload.supersedesNoteId ?? null);
    return { noteId: id, scopeType: payload.scopeType, scopeId: payload.scopeId };
  }
  function reopenRound(payload, context) {
    assertWrite('reopenRound');
    const database = db();
    return Records.reopenArchivedRound(database, payload, context, { loadRound, persistRoundState, balancesForRound });
  }
  async function exportReport(payload, context) {
    const database = db();
    let output, fileName;
    if (payload.kind === 'stock') {
      const locationId = Object.hasOwn(payload, 'locationId') ? payload.locationId : undefined;
      if (locationId != null && locationId !== undefined && !database.prepare('SELECT 1 FROM location WHERE location_id=? AND is_active=1').get(locationId)) {
        throw new CommandError('NOT_FOUND', '指定货位不存在或已停用。', { field: 'locationId', retryable: false });
      }
      const rows = actualLocations(database, locationId);
      const selectedLocationName = locationId === undefined ? '全部货位' : locationId === null ? '未分配货位' :
        database.prepare('SELECT name FROM location WHERE location_id=?').get(locationId)?.name || locationId;
      output = await stockExcelBuffer(rows, selectedLocationName);
      fileName = `羽落星城盘点-按货位库存-${selectedLocationName}-${new Date().toISOString().slice(0,10)}.xlsx`;
    } else if (payload.kind === 'ledger') {
      const batch = database.prepare('SELECT snapshot_id FROM ledger_snapshot ORDER BY created_at DESC LIMIT 1').get();
      if (!batch) throw new CommandError('NOT_FOUND', '没有可导出的账簿。', { retryable: false });
      const rows = database.prepare(`SELECT product.product_id AS productId, product.product_name AS productName, product.sku_code AS skuCode,
        barcode_alias.barcode, item.quantity_milli AS ledgerQtyMilli, item.retail_price_decimal AS retailPrice,
        item.cost_price_decimal AS costPrice, item.source_category AS category
        FROM ledger_snapshot_item item JOIN product ON product.product_id=item.product_id
        LEFT JOIN barcode_alias ON barcode_alias.product_id=product.product_id AND barcode_alias.status='active'
        WHERE item.snapshot_id=? ORDER BY product.product_name`).all(batch.snapshot_id);
      output = Buffer.from(`\uFEFF${csvForLedger(rows)}`, 'utf8');
      fileName = `羽落星城盘点-账簿-${new Date().toISOString().slice(0,10)}.csv`;
    } else {
      const round = loadRound(database, payload.roundId) || activeRoundOrFail(database, null);
      const report = buildReport(round, { kind: payload.kind, filters: payload.filters || {}, scope: payload.scope || {} });
      output = Buffer.from(await createExcelBuffer(report));
      fileName = `羽落星城盘点-${payload.kind === 'round-workbook' ? '轮次明细' : '轮次总结'}-${round.roundId}.xlsx`;
    }
    const directory = path.join(path.dirname(databaseManager.filePath || process.cwd()), 'exports');
    await fs.mkdir(directory, { recursive: true });
    const safeName = fileName.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_');
    const filePath = path.join(directory, safeName);
    await fs.writeFile(filePath, output);
    const sha256 = createHash('sha256').update(output).digest('hex');
    database.prepare('INSERT INTO export_event(export_id,request_id,export_kind,round_id,source_revision,file_name,file_sha256,created_at) VALUES(?,?,?,?,?,?,?,?)')
      .run(context.createId(), payload.requestId, payload.kind, payload.roundId ?? null, context.revision, safeName, sha256, isoNow(context));
    return { fileName: safeName, filePath, sourceRevision: context.revision, sha256 };
  }

  return Object.freeze({
    readModel, readRound, previewLedger, commitLedger,
    pauseRound: roundCommand('pauseRound'), resumeRound: roundCommand('resumeRound'), voidRound: roundCommand('voidRound'),
    scan: roundCommand('scan'), adjustCount: roundCommand('adjustCount'),
    transferLocation: locations.transferLocation,
    recordMovement: roundCommand('recordMovement'), recordServiceCount: roundCommand('recordServiceCount'),
    createHold: roundCommand('createHold'), resolveHold: roundCommand('resolveHold'),
    reviewItem: roundCommand('reviewItem'), resolveUnmatched: roundCommand('resolveUnmatched'),
    finishRound: roundCommand('finishRound'), adjustInventoryBalance, updateProduct, updateCategory, updateNote, editLedger, skipLedgerIssue, updateEditLogReason,
    scanEntry, editScanEntry, deleteScanEntry, restoreScanEntry, deleteStrangerScans,
    exportReport, deleteArchive: archive.deleteArchive, reopenRound, resetOperationalData: reset.resetOperationalData
  });
}
function csvForLedger(rows) {
  const headers = [['productId','商品ID'],['productName','商品名称'],['skuCode','货号'],['barcode','条码'],['category','分类'],['ledgerQtyMilli','账面数量(千分单位)'],['retailPrice','零售价'],['costPrice','成本价']];
  const quote = value => { if (value == null) return ''; const text=String(value); return /[",\r\n]/.test(text) ? `"${text.replace(/"/g,'""')}"` : text; };
  return `${headers.map(([,label])=>quote(label)).join(',')}\r\n${rows.map(row=>headers.map(([key])=>quote(row[key])).join(',')).join('\r\n')}\r\n`;
}

module.exports = { createDomainServices, csvForLedger, csvForStock, rowsFromDelimited };

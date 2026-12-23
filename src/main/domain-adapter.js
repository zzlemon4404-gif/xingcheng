'use strict';

const { createHash, randomUUID } = require('node:crypto');
const Inventory = require('../domain/inventory');
const Decimal = require('../domain/decimal');
const { previewLedgerFile, commitLedgerPreview } = require('../import-export/ledger');
const { buildReport, writeExcelFile } = require('../import-export/report');
const { CommandError } = require('./errors');
const { createLocationService } = require('./location-service');
const { buildRoundArchiveSnapshot, normalizeArchiveSnapshot, filterArchivePage } = require('../domain/archive-snapshot');

const ROUND_COMMANDS = new Set([
  'pauseRound', 'resumeRound', 'voidRound', 'scan', 'adjustCount', 'transferLocation',
  'recordMovement', 'reviewItem', 'recordServiceCount', 'createHold', 'resolveHold',
  'resolveUnmatched', 'finishRound'
]);
const VIEW_NAMES = ['workbench', 'inventory', 'scan', 'ledger', 'reconcile', 'records'];
const COUNT_EVENT_TYPES = new Set(['scan', 'append', 'set-total', 'confirm-zero', 'reverse', 'restore', 'location-delete', 'location-restore']);
const MOVEMENT_EVENT_TYPES = new Set(['sale', 'hold', 'return', 'receipt', 'transfer-in', 'transfer-out', 'loss', 'other', 'reverse']);
const UNASSIGNED = '__unassigned__';

function safeJson(value, fallback = null) {
  try { return value == null ? fallback : JSON.parse(value); } catch { return fallback; }
}
function asBytes(value) {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof ArrayBuffer) return Buffer.from(value);
  if (ArrayBuffer.isView(value)) return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  throw new CommandError('VALIDATION', '文件数据格式无效。', { field: 'fileData', retryable: false });
}
function id(prefix) { return `${prefix}-${randomUUID()}`; }
function getProductRows(db) {
  const aliases = new Map();
  for (const row of db.prepare("SELECT barcode, product_id FROM barcode_alias WHERE product_id IS NOT NULL AND status = 'active'").all()) {
    if (!aliases.has(row.product_id)) aliases.set(row.product_id, []);
    aliases.get(row.product_id).push(row.barcode);
  }
  return db.prepare('SELECT * FROM product ORDER BY product_id').all().map(row => {
    const metadata = safeJson(row.metadata_json, {}) || {};
    const category = row.category_id ? db.prepare('SELECT name FROM category WHERE category_id = ?').get(row.category_id) : null;
    const locationIds = db.prepare('SELECT location_id FROM product_location_balance WHERE product_id = ? AND quantity_units > 0 ORDER BY location_id')
      .all(row.product_id).map(item => item.location_id).filter(value => value !== UNASSIGNED);
    const barcode = aliases.get(row.product_id)?.[0] ?? metadata.barcode ?? row.sku_code ?? '';
    return {
      productId: row.product_id, barcode, barcodeAliases: aliases.get(row.product_id) ?? [], skuCode: row.sku_code,
      productName: row.product_name, productKind: row.product_kind, identityStatus: metadata.identityStatus === 'verified' ? 'verified' : 'unverified',
      categoryId: row.category_id, categoryPath: metadata.categoryPath ?? category?.name ?? null,
      locationIds, locationKnowledge: metadata.locationKnowledge === 'known' ? 'known' : locationIds.length ? 'known' : 'unknown'
    };
  });
}
function getLocations(db) {
  return db.prepare("SELECT location_id AS locationId, name, location_type AS locationType, scene_ref AS sceneRef FROM location WHERE is_active = 1 ORDER BY location_id")
    .all().map(location => ({ ...location, locationType: location.locationType === 'physical' ? 'shelf' : location.locationType }));
}
function getCategories(db) {
  return db.prepare('SELECT category_id AS categoryId, name, sort_order AS sortOrder FROM category WHERE is_active = 1 ORDER BY sort_order, category_id').all();
}
function getBalances(db) {
  const map = {};
  for (const row of db.prepare('SELECT * FROM inventory_balance ORDER BY product_id').all()) {
    const locations = {};
    for (const location of db.prepare('SELECT location_id, quantity_units FROM product_location_balance WHERE product_id = ?').all(row.product_id)) {
      locations[location.location_id === UNASSIGNED ? null : location.location_id] = location.quantity_units;
    }
    map[row.product_id] = {
      physicalQtyUnits: row.quantity_units, state: row.state, sourceRoundId: row.source_round_id,
      sourceSnapshotId: row.source_snapshot_id, confirmedAt: row.confirmed_at, updatedAt: row.updated_at,
      pendingReason: row.pending_reason, locationBalances: locations
    };
  }
  return map;
}
function latestSnapshotId(db) {
  return db.prepare('SELECT snapshot_id FROM ledger_snapshot ORDER BY created_at DESC, snapshot_id DESC LIMIT 1').get()?.snapshot_id ?? null;
}
function loadRound(db, roundId) {
  const row = roundId
    ? db.prepare('SELECT round_id, status FROM inventory_round WHERE round_id = ?').get(roundId)
    : db.prepare("SELECT round_id, status FROM inventory_round WHERE status IN ('open','paused') ORDER BY started_at DESC LIMIT 1").get();
  if (!row) return null;
  if (row.status === 'completed') {
    const frozen = db.prepare('SELECT frozen_revision, round_payload_json FROM round_snapshot WHERE round_id = ?').get(row.round_id);
    const round = safeJson(frozen?.round_payload_json, null);
    const archiveSnapshot = normalizeArchiveSnapshot(round?.archiveSnapshot ?? round?.archive, row.round_id);
    if (!round || round.roundId !== row.round_id || round.state !== 'completed' || !archiveSnapshot) {
      throw new CommandError('STORAGE', '已完成轮次缺少完整的 version 1 冻结快照。', { retryable: false });
    }
    round.archiveSnapshot = archiveSnapshot;
    round.revision = frozen.frozen_revision;
    return round;
  }
  const state = db.prepare('SELECT state_json FROM inventory_round_state WHERE round_id = ?').get(row.round_id);
  return state ? safeJson(state.state_json, null) : null;
}
function latestVisibleArchiveId(db) {
  return db.prepare('SELECT archive_id FROM visible_round_archive ORDER BY frozen_at DESC, archive_id DESC LIMIT 1').get()?.archive_id ?? null;
}
function visibleArchives(db) {
  return db.prepare(`SELECT archive_id AS roundId, round_name AS name, frozen_revision AS frozenRevision,
    frozen_at AS frozenAt, summary_json AS summaryJson FROM visible_round_archive ORDER BY frozen_at DESC, archive_id DESC`).all()
    .map(item => ({ ...item, summary: safeJson(item.summaryJson, {}) }));
}
function categoryPathMap(db) {
  const categories = db.prepare('SELECT category_id, parent_id, name FROM category').all();
  const byId = new Map(categories.map(item => [item.category_id, item]));
  const pathFor = id => {
    const names = []; const seen = new Set(); let current = byId.get(id);
    while (current && !seen.has(current.category_id)) {
      seen.add(current.category_id); names.unshift(current.name); current = current.parent_id ? byId.get(current.parent_id) : null;
    }
    return names.join('/');
  };
  return pathFor;
}
function syntheticRound(db, revision, roundId) {
  const products = getProductRows(db);
  const snapshotId = latestSnapshotId(db);
  const ledgerItems = snapshotId ? db.prepare(`SELECT item.*, product.sku_code, product.product_name, product.category_id,
      product.product_kind FROM ledger_snapshot_item AS item JOIN product ON product.product_id=item.product_id
      WHERE item.snapshot_id=? ORDER BY item.product_id`).all(snapshotId).map(item => ({
        productId: item.product_id, barcode: products.find(product => product.productId === item.product_id)?.barcode ?? '',
        skuCode: item.sku_code, productName: item.product_name, categoryId: item.category_id, productKind: item.product_kind,
        bookQtyMilli: item.quantity_milli, retailPriceDecimal: item.retail_price_decimal,
        costPriceDecimal: item.cost_price_decimal, currencyCode: item.currency_code,
        rawRow: safeJson(item.product_fields_json, null)
      })) : [];
  const locations = getLocations(db);
  const categories = getCategories(db);
  const pathFor = categoryPathMap(db);
  for (const product of products) product.categoryPath ??= product.categoryId ? pathFor(product.categoryId) : null;
  return Inventory.createRound({
    roundId: roundId || `READ-${randomUUID()}`, snapshotId, roundName: '当前库存', scopeType: 'all-store',
    ledgerItems, products, locationIds: locations.filter(item => item.locationType === 'shelf').map(item => item.locationId),
    locations, categories, scopes: [{ scopeId: 'whole', scopeType: 'custom', label: '全店', status: 'open' }],
    previousActualInventory: getBalances(db), startedAt: new Date(0), revision
  });
}
function upsertRoundRow(db, round, timestamp, { finishing = false } = {}) {
  const completed = round.state === 'completed';
  const voided = round.state === 'voided';
  const status = completed ? 'completed' : voided ? 'voided' : round.state;
  const existing = db.prepare('SELECT round_id FROM inventory_round WHERE round_id = ?').get(round.roundId);
  if (!existing) {
    db.prepare(`INSERT INTO inventory_round(round_id,round_name,ledger_snapshot_id,status,scope_type,scope_json,started_at,
      paused_at,finished_at,voided_at,void_reason,created_revision,finished_revision,finish_request_id)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(round.roundId, round.roundName, round.snapshotId, status, round.scopeType,
      JSON.stringify(round.scopes), round.startedAt, round.pausedAt ?? null, round.completedAt ?? null, round.voidedAt ?? null,
      round.voidReason ?? null, round.revision, completed ? round.revision : null, round.finishRequestId ?? null);
  } else if (finishing || !['completed','voided'].includes(db.prepare('SELECT status FROM inventory_round WHERE round_id=?').get(round.roundId).status)) {
    db.prepare(`UPDATE inventory_round SET status=?,scope_json=?,paused_at=?,finished_at=?,voided_at=?,void_reason=?,
      finished_revision=?,finish_request_id=? WHERE round_id=?`).run(status, JSON.stringify(round.scopes), round.pausedAt ?? null,
      round.completedAt ?? null, round.voidedAt ?? null, round.voidReason ?? null, completed ? round.revision : null,
      round.finishRequestId ?? null, round.roundId);
  }
  db.prepare(`INSERT INTO inventory_round_state(round_id,state_json,updated_at) VALUES (?,?,?)
    ON CONFLICT(round_id) DO UPDATE SET state_json=excluded.state_json,updated_at=excluded.updated_at`)
    .run(round.roundId, JSON.stringify(round), timestamp);
  for (const scope of round.scopes) {
    db.prepare(`INSERT INTO round_scope(scope_id,round_id,scope_type,scope_ref,label,status,location_id,category_id,evidence_json,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(scope_id) DO UPDATE SET label=excluded.label,status=excluded.status,
      evidence_json=excluded.evidence_json,completed_at=CASE WHEN excluded.status='completed' THEN excluded.created_at ELSE round_scope.completed_at END`)
      .run(scope.scopeId, round.roundId, scope.scopeType, scope.scopeRef ?? null, scope.label, scope.status,
        scope.locationId ?? null, scope.categoryId ?? null, '{}', round.startedAt);
  }
}
function ensureDomainProducts(db, round, timestamp) {
  for (const category of round.categories) {
    db.prepare(`INSERT INTO category(category_id,name,sort_order,is_active,created_at,updated_at) VALUES (?,?,?,1,?,?)
      ON CONFLICT(category_id) DO UPDATE SET name=excluded.name,sort_order=excluded.sort_order,updated_at=excluded.updated_at`)
      .run(category.categoryId, category.name ?? category.categoryName ?? category.categoryId, category.sortOrder ?? 0, timestamp, timestamp);
  }
  for (const productId of round.productIds) {
    const product = round.products[productId];
    if (!product) continue;
    db.prepare(`INSERT INTO product(product_id,sku_code,product_name,category_id,product_kind,is_service,metadata_json,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(product_id) DO UPDATE SET sku_code=COALESCE(excluded.sku_code,product.sku_code),
      product_name=excluded.product_name,category_id=COALESCE(excluded.category_id,product.category_id),
      product_kind=excluded.product_kind,is_service=excluded.is_service,metadata_json=excluded.metadata_json,updated_at=excluded.updated_at`)
      .run(product.productId, product.skuCode ?? null, product.productName ?? product.productId, product.categoryId ?? null,
        product.productKind, product.productKind === 'service' ? 1 : 0,
        JSON.stringify({ identityStatus: product.identityStatus, locationKnowledge: product.locationKnowledge, categoryPath: product.categoryPath }), timestamp, timestamp);
    const aliasStatus = product.identityStatus === 'verified' ? 'active' : 'pending';
    const persistAlias = (barcode, sourceType) => {
      if (!barcode) return;
      const insert = aliasStatus === 'pending'
        ? `INSERT OR IGNORE INTO barcode_alias(barcode,barcode_raw,namespace,product_id,status,source_type,created_at)
          VALUES (?,?, 'store',?,?,?,?)`
        : `INSERT INTO barcode_alias(barcode,barcode_raw,namespace,product_id,status,source_type,created_at)
          VALUES (?,?, 'store',?,?,?,?) ON CONFLICT(barcode) DO UPDATE SET product_id=excluded.product_id,status='active'`;
      db.prepare(insert).run(barcode, barcode, product.productId, aliasStatus, sourceType, timestamp);
    };
    if (product.barcode) {
      persistAlias(product.barcode, 'ledger');
    }
    for (const alias of product.barcodeAliases || []) {
      if (!alias || alias === product.barcode) continue;
      persistAlias(alias, 'confirmed-alias');
    }
  }
}
function persistCoverage(db, round, timestamp) {
  db.prepare('DELETE FROM round_product_coverage WHERE round_id=?').run(round.roundId);
  let index = 0;
  for (const cell of Object.values(round.coverageCells)) {
    const scopeId = cell.scopeId || round.scopes[0]?.scopeId;
    if (!scopeId) continue;
    const product = round.products[cell.productId];
    const locationId = cell.locationId;
    const coverageState = cell.verifiedComplete ? 'complete' : cell.physicalQtyUnits == null ? 'unseen' : 'partial';
    const coverageId = `COV-${createHash('sha1').update(`${round.roundId}|${cell.productId}|${locationId ?? ''}`).digest('hex').slice(0,24)}`;
    db.prepare(`INSERT INTO round_product_coverage(coverage_id,round_id,scope_id,product_id,location_id,coverage_state,
      counted_quantity_units,is_unassigned,verified_complete,evidence_json,verified_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(coverageId, round.roundId, scopeId, cell.productId, locationId, coverageState, cell.physicalQtyUnits ?? 0,
        locationId === null && product?.locationKnowledge === 'known' ? 1 : 0, cell.verifiedComplete ? 1 : 0,
        JSON.stringify({ lastEventId: cell.lastEventId ?? null }), cell.completedAt ?? null, timestamp);
    index += 1;
  }
}
function persistEvents(db, round) {
  const insertCount = db.prepare(`INSERT OR IGNORE INTO count_event(event_id,round_id,scope_id,product_id,barcode_raw,event_type,
    quantity_units,location_id,original_event_id,request_id,review_status,pending_reason,occurred_at,recorded_at,details_json)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  for (const event of [...round.countEvents, ...round.unknownScanEvents]) {
    const eventType = event.eventType || 'scan';
    if (!COUNT_EVENT_TYPES.has(eventType)) continue;
    const scopeId = event.scopeId || round.scopes[0]?.scopeId;
    if (!scopeId) continue;
    const reviewStatus = ['pending','rejected'].includes(event.reviewStatus) ? event.reviewStatus : event.reviewStatus === 'unreviewed' ? 'pending' : 'confirmed';
    insertCount.run(event.eventId, round.roundId, scopeId, event.productId ?? null, event.barcodeRaw ?? '', eventType,
      event.physicalQtyUnits ?? 0, event.locationId ?? null, event.originalEventId ?? null, event.requestId || event.eventId,
      reviewStatus, event.pendingReason ?? null, event.occurredAt || round.startedAt, event.recordedAt || event.occurredAt || round.startedAt,
      JSON.stringify(event));
  }
  const insertBusiness = db.prepare(`INSERT OR IGNORE INTO business_event(event_id,round_id,scope_id,product_id,barcode_raw,event_type,status,
    quantity_units,source_type,source_document_key,related_event_id,reverses_event_id,physical_at,ledger_at,recorded_at,
    is_in_count_projection,location_id,pending_reason,evidence_json,request_id)
    VALUES (?,?,?,?,?,? ,? ,?,'manual',?,?,?,?,?,?,?,?,?,?,?)`);
  for (const event of round.businessEvents) {
    const type = MOVEMENT_EVENT_TYPES.has(event.eventType) ? event.eventType : event.movementType;
    if (!MOVEMENT_EVENT_TYPES.has(type)) continue;
    const reverse = type === 'reverse';
    const saleFromHold = type === 'sale' && event.originalEventId ? event.originalEventId : null;
    insertBusiness.run(event.eventId, round.roundId, event.scopeId ?? null, event.productId ?? null, event.barcodeRaw ?? null,
      type, ['confirmed','pending','void','superseded'].includes(event.status) ? event.status : 'pending', event.physicalQtyUnits ?? 0,
      event.sourceDocumentKey ?? null, saleFromHold, reverse ? event.originalEventId : null, event.physicalAt ?? event.occurredAt ?? null,
      event.ledgerAt ?? null, event.recordedAt ?? event.occurredAt ?? round.startedAt, event.isInCountProjection ? 1 : 0,
      event.locationId ?? null, event.pendingReason ?? null, JSON.stringify(event), event.requestId || event.eventId);
  }
  const insertService = db.prepare(`INSERT OR IGNORE INTO service_count_event(event_id,round_id,product_id,barcode_raw,quantity_units,
    request_id,review_status,recorded_at,details_json) VALUES (?,?,?,?,?,?,?,?,?)`);
  for (const event of round.serviceEvents) insertService.run(event.eventId, round.roundId, event.productId ?? null,
    event.barcodeRaw ?? '', event.physicalQtyUnits ?? 0, event.requestId || event.eventId,
    ['confirmed','pending','rejected'].includes(event.reviewStatus) ? event.reviewStatus : 'pending',
    event.recordedAt || event.occurredAt || round.startedAt, JSON.stringify(event));
  const insertReview = db.prepare(`INSERT OR IGNORE INTO review_event(review_id,round_id,product_id,event_id,review_status,evidence_revision,
    evidence_hash,review_fingerprint,mark,tags_json,note,reviewer,created_at,request_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  for (const event of round.reviewEvents) {
    if (!round.products[event.productId]) continue;
    const status = ['pending','approved','rejected','invalidated'].includes(event.reviewStatus) ? event.reviewStatus : 'pending';
    const digest = event.reviewBasisFingerprint || event.reviewFingerprint || '';
    insertReview.run(event.eventId || id('REVIEW'), round.roundId, event.productId, event.eventId === event.productId ? null : event.eventId,
      status, round.revision, digest || '-', digest || '-', event.mark ?? null, JSON.stringify(event.tags ?? []), event.reviewNote ?? null,
      'local-user', event.occurredAt || event.reviewedAt || round.startedAt, event.requestId || id('REQUEST'));
  }
  for (const event of round.unknownScanEvents) {
    if (!event.resolvedProductId || !round.products[event.resolvedProductId]) continue;
    db.prepare(`INSERT OR IGNORE INTO unmatched_resolution_event(resolution_id,count_event_id,product_id,request_id,identity_fingerprint,created_at)
      VALUES (?,?,?,?,?,?)`).run(id('RESOLVE'), event.eventId, event.resolvedProductId, event.requestId || event.eventId,
      createHash('sha256').update(`${event.eventId}|${event.resolvedProductId}`).digest('hex'), event.resolvedAt || event.recordedAt || round.startedAt);
  }
}
function moneyCents(value) {
  if (value == null) return null;
  return Decimal.quantityPriceCents(1000, value);
}
function saveFinishSnapshot(db, round, response, timestamp) {
  const archiveSnapshot = normalizeArchiveSnapshot(buildRoundArchiveSnapshot(db, round), round.roundId);
  if (!archiveSnapshot) throw new CommandError('STORAGE', '无法构建完整的 version 1 冻结快照。', { retryable: false });
  round.archiveSnapshot = archiveSnapshot;
  const archivePayload = JSON.stringify(round);
  const records = archiveSnapshot.pageSnapshots.records;
  const summary = records.summary ?? {};
  db.prepare(`INSERT INTO round_snapshot(round_id,frozen_revision,frozen_at,round_payload_json,summary_json)
    VALUES (?,?,?,?,?)`).run(round.roundId, round.revision, timestamp, archivePayload, JSON.stringify(summary));
  const rows = records.rows || [];
  const insertItem = db.prepare(`INSERT INTO round_snapshot_item(round_id,product_id,ledger_quantity_milli,expected_quantity_milli,
    counted_quantity_units,coverage_state,difference_quantity_milli,review_state,stock_sync_state,retail_price_cents,
    cost_price_cents,currency_code,product_fields_json) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const synced = new Set(response.data.syncedProductIds || []);
  const pending = new Set(response.data.preservedPendingProductIds || []);
  const excluded = new Set(response.data.excludedServiceProductIds || []);
  for (const row of rows) {
    const product = round.products[row.productId] || {};
    const ledger = round.ledgerItems[row.productId] || {};
    const state = synced.has(row.productId) ? 'synced' : excluded.has(row.productId) ? 'service-excluded' :
      pending.has(row.productId) ? 'preserved-pending' : 'not-in-scope';
    insertItem.run(round.roundId, row.productId, row.bookQtyMilli ?? 0, row.expectedQtyMilli ?? null,
      row.physicalQtyUnits ?? null, row.coverage ?? 'unseen', row.diffQtyMilli ?? null, row.reviewStatus ?? 'none', state,
      moneyCents(ledger.retailPriceDecimal), moneyCents(ledger.costPriceDecimal), ledger.currencyCode ?? 'CNY', JSON.stringify(product));
  }
  for (const productId of response.data.syncedProductIds || []) {
    const value = round.postFinishActualInventory?.[productId];
    const physicalQtyUnits = Number.isSafeInteger(value) ? value : value?.physicalQtyUnits;
    if (!Number.isSafeInteger(physicalQtyUnits) || physicalQtyUnits < 0) throw new CommandError('STORAGE', '结轮同步库存数量无效；本次操作已回滚。');
    const before = db.prepare('SELECT quantity_units FROM inventory_balance WHERE product_id=?').get(productId)?.quantity_units ?? null;
    db.prepare(`INSERT INTO inventory_balance(product_id,quantity_units,state,source_round_id,source_snapshot_id,confirmed_at,updated_at,pending_reason)
      VALUES (?,?, 'confirmed', ?, ?, ?, ?, NULL) ON CONFLICT(product_id) DO UPDATE SET quantity_units=excluded.quantity_units,
      state='confirmed',source_round_id=excluded.source_round_id,source_snapshot_id=excluded.source_snapshot_id,
      confirmed_at=excluded.confirmed_at,updated_at=excluded.updated_at,pending_reason=NULL`)
      .run(productId, physicalQtyUnits, round.roundId, round.snapshotId, timestamp, timestamp);
    db.prepare(`INSERT INTO inventory_balance_event(balance_event_id,product_id,round_id,previous_quantity_units,new_quantity_units,
      event_type,request_id,created_at,details_json) VALUES (?,?,?,?,?,'round-finish-sync',?,?,?)`)
      .run(id('BALANCE'), productId, round.roundId, before, physicalQtyUnits, round.finishRequestId || round.roundId, timestamp,
        JSON.stringify({ syncedByRound: round.roundId }));
  }
  db.prepare('UPDATE inventory_round_state SET state_json=?,updated_at=? WHERE round_id=?')
    .run(JSON.stringify(round), timestamp, round.roundId);
}
function persistRound(db, round, context, result) {
  const timestamp = context.now();
  ensureDomainProducts(db, round, timestamp);
  upsertRoundRow(db, round, timestamp, { finishing: result.data?.state === 'completed' });
  persistCoverage(db, round, timestamp);
  persistEvents(db, round);
  if (result.data?.state === 'completed' && !db.prepare('SELECT 1 FROM round_snapshot WHERE round_id=?').get(round.roundId)) {
    saveFinishSnapshot(db, round, result, timestamp);
  }
}
function insertLedgerCommit(db, preview, round, context, fileData) {
  const now = context.now();
  const digest = createHash('sha256').update(asBytes(fileData)).digest('hex');
  const batchId = id('BATCH');
  const snapshotId = round.snapshotId;
  db.prepare(`INSERT INTO ledger_import_batch(batch_id,source_name,source_sha256,exported_at,imported_at,row_count,
    accepted_row_count,pending_row_count,status,mapping_json,committed_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
    .run(batchId, preview.sourceName || 'ledger.xlsx', digest, preview.exportedAt ?? null, now, preview.totalRows,
      preview.acceptedRows, preview.pendingRows, 'committed', '{}', now);
  db.prepare(`INSERT INTO ledger_snapshot(snapshot_id,batch_id,created_at,exported_at,row_count,snapshot_revision) VALUES (?,?,?,?,?,?)`)
    .run(snapshotId, batchId, now, preview.exportedAt ?? null, preview.rows.length, round.revision);
  // Establish round and product parents before dependent import-row and snapshot-item foreign keys.
  persistRound(db, round, context, { data: { state: 'open' } });
  const rowIdByKey = new Map();
  const insertRow = db.prepare(`INSERT INTO ledger_import_row(row_id,batch_id,row_number,raw_row_json,raw_barcode,barcode_preserved,
    product_id,quantity_decimal,quantity_milli,retail_price_decimal,cost_price_decimal,source_category,row_status,issue_json)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  for (const row of preview.rows) {
    const product = Object.values(round.products).find(item =>
      (row.normalized.skuCode && item.skuCode === row.normalized.skuCode) ||
      (row.normalized.barcode && (item.barcode === row.normalized.barcode || item.barcodeAliases.includes(row.normalized.barcode))));
    const rowId = id('ROW');
    if (product) rowIdByKey.set(product.productId, rowId);
    insertRow.run(rowId, batchId, row.rowNumber, JSON.stringify(row.rawRow), row.normalized.barcode,
      row.normalized.barcode, product?.productId ?? null,
      row.rawRow ? String(row.rawRow['库存数量'] ?? row.rawRow['数量'] ?? '') || null : null,
      row.normalized.bookQtyMilli, row.normalized.retailPriceDecimal, row.normalized.costPriceDecimal,
      row.normalized.categoryPath, row.status, JSON.stringify(row.issues));
  }
  const insertItem = db.prepare(`INSERT INTO ledger_snapshot_item(snapshot_id,product_id,source_row_id,quantity_milli,retail_price_cents,
    cost_price_cents,retail_price_decimal,cost_price_decimal,currency_code,source_category,product_fields_json) VALUES (?,?,?,?,?,?,?,?,?,?,?)`);
  for (const item of Object.values(round.ledgerItems)) {
    insertItem.run(snapshotId, item.productId, rowIdByKey.get(item.productId) ?? null, item.bookQtyMilli ?? 0,
      moneyCents(item.retailPriceDecimal), moneyCents(item.costPriceDecimal), item.retailPriceDecimal,
      item.costPriceDecimal, item.currencyCode || 'CNY', item.categoryPath ?? null, JSON.stringify({
        productName: item.productName, skuCode: item.skuCode, barcode: item.barcode, rawRow: item.rawRow ?? null
      }));
  }
  return { roundId: round.roundId, snapshotId, acceptedRows: preview.acceptedRows, pendingRows: preview.pendingRows,
    totalRows: preview.totalRows, state: round.state };
}
function createDomainServices({ databaseManager, userDataPath = process.cwd() }) {
  const previews = new Map();
  const locationService = createLocationService();

  function readModel(payload, context) {
    let round = payload.roundId ? loadRound(context.db, payload.roundId) :
      payload.view === 'records' ? loadRound(context.db, latestVisibleArchiveId(context.db)) : loadRound(context.db);
    if (!round) {
      if (payload.view === 'records') return { ok: false, error: { code: 'NOT_FOUND', message: '没有可读取的历史归档。', retryable: false } };
      round = syntheticRound(context.db, context.revision);
    }
    if (round.state !== 'completed') round.revision = context.revision;
    const filters = payload.filters || {};
    if (round.state === 'completed') {
      const pageSnapshot = round.archiveSnapshot?.pageSnapshots?.[payload.view];
      if (!pageSnapshot) throw new CommandError('STORAGE', `归档缺少 ${payload.view} 页冻结快照。`, { retryable: false });
      const result = filterArchivePage(pageSnapshot, filters);
      result.archiveSnapshot = structuredClone(round.archiveSnapshot);
      if (payload.view === 'records') {
        result.frozenRows = structuredClone(round.archiveSnapshot.pageSnapshots.records.rows || []);
        result.availableArchives = visibleArchives(context.db);
      }
      return result;
    }
    const result = Inventory.makeReadModel(round, payload.view, { filters });
    if (result?.ok === false) return result;
    if (payload.view !== 'records') result.locations = context.db.prepare("SELECT location_id AS locationId, name, location_type AS locationType, scene_ref AS sceneRef FROM location WHERE is_active = 1 AND location_type != 'unassigned' ORDER BY name").all();
    result.products = result.products.map(product => ({ ...product, reviewFingerprint: Inventory.basisFingerprint(round, product.productId) }));
    if (payload.view === 'scan') {
      result.events = {
        countEvents: structuredClone(round.countEvents || []),
        unknownScanEvents: structuredClone(round.unknownScanEvents || []),
        serviceEvents: structuredClone(round.serviceEvents || []),
        businessEvents: structuredClone(round.businessEvents || []),
        reviewEvents: structuredClone(round.reviewEvents || []),
        locationTransferEvents: structuredClone(round.locationTransferEvents || []),
        noteEvents: structuredClone(round.noteEvents || []),
        inventoryBalanceEvents: structuredClone(round.inventoryBalanceEvents || [])
      };
    }
    if (payload.view === 'records') result.availableArchives = visibleArchives(context.db);
    return result;
  }
  function readRound(payload, context) {
    const round = loadRound(context.db, payload.roundId);
    if (!round) throw new CommandError('NOT_FOUND', '盘点轮次不存在或尚无可读取快照。', { field: 'roundId', retryable: false });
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
  async function previewLedger(payload, context) {
    const fileData = asBytes(payload.fileData);
    const preview = await previewLedgerFile(fileData, {
      fileName: payload.fileName, mapping: payload.mapping || {}, catalog: getProductRows(context.db)
    });
    previews.set(preview.previewToken, { preview, fileData: Buffer.from(fileData) });
    const { rows, ...publicPreview } = preview;
    return publicPreview;
  }
  function commitLedger(payload, context) {
    const staged = previews.get(payload.previewToken);
    if (!staged) throw new CommandError('NOT_FOUND', '导入预览已失效，请重新选择文件并预览。', { field: 'previewToken', retryable: false });
    if (context.db.prepare("SELECT 1 FROM inventory_round WHERE status IN ('open','paused')").get()) {
      throw new CommandError('CONFLICT', '请先完成或处理当前盘点轮次，再导入下一轮账面。', { retryable: true });
    }
    const currentProducts = getProductRows(context.db);
    const locations = getLocations(context.db);
    const categories = getCategories(context.db);
    const scopes = [{ scopeId: 'whole', scopeType: 'custom', label: '全店盘点', status: 'open' }];
    const roundId = id('ROUND');
    const snapshotId = id('SNAPSHOT');
    const committed = commitLedgerPreview(staged.preview, {
      roundId, snapshotId, roundName: payload.roundName || staged.preview.sourceName,
      products: currentProducts, locationIds: locations.filter(item => item.locationType === 'shelf').map(item => item.locationId),
      locations, categories, scopes, previousActualInventory: getBalances(context.db), startedAt: context.now(),
      revision: context.revision + 1, createId: context.createId
    });
    if (!committed.ok) return committed;
    const round = committed.data.round;
    const data = insertLedgerCommit(context.db, staged.preview, round, context, staged.fileData);
    const consumePreview = () => previews.delete(payload.previewToken);
    if (typeof context.onCommit === 'function') context.onCommit(consumePreview);
    else consumePreview();
    return { ...committed, data };
  }
  function runRoundCommand(command, payload, context) {
    const round = loadRound(context.db, payload.roundId);
    if (!round && command === 'transferLocation' && payload.roundId === undefined) {
      return locationService.transferLocation(payload, context);
    }
    if (!round) throw new CommandError('NOT_FOUND', '当前没有可操作的盘点轮次。', { field: 'roundId', retryable: false });
    round.revision = context.revision;
    let result = Inventory.executeRoundCommand(round, command, payload, {
      now: context.now, createId: context.createId,
      ...(command === 'finishRound' ? { currentBalances: getBalances(context.db) } : {})
    });
    if (command === 'transferLocation') {
      if (!result.response.ok) return result.response;
      const transfer = locationService.transferLocation(payload, context);
      if (transfer?.ok === false) return transfer;
    }
    if (!result.response.ok) return result.response;
    const changedRound = result.round;
    if (command === 'finishRound') {
      const views = {};
      for (const view of VIEW_NAMES) {
        const projection = Inventory.makeReadModel(changedRound, view);
        if (projection?.ok) {
          if (view === 'inventory' || view === 'records') {
            projection.data.previousActualInventory = structuredClone(changedRound.previousActualInventory || {});
            projection.data.postFinishActualInventory = structuredClone(changedRound.postFinishActualInventory || {});
          }
          views[view] = projection.data;
        }
      }
      changedRound.archive.pageSnapshots = views;
    }
    persistRound(context.db, changedRound, context, result.response);
    return result.response;
  }
  function adjustInventoryBalance(payload, context) {
    const state = Inventory.createInventoryState({
      balances: getBalances(context.db), revision: context.revision,
      balanceEvents: dbBalanceEvents(context.db), commandReceipts: {}
    });
    const result = Inventory.adjustInventoryBalance(state, payload, { now: context.now, createId: context.createId });
    if (!result.response.ok) return result.response;
    const event = result.state.balanceEvents.at(-1);
    const current = result.state.balances[event.productId];
    const qty = current.physicalQtyUnits;
    const source = context.db.prepare('SELECT source_snapshot_id FROM inventory_balance WHERE product_id=?').get(event.productId);
    const sourceSnapshotId = source?.source_snapshot_id ?? latestSnapshotId(context.db);
    context.db.prepare(`INSERT INTO inventory_balance(product_id,quantity_units,state,source_round_id,source_snapshot_id,confirmed_at,updated_at,pending_reason)
      VALUES (?,?, 'confirmed',NULL,?,?,?,NULL) ON CONFLICT(product_id) DO UPDATE SET quantity_units=excluded.quantity_units,
      state='confirmed',updated_at=excluded.updated_at,pending_reason=NULL`)
      .run(event.productId, qty, sourceSnapshotId, context.now(), context.now());
    context.db.prepare(`INSERT INTO stock_adjustment_event(event_id,request_id,product_id,location_id,delta_units,previous_quantity_units,
      new_quantity_units,reason,created_at) VALUES (?,?,?,?,?,?,?,?,?)`).run(event.eventId, event.requestId, event.productId,
      event.locationId ?? null, event.deltaUnits, event.beforeUnits, event.afterUnits, event.reason, event.occurredAt);
    context.db.prepare(`INSERT INTO inventory_balance_event(balance_event_id,product_id,round_id,previous_quantity_units,new_quantity_units,
      event_type,request_id,created_at,details_json) VALUES (?,?,NULL,?,?,'manual-adjustment',?,?,?)`)
      .run(event.eventId, event.productId, event.beforeUnits, event.afterUnits, event.requestId, event.occurredAt, JSON.stringify(event));
    return result.response;
  }
  function updateProduct(payload, context) {
    const row = context.db.prepare('SELECT * FROM product WHERE product_id=?').get(payload.productId);
    if (!row) throw new CommandError('NOT_FOUND', '商品档案不存在。', { field: 'productId', retryable: false });
    const allowed = payload.patch;
    const metadata = safeJson(row.metadata_json, {}) || {};
    const columns = { productName: 'product_name', skuCode: 'sku_code', categoryId: 'category_id', productKind: 'product_kind',
      retailPriceCents: 'retail_price_cents', costPriceCents: 'cost_price_cents', currencyCode: 'currency_code' };
    const values = [];
    const sets = [];
    for (const [key, column] of Object.entries(columns)) if (Object.prototype.hasOwnProperty.call(allowed, key)) {
      sets.push(`${column}=?`); values.push(allowed[key]);
    }
    for (const key of ['brand','modelCode','color','size','specification']) if (Object.prototype.hasOwnProperty.call(allowed,key)) metadata[key]=allowed[key];
    sets.push('metadata_json=?','updated_at=?'); values.push(JSON.stringify(metadata), context.now(), payload.productId);
    context.db.prepare(`UPDATE product SET ${sets.join(',')} WHERE product_id=?`).run(...values);
    return { productId: payload.productId, updated: Object.keys(allowed) };
  }
  function updateCategory(payload, context) {
    const current = context.db.prepare('SELECT * FROM category WHERE category_id=?').get(payload.categoryId);
    if (!current) throw new CommandError('NOT_FOUND', '商品分类不存在。', { field: 'categoryId', retryable: false });
    const patch = payload.patch;
    context.db.prepare(`UPDATE category SET name=?,parent_id=?,sort_order=?,is_active=?,updated_at=? WHERE category_id=?`)
      .run(patch.name ?? current.name, patch.parentId === undefined ? current.parent_id : patch.parentId,
        patch.sortOrder ?? current.sort_order, patch.isActive === undefined ? current.is_active : patch.isActive ? 1 : 0,
        context.now(), payload.categoryId);
    return { categoryId: payload.categoryId, updated: Object.keys(patch) };
  }
  function updateNote(payload, context) {
    const noteId = context.createId();
    context.db.prepare(`INSERT INTO note_event(note_id,scope_type,scope_id,note_text,is_deleted,request_id,created_at,supersedes_note_id)
      VALUES (?,?,?, ?,0,?,?,?)`).run(noteId, payload.scopeType, payload.scopeId, payload.noteText,
      payload.requestId, context.now(), payload.supersedesNoteId ?? null);
    return { noteId, scopeType: payload.scopeType, scopeId: payload.scopeId };
  }
  async function exportReport(payload, context) {
    const round = loadRound(context.db, payload.roundId) || loadRound(context.db);
    if (!round) throw new CommandError('NOT_FOUND', '没有可导出的盘点轮次。', { retryable: false });
    if (payload.locationId !== undefined && payload.kind === 'stock') {
      const filterKey = payload.locationId == null ? null : payload.locationId;
      const before = round.products;
      const filtered = Object.fromEntries(Object.entries(before).filter(([productId]) => {
        const cells = Object.values(round.coverageCells).filter(cell => cell.productId === productId);
        return filterKey === null ? cells.some(cell => cell.locationId == null) : cells.some(cell => cell.locationId === filterKey);
      }));
      round.products = filtered;
      round.productIds = round.productIds.filter(productId => filtered[productId]);
    }
    const report = buildReport(round, { kind: payload.kind, filters: payload.filters || {} });
    const safeName = `${payload.kind}-${round.roundId}-${context.createId()}.xlsx`.replace(/[^\p{L}\p{N}._-]+/gu, '_');
    const path = require('node:path').join(userDataPath, 'exports', safeName);
    require('node:fs').mkdirSync(require('node:path').dirname(path), { recursive: true });
    await writeExcelFile(report, path);
    const sha256 = createHash('sha256').update(require('node:fs').readFileSync(path)).digest('hex');
    context.db.prepare(`INSERT INTO export_event(export_id,request_id,export_kind,round_id,source_revision,file_name,file_sha256,created_at)
      VALUES (?,?,?,?,?,?,?,?)`).run(context.createId(), payload.requestId, payload.kind, round.roundId,
        context.revision, safeName, sha256, context.now());
    return { fileName: safeName, filePath: path, sourceRevision: context.revision, sha256 };
  }

  return {
    readModel,
    readRound,
    previewLedger,
    commitLedger,
    ...Object.fromEntries([...ROUND_COMMANDS].map(command => [command, (payload, context) => runRoundCommand(command, payload, context)])),
    adjustInventoryBalance,
    updateProduct,
    updateCategory,
    updateNote,
    exportReport
  };
}
function dbBalanceEvents(db) {
  return db.prepare('SELECT balance_event_id AS eventId,request_id AS requestId,product_id AS productId,previous_quantity_units AS beforeUnits,new_quantity_units AS afterUnits,created_at AS occurredAt FROM inventory_balance_event ORDER BY created_at').all();
}

module.exports = { createDomainServices, loadRound, syntheticRound };

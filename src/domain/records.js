'use strict';

const Inventory = require('./inventory');
const Reconcile = require('./reconcile');
const { CommandError } = require('../main/errors');

const STATUS_LABELS = Object.freeze({ open: '扫码中', paused: '已扫完', completed: '已结束', voided: '已作废' });
const STATUS_FILTERS = Object.freeze({ open: 'open', paused: 'paused', completed: 'completed', '扫码中': 'open', '已扫完': 'paused', '已结束': 'completed' });

function parseJson(text, fallback) {
  try { return text ? JSON.parse(text) : fallback; } catch { return fallback; }
}
function tableExists(db, name) {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name));
}
function pctSum(values) { return values.reduce((sum, value) => sum + (Number.isFinite(value) ? value : 0), 0); }
const storeDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' });
function businessDate(timestamp) {
  const ms = Date.parse(timestamp);
  return Number.isFinite(ms) ? storeDay.format(ms) : '';
}
function countScanActions(db, roundId) {
  if (tableExists(db, 'scan_flow')) {
    const flow = db.prepare('SELECT COUNT(*) AS count FROM scan_flow WHERE round_id = ? AND deleted_at IS NULL AND source != ?').get(roundId, 'manual-count');
    if (flow && Number(flow.count) > 0) return Number(flow.count);
    const anyFlow = db.prepare('SELECT 1 AS hit FROM scan_flow WHERE round_id = ? LIMIT 1').get(roundId);
    if (anyFlow) return 0;
  }
  const events = db.prepare("SELECT COUNT(*) AS count FROM count_event WHERE round_id = ? AND event_type = 'scan'").get(roundId);
  return events ? Number(events.count) : 0;
}
function archiveSummaryRows(db) {
  const hasSnapshotPayload = tableExists(db, 'round_snapshot');
  const rows = db.prepare(`SELECT va.archive_id AS roundId, va.round_name AS name, va.started_at AS startedAt,
      va.finished_at AS finishedAt, va.frozen_at AS frozenAt, va.frozen_revision AS frozenRevision,
      va.summary_json AS summaryJson${hasSnapshotPayload ? ', (SELECT rs.round_payload_json FROM round_snapshot rs WHERE rs.round_id = va.archive_id LIMIT 1) AS payloadJson' : ', NULL AS payloadJson'}
    FROM visible_round_archive va ORDER BY va.frozen_at DESC, va.archive_id DESC`).all();
  const actualByRound = new Map();
  if (tableExists(db, 'round_snapshot_item')) {
    for (const row of db.prepare(`SELECT round_id AS roundId,
        SUM(CASE WHEN coverage_state != 'service' THEN COALESCE(counted_quantity_units, 0) ELSE 0 END) AS actualUnits,
        SUM(CASE WHEN coverage_state != 'service' AND difference_quantity_milli IS NOT NULL AND difference_quantity_milli != 0 THEN 1 ELSE 0 END) AS differenceItemCount
      FROM round_snapshot_item GROUP BY round_id`).all()) {
      actualByRound.set(row.roundId, row);
    }
  }
  return rows.map(row => {
    const summary = parseJson(row.summaryJson, {});
    const stats = actualByRound.get(row.roundId) || {};
    const payload = parseJson(row.payloadJson, null);
    const reconcile = payload?.reconcileSnapshot ||
      (payload?.archiveSnapshot?.pageSnapshots?.reconcile?.reconcileSummary
        ? payload.archiveSnapshot.pageSnapshots.reconcile : null);
    const reconcileRows = Array.isArray(reconcile?.products) ? reconcile.products.filter(item => !item.isServiceExcluded) : null;
    const reconcileTotals = reconcile?.reconcileSummary?.totals || null;
    const hasReconcile = Boolean(reconcileRows && reconcileTotals);
    const reconcileBook = hasReconcile ? pctSum(reconcileRows.map(item => Number.isFinite(item.bookQtyMilli) ? item.bookQtyMilli : 0)) : null;
    const reconcileActual = hasReconcile ? reconcileRows.reduce((sum, item) => sum + (Number.isFinite(item.physicalQtyUnits) ? item.physicalQtyUnits : 0), 0) : null;
    const reconcileDiffItems = hasReconcile ? reconcileRows.filter(item => Number.isFinite(item.differenceQtyMilli) && item.differenceQtyMilli !== 0).length : null;
    const retailPending = Number(reconcileTotals?.retailPendingCount || 0);
    const costPending = Number(reconcileTotals?.costPendingCount || 0);
    const amountState = hasReconcile
      ? (retailPending === 0 && costPending === 0 ? 'known' : reconcileTotals?.skuCount ? 'partial' : 'pending')
      : (summary.amountState || 'known');
    return {
      roundId: row.roundId,
      name: row.name,
      startedAt: row.startedAt,
      finishedAt: row.finishedAt,
      frozenAt: row.frozenAt,
      frozenRevision: row.frozenRevision,
      summary,
      scanCount: countScanActions(db, row.roundId),
      bookQtyMilli: hasReconcile ? reconcileBook : (Number.isSafeInteger(summary.ledgerQtyMilli) ? summary.ledgerQtyMilli : 0),
      actualUnits: hasReconcile ? reconcileActual : (Number.isFinite(stats.actualUnits) ? stats.actualUnits : 0),
      differenceItemCount: hasReconcile ? reconcileDiffItems : (Number.isFinite(stats.differenceItemCount) ? stats.differenceItemCount : 0),
      retailDifferenceCents: hasReconcile
        ? (Number.isSafeInteger(reconcileTotals.retailDifferenceCents) ? reconcileTotals.retailDifferenceCents : null)
        : (Number.isSafeInteger(summary.retailDifferenceCents) ? summary.retailDifferenceCents : null),
      costDifferenceCents: hasReconcile
        ? (Number.isSafeInteger(reconcileTotals.costDifferenceCents) ? reconcileTotals.costDifferenceCents : null)
        : (Number.isSafeInteger(summary.costDifferenceCents) ? summary.costDifferenceCents : null),
      amountState,
      state: 'completed'
    };
  });
}
function legacyArchiveEntries(db) {
  return db.prepare(`SELECT archive_id AS roundId, round_name AS name, frozen_revision AS frozenRevision,
      frozen_at AS frozenAt, summary_json AS summaryJson
    FROM visible_round_archive ORDER BY frozen_at DESC, archive_id DESC`).all().map(row => ({
    roundId: row.roundId,
    name: row.name,
    frozenRevision: row.frozenRevision,
    frozenAt: row.frozenAt,
    summary: parseJson(row.summaryJson, {})
  }));
}
function activeStats(db, round) {
  const base = Inventory.makeReadModel(round, 'reconcile', { filters: {} });
  if (!base || base.ok === false) {
    return { summary: {}, bookQtyMilli: 0, actualUnits: 0, differenceItemCount: 0, retailDifferenceCents: null, costDifferenceCents: null, amountState: 'known' };
  }
  const model = Reconcile.decorateReconcileModel(base, {
    database: db, round, permission: { unlocked: false, hasPassword: false }
  });
  const rows = Array.isArray(model.products) ? model.products.filter(row => !row.isServiceExcluded) : [];
  const totals = model.reconcileSummary?.totals || {};
  const retailPending = Number(totals.retailPendingCount || 0);
  const costPending = Number(totals.costPendingCount || 0);
  return {
    summary: model.summary || {},
    bookQtyMilli: pctSum(rows.map(row => Number.isFinite(row.bookQtyMilli) ? row.bookQtyMilli : 0)),
    actualUnits: rows.reduce((sum, row) => sum + (Number.isFinite(row.physicalQtyUnits) ? row.physicalQtyUnits : 0), 0),
    differenceItemCount: rows.filter(row => Number.isFinite(row.differenceQtyMilli) && row.differenceQtyMilli !== 0).length,
    retailDifferenceCents: Number.isSafeInteger(totals.retailDifferenceCents) ? totals.retailDifferenceCents : null,
    costDifferenceCents: Number.isSafeInteger(totals.costDifferenceCents) ? totals.costDifferenceCents : null,
    amountState: retailPending === 0 && costPending === 0 ? 'known' : totals.skuCount ? 'partial' : 'pending'
  };
}
function applyRecordFilters(rounds, filters = {}) {
  const query = String(filters.query || filters.q || '').trim().toLowerCase();
  const status = STATUS_FILTERS[String(filters.status || filters.state || '').trim()] || null;
  const from = String(filters.dateFrom || filters.from || '').trim();
  const to = String(filters.dateTo || filters.to || '').trim();
  return rounds.filter(row => {
    if (status && row.state !== status) return false;
    const date = String(row.date || '').slice(0, 10);
    if (from && date && date < from) return false;
    if (to && date && date > to) return false;
    if (from && !date) return false;
    if (to && !date) return false;
    if (query) {
      const haystack = `${row.name || ''} ${row.roundId || ''} ${STATUS_LABELS[row.state] || row.state || ''}`.toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    return true;
  });
}
function buildRecordsList(db, { loadRound, filters = {} } = {}) {
  const archiveRows = archiveSummaryRows(db);
  const latestArchiveId = archiveRows.length ? archiveRows[0].roundId : null;
  const activeRow = db.prepare("SELECT round_id AS roundId, round_name AS name, started_at AS startedAt, status AS state FROM inventory_round WHERE status IN ('open', 'paused') ORDER BY started_at DESC LIMIT 1").get() || null;
  const activeRound = activeRow && typeof loadRound === 'function' ? loadRound(db, activeRow.roundId) : null;
  const rounds = [];
  if (activeRow) {
    let stats;
    try {
      stats = activeRound ? activeStats(db, activeRound) :
        { bookQtyMilli: 0, actualUnits: 0, differenceItemCount: 0, retailDifferenceCents: null, costDifferenceCents: null, amountState: 'known' };
    } catch {
      stats = { bookQtyMilli: 0, actualUnits: 0, differenceItemCount: 0, retailDifferenceCents: null, costDifferenceCents: null, amountState: 'known' };
    }
    rounds.push({
      roundId: activeRow.roundId,
      name: activeRow.name,
      date: businessDate(activeRow.startedAt),
      startedAt: activeRow.startedAt,
      finishedAt: null,
      frozenAt: null,
      state: activeRow.state,
      statusLabel: STATUS_LABELS[activeRow.state] || activeRow.state,
      active: true,
      scanCount: countScanActions(db, activeRow.roundId),
      bookQtyMilli: stats.bookQtyMilli,
      actualUnits: stats.actualUnits,
      differenceItemCount: stats.differenceItemCount,
      retailDifferenceCents: stats.retailDifferenceCents,
      costDifferenceCents: stats.costDifferenceCents,
      amountState: stats.amountState,
      canReopen: false,
      sortAt: activeRow.startedAt || ''
    });
  }
  for (const archive of archiveRows) {
    const sortAt = archive.frozenAt || archive.finishedAt || archive.startedAt || '';
    rounds.push({
      roundId: archive.roundId,
      name: archive.name,
      date: businessDate(archive.startedAt || archive.frozenAt || archive.finishedAt),
      startedAt: archive.startedAt || null,
      finishedAt: archive.finishedAt || null,
      frozenAt: archive.frozenAt || null,
      frozenRevision: archive.frozenRevision,
      state: 'completed',
      statusLabel: STATUS_LABELS.completed,
      active: false,
      scanCount: archive.scanCount,
      bookQtyMilli: archive.bookQtyMilli,
      actualUnits: archive.actualUnits,
      differenceItemCount: archive.differenceItemCount,
      retailDifferenceCents: archive.retailDifferenceCents,
      costDifferenceCents: archive.costDifferenceCents,
      amountState: archive.amountState,
      canReopen: !activeRow && archive.roundId === latestArchiveId,
      sortAt
    });
  }
  rounds.sort((a, b) => String(b.sortAt || '').localeCompare(String(a.sortAt || '')));
  return {
    rows: rounds,
    rounds: applyRecordFilters(rounds, filters),
    activeRound: activeRow ? { roundId: activeRow.roundId, name: activeRow.name, state: activeRow.state, startedAt: activeRow.startedAt } : null,
    activeRoundId: activeRow ? activeRow.roundId : null,
    latestArchiveId,
    reopenableRoundId: activeRow ? null : latestArchiveId
  };
}

function cloneRoundName(oldName, oldReopenAttempt) {
  const raw = String(oldName || '盘点').trim() || '盘点';
  const match = /（重开(\d*)）$/.exec(raw);
  const base = match ? raw.slice(0, match.index).trim() || '盘点' : raw;
  let next = 1;
  if (match) next = Number(match[1] || 1) + 1;
  if (Number.isSafeInteger(oldReopenAttempt) && oldReopenAttempt >= next) next = oldReopenAttempt + 1;
  return { name: `${base}（重开${next > 1 ? next : ''}）`, attempt: next };
}

function reopenArchivedRound(db, payload, context, helpers) {
  const { loadRound, persistRoundState, balancesForRound } = helpers;
  const oldRoundId = payload.roundId;
  const active = db.prepare("SELECT round_id FROM inventory_round WHERE status IN ('open', 'paused') LIMIT 1").get();
  if (active) throw new CommandError('CONFLICT', '当前仍有进行中的盘点轮次，不能重开历史盘点；请先结束当前轮次。', { field: 'roundId', retryable: false });
  const archive = db.prepare('SELECT archive_id AS roundId FROM visible_round_archive WHERE archive_id = ?').get(oldRoundId);
  if (!archive) throw new CommandError('NOT_FOUND', '所选已结束盘点不存在或已从历史中移除。', { field: 'roundId', retryable: false });
  const latest = db.prepare('SELECT archive_id AS roundId FROM visible_round_archive ORDER BY frozen_at DESC, archive_id DESC LIMIT 1').get();
  if (!latest || latest.roundId !== oldRoundId) {
    throw new CommandError('CONFLICT', '仅无活动轮次时最近一次已结束盘点可以授权重开；更早的历史版本只能只读查看。', { field: 'roundId', retryable: false });
  }
  const oldRound = loadRound(db, oldRoundId);
  if (!oldRound || oldRound.state !== 'completed') throw new CommandError('NOT_FOUND', '无法读取该已结束盘点的冻结数据。', { field: 'roundId', retryable: false });
  const newRoundId = context.createId();
  const now = new Date().toISOString();
  const round = JSON.parse(JSON.stringify(oldRound));
  const { name: newName, attempt } = cloneRoundName(oldRound.roundName, oldRound.reopenAttempt);
  const scopeMap = new Map();
  round.scopes = (oldRound.scopes || []).map(scope => {
    const scopeId = context.createId();
    scopeMap.set(scope.scopeId, scopeId);
    return { ...scope, scopeId, status: 'open', completedAt: null, verifiedBy: null };
  });
  if (!round.scopes.length) {
    const scopeId = context.createId();
    round.scopes = [{ scopeId, scopeType: 'custom', scopeRef: null, label: '全店盘点', status: 'open', locationId: null, categoryId: null, createdAt: now }];
    scopeMap.set('whole', scopeId);
  }
  const mappedScope = id => scopeMap.get(id) || round.scopes[0]?.scopeId || id;
  round.roundId = newRoundId;
  round.roundName = newName;
  round.state = 'open';
  round.startedAt = now;
  round.pausedAt = null;
  round.completedAt = null;
  round.voidedAt = null;
  round.voidReason = null;
  round.finishRequestId = null;
  round.revision = context.revision + 1;
  round.reopenedFromRoundId = oldRoundId;
  round.reopenAttempt = attempt;
  delete round.archive;
  delete round.archiveSnapshot;
  delete round.reconcileSnapshot;
  delete round.postFinishActualInventory;
  round.operationEvents = [];
  round.commandReceipts = {};
  round.inventoryBalanceEvents = [];
  round.noteEvents = [];
  round.locationTransferEvents = [];
  round.previousActualInventory = balancesForRound(db, oldRound);
  const remappedCells = {};
  for (const [key, cell] of Object.entries(round.coverageCells || {})) {
    remappedCells[key] = cell ? { ...cell, scopeId: cell.scopeId ? mappedScope(cell.scopeId) : cell.scopeId } : cell;
  }
  round.coverageCells = remappedCells;

  // 先建立新轮次与外键依赖（round_scope），再复制各事件表。
  const ledgerSnapshotId = oldRound.ledgerSnapshotId ||
    db.prepare('SELECT ledger_snapshot_id FROM inventory_round WHERE round_id = ?').get(oldRoundId)?.ledger_snapshot_id;
  db.prepare(`INSERT INTO inventory_round(round_id, round_name, ledger_snapshot_id, status, scope_type, scope_json, started_at, created_revision)
    VALUES (?, ?, ?, 'open', 'all-store', '{}', ?, ?)`).run(newRoundId, newName, ledgerSnapshotId, now, context.revision + 1);
  persistRoundState(db, round, { ...context, requestId: payload.requestId });

  // 复制扫码流水，保留流水序号与软删除状态；新流水序号将在其后继续递增。
  if (tableExists(db, 'scan_flow')) {
    const oldFlow = db.prepare('SELECT * FROM scan_flow WHERE round_id = ? ORDER BY seq').all(oldRoundId);
    for (const entry of oldFlow) {
      db.prepare(`INSERT INTO scan_flow(entry_id, round_id, seq, event_id, barcode_raw, product_id, quantity, note, occurred_at, deleted_at, source, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        context.createId(), newRoundId, entry.seq, entry.event_id, entry.barcode_raw, entry.product_id,
        entry.quantity, entry.note, entry.occurred_at, entry.deleted_at, entry.source, entry.created_at
      );
    }
  }

  // 按旧→新事件 ID 映射复制计数事件；reverse 的 original_event_id 同步映射，保留事件链。
  const countRows = db.prepare('SELECT * FROM count_event WHERE round_id = ? ORDER BY recorded_at, event_id').all(oldRoundId);
  const countMap = new Map();
  for (const row of countRows) countMap.set(row.event_id, context.createId());
  const insertedCounts = new Set();
  const insertCount = row => {
    if (insertedCounts.has(row.event_id)) return;
    if (row.original_event_id && countMap.has(row.original_event_id) && !insertedCounts.has(row.original_event_id)) {
      const original = countRows.find(item => item.event_id === row.original_event_id);
      if (original) insertCount(original);
    }
    db.prepare(`INSERT INTO count_event(event_id, round_id, scope_id, product_id, barcode_raw, event_type, quantity_units, location_id,
      original_event_id, request_id, review_status, pending_reason, occurred_at, recorded_at, details_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      countMap.get(row.event_id), newRoundId, mappedScope(row.scope_id), row.product_id, row.barcode_raw, row.event_type,
      row.quantity_units, row.location_id, row.original_event_id ? countMap.get(row.original_event_id) || null : null,
      row.request_id, row.review_status, row.pending_reason, row.occurred_at, row.recorded_at, row.details_json
    );
    insertedCounts.add(row.event_id);
  };
  for (const row of countRows) insertCount(row);
  round.countEvents = (round.countEvents || []).map(event => ({
    ...event,
    eventId: countMap.get(event.eventId) || event.eventId,
    originalEventId: event.originalEventId ? countMap.get(event.originalEventId) || event.originalEventId : event.originalEventId,
    reversedByEventId: event.reversedByEventId ? countMap.get(event.reversedByEventId) || event.reversedByEventId : event.reversedByEventId,
    scopeId: mappedScope(event.scopeId)
  }));
  round.unknownScanEvents = (round.unknownScanEvents || []).map(event => ({
    ...event,
    eventId: countMap.get(event.eventId) || event.eventId,
    originalEventId: event.originalEventId ? countMap.get(event.originalEventId) || event.originalEventId : event.originalEventId,
    reversedByEventId: event.reversedByEventId ? countMap.get(event.reversedByEventId) || event.reversedByEventId : event.reversedByEventId,
    scopeId: mappedScope(event.scopeId)
  }));
  // scan_flow.event_id 也同步到新计数事件 ID（与 03/05 联动一致）。
  if (tableExists(db, 'scan_flow')) {
    for (const row of countRows) {
      if (!row.request_id) continue;
      db.prepare('UPDATE scan_flow SET event_id = ? WHERE round_id = ? AND event_id = ?').run(countMap.get(row.event_id), newRoundId, row.event_id);
    }
  }

  // 复制 unmatched_resolution_event（陌生扫码关联历史）。
  const resolutions = db.prepare('SELECT * FROM unmatched_resolution_event').all().filter(row => countMap.has(row.count_event_id));
  for (const row of resolutions) {
    db.prepare(`INSERT INTO unmatched_resolution_event(resolution_id, count_event_id, product_id, request_id, identity_fingerprint, created_at)
      VALUES (?, ?, ?, ?, ?, ?)`).run(context.createId(), countMap.get(row.count_event_id), row.product_id, context.createId(), row.identity_fingerprint, row.created_at);
  }

  // 复制服务项计数事件。
  const serviceRows = db.prepare('SELECT * FROM service_count_event WHERE round_id = ? ORDER BY recorded_at, event_id').all(oldRoundId);
  const serviceMap = new Map();
  for (const row of serviceRows) serviceMap.set(row.event_id, context.createId());
  for (const row of serviceRows) {
    db.prepare(`INSERT INTO service_count_event(event_id, round_id, product_id, barcode_raw, quantity_units, request_id, review_status, recorded_at, details_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(serviceMap.get(row.event_id), newRoundId, row.product_id, row.barcode_raw,
      row.quantity_units, row.request_id, row.review_status, row.recorded_at, row.details_json);
  }
  round.serviceEvents = (round.serviceEvents || []).map(event => ({ ...event, eventId: serviceMap.get(event.eventId) || event.eventId }));

  // 复制营业变动事件（保留相关/冲销引用；唯一来源单号加新版本后缀避免跨轮唯一冲突）。
  const businessRows = db.prepare('SELECT * FROM business_event WHERE round_id = ? ORDER BY recorded_at, event_id').all(oldRoundId);
  const businessMap = new Map();
  for (const row of businessRows) businessMap.set(row.event_id, context.createId());
  const insertedBusiness = new Set();
  const insertBusiness = row => {
    if (insertedBusiness.has(row.event_id)) return;
    for (const dep of [row.related_event_id, row.reverses_event_id]) {
      if (dep && businessMap.has(dep) && !insertedBusiness.has(dep)) {
        const depRow = businessRows.find(item => item.event_id === dep);
        if (depRow) insertBusiness(depRow);
      }
    }
    const sourceKey = row.source_document_key ? `${row.source_document_key}~reopen:${newRoundId}` : null;
    db.prepare(`INSERT INTO business_event(event_id, round_id, scope_id, product_id, barcode_raw, event_type, status, quantity_units,
      source_type, source_document_key, related_event_id, reverses_event_id, physical_at, ledger_at, recorded_at,
      is_in_count_projection, location_id, pending_reason, evidence_json, request_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      businessMap.get(row.event_id), newRoundId, row.scope_id ? mappedScope(row.scope_id) : null, row.product_id, row.barcode_raw,
      row.event_type, row.status, row.quantity_units, row.source_type, sourceKey,
      row.related_event_id ? businessMap.get(row.related_event_id) || null : null,
      row.reverses_event_id ? businessMap.get(row.reverses_event_id) || null : null,
      row.physical_at, row.ledger_at, row.recorded_at, row.is_in_count_projection, row.location_id,
      row.pending_reason, row.evidence_json, context.createId()
    );
    insertedBusiness.add(row.event_id);
  };
  for (const row of businessRows) insertBusiness(row);
  const sourceKeyMap = new Map(businessRows.map(row => [row.event_id, row.source_document_key ? `${row.source_document_key}~reopen:${newRoundId}` : undefined]));
  round.businessEvents = (round.businessEvents || []).map(event => ({
    ...event,
    eventId: businessMap.get(event.eventId) || event.eventId,
    originalEventId: event.originalEventId ? businessMap.get(event.originalEventId) || event.originalEventId : event.originalEventId,
    scopeId: event.scopeId ? mappedScope(event.scopeId) : event.scopeId,
    sourceDocumentKey: sourceKeyMap.has(event.eventId) ? sourceKeyMap.get(event.eventId) : event.sourceDocumentKey
  }));

  // 复制审核记录。
  const reviewRows = db.prepare('SELECT * FROM review_event WHERE round_id = ? ORDER BY created_at, review_id').all(oldRoundId);
  const reviewMap = new Map();
  for (const row of reviewRows) reviewMap.set(row.review_id, context.createId());
  for (const row of reviewRows) {
    db.prepare(`INSERT INTO review_event(review_id, round_id, product_id, event_id, review_status, evidence_revision, evidence_hash,
      review_fingerprint, mark, tags_json, note, reviewer, created_at, request_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      reviewMap.get(row.review_id), newRoundId, row.product_id,
      row.event_id ? countMap.get(row.event_id) || row.event_id : null,
      row.review_status, row.evidence_revision, row.evidence_hash, row.review_fingerprint, row.mark,
      row.tags_json, row.note, row.reviewer, row.created_at, context.createId()
    );
  }
  round.reviewEvents = (round.reviewEvents || []).map(event => ({
    ...event,
    eventId: event.eventId && countMap.has(event.eventId) ? countMap.get(event.eventId) : (event.reviewId ? reviewMap.get(event.reviewId) || event.eventId : event.eventId),
    reviewId: event.reviewId ? reviewMap.get(event.reviewId) || event.reviewId : event.reviewId
  }));

  // 复制货位转移事件（request_id 全局唯一，复制时重新生成）。
  const transferRows = db.prepare('SELECT * FROM location_transfer_event WHERE round_id = ? ORDER BY created_at, event_id').all(oldRoundId);
  for (const row of transferRows) {
    db.prepare(`INSERT INTO location_transfer_event(event_id, request_id, product_id, from_location_id, to_location_id, physical_qty_units, round_id, scope_id, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(context.createId(), context.createId(), row.product_id, row.from_location_id,
      row.to_location_id, row.physical_qty_units, newRoundId, row.scope_id ? mappedScope(row.scope_id) : null, row.created_at);
  }

  // 复制轮次级备注；商品级备注按 productId 全局共享，无需复制。
  const noteRows = db.prepare("SELECT * FROM note_event WHERE scope_type = 'round' AND scope_id = ? ORDER BY created_at, note_id").all(oldRoundId);
  const noteMap = new Map();
  for (const row of noteRows) noteMap.set(row.note_id, context.createId());
  for (const row of noteRows) {
    db.prepare(`INSERT INTO note_event(note_id, scope_type, scope_id, note_text, is_deleted, request_id, created_at, supersedes_note_id)
      VALUES (?, 'round', ?, ?, ?, ?, ?, ?)`).run(noteMap.get(row.note_id), newRoundId, row.note_text, row.is_deleted,
      context.createId(), row.created_at, row.supersedes_note_id ? noteMap.get(row.supersedes_note_id) || null : null);
  }

  persistRoundState(db, round, { ...context, requestId: payload.requestId });
  return {
    roundId: newRoundId,
    reopenedFromRoundId: oldRoundId,
    roundName: newName,
    name: newName,
    state: 'open',
    version: attempt,
    previousRoundId: oldRoundId
  };
}

module.exports = {
  STATUS_LABELS,
  buildRecordsList,
  legacyArchiveEntries,
  tableExists,
  countScanActions,
  reopenArchivedRound
};
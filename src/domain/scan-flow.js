'use strict';

// 03 扫码录入流水：稳定序号、软删除/恢复、单次数量编辑与 04/05 联动。
const Decimal = require('./decimal');
const { CommandError } = require('../main/errors');

const INTERNAL_UNASSIGNED = '\u0000unassigned';
const cellKey = (productId, locationId) => `${productId}\u0000${locationId == null ? INTERNAL_UNASSIGNED : locationId}`;
const getCell = (round, productId, locationId = null, create = false) => {
  const key = cellKey(productId, locationId);
  if (!round.coverageCells[key] && create) {
    round.coverageCells[key] = {
      productId, locationId, physicalQtyUnits: null, scopeId: null,
      coverageState: 'unseen', verifiedComplete: false, completedAt: null,
      lastCountAt: null, lastEventId: null
    };
  }
  return round.coverageCells[key] || null;
};
function findProductByBarcode(database, barcode) {
  return database.prepare(`SELECT p.* FROM barcode_alias a JOIN product p ON p.product_id=a.product_id
    WHERE a.barcode=? ORDER BY CASE a.status WHEN 'active' THEN 0 ELSE 1 END, a.rowid LIMIT 1`).get(barcode) || null;
}
function centsOf(decimalText, fallback) {
  if (decimalText != null) return Decimal.quantityPriceCents(1000, decimalText);
  return fallback ?? null;
}
function moneyDiff(diffMilli, decimalText) {
  if (decimalText == null) return null;
  return Decimal.quantityPriceCents(diffMilli, decimalText);
}
function syncRoundProduct(database, round, productRow, barcode, now) {
  const id = productRow.product_id;
  if (round.products[id]) return round.products[id];
  const meta = JSON.parse(productRow.metadata_json || '{}');
  const aliases = database.prepare("SELECT barcode FROM barcode_alias WHERE product_id=? AND status='active'").all(id).map(row => row.barcode);
  const product = {
    productId: id, barcode, barcodeAliases: aliases.filter(code => code !== barcode),
    skuCode: productRow.sku_code ?? null, productName: productRow.product_name ?? null,
    productKind: productRow.product_kind, identityStatus: meta.identityStatus || 'verified',
    categoryId: productRow.category_id ?? null, categoryPath: meta.categoryPath ?? null,
    locationIds: [], locationKnowledge: meta.locationKnowledge || 'unknown'
  };
  round.products[id] = product;
  round.productIds.push(id);
  void now;
  return product;
}
function invalidateReview(round, productId, beforeFingerprint, context, Inventory) {
  const review = round.reviews[productId];
  if (!review || review.reviewStatus !== 'reviewed' || review.reviewBasisFingerprint !== beforeFingerprint ||
    Inventory.basisFingerprint(round, productId) === beforeFingerprint) return;
  review.reviewStatus = 'stale';
  round.reviewEvents.push({ eventId: context.createId(), requestId: context.requestId, productId,
    reviewStatus: 'stale', reviewBasisFingerprint: review.reviewBasisFingerprint,
    reviewedAt: review.reviewedAt, reviewNote: review.reviewNote, occurredAt: context.now() });
}
function activeRound(round) {
  if (!round || round.state !== 'open') {
    throw new CommandError('ROUND_LOCKED', '当前不是扫码中状态，不能新增或修改扫码流水。', { retryable: false });
  }
}
function nextSeq(database, roundId) {
  return (database.prepare('SELECT COALESCE(MAX(seq),0) AS maxSeq FROM scan_flow WHERE round_id=?').get(roundId)?.maxSeq ?? 0) + 1;
}
function mainScope(round) {
  return round.scopes.find(scope => ['open', 'queued', 'paused'].includes(scope.status)) || round.scopes[0] || null;
}
// 03 流水同时落到既有 count_event 口径，保证结轮 / 归档快照 / 02 实际库存不丢实盘。
function syncCountEvent(database, round, event, context, helpers) {
  if (helpers.persistCountEvent) helpers.persistCountEvent(database, round, event, context);
}

function recordManualAppend(database, round, event, context) {
  database.prepare(`INSERT INTO scan_flow(entry_id,round_id,seq,event_id,barcode_raw,product_id,quantity,note,occurred_at,source,created_at)
    VALUES(?,?,?,?,?,?,?,?,?,'manual-count',?)`).run(context.createId(), round.roundId, nextSeq(database, round.roundId),
    event.eventId, event.barcodeRaw || round.products[event.productId]?.barcode || '', event.productId,
    event.afterPhysicalQtyUnits - (event.beforePhysicalQtyUnits ?? 0),
    event.reason ? `手动追加 · ${event.reason}` : '手动追加', event.occurredAt || context.now(), context.now());
}

function buildScanFlow(database, round, helpers) {
  const rows = database.prepare('SELECT * FROM scan_flow WHERE round_id=? ORDER BY seq ASC').all(round.roundId);
  const productRows = new Map(database.prepare('SELECT * FROM product').all().map(row => [row.product_id, row]));
  const metaRows = new Map(Array.from(productRows, ([id, row]) => [id, JSON.parse(row.metadata_json || '{}')]));
  const cumulative = new Map();
  const entries = rows.map(row => {
    const ledger = round.ledgerItems[row.product_id] || null;
    const dbProduct = productRows.get(row.product_id);
    const roundProduct = round.products[row.product_id];
    const meta = metaRows.get(row.product_id) || {};
    const hasLedger = Boolean(ledger);
    let cum = 0;
    if (!row.deleted_at) {
      cum = (cumulative.get(row.product_id) || 0) + row.quantity;
      cumulative.set(row.product_id, cum);
    } else cum = cumulative.get(row.product_id) || 0;
    const bookQtyMilli = ledger?.bookQtyMilli ?? 0;
    const differenceQtyMilli = cum * 1000 - bookQtyMilli;
    const emptyLedgerUnknown = !hasLedger && (meta.newEntry === true || dbProduct?.product_kind === 'unknown');
    const status = row.deleted_at ? '已删除'
      : emptyLedgerUnknown ? (meta.identityStatus === 'verified' ? '新补录' : '陌生商品')
        : differenceQtyMilli === 0 ? '相符' : differenceQtyMilli < 0 ? '盘亏' : '盘盈';
    return {
      entryId: row.entry_id, seq: row.seq, eventId: row.event_id, barcodeRaw: row.barcode_raw,
      productId: row.product_id, skuCode: dbProduct?.sku_code ?? roundProduct?.skuCode ?? null,
      productName: dbProduct?.product_name ?? roundProduct?.productName ?? '陌生商品（待补录）',
      categoryPath: roundProduct?.categoryPath ?? meta.categoryPath ?? null,
      categoryId: dbProduct?.category_id ?? roundProduct?.categoryId ?? null,
      quantity: row.quantity, note: row.note || '', occurredAt: row.occurred_at,
      deletedAt: row.deleted_at, source: row.source,
      bookQtyMilli, hasLedger, cumulativeQty: cum, differenceQtyMilli,
      retailPriceCents: centsOf(ledger?.retailPriceDecimal, dbProduct?.retail_price_cents),
      costPriceCents: centsOf(ledger?.costPriceDecimal, dbProduct?.cost_price_cents),
      status, newEntry: Boolean(meta.newEntry), identityStatus: meta.identityStatus || null
    };
  });
  const effective = entries.filter(entry => !entry.deletedAt);
  // D-001: 未确认陌生商品不计入已扫 SKU 与实盘件数（仅账面商品与已确认新补录计入）
  const countable = effective.filter(entry => entry.hasLedger || entry.status === '新补录');
  const scannedSkus = new Set(countable.filter(entry => entry.quantity > 0 && entry.hasLedger).map(entry => entry.productId)).size;
  const physicalUnits = Object.values(round.coverageCells || {}).reduce((sum, cell) => {
    const product = round.products[cell.productId];
    return product?.productKind === 'physical' && product.identityStatus === 'verified'
      ? sum + (cell.physicalQtyUnits || 0) : sum;
  }, 0);
  const ledgerSkus = Object.keys(round.ledgerItems || {}).length;
  const summary = {
    scannedSkus, ledgerSkus, remainingSkus: Math.max(0, ledgerSkus - scannedSkus),
    scanCount: effective.filter(entry => entry.source !== 'manual-count').length, physicalUnits,
    deletedCount: entries.length - effective.length
  };
  void helpers;
  return { entries, summary };
}

function decorateScanModel(result, database, round, helpers) {
  const { entries, summary } = buildScanFlow(database, round, helpers);
  result.scanFlow = entries.slice().reverse();
  result.scanSummary = summary;
  result.stage = round.state === 'open' ? 'scanning' : round.state === 'paused' ? 'scanned' : 'finished';
  const tree = database.prepare(`SELECT category_id AS categoryId, name, parent_id AS parentId, sort_order AS sortOrder
    FROM category WHERE is_active=1 ORDER BY sort_order, name`).all();
  const byId = new Map(tree.map(item => [item.categoryId, item]));
  const pathOf = id => {
    const names = []; let cursor = byId.get(id); const seen = new Set();
    while (cursor && !seen.has(cursor.categoryId)) {
      seen.add(cursor.categoryId); names.unshift(cursor.name);
      cursor = cursor.parentId ? byId.get(cursor.parentId) : null;
    }
    return names.length ? names.join('/') : null;
  };
  result.categoryTree = tree.map(item => ({ ...item, path: pathOf(item.categoryId) }));
}

function decorateReconcileModel(result, database, round, helpers) {
  const rows = database.prepare('SELECT product_id, metadata_json FROM product').all();
  const metaById = new Map(rows.map(row => [row.product_id, JSON.parse(row.metadata_json || '{}')]));
  const { summary, entries } = buildScanFlow(database, round, helpers);
  result.scanSummary = summary;
  result.scanFlow = entries;
  const flowByProduct = new Map();
  for (const entry of entries) if (!entry.deletedAt) flowByProduct.set(entry.productId, (flowByProduct.get(entry.productId) || 0) + entry.quantity);
  for (const product of result.products || []) {
    const meta = metaById.get(product.productId) || {};
    const counted = flowByProduct.has(product.productId) ? flowByProduct.get(product.productId) : product.countedPhysicalUnits;
    product.hasLedger = Boolean(round.ledgerItems[product.productId]);
    product.newEntry = Boolean(meta.newEntry);
    product.unknownEntry = !product.hasLedger && (product.newEntry || product.productKind === 'unknown' || meta.identityStatus === 'unverified');
    if (counted != null && product.countedPhysicalUnits == null) product.countedPhysicalUnits = counted;
    if (product.differenceQtyMilli == null && counted != null && product.ledgerQtyMilli != null) {
      const diff = counted * 1000 - product.ledgerQtyMilli;
      product.differenceQtyMilli = diff;
      product.retailDifferenceCents = moneyDiff(diff, round.ledgerItems[product.productId]?.retailPriceDecimal);
      product.costDifferenceCents = moneyDiff(diff, round.ledgerItems[product.productId]?.costPriceDecimal);
    }
    if (product.unknownEntry) {
      product.statusTag = product.newEntry && meta.identityStatus === 'verified' ? '新补录' : '陌生商品';
    }
  }
}

function applyScanEntry(database, round, payload, context, helpers) {
  activeRound(round);
  const barcode = String(payload.barcodeRaw || '').trim();
  if (!barcode) throw new CommandError('VALIDATION', '条码不能为空。', { field: 'barcodeRaw', retryable: false });
  const quantity = payload.quantity ?? 1;
  const now = context.now();
  const occurredAt = payload.occurredAt || now;
  const scope = mainScope(round);
  if (!scope) throw new CommandError('CONFLICT', '当前轮次没有可用盘点范围。', { retryable: false });
  const found = findProductByBarcode(database, barcode);
  let productId, rp, hasLedger;
  if (!found) {
    productId = `P-${context.createId()}`;
    const meta = { identityStatus: 'unverified', hasLedger: false, newEntry: true, barcode, goodsType: null, attribute: null };
    database.prepare("INSERT INTO product(product_id,product_name,product_kind,is_service,currency_code,metadata_json,created_at,updated_at) VALUES (?,?,'unknown',0,'CNY',?,?,?)")
      .run(productId, '陌生商品（待补录）', JSON.stringify(meta), now, now);
    database.prepare("INSERT INTO barcode_alias(barcode,barcode_raw,namespace,product_id,status,source_type,created_at) VALUES (?,?,'store',?,'pending','scan-entry',?)")
      .run(barcode, barcode, productId, now);
    rp = { productId, barcode, barcodeAliases: [], skuCode: null, productName: '陌生商品（待补录）', productKind: 'unknown',
      identityStatus: 'unverified', categoryId: null, categoryPath: null, locationIds: [], locationKnowledge: 'unknown' };
    round.products[productId] = rp;
    round.productIds.push(productId);
    hasLedger = false;
  } else {
    productId = found.product_id;
    rp = syncRoundProduct(database, round, found, barcode, now);
    hasLedger = Boolean(round.ledgerItems[productId]);
  }
  const countable = rp.productKind === 'physical' && rp.identityStatus === 'verified';
  const entryId = context.createId();
  const eventId = context.createId();
  const seq = nextSeq(database, round.roundId);
  database.prepare(`INSERT INTO scan_flow(entry_id,round_id,seq,event_id,barcode_raw,product_id,quantity,note,occurred_at,deleted_at,source,created_at)
    VALUES (?,?,?,?,?,?,?,?,?,NULL,?,?)`)
    .run(entryId, round.roundId, seq, eventId, barcode, productId, quantity, payload.note || null, occurredAt, payload.source || 'scan', now);
  const beforeFingerprint = countable ? helpers.Inventory.basisFingerprint(round, productId) : null;
  const event = {
    eventId, requestId: payload.requestId, occurredAt, recordedAt: now, originalEventId: null,
    eventType: 'scan', productId, barcodeRaw: barcode, quantityMilli: quantity * 1000,
    physicalQtyUnits: quantity, scopeId: scope.scopeId, locationId: null,
    beforePhysicalQtyUnits: null, afterPhysicalQtyUnits: null, reviewStatus: countable ? 'confirmed' : 'pending',
    pendingReason: countable ? null : hasLedger ? 'IDENTITY_UNVERIFIED' : 'UNKNOWN_BARCODE',
    details: { entryId, seq }
  };
  if (countable) {
    const cell = getCell(round, productId, null, true);
    const before = cell.physicalQtyUnits ?? 0;
    cell.scopeId = scope.scopeId;
    cell.physicalQtyUnits = before + quantity;
    cell.verifiedComplete = false;
    cell.completedAt = null;
    cell.lastCountAt = occurredAt;
    cell.lastEventId = eventId;
    cell.coverageState = cell.physicalQtyUnits > 0 ? 'partial' : 'unseen';
    event.beforePhysicalQtyUnits = before;
    event.afterPhysicalQtyUnits = cell.physicalQtyUnits;
  } else {
    const unknownEvent = { eventId, requestId: payload.requestId, occurredAt, recordedAt: now,
      originalEventId: null, barcodeRaw: barcode, productId, productKind: rp.productKind,
      physicalQtyUnits: quantity, scopeId: scope.scopeId, locationId: null, reviewStatus: 'unreviewed',
      pendingReason: event.pendingReason, details: { entryId, seq } };
    round.unknownScanEvents.push(unknownEvent);
    syncCountEvent(database, round, { ...unknownEvent, eventType: 'scan', reviewStatus: 'pending' }, context, helpers);
  }
  round.countEvents.push(event);
  syncCountEvent(database, round, event, context, helpers);
  if (countable) invalidateReview(round, productId, beforeFingerprint, { ...context, now: () => now, requestId: payload.requestId }, helpers.Inventory);
  return { entryId, seq, eventId, productId, barcodeRaw: barcode, quantity, occurredAt, hasLedger, counted: countable };
}

function applyDeleteScanEntry(database, round, payload, context, helpers, restore = false, allowPaused = false) {
  if (!(allowPaused && round?.state === 'paused')) activeRound(round);
  const entry = database.prepare('SELECT * FROM scan_flow WHERE entry_id=? AND round_id=?').get(payload.entryId, round.roundId);
  if (!entry) throw new CommandError('NOT_FOUND', '扫码流水不存在。', { field: 'entryId', retryable: false });
  if (entry.source === 'manual-count') throw new CommandError('CONFLICT', '手动追加记录请在差异页修正实盘。', { retryable: false });
  if (restore && !entry.deleted_at) throw new CommandError('CONFLICT', '该行未被删除，无需恢复。', { retryable: false });
  if (!restore && entry.deleted_at) throw new CommandError('CONFLICT', '该行已删除。', { retryable: false });
  const now = context.now();
  const delta = restore ? entry.quantity : -entry.quantity;
  database.prepare('UPDATE scan_flow SET deleted_at=? WHERE entry_id=?').run(restore ? null : now, entry.entry_id);
  const rp = round.products[entry.product_id];
  const countable = rp?.productKind === 'physical' && rp.identityStatus === 'verified';
  const eventId = context.createId();
  const scope = mainScope(round);
  const beforeFingerprint = countable ? helpers.Inventory.basisFingerprint(round, entry.product_id) : null;
  if (countable) {
    const cell = getCell(round, entry.product_id, null, true);
    const before = cell.physicalQtyUnits ?? 0;
    const after = before + delta;
    if (after < 0) throw new CommandError('CONFLICT', '删除后实盘将为负数，请在差异页核对并修正。', { retryable: false });
    cell.physicalQtyUnits = after;
    cell.coverageState = after > 0 || cell.verifiedComplete ? 'partial' : 'unseen';
    cell.lastCountAt = now;
    cell.lastEventId = eventId;
    const reverseEvent = { eventId, requestId: payload.requestId, occurredAt: now, recordedAt: now,
      originalEventId: entry.event_id, eventType: restore ? 'restore' : 'reverse',
      productId: entry.product_id, barcodeRaw: entry.barcode_raw, quantityMilli: delta * 1000,
      physicalQtyUnits: delta, scopeId: scope?.scopeId ?? null, locationId: null,
      beforePhysicalQtyUnits: before, afterPhysicalQtyUnits: after, reviewStatus: 'confirmed' };
    round.countEvents.push(reverseEvent);
    syncCountEvent(database, round, { ...reverseEvent, physicalQtyUnits: Math.abs(delta) }, context, helpers);
  }
  const unknown = round.unknownScanEvents.find(item => item.eventId === entry.event_id);
  if (unknown) {
    if (restore) delete unknown.reversedByEventId;
    else unknown.reversedByEventId = eventId;
  }
  if (countable) invalidateReview(round, entry.product_id, beforeFingerprint, { ...context, now: () => now, requestId: payload.requestId }, helpers.Inventory);
  return { entryId: entry.entry_id, deleted: !restore, delta, eventId };
}

function applyEditScanEntry(database, round, payload, context, helpers) {
  activeRound(round);
  const entry = database.prepare('SELECT * FROM scan_flow WHERE entry_id=? AND round_id=?').get(payload.entryId, round.roundId);
  if (!entry) throw new CommandError('NOT_FOUND', '扫码流水不存在。', { field: 'entryId', retryable: false });
  if (entry.deleted_at) throw new CommandError('CONFLICT', '已删除行禁止直接编辑，请先恢复。', { retryable: false });
  if (entry.source === 'manual-count') throw new CommandError('CONFLICT', '手动追加记录请在差异页修正实盘。', { retryable: false });
  const patch = payload.patch || {};
  const now = context.now();
  const productFields = ['productName', 'skuCode', 'categoryId', 'retailPriceCents', 'costPriceCents', 'bookQtyMilli', 'attribute'];
  if (productFields.some(field => Object.hasOwn(patch, field))) {
    if (helpers.permissionService) helpers.permissionService.assert('editScanEntry');
    if (round.ledgerItems[entry.product_id]) {
      helpers.editLedger({ ...payload, productId: entry.product_id, patch, reason: payload.reason || '03扫码页授权修改' }, context, round);
    } else {
      const row = database.prepare('SELECT * FROM product WHERE product_id=?').get(entry.product_id);
      if (!row) throw new CommandError('NOT_FOUND', '商品档案不存在。', { field: 'entryId', retryable: false });
      const meta = JSON.parse(row.metadata_json || '{}');
      const sets = [], args = [];
      const log = (field, before, after) => {
        const b = before == null ? null : String(before), a = after == null ? null : String(after);
        if (b === a) return;
        database.prepare('INSERT INTO ledger_edit_log(request_id,round_id,product_id,field,before_value,after_value,reason,created_at) VALUES (?,?,?,?,?,?,?,?)')
          .run(payload.requestId, round.roundId, entry.product_id, field, b, a, payload.reason || '03扫码页补录', now);
      };
      if (patch.productName !== undefined) { sets.push('product_name=?'); args.push(patch.productName); log('品名', row.product_name, patch.productName); }
      if (patch.skuCode !== undefined) { sets.push('sku_code=?'); args.push(patch.skuCode || null); log('款号', row.sku_code, patch.skuCode); }
      if (patch.categoryId !== undefined) { sets.push('category_id=?'); args.push(patch.categoryId || null); log('品类', row.category_id, patch.categoryId); }
      if (patch.retailPriceCents !== undefined) {
        const text = patch.retailPriceCents == null ? null : helpers.centsToString(patch.retailPriceCents);
        sets.push('retail_price_cents=?', 'retail_price_decimal=?'); args.push(patch.retailPriceCents, text);
        log('零售价', row.retail_price_decimal, text);
      }
      if (patch.costPriceCents !== undefined) {
        const text = patch.costPriceCents == null ? null : helpers.centsToString(patch.costPriceCents);
        sets.push('cost_price_cents=?', 'cost_price_decimal=?'); args.push(patch.costPriceCents, text);
        log('进货价', row.cost_price_decimal, text);
      }
      if (patch.attribute !== undefined) {
        const kind = patch.attribute === '实物' ? 'physical' : ['服务', '课程'].includes(patch.attribute) ? 'service' : 'unknown';
        sets.push('product_kind=?', 'is_service=?'); args.push(kind, kind === 'service' ? 1 : 0);
        meta.attribute = patch.attribute;
        if (kind !== 'unknown') meta.identityStatus = 'verified';
        log('属性', meta.attribute, patch.attribute);
      }
      meta.newEntry = true;
      meta.hasLedger = false;
      sets.push('metadata_json=?', 'updated_at=?'); args.push(JSON.stringify(meta), now, entry.product_id);
      database.prepare(`UPDATE product SET ${sets.join(',')} WHERE product_id=?`).run(...args);
      database.prepare("UPDATE barcode_alias SET status='active', confirmed_at=? WHERE barcode=? AND product_id=?").run(now, entry.barcode_raw, entry.product_id);
      const rp = round.products[entry.product_id];
      if (rp) {
        if (patch.productName !== undefined) rp.productName = patch.productName;
        if (patch.skuCode !== undefined) rp.skuCode = patch.skuCode || null;
        if (patch.categoryId !== undefined) rp.categoryId = patch.categoryId || null;
        if (patch.attribute !== undefined) rp.productKind = patch.attribute === '实物' ? 'physical' : ['服务', '课程'].includes(patch.attribute) ? 'service' : 'unknown';
        if (kindOf(meta) !== 'unknown') rp.identityStatus = 'verified';
      }
      round.revision = context.revision + 1;
    }
  }
  if (patch.quantity !== undefined) {
    const delta = patch.quantity - entry.quantity;
    database.prepare('UPDATE scan_flow SET quantity=? WHERE entry_id=?').run(patch.quantity, entry.entry_id);
    const rp = round.products[entry.product_id];
    const countable = rp?.productKind === 'physical' && rp.identityStatus === 'verified';
    const scope = mainScope(round);
    const beforeFingerprint = countable ? helpers.Inventory.basisFingerprint(round, entry.product_id) : null;
    if (delta !== 0 && countable) {
      const cell = getCell(round, entry.product_id, null, true);
      const before = cell.physicalQtyUnits ?? 0;
      const after = before + delta;
      if (after < 0) throw new CommandError('CONFLICT', '修改后实盘将为负数，请在差异页核对并修正。', { retryable: false });
      cell.physicalQtyUnits = after;
      cell.coverageState = after > 0 || cell.verifiedComplete ? 'partial' : 'unseen';
      cell.lastCountAt = now;
      const adjustEvent = { eventId: context.createId(), requestId: payload.requestId, occurredAt: now, recordedAt: now,
        originalEventId: entry.event_id, eventType: delta > 0 ? 'append' : 'reverse',
        productId: entry.product_id, barcodeRaw: entry.barcode_raw, quantityMilli: delta * 1000,
        physicalQtyUnits: delta, scopeId: scope?.scopeId ?? null, locationId: null,
        beforePhysicalQtyUnits: before, afterPhysicalQtyUnits: after, reviewStatus: 'confirmed' };
      round.countEvents.push(adjustEvent);
      syncCountEvent(database, round, { ...adjustEvent, physicalQtyUnits: Math.abs(delta) }, context, helpers);
      invalidateReview(round, entry.product_id, beforeFingerprint, { ...context, now: () => now, requestId: payload.requestId }, helpers.Inventory);
    } else {
      const linked = round.countEvents.find(item => item.eventId === entry.event_id);
      if (linked) { linked.quantityMilli = patch.quantity * 1000; linked.physicalQtyUnits = patch.quantity; }
    }
    const unknown = round.unknownScanEvents.find(item => item.eventId === entry.event_id);
    if (unknown) unknown.physicalQtyUnits = patch.quantity;
  }
  if (patch.note !== undefined) database.prepare('UPDATE scan_flow SET note=? WHERE entry_id=?').run(patch.note || null, entry.entry_id);
  return { entryId: entry.entry_id, updated: Object.keys(patch) };
}
function kindOf(meta) { return meta.identityStatus === 'verified' ? 'verified' : 'unknown'; }

module.exports = {
  buildScanFlow, recordManualAppend, decorateScanModel, decorateReconcileModel,
  applyScanEntry, applyEditScanEntry, applyDeleteScanEntry
};

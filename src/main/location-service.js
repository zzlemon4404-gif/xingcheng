'use strict';

const { createHash } = require('node:crypto');
const { getRevision } = require('./database');
const { CommandError } = require('./errors');

const UNASSIGNED_LOCATION_ID = '__unassigned__';

function createLocationService() {
  function transferLocation(payload, context) {
    const { db, createId, now } = context;
    const sourceId = payload.fromLocationId ?? UNASSIGNED_LOCATION_ID;
    const targetId = payload.toLocationId ?? UNASSIGNED_LOCATION_ID;
    if (sourceId === targetId) throw new CommandError('VALIDATION', '来源与目标货位必须不同。', { field: 'toLocationId', retryable: false });

    const product = db.prepare('SELECT product_id, product_kind, is_active FROM product WHERE product_id = ?').get(payload.productId);
    if (!product) throw new CommandError('NOT_FOUND', '商品不存在。', { field: 'productId', retryable: false });
    if (!product.is_active || product.product_kind !== 'physical') {
      throw new CommandError('VALIDATION', '仅可移动有效的实物商品库存。', { field: 'productId', retryable: false });
    }
    if (payload.fromLocationId !== null) validateLocation(db, payload.fromLocationId, 'fromLocationId');
    if (payload.toLocationId !== null) validateLocation(db, payload.toLocationId, 'toLocationId');

    let round = null;
    if (payload.roundId) {
      round = db.prepare('SELECT round_id, status FROM inventory_round WHERE round_id = ?').get(payload.roundId);
      if (!round) throw new CommandError('NOT_FOUND', '盘点轮次不存在。', { field: 'roundId', retryable: false });
      if (!['open', 'paused'].includes(round.status)) throw new CommandError('ROUND_LOCKED', '已结束或已作废轮次不可记录货位移动。', { field: 'roundId', retryable: false });
    } else {
      round = db.prepare("SELECT round_id, status FROM inventory_round WHERE status IN ('open', 'paused') ORDER BY started_at DESC LIMIT 1").get() || null;
    }
    if (payload.scopeId && round) {
      const scope = db.prepare('SELECT scope_id FROM round_scope WHERE scope_id = ? AND round_id = ?').get(payload.scopeId, round.round_id);
      if (!scope) throw new CommandError('OUT_OF_SCOPE', '该任务段不属于当前盘点轮次。', { field: 'scopeId', retryable: false });
    }

    // 将显示为未分配的隐式余额落实到既有未分配货位，不新建实体货位。
    const distributed = db.prepare('SELECT COALESCE(SUM(quantity_units),0) AS total FROM product_location_balance WHERE product_id=?').get(payload.productId).total;
    const global = db.prepare('SELECT quantity_units FROM inventory_balance WHERE product_id=?').get(payload.productId)?.quantity_units;
    const residue = global == null ? 0 : Math.max(0, global - distributed);
    if (sourceId === UNASSIGNED_LOCATION_ID && residue > 0) {
      db.prepare(`INSERT INTO product_location_balance(product_id, location_id, quantity_units, updated_at) VALUES(?,?,?,?)
        ON CONFLICT(product_id,location_id) DO UPDATE SET quantity_units=quantity_units+excluded.quantity_units,updated_at=excluded.updated_at`)
        .run(payload.productId, UNASSIGNED_LOCATION_ID, residue, now());
    }
    const before = db.prepare('SELECT COALESCE(SUM(quantity_units), 0) AS total FROM product_location_balance WHERE product_id = ?').get(payload.productId).total;
    const source = db.prepare('SELECT quantity_units FROM product_location_balance WHERE product_id = ? AND location_id = ?').get(payload.productId, sourceId);
    if (!source || source.quantity_units < payload.physicalQtyUnits) {
      throw new CommandError('VALIDATION', '来源货位的实物数量不足。', { field: 'physicalQtyUnits', retryable: false });
    }
    const subtract = db.prepare(`UPDATE product_location_balance
      SET quantity_units = quantity_units - ?, updated_at = ?
      WHERE product_id = ? AND location_id = ? AND quantity_units >= ?`)
      .run(payload.physicalQtyUnits, now(), payload.productId, sourceId, payload.physicalQtyUnits);
    if (subtract.changes !== 1) throw new CommandError('CONFLICT', '来源货位数量已变化，请刷新后重试。', { field: 'physicalQtyUnits', retryable: true });
    db.prepare(`INSERT INTO product_location_balance(product_id, location_id, quantity_units, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(product_id, location_id) DO UPDATE SET
        quantity_units = product_location_balance.quantity_units + excluded.quantity_units,
        updated_at = excluded.updated_at`)
      .run(payload.productId, targetId, payload.physicalQtyUnits, now());

    const after = db.prepare('SELECT COALESCE(SUM(quantity_units), 0) AS total FROM product_location_balance WHERE product_id = ?').get(payload.productId).total;
    if (before !== after) throw new CommandError('STORAGE', '货位移动未能保持商品总实物数量不变；本次操作已回滚。', { retryable: true });

    const eventId = createId();
    db.prepare(`INSERT INTO location_transfer_event(
      event_id, request_id, product_id, from_location_id, to_location_id, physical_qty_units,
      round_id, scope_id, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(eventId, payload.requestId, payload.productId, payload.fromLocationId, payload.toLocationId,
        payload.physicalQtyUnits, round?.round_id ?? null, payload.scopeId ?? null, now());

    if (round) invalidateRoundEvidence(db, round.round_id, payload.productId, eventId, payload, context);
    return {
      eventId,
      productId: payload.productId,
      roundId: round?.round_id ?? null,
      fromLocationId: payload.fromLocationId,
      toLocationId: payload.toLocationId,
      physicalQtyUnits: payload.physicalQtyUnits,
      globalPhysicalQtyUnits: after,
      coverageInvalidated: Boolean(round)
    };
  }

  return { transferLocation };
}

function validateLocation(db, locationId, field) {
  const location = db.prepare('SELECT location_id, location_type, is_active FROM location WHERE location_id = ?').get(locationId);
  if (!location || !location.is_active || location.location_type === 'unassigned') {
    throw new CommandError('NOT_FOUND', '所选货位不存在或已停用。', { field, retryable: false });
  }
}

function invalidateRoundEvidence(db, roundId, productId, eventId, payload, context) {
  db.prepare(`UPDATE round_product_coverage SET
      coverage_state = 'needs_review', verified_complete = 0,
      evidence_json = json_set(evidence_json, '$.invalidatedBy', ?, '$.invalidatedAt', ?),
      updated_at = ?
    WHERE round_id = ? AND product_id = ?`)
    .run(eventId, context.now(), context.now(), roundId, productId);
  const evidence = JSON.stringify({ eventId, productId, scopeId: payload.scopeId ?? null, fromLocationId: payload.fromLocationId, toLocationId: payload.toLocationId });
  const digest = createHash('sha256').update(evidence).digest('hex');
  db.prepare(`INSERT INTO review_event(
      review_id, round_id, product_id, review_status, evidence_revision, evidence_hash, review_fingerprint,
      note, reviewer, created_at, request_id
    ) VALUES (?, ?, ?, 'invalidated', ?, ?, ?, ?, 'system', ?, ?)`)
    .run(context.createId(), roundId, productId, getRevision(db), digest, digest,
      '货位移动使既有盘点覆盖需要重新确认。', context.now(), payload.requestId);
}

module.exports = { UNASSIGNED_LOCATION_ID, createLocationService };

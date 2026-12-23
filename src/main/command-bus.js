'use strict';

const { createHash, randomUUID } = require('node:crypto');
const { AFFECTED_VIEWS_BY_COMMAND, COMMAND_MODES, COMMAND_NAMES, REASON_CODE_BY_COMMAND } = require('../contracts/index.ts');
const { getRevision, setRevision } = require('./database');
const { CommandError, errorPayload } = require('./errors');
const { validateCommandPayload } = require('./validators');
const { isArchiveDeleted } = require('./archive-service');

const COMMAND_SPECS = Object.freeze(Object.fromEntries(COMMAND_NAMES.map(name => [name, { mode: COMMAND_MODES[name] }])));

function stableValue(value) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new CommandError('VALIDATION', '请求中包含无效数字。');
    return value;
  }
  if (Buffer.isBuffer(value)) return { $binary: value.toString('base64') };
  if (value instanceof ArrayBuffer) return { $binary: Buffer.from(value).toString('base64') };
  if (ArrayBuffer.isView(value)) return { $binary: Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString('base64') };
  if (Array.isArray(value)) return value.map(stableValue);
  if (typeof value === 'object') {
    const result = {};
    for (const key of Object.keys(value).sort()) result[key] = stableValue(value[key]);
    return result;
  }
  throw new CommandError('VALIDATION', '请求格式不受支持。');
}
function stableStringify(value) { return JSON.stringify(stableValue(value)); }
function payloadHash(payload) {
  const forHash = { ...payload };
  delete forHash.requestId;
  return createHash('sha256').update(stableStringify(forHash)).digest('hex');
}

function finishRoundStateFingerprint(db) {
  const protectedState = {
    products: db.prepare('SELECT * FROM product ORDER BY product_id').all(),
    locations: db.prepare('SELECT * FROM location ORDER BY location_id').all(),
    productLocationBalances: db.prepare('SELECT * FROM product_location_balance ORDER BY product_id, location_id').all()
  };
  return createHash('sha256').update(stableStringify(protectedState)).digest('hex');
}

function responseError(code, message, revision, requestId = null, options = {}) {
  const safe = errorPayload(new CommandError(code, message, options));
  return { ok: false, requestId, revision, affectedViews: [], error: safe };
}
function normalizeHandlerResult(result, revision, command, requestId) {
  if (result && result.ok === false) {
    const source = result.error || {};
    const error = errorPayload(new CommandError(source.code, source.message || '操作未通过业务校验。', {
      field: source.field,
      retryable: source.retryable
    }));
    return { ok: false, requestId, revision, affectedViews: [], error };
  }
  const data = result && result.ok === true && Object.prototype.hasOwnProperty.call(result, 'data') ? result.data : result;
  return {
    ok: true,
    requestId,
    revision,
    affectedViews: [...(AFFECTED_VIEWS_BY_COMMAND[command] || [])],
    data: data === undefined ? null : data
  };
}
function safeAuditDetails(payload) {
  const keys = [
    'roundId', 'archiveId', 'scopeId', 'productId', 'categoryId', 'eventId', 'originalEventId', 'holdEventId',
    'fromLocationId', 'toLocationId', 'locationId', 'action', 'mode', 'sourceName', 'fileName',
    'reportType', 'movementType', 'requestId'
  ];
  const details = {};
  for (const key of keys) {
    const value = payload[key];
    if (value !== undefined && value !== null && ['string', 'number', 'boolean'].includes(typeof value)) details[key] = value;
  }
  return details;
}
function eventIds(payload, data, key) {
  const values = [payload?.[key], data?.[key]];
  if (Array.isArray(data?.[`${key}s`])) values.push(...data[`${key}s`]);
  return [...new Set(values.filter(value => typeof value === 'string' && value.length > 0))];
}

class CommandBus {
  constructor({ databaseManager, domain = {}, systemHandlers = {}, onDataChanged = () => {}, createId = randomUUID, now = () => new Date().toISOString() }) {
    this.databaseManager = databaseManager;
    this.domain = domain;
    this.systemHandlers = systemHandlers;
    this.onDataChanged = onDataChanged;
    this.createId = createId;
    this.now = now;
    this.queue = Promise.resolve();
  }

  async dispatch(command, payload) {
    const spec = COMMAND_SPECS[command];
    if (!spec) return responseError('UNAVAILABLE', '不支持此操作。', this.databaseManager.revision, payload?.requestId ?? null);
    try {
      validateCommandPayload(command, payload);
    } catch (error) {
      const details = errorPayload(error);
      return { ok: false, requestId: payload?.requestId ?? null, revision: this.databaseManager.revision, affectedViews: [], error: details };
    }
    if (spec.mode === 'read') return this.executeRead(command, payload);
    return this.withLock(() => this.executeWrite(command, payload, spec.mode));
  }

  async executeRead(command, payload) {
    const archiveId = command === 'readRound' || command === 'readModel' ? payload.roundId : null;
    if (archiveId && isArchiveDeleted(this.databaseManager.db, archiveId)) {
      return responseError('NOT_FOUND', '该历史归档已从历史记录移除。', this.databaseManager.revision, payload.requestId ?? null);
    }
    const handler = this.domain[command] || this.systemHandlers[command];
    const requestId = payload.requestId ?? null;
    if (typeof handler !== 'function') return responseError('UNAVAILABLE', '该业务模块尚未接入，数据未作修改。', this.databaseManager.revision, requestId);
    try {
      const result = await handler(payload, this.context(command, payload));
      return normalizeHandlerResult(result, this.databaseManager.revision, command, requestId);
    } catch (error) {
      return { ok: false, requestId, revision: this.databaseManager.revision, affectedViews: [], error: errorPayload(error) };
    }
  }

  withLock(task) {
    const previous = this.queue;
    let release;
    this.queue = new Promise(resolve => { release = resolve; });
    return previous.then(task).finally(release);
  }

  async executeWrite(command, payload, mode) {
    const handler = this.domain[command] || this.systemHandlers[command];
    if (typeof handler !== 'function') return responseError('UNAVAILABLE', '该业务模块尚未接入，数据未作修改。', this.databaseManager.revision, payload.requestId);

    const db = this.databaseManager.db;
    const requestId = payload.requestId;
    const hash = payloadHash(payload);
    const prior = db.prepare('SELECT command, payload_hash, response_json FROM command_receipts WHERE request_id = ?').get(requestId);
    if (prior) {
      if (prior.command !== command || prior.payload_hash !== hash) {
        return responseError('IDEMPOTENCY_KEY_REUSED', '此 requestId 已用于另一项操作；请为新的操作生成新的 requestId。', this.databaseManager.revision, requestId);
      }
      try { return JSON.parse(prior.response_json); }
      catch { return responseError('STORAGE', '已保存的操作回执无法读取，请保留当前输入后重试。', this.databaseManager.revision, requestId); }
    }

    const currentRevision = this.databaseManager.revision;
    if (payload.expectedRevision !== currentRevision) return this.revisionConflict(payload, currentRevision);
    if (mode === 'replacement') return this.executeReplacement(command, payload, handler, hash, currentRevision);
    if (mode === 'side-effect') return this.executeSideEffect(command, payload, handler, hash, currentRevision);
    return this.executeMutation(command, payload, handler, hash);
  }

  revisionConflict(payload, currentRevision) {
    return responseError('CONFLICT', '数据已被其他操作更新。当前输入已保留，请刷新数据后重新提交。', currentRevision, payload.requestId, { retryable: true });
  }

  executeMutation(command, payload, handler, hash) {
    const db = this.databaseManager.db;
    let output;
    const afterCommitCallbacks = [];
    try {
      output = db.transaction(() => {
        const latestRevision = getRevision(db);
        if (latestRevision !== payload.expectedRevision) return { response: this.revisionConflict(payload, latestRevision), changed: false };
        const finishRoundStateBefore = command === 'finishRound' ? finishRoundStateFingerprint(db) : null;
        const totalChangesBeforeHandler = db.prepare('SELECT total_changes() AS value').get().value;
        let result;
        try {
          result = handler(payload, this.context(command, payload, hash, callback => {
            if (typeof callback !== 'function') throw new TypeError('onCommit callback must be a function');
            afterCommitCallbacks.push(callback);
          }));
          if (result && typeof result.then === 'function') throw new CommandError('UNAVAILABLE', '写入业务处理必须在 SQLite 事务内同步完成。');
        } catch (error) {
          if (!(error instanceof CommandError)) throw error;
          if (db.prepare('SELECT total_changes() AS value').get().value !== totalChangesBeforeHandler) throw error;
          result = { ok: false, error: errorPayload(error) };
        }
        if (result?.ok === false && db.prepare('SELECT total_changes() AS value').get().value !== totalChangesBeforeHandler) {
          throw new CommandError('STORAGE', '业务处理失败前已写入部分数据；该事务已回滚，请保留当前输入后重试。');
        }
        if (finishRoundStateBefore !== null && finishRoundStateFingerprint(db) !== finishRoundStateBefore) {
          throw new CommandError('CONFLICT', '结束盘点不能修改商品档案、货位分配或 2.5D 场景引用。', { retryable: false });
        }
        const response = normalizeHandlerResult(result, latestRevision, command, payload.requestId);
        const changed = response.ok;
        if (changed) {
          response.revision = latestRevision + 1;
          setRevision(db, response.revision);
          db.prepare(`INSERT INTO audit_log(event_id, request_id, command, actor, details_json, created_at)
            VALUES (?, ?, ?, 'local-user', ?, ?)`).run(this.createId(), payload.requestId, command, JSON.stringify(safeAuditDetails(payload)), this.now());
        }
        db.prepare(`INSERT INTO command_receipts(request_id, command, payload_hash, response_json, resulting_revision, created_at)
          VALUES (?, ?, ?, ?, ?, ?)`).run(payload.requestId, command, hash, JSON.stringify(response), response.revision, this.now());
        return { response, changed };
      }).immediate();
    } catch (error) {
      return { ok: false, requestId: payload.requestId, revision: this.databaseManager.revision, affectedViews: [], error: errorPayload(error) };
    }
    if (output.changed) {
      for (const callback of afterCommitCallbacks) {
        try { callback(); } catch { /* The database is already committed; post-commit cleanup cannot undo it. */ }
      }
      this.notifyCommitted(command, payload, output.response);
    }
    return output.response;
  }

  async executeSideEffect(command, payload, handler, hash, currentRevision) {
    try {
      const result = await handler(payload, this.context(command, payload, hash));
      const response = normalizeHandlerResult(result, this.databaseManager.revision, command, payload.requestId);
      this.databaseManager.db.transaction(() => {
        this.databaseManager.db.prepare(`INSERT INTO command_receipts(request_id, command, payload_hash, response_json, resulting_revision, created_at)
          VALUES (?, ?, ?, ?, ?, ?)`).run(payload.requestId, command, hash, JSON.stringify(response), response.revision, this.now());
        this.databaseManager.db.prepare(`INSERT INTO audit_log(event_id, request_id, command, actor, details_json, created_at)
          VALUES (?, ?, ?, 'local-user', ?, ?)`).run(this.createId(), payload.requestId, command, JSON.stringify(safeAuditDetails(payload)), this.now());
      }).immediate();
      return response;
    } catch (error) {
      return { ok: false, requestId: payload.requestId, revision: currentRevision, affectedViews: [], error: errorPayload(error) };
    }
  }

  async executeReplacement(command, payload, handler, hash, currentRevision) {
    try {
      const result = await handler(payload, this.context(command, payload, hash));
      const response = normalizeHandlerResult(result, result?.revision ?? this.databaseManager.revision, command, payload.requestId);
      if (response.ok && response.revision > currentRevision) this.notifyCommitted(command, payload, response);
      return response;
    } catch (error) {
      return { ok: false, requestId: payload.requestId, revision: this.databaseManager.revision, affectedViews: [], error: errorPayload(error) };
    }
  }

  notifyCommitted(command, payload, response) {
    try {
      this.onDataChanged({
        revision: response.revision,
        views: [...(AFFECTED_VIEWS_BY_COMMAND[command] || [])],
        roundIds: eventIds(payload, response.data, 'roundId'),
        productIds: eventIds(payload, response.data, 'productId'),
        reasonCode: REASON_CODE_BY_COMMAND[command]
      });
    } catch { /* The committed DB transaction must not be reported as failed. */ }
  }

  context(command, payload, hash, onCommit) {
    return {
      command,
      db: this.databaseManager.db,
      databaseManager: this.databaseManager,
      revision: this.databaseManager.revision,
      requestId: payload.requestId ?? null,
      payloadHash: hash,
      createId: this.createId,
      now: this.now,
      ...(onCommit ? { onCommit } : {})
    };
  }
}

module.exports = { COMMAND_SPECS, CommandBus, payloadHash, stableStringify };

'use strict';

const {
  COMMAND_NAMES, COMMAND_MODES, VIEW_KEYS, PRODUCT_KINDS, MAX_BACKUP_BYTES
} = require('../contracts/index.ts');
const { CommandError } = require('./errors');

const COMMAND_SET = new Set(COMMAND_NAMES);
const VIEWS = new Set(VIEW_KEYS);
const KINDS = new Set(PRODUCT_KINDS);
const MOVEMENT_KINDS = new Set(['sale', 'return', 'receipt', 'transfer-in', 'transfer-out', 'internal-transfer', 'loss', 'other', 'reverse']);
const MUTATION_FIELDS = ['requestId', 'expectedRevision'];

const FIELDS = Object.freeze({
  readModel: ['view', 'requestId', 'roundId', 'filters'],
  readRound: ['requestId', 'roundId'],
  previewLedger: ['fileName', 'fileData', 'mapping'],
  commitLedger: [...MUTATION_FIELDS, 'previewToken', 'roundName'],
  pauseRound: [...MUTATION_FIELDS, 'roundId'],
  resumeRound: [...MUTATION_FIELDS, 'roundId'],
  voidRound: [...MUTATION_FIELDS, 'roundId', 'reason'],
  scan: [...MUTATION_FIELDS, 'roundId', 'scopeId', 'locationId', 'barcodeRaw', 'occurredAt'],
  adjustCount: [...MUTATION_FIELDS, 'roundId', 'scopeId', 'locationId', 'productId', 'action', 'quantity', 'originalEventId', 'reason', 'source'],
  transferLocation: [...MUTATION_FIELDS, 'productId', 'fromLocationId', 'toLocationId', 'physicalQtyUnits', 'roundId', 'scopeId'],
  recordMovement: [...MUTATION_FIELDS, 'roundId', 'scopeId', 'locationId', 'sourceLocationId', 'targetLocationId', 'productId', 'barcodeRaw', 'movementType', 'quantity', 'originalEventId', 'physicalAt', 'ledgerAt', 'sourceDocumentKey', 'isInCountProjection', 'evidenceNote'],
  updateProduct: [...MUTATION_FIELDS, 'productId', 'patch'],
  updateCategory: [...MUTATION_FIELDS, 'categoryId', 'patch', 'action', 'name', 'parentId', 'keywords', 'confirmed', 'migrateToCategoryId', 'orderedIds', 'reason'],
  editLedger: [...MUTATION_FIELDS, 'productId', 'patch', 'reason'],
  updateEditLogReason: [...MUTATION_FIELDS, 'sequence', 'reason'],
  editPermission: [...MUTATION_FIELDS, 'action', 'password', 'newPassword'],
  skipLedgerIssue: [...MUTATION_FIELDS, 'batchId', 'rowNumber', 'reason'],
  scanEntry: [...MUTATION_FIELDS, 'roundId', 'barcodeRaw', 'quantity', 'note', 'occurredAt'],
  editScanEntry: [...MUTATION_FIELDS, 'entryId', 'patch', 'reason'],
  deleteScanEntry: [...MUTATION_FIELDS, 'entryId'],
  restoreScanEntry: [...MUTATION_FIELDS, 'entryId'], deleteStrangerScans: [...MUTATION_FIELDS, 'roundId', 'productId', 'confirmed'],
  updateNote: [...MUTATION_FIELDS, 'scopeType', 'scopeId', 'noteText', 'supersedesNoteId'],
  recordServiceCount: [...MUTATION_FIELDS, 'roundId', 'productId', 'barcodeRaw', 'quantity', 'note'],
  createHold: [...MUTATION_FIELDS, 'roundId', 'scopeId', 'productId', 'quantity', 'note', 'locationId'],
  resolveHold: [...MUTATION_FIELDS, 'holdEventId', 'resolution', 'saleEventId', 'countedInRound', 'sourceDocumentKey', 'physicalAt', 'note'],
  reviewItem: [...MUTATION_FIELDS, 'roundId', 'productId', 'eventId', 'status', 'reviewFingerprint', 'mark', 'tags', 'reason', 'source', 'mode', 'items', 'note', 'confirmMissingZero', 'scopeId'],
  resolveUnmatched: [...MUTATION_FIELDS, 'eventId', 'productId', 'newProduct'],
  finishRound: [...MUTATION_FIELDS, 'roundId', 'confirmedScopeIds', 'confirmed', 'source'],
  adjustInventoryBalance: [...MUTATION_FIELDS, 'productId', 'locationId', 'deltaUnits', 'reason'],
  exportReport: [...MUTATION_FIELDS, 'kind', 'roundId', 'locationId', 'scope', 'filters', 'confirmed'],
  deleteArchive: [...MUTATION_FIELDS, 'archiveId', 'confirmed'],
  reopenRound: [...MUTATION_FIELDS, 'roundId'],
  resetOperationalData: [...MUTATION_FIELDS, 'confirmed'],
  createBackup: [...MUTATION_FIELDS, 'confirmed'],
  restoreBackup: [...MUTATION_FIELDS, 'fileName', 'fileData', 'confirmed']
});

function fail(message, field) {
  throw new CommandError('VALIDATION', message, { field, retryable: false });
}
function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}
function requiredString(value, field, { min = 1, max = 500 } = {}) {
  if (typeof value !== 'string' || value.trim().length < min || value.length > max) fail(`字段「${field}」缺少有效文本。`, field);
}
function optionalString(value, field, options) {
  if (value !== undefined && value !== null) requiredString(value, field, options);
}
function integer(value, field, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) {
  if (!Number.isSafeInteger(value) || value < min || value > max) fail(`字段「${field}」必须是范围内的整数。`, field);
}
function enumValue(value, allowed, field) {
  if (!allowed.has(value)) fail(`字段「${field}」的取值无效。`, field);
}
function nullableId(value, field, required = true) {
  if (!required && value === undefined) return;
  if (value !== null) requiredString(value, field, { max: 200 });
}
function fileBytes(value, field, maxBytes = 50 * 1024 * 1024) {
  let size;
  if (Buffer.isBuffer(value)) size = value.byteLength;
  else if (value instanceof ArrayBuffer) size = value.byteLength;
  else if (ArrayBuffer.isView(value)) size = value.byteLength;
  else fail(`字段「${field}」必须是文件数据。`, field);
  if (size <= 0 || size > maxBytes) fail(`字段「${field}」文件大小超出允许范围。`, field);
}
function exactKeys(command, payload) {
  const allowed = FIELDS[command];
  for (const key of Object.keys(payload)) if (!allowed.includes(key)) fail(`请求包含不支持的字段「${key}」。`, key);
}
function validateEnvelope(command, payload) {
  if (COMMAND_MODES[command] === 'read') {
    optionalString(payload.requestId, 'requestId', { min: 8, max: 128 });
    return;
  }
  requiredString(payload.requestId, 'requestId', { min: 8, max: 128 });
  integer(payload.expectedRevision, 'expectedRevision');
}
function validateCommandPayload(command, payload) {
  if (!COMMAND_SET.has(command)) fail('不支持此操作。', 'command');
  if (!isObject(payload)) fail('请求内容格式无效。', 'payload');
  exactKeys(command, payload);
  validateEnvelope(command, payload);

  switch (command) {
    case 'readModel':
      enumValue(payload.view, VIEWS, 'view');
      nullableId(payload.roundId, 'roundId', false);
      if (payload.filters !== undefined && !isObject(payload.filters)) fail('筛选条件格式无效。', 'filters');
      break;
    case 'readRound':
      requiredString(payload.roundId, 'roundId', { max: 200 });
      break;
    case 'previewLedger':
      requiredString(payload.fileName, 'fileName', { max: 255 });
      fileBytes(payload.fileData, 'fileData');
      if (payload.mapping !== undefined && !isObject(payload.mapping)) fail('导入列映射格式无效。', 'mapping');
      break;
    case 'commitLedger':
      requiredString(payload.previewToken, 'previewToken', { max: 200 });
      optionalString(payload.roundName, 'roundName', { max: 200 });
      break;
    case 'pauseRound':
    case 'resumeRound':
      requiredString(payload.roundId, 'roundId', { max: 200 });
      break;
    case 'voidRound':
      requiredString(payload.roundId, 'roundId', { max: 200 });
      requiredString(payload.reason, 'reason', { max: 2000 });
      break;
    case 'scan':
      requiredString(payload.roundId, 'roundId', { max: 200 });
      requiredString(payload.scopeId, 'scopeId', { max: 200 });
      nullableId(payload.locationId, 'locationId');
      requiredString(payload.barcodeRaw, 'barcodeRaw', { max: 500 });
      optionalString(payload.occurredAt, 'occurredAt', { max: 80 });
      break;
    case 'adjustCount':
      if (payload.source !== undefined) enumValue(payload.source, new Set(['reconcile']), 'source');
      if (payload.source === 'reconcile') {
        requiredString(payload.roundId, 'roundId', { max: 200 });
        nullableId(payload.scopeId, 'scopeId', false);
        nullableId(payload.locationId, 'locationId', false);
        requiredString(payload.productId, 'productId', { max: 200 });
        enumValue(payload.action, new Set(['set-total', 'confirm-zero']), 'action');
        if (payload.action === 'set-total') integer(payload.quantity, 'quantity');
        else if (payload.quantity !== undefined) integer(payload.quantity, 'quantity');
        requiredString(payload.reason, 'reason', { max: 2000 });
        break;
      }
      requiredString(payload.roundId, 'roundId', { max: 200 });
      requiredString(payload.scopeId, 'scopeId', { max: 200 });
      nullableId(payload.locationId, 'locationId');
      requiredString(payload.productId, 'productId', { max: 200 });
      enumValue(payload.action, new Set(['append', 'set-total', 'confirm-zero', 'reverse']), 'action');
      if (payload.quantity !== undefined) integer(payload.quantity, 'quantity');
      if (payload.action !== 'confirm-zero' && payload.quantity === undefined) fail('此数量调整必须提供 quantity。', 'quantity');
      if (payload.action === 'reverse') requiredString(payload.originalEventId, 'originalEventId', { max: 200 });
      optionalString(payload.originalEventId, 'originalEventId', { max: 200 });
      optionalString(payload.reason, 'reason', { max: 2000 });
      break;
    case 'transferLocation':
      requiredString(payload.productId, 'productId', { max: 200 });
      nullableId(payload.fromLocationId, 'fromLocationId');
      nullableId(payload.toLocationId, 'toLocationId');
      if (payload.fromLocationId === payload.toLocationId) fail('来源与目标货位必须不同。', 'toLocationId');
      integer(payload.physicalQtyUnits, 'physicalQtyUnits', { min: 1 });
      nullableId(payload.roundId, 'roundId', false);
      nullableId(payload.scopeId, 'scopeId', false);
      if (payload.scopeId !== undefined && payload.roundId === undefined) fail('指定 scopeId 时必须同时指定 roundId。', 'roundId');
      break;
    case 'recordMovement':
      requiredString(payload.roundId, 'roundId', { max: 200 });
      nullableId(payload.scopeId, 'scopeId');
      nullableId(payload.locationId, 'locationId');
      nullableId(payload.sourceLocationId, 'sourceLocationId');
      nullableId(payload.targetLocationId, 'targetLocationId');
      if (payload.productId === undefined && payload.barcodeRaw === undefined) fail('营业变动必须提供 productId 或 barcodeRaw。', 'productId');
      optionalString(payload.productId, 'productId', { max: 200 });
      optionalString(payload.barcodeRaw, 'barcodeRaw', { max: 500 });
      enumValue(payload.movementType, MOVEMENT_KINDS, 'movementType');
      integer(payload.quantity, 'quantity', { min: 1 });
      if (payload.movementType === 'reverse') requiredString(payload.originalEventId, 'originalEventId', { max: 200 });
      optionalString(payload.originalEventId, 'originalEventId', { max: 200 });
      optionalString(payload.physicalAt, 'physicalAt', { max: 80 });
      optionalString(payload.ledgerAt, 'ledgerAt', { max: 80 });
      optionalString(payload.sourceDocumentKey, 'sourceDocumentKey', { max: 300 });
      optionalString(payload.evidenceNote, 'evidenceNote', { max: 2000 });
      if (payload.isInCountProjection !== undefined && typeof payload.isInCountProjection !== 'boolean') fail('字段「isInCountProjection」必须为布尔值。', 'isInCountProjection');
      break;
    case 'updateProduct':
      requiredString(payload.productId, 'productId', { max: 200 });
      validatePatch(payload.patch, new Set(['productName', 'skuCode', 'brand', 'modelCode', 'color', 'size', 'specification', 'categoryId', 'productKind', 'retailPriceCents', 'costPriceCents', 'currencyCode']), 'patch');
      if (payload.patch.productKind !== undefined) enumValue(payload.patch.productKind, KINDS, 'patch.productKind');
      for (const key of ['retailPriceCents', 'costPriceCents']) if (payload.patch[key] !== undefined && payload.patch[key] !== null) integer(payload.patch[key], `patch.${key}`);
      break;
    case 'updateCategory':
      if (payload.action === 'create') {
        requiredString(payload.name, 'name', { max: 200 });
        nullableId(payload.parentId, 'parentId', false);
        if (payload.keywords !== undefined && payload.keywords !== null && (typeof payload.keywords !== 'string' || payload.keywords.length > 1000)) fail('字段「keywords」格式或长度不正确。', 'keywords');
        if (payload.sortOrder !== undefined) integer(payload.sortOrder, 'sortOrder');
        if (payload.confirmed !== undefined && typeof payload.confirmed !== 'boolean') fail('字段「confirmed」必须为布尔值。', 'confirmed');
      } else if (payload.action === 'delete') {
        requiredString(payload.categoryId, 'categoryId', { max: 200 });
        nullableId(payload.migrateToCategoryId, 'migrateToCategoryId', false);
      } else if (payload.action === 'reorder') {
        nullableId(payload.parentId, 'parentId', false);
        if (!Array.isArray(payload.orderedIds) || payload.orderedIds.length === 0 || payload.orderedIds.length > 5000) {
          fail('字段「orderedIds」必须是非空分类 ID 数组。', 'orderedIds');
        }
        for (const id of payload.orderedIds) requiredString(id, 'orderedIds', { max: 200 });
      } else if (payload.action === 'merge') {
        requiredString(payload.categoryId, 'categoryId', { max: 200 });
        nullableId(payload.migrateToCategoryId, 'migrateToCategoryId', false);
      } else {
        requiredString(payload.categoryId, 'categoryId', { max: 200 });
        if (payload.patch !== undefined) {
          validatePatch(payload.patch, new Set(['name', 'parentId', 'sortOrder', 'isActive', 'keywords', 'confirmed']), 'patch');
          if (payload.patch.name !== undefined) requiredString(payload.patch.name, 'patch.name', { max: 200 });
          if (payload.patch.parentId !== undefined) nullableId(payload.patch.parentId, 'patch.parentId', true);
          if (payload.patch.sortOrder !== undefined) integer(payload.patch.sortOrder, 'patch.sortOrder');
          if (payload.patch.isActive !== undefined && typeof payload.patch.isActive !== 'boolean') fail('字段「patch.isActive」必须为布尔值。', 'patch.isActive');
          if (payload.patch.confirmed !== undefined && typeof payload.patch.confirmed !== 'boolean') fail('字段「patch.confirmed」必须为布尔值。', 'patch.confirmed');
          if (payload.patch.keywords !== undefined && payload.patch.keywords !== null && (typeof payload.patch.keywords !== 'string' || payload.patch.keywords.length > 1000)) fail('字段「patch.keywords」格式或长度不正确。', 'patch.keywords');
        }
      }
      break;
    case 'editLedger':
      requiredString(payload.productId, 'productId', { max: 200 });
      optionalString(payload.reason, 'reason', { max: 2000 });
      validatePatch(payload.patch, new Set(['productName', 'skuCode', 'categoryId', 'productKind', 'attribute', 'goodsType', 'bookQtyMilli', 'retailPriceCents', 'memberPriceCents', 'costPriceCents', 'note']), 'patch');
      if (payload.patch.productName !== undefined) requiredString(payload.patch.productName, 'patch.productName', { max: 300 });
      if (payload.patch.productKind !== undefined) enumValue(payload.patch.productKind, KINDS, 'patch.productKind');
      if (payload.patch.attribute !== undefined) enumValue(payload.patch.attribute, new Set(['实物', '服务', '课程', '其他']), 'patch.attribute');
      if (payload.patch.goodsType !== undefined) enumValue(payload.patch.goodsType, new Set(['标品', '非标品']), 'patch.goodsType');
      if (payload.patch.bookQtyMilli !== undefined) integer(payload.patch.bookQtyMilli, 'patch.bookQtyMilli');
      for (const key of ['retailPriceCents', 'memberPriceCents', 'costPriceCents']) if (payload.patch[key] !== undefined && payload.patch[key] !== null) integer(payload.patch[key], `patch.${key}`);
      break;
    case 'skipLedgerIssue':
      requiredString(payload.batchId, 'batchId', { max: 200 });
      integer(payload.rowNumber, 'rowNumber', { min: 2 });
      optionalString(payload.reason, 'reason', { max: 2000 });
      break;
    case 'scanEntry':
      optionalString(payload.roundId, 'roundId', { max: 200 });
      requiredString(payload.barcodeRaw, 'barcodeRaw', { max: 500 });
      if (payload.quantity !== undefined) integer(payload.quantity, 'quantity', { min: 1, max: 99999 });
      optionalString(payload.note, 'note', { max: 2000 });
      optionalString(payload.occurredAt, 'occurredAt', { max: 80 });
      break;
    case 'editScanEntry':
      requiredString(payload.entryId, 'entryId', { max: 200 });
      optionalString(payload.reason, 'reason', { max: 2000 });
      validatePatch(payload.patch, new Set(['quantity', 'note', 'productName', 'skuCode', 'categoryId', 'retailPriceCents', 'costPriceCents', 'bookQtyMilli', 'attribute']), 'patch');
      if (payload.patch.quantity !== undefined) integer(payload.patch.quantity, 'quantity', { min: 1, max: 99999 });
      if (payload.patch.note !== undefined && payload.patch.note !== null) { if (typeof payload.patch.note !== 'string' || payload.patch.note.length > 2000) fail('字段「patch.note」格式或长度不正确。', 'patch.note'); }
      if (payload.patch.productName !== undefined) requiredString(payload.patch.productName, 'patch.productName', { max: 300 });
      if (payload.patch.attribute !== undefined) enumValue(payload.patch.attribute, new Set(['实物', '服务', '课程', '其他']), 'patch.attribute');
      if (payload.patch.bookQtyMilli !== undefined) integer(payload.patch.bookQtyMilli, 'patch.bookQtyMilli');
      for (const key of ['retailPriceCents', 'costPriceCents']) if (payload.patch[key] !== undefined && payload.patch[key] !== null) integer(payload.patch[key], `patch.${key}`);
      break;
    case 'deleteStrangerScans':
      requiredString(payload.roundId, 'roundId', { max: 200 });
      requiredString(payload.productId, 'productId', { max: 200 });
      if(payload.confirmed!==true) fail('请先确认删除陌生商品本轮扫码。','confirmed');
      break;
    case 'deleteScanEntry':
    case 'restoreScanEntry':
      requiredString(payload.entryId, 'entryId', { max: 200 });
      break;
    case 'updateEditLogReason':
      integer(payload.sequence, 'sequence', { min: 1 });
      requiredString(payload.reason, 'reason', { max: 2000 });
      break;
    case 'editPermission':
      enumValue(payload.action, new Set(['lock', 'unlock', 'change']), 'action');
      if (payload.action !== 'lock') requiredString(payload.password, 'password', { min: 4, max: 200 });
      if (payload.action === 'change') requiredString(payload.newPassword, 'newPassword', { min: 4, max: 200 });
      break;
    case 'updateNote':
      enumValue(payload.scopeType, new Set(['product', 'round', 'business-event', 'coverage', 'category']), 'scopeType');
      requiredString(payload.scopeId, 'scopeId', { max: 200 });
      requiredString(payload.noteText, 'noteText', { max: 10000 });
      optionalString(payload.supersedesNoteId, 'supersedesNoteId', { max: 200 });
      break;
    case 'recordServiceCount':
      requiredString(payload.roundId, 'roundId', { max: 200 });
      nullableId(payload.productId, 'productId', false);
      requiredString(payload.barcodeRaw, 'barcodeRaw', { max: 500 });
      integer(payload.quantity, 'quantity');
      optionalString(payload.note, 'note', { max: 2000 });
      break;
    case 'createHold':
      requiredString(payload.roundId, 'roundId', { max: 200 });
      requiredString(payload.scopeId, 'scopeId', { max: 200 });
      requiredString(payload.productId, 'productId', { max: 200 });
      integer(payload.quantity, 'quantity', { min: 1 });
      optionalString(payload.note, 'note', { max: 2000 });
      nullableId(payload.locationId, 'locationId', false);
      break;
    case 'resolveHold':
      requiredString(payload.holdEventId, 'holdEventId', { max: 200 });
      enumValue(payload.resolution, new Set(['confirm-sale', 'cancel']), 'resolution');
      if (payload.resolution === 'confirm-sale') requiredString(payload.saleEventId, 'saleEventId', { max: 200 });
      optionalString(payload.saleEventId, 'saleEventId', { max: 200 });
      if (payload.countedInRound !== undefined &&
        (payload.resolution !== 'confirm-sale' || typeof payload.countedInRound !== 'boolean')) {
        fail('计入实盘状态仅用于成交确认，必须为布尔值。', 'countedInRound');
      }
      optionalString(payload.sourceDocumentKey, 'sourceDocumentKey', { max: 300 });
      optionalString(payload.physicalAt, 'physicalAt', { max: 80 });
      optionalString(payload.note, 'note', { max: 2000 });
      break;
    case 'reviewItem':
      requiredString(payload.roundId, 'roundId', { max: 200 });
      if (payload.source !== undefined) enumValue(payload.source, new Set(['reconcile']), 'source');
      if (payload.source === 'reconcile') {
        const mode = payload.mode === undefined ? 'review' : payload.mode;
        enumValue(mode, new Set(['review', 'revoke', 'annotate']), 'mode');
        optionalString(payload.scopeId, 'scopeId', { max: 200 });
        if (payload.status !== undefined) enumValue(payload.status, new Set(['approved', 'rejected', 'pending']), 'status');
        if (payload.items !== undefined) {
          if (!Array.isArray(payload.items) || payload.items.length === 0 || payload.items.length > 5000) fail('批量核对 items 必须是非空数组且最多 5000 项。', 'items');
          for (const item of payload.items) {
            if (!isObject(item)) fail('items 元素格式无效。', 'items');
            requiredString(item.productId, 'items.productId', { max: 200 });
            if (mode === 'review') requiredString(item.reviewFingerprint, 'items.reviewFingerprint', { max: 256 });
            else optionalString(item.reviewFingerprint, 'items.reviewFingerprint', { max: 256 });
            for (const key of Object.keys(item)) if (!['productId', 'reviewFingerprint'].includes(key)) fail('items 不支持字段。', 'items');
          }
        } else {
          requiredString(payload.productId, 'productId', { max: 200 });
          if (mode === 'review') requiredString(payload.reviewFingerprint, 'reviewFingerprint', { max: 256 });
          else optionalString(payload.reviewFingerprint, 'reviewFingerprint', { max: 256 });
        }
        if (payload.confirmMissingZero !== undefined && typeof payload.confirmMissingZero !== 'boolean') fail('confirmMissingZero 必须为布尔值。', 'confirmMissingZero');
        if (payload.note !== undefined && (typeof payload.note !== 'string' || payload.note.length > 2000)) fail('备注不能超过 2000 字。', 'note');
        if (payload.mark !== undefined && payload.mark !== null && (typeof payload.mark !== 'string' || payload.mark.length > 200)) fail('异常标注格式无效。', 'mark');
      } else {
        if (payload.productId === undefined && payload.eventId === undefined) fail('复核必须指定商品或事件。', 'productId');
        optionalString(payload.productId, 'productId', { max: 200 });
        optionalString(payload.eventId, 'eventId', { max: 200 });
        enumValue(payload.status, new Set(['approved', 'rejected', 'pending']), 'status');
        requiredString(payload.reviewFingerprint, 'reviewFingerprint', { max: 256 });
        if (payload.mark !== undefined && payload.mark !== null) requiredString(payload.mark, 'mark', { max: 200 });
      }
      if (payload.tags !== undefined && (!Array.isArray(payload.tags) || payload.tags.length > 32 || payload.tags.some(tag => typeof tag !== 'string' || !tag.trim() || tag.length > 80))) fail('tags 必须是最多 32 个有效短标签。', 'tags');
      optionalString(payload.reason, 'reason', { max: 2000 });
      break;
    case 'resolveUnmatched':
      requiredString(payload.eventId, 'eventId', { max: 200 });
      if ((payload.productId === undefined) === (payload.newProduct === undefined)) fail('必须指定现有 productId 或提供 newProduct（二选一）。', 'productId');
      optionalString(payload.productId, 'productId', { max: 200 });
      if (payload.newProduct !== undefined) {
        validatePatch(payload.newProduct, new Set(['productName', 'productKind', 'skuCode', 'categoryId']), 'newProduct');
        requiredString(payload.newProduct.productName, 'newProduct.productName', { max: 300 });
        enumValue(payload.newProduct.productKind, new Set(['physical', 'service']), 'newProduct.productKind');
        optionalString(payload.newProduct.skuCode, 'newProduct.skuCode', { max: 200 });
        nullableId(payload.newProduct.categoryId, 'newProduct.categoryId', false);
      }
      break;
    case 'finishRound':
      if (payload.source !== undefined) enumValue(payload.source, new Set(['reconcile']), 'source');
      requiredString(payload.roundId, 'roundId', { max: 200 });
      if (!Array.isArray(payload.confirmedScopeIds) || payload.confirmedScopeIds.some(id => typeof id !== 'string' || !id.trim())) fail('必须明确确认本轮已完成的任务段。', 'confirmedScopeIds');
      if (payload.confirmed !== true) fail('结束轮次前需要确认。', 'confirmed');
      break;
    case 'exportReport':
      enumValue(payload.kind, new Set(['round-summary', 'round-workbook', 'stock', 'ledger']), 'kind');
      nullableId(payload.roundId, 'roundId', false);
      if (payload.kind !== 'stock' && Object.prototype.hasOwnProperty.call(payload, 'locationId')) {
        fail('locationId 仅适用于 kind 为 stock 的报表。', 'locationId');
      }
      if (payload.kind === 'stock') nullableId(payload.locationId, 'locationId', false);
      if (payload.kind === 'round-summary' && payload.roundId === undefined) fail('历史轮次总结必须指定 roundId。', 'roundId');
      if (payload.scope !== undefined && !isObject(payload.scope)) fail('导出范围格式无效。', 'scope');
      if (payload.filters !== undefined && !isObject(payload.filters)) fail('导出筛选格式无效。', 'filters');
      if (payload.confirmed !== true) fail('导出前需要确认。', 'confirmed');
      break;
    case 'deleteArchive':
      requiredString(payload.archiveId, 'archiveId', { max: 200 });
      if (payload.confirmed !== true) fail('删除历史归档前需要确认。', 'confirmed');
      break;
    case 'reopenRound':
      requiredString(payload.roundId, 'roundId', { max: 200 });
      break;
    case 'resetOperationalData':
      if (payload.confirmed !== true) fail('执行测试清理前需要确认。', 'confirmed');
      break;
    case 'adjustInventoryBalance':
      requiredString(payload.productId, 'productId', { max: 200 });
      nullableId(payload.locationId, 'locationId', false);
      if (!Number.isSafeInteger(payload.deltaUnits) || payload.deltaUnits === 0) fail('deltaUnits 必须是非零安全整数。', 'deltaUnits');
      requiredString(payload.reason, 'reason', { max: 2000 });
      break;
    case 'createBackup':
      if (payload.confirmed !== true) fail('创建备份前需要确认。', 'confirmed');
      break;
    case 'restoreBackup':
      requiredString(payload.fileName, 'fileName', { max: 255 });
      fileBytes(payload.fileData, 'fileData', MAX_BACKUP_BYTES);
      if (payload.confirmed !== true) fail('恢复备份前需要确认。', 'confirmed');
      break;
    default:
      fail('不支持此操作。', 'command');
  }
  return payload;
}

function validatePatch(patch, allowed, field) {
  if (!isObject(patch) || Object.keys(patch).length === 0) fail(`字段「${field}」必须包含至少一个修改项。`, field);
  for (const key of Object.keys(patch)) if (!allowed.has(key)) fail(`字段「${field}.${key}」不允许修改。`, `${field}.${key}`);
}

module.exports = { COMMAND_SET, FIELDS, validateCommandPayload };

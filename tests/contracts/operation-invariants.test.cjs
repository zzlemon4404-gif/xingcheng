'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { existsSync, readFileSync, readdirSync } = require('node:fs');
const { join } = require('node:path');
const { spawnSync } = require('node:child_process');
const Inventory = require('../../src/domain/inventory.js');
const { validateCommandPayload } = require('../../src/main/validators.js');

const root = join(__dirname, '..', '..');
const fixture = JSON.parse(readFileSync(join(root, 'tests', 'fixtures', 'operation-invariants.json'), 'utf8'));
const sharedContract = readFileSync(join(root, 'src', 'contracts', 'index.ts'), 'utf8');
const validatorsSource = readFileSync(join(root, 'src', 'main', 'validators.js'), 'utf8');
const migrationSource = readFileSync(join(root, 'src', 'main', 'migrations', '001-initial-schema.js'), 'utf8');
const commandBusSource = readFileSync(join(root, 'src', 'main', 'command-bus.js'), 'utf8');
const cases = new Map(fixture.cases.map(item => [item.id, item]));

function getCase(id) {
  const item = cases.get(id);
  assert.ok(item, `缺少操作不变量场景: ${id}`);
  return item;
}

function interfaceBody(name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = sharedContract.match(new RegExp(`export\\s+interface\\s+${escaped}\\b[^\\{]*\\{([\\s\\S]*?)\\n\\}`, 'm'));
  assert.ok(match, `共享契约缺少 interface ${name}`);
  return match[1];
}

function makeOpenRound(roundId = 'ROUND-OP-SYN-001') {
  return Inventory.createRound({
    roundId,
    scopes: [{ scopeId: 'SCOPE-ALL-SYN', scopeType: 'custom', locationIds: [] }]
  });
}

function makeReviewRound() {
  const round = Inventory.createRound({
    roundId: 'ROUND-REVIEW-SYN-001',
    locationIds: ['LOC-REVIEW-SYN'],
    locations: [{ locationId: 'LOC-REVIEW-SYN', name: 'Synthetic shelf', locationType: 'shelf' }],
    products: [{
      productId: 'SKU-REVIEW-SYN-001', barcode: 'BARCODE-REVIEW-SYN-001',
      productKind: 'physical', identityStatus: 'verified', locationKnowledge: 'known', locationIds: ['LOC-REVIEW-SYN']
    }],
    scopes: [{ scopeId: 'SCOPE-ALL-SYN', scopeType: 'location', locationId: 'LOC-REVIEW-SYN' }]
  });
  const count = Inventory.applyRoundCommand(round, 'adjustCount', {
    roundId: round.roundId, requestId: 'REQ-CONFIRM-ZERO-SYN', scopeId: 'SCOPE-ALL-SYN',
    locationId: 'LOC-REVIEW-SYN', productId: 'SKU-REVIEW-SYN-001', mode: 'confirmZero'
  });
  assert.equal(count.ok, true);
  return round;
}

function listFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const absolute = join(directory, entry.name);
    return entry.isDirectory() ? listFiles(absolute) : [absolute];
  });
}

test('普通操作矩阵仅覆盖常规盘点操作，删除归档与测试清理使用独立 fixtures', () => {
  assert.equal(fixture.cases.length, 7);
  assert.equal(getCase('commit-ledger-starts-a-new-round').expected.createsNewRound, true);
  assert.deepEqual(getCase('pause-and-resume-only-unfinished-rounds').transitions.map(item => item.outcome), [
    'paused', 'open', 'reject', 'reject', 'reject', 'reject'
  ]);
  assert.equal(fixture.cases.some(item => ['deleteArchive', 'resetOperationalData'].includes(item.command)), false);
});

test('SaaS commit 的请求仍引用共享契约并要求创建新轮', () => {
  const item = getCase('commit-ledger-starts-a-new-round');
  assert.equal(item.command, 'commitLedger');
  assert.equal(item.expected.createsNewRound, true);
  assert.match(interfaceBody('CommitLedgerRequest'), /previewToken\s*:\s*EntityId/);
  assert.match(interfaceBody('ShishuApi'), /commitLedger\(request:\s*CommitLedgerRequest\)/);
});

test('纯领域暂停/继续只允许未结束轮次', () => {
  const round = makeOpenRound();
  assert.equal(Inventory.pauseRound(round).ok, true);
  assert.equal(round.state, 'paused');
  assert.equal(Inventory.resumeRound(round).ok, true);
  assert.equal(round.state, 'open');

  for (const state of ['completed', 'voided']) {
    const terminal = makeOpenRound(`ROUND-${state}-SYN`);
    terminal.state = state;
    assert.equal(Inventory.pauseRound(terminal).ok, false, `${state} 轮不得暂停`);
    assert.equal(Inventory.resumeRound(terminal).ok, false, `${state} 轮不得继续`);
  }
});

test('作废请求要求 reason，已归档与作废轮次由数据库触发器保护', () => {
  const request = interfaceBody('VoidRoundRequest');
  assert.match(request, /roundId\s*:\s*EntityId/);
  assert.match(request, /reason\s*:\s*string/);
  assert.match(validatorsSource, /case 'voidRound':[\s\S]*?requiredString\(payload\.reason/);
  assert.match(migrationSource, /trg_completed_round_immutable[\s\S]*?OLD\.status IN \('completed', 'voided'\)/);
  assert.match(commandBusSource, /INSERT INTO audit_log/);
  assert.equal(getCase('void-only-unfinished-with-reason-and-audit').expected.auditRecordRequired, true);
});

test('resolveUnmatched 保留原扫码标识与数量且不重复追加实盘事件', () => {
  const item = getCase('resolve-unmatched-changes-identity-only');
  const round = Inventory.createRound({
    roundId: 'ROUND-UNMATCHED-SYN-001',
    locationIds: [item.originalScanBefore.locationId],
    locations: [{ locationId: item.originalScanBefore.locationId, name: 'Synthetic rack A', locationType: 'shelf' }],
    products: [{
      productId: 'SKU-SYN-001', barcode: 'KNOWN-SYN-001', productKind: 'physical',
      identityStatus: 'verified', locationKnowledge: 'known', locationIds: [item.originalScanBefore.locationId]
    }],
    scopes: [{ scopeId: item.originalScanBefore.scopeId, scopeType: 'location', locationId: item.originalScanBefore.locationId }]
  });
  const options = { now: () => new Date('2026-12-22T10:00:00.000Z'), createId: () => item.originalScanBefore.eventId };
  const scan = Inventory.applyRoundCommand(round, 'scan', {
    roundId: round.roundId, requestId: 'REQ-SCAN-UNMATCHED-SYN', scopeId: item.originalScanBefore.scopeId,
    locationId: item.originalScanBefore.locationId, barcodeRaw: item.originalScanBefore.barcodeRaw,
    occurredAt: item.originalScanBefore.occurredAt
  }, options);
  assert.equal(scan.ok, true);
  const original = round.unknownScanEvents[0];
  const originalFields = Object.fromEntries(['eventId', 'barcodeRaw', 'physicalQtyUnits', 'scopeId', 'locationId', 'occurredAt'].map(key => [key, original[key]]));
  const beforeCountEvents = round.countEvents.length;
  const resolved = Inventory.resolveUnknownScan(round, { eventId: original.eventId, productId: item.identityMappingAfter.productId }, options);
  assert.equal(resolved.ok, true);
  assert.deepEqual(originalFields, item.originalScanAfter);
  assert.equal(original.physicalQtyUnits, item.originalScanBefore.physicalQtyUnits);
  assert.equal(original.resolvedProductId, item.identityMappingAfter.productId);
  assert.equal(round.countEvents.length, beforeCountEvents, '身份映射不应另造一条重复实盘数量事件');
});

test('长期库存修正契约要求独立 posting，不改活动轮次冻结值或历史快照', () => {
  const item = getCase('manual-inventory-adjustment-is-an-independent-posting');
  const request = interfaceBody('AdjustInventoryBalanceRequest');
  assert.match(request, /deltaUnits\s*:\s*number/);
  assert.match(request, /reason\s*:\s*string/);
  assert.match(validatorsSource, /case 'adjustInventoryBalance':[\s\S]*?deltaUnits/);
  assert.match(migrationSource, /CREATE TABLE IF NOT EXISTS inventory_balance_event[\s\S]*?manual-adjustment/);
  assert.equal(item.expected.appendsIndependentPosting, true);
  assert.equal(item.before.activeRoundFrozenExpectedUnits, item.after.activeRoundFrozenExpectedUnits);
  assert.equal(item.before.historicalSnapshotActualUnits, item.after.historicalSnapshotActualUnits);
});

test('差异标注和审核绑定 fingerprint，依据变化后审核转 stale', () => {
  const item = getCase('difference-annotation-and-review-are-fingerprint-bound');
  assert.match(interfaceBody('ReviewItemRequest'), /reviewFingerprint\s*:\s*string/);
  assert.match(validatorsSource, /requiredString\(payload\.reviewFingerprint/);

  const round = makeReviewRound();
  const productId = 'SKU-REVIEW-SYN-001';
  const fingerprint = Inventory.basisFingerprint(round, productId);
  const reviewed = Inventory.applyRoundCommand(round, 'reviewItem', {
    requestId: 'REQ-REVIEW-SYN', productId, status: 'approved',
    reviewFingerprint: fingerprint, mark: 'synthetic-difference-note', tags: ['synthetic-tag']
  });
  assert.equal(reviewed.ok, true);
  assert.equal(round.reviews[productId].reviewBasisFingerprint, fingerprint);
  assert.equal(round.reviews[productId].mark, item.request.mark);

  const changed = Inventory.applyRoundCommand(round, 'adjustCount', {
    requestId: 'REQ-CHANGE-EVIDENCE-SYN', scopeId: 'SCOPE-ALL-SYN', locationId: 'LOC-REVIEW-SYN',
    productId, mode: 'setTotal', physicalQtyUnits: 1
  });
  assert.equal(changed.ok, true);
  assert.notEqual(Inventory.basisFingerprint(round, productId), fingerprint);
  assert.equal(round.reviews[productId].reviewStatus, 'stale');
  assert.equal(round.reviewEvents.at(-1).reviewStatus, 'stale');
});

test('历史总结导出请求指定归档轮次，矩阵要求快照读取且不写库存', () => {
  const item = getCase('historical-summary-exports-immutable-snapshot-without-stock-write');
  const request = interfaceBody('ExportReportRequest');
  assert.match(request, /kind:\s*'round-summary'/);
  assert.match(validatorsSource, /payload\.kind === 'round-summary' && payload\.roundId === undefined/);
  assert.match(migrationSource, /CREATE TABLE IF NOT EXISTS round_snapshot[\s\S]*?frozen_at/);
  assert.equal(item.sourceSnapshot.immutable, true);
  assert.equal(item.expected.inventoryWrites, 0);
  assert.equal(item.currentInventoryUnitsBefore, item.currentInventoryUnitsAfter);
});

test('业务命令已在共享 contract 列表中登记', () => {
  for (const command of ['commitLedger', 'pauseRound', 'resumeRound', 'voidRound', 'resolveUnmatched', 'adjustInventoryBalance', 'reviewItem', 'exportReport']) {
    assert.match(sharedContract, new RegExp(`'${command}'`), `共享契约缺少命令 ${command}`);
  }
});

test('Node 24 测试环境可加载共享 TypeScript contract 与 validators', () => {
  const result = spawnSync(process.execPath, ['-e', "require('./src/contracts/index.ts'); require('./src/main/validators.js')"], { cwd: root, encoding: 'utf8' });
  assert.equal(result.status, 0, `CJS 加载失败：${result.stderr.trim().slice(-500)}`);
});

test('运行时 validators 校验 scope/location、独立转位字段及整轮确认', () => {
  const scan = {
    requestId: 'REQ-VALIDATE-SCAN', expectedRevision: 0, roundId: 'ROUND-VALIDATE',
    scopeId: 'SCOPE-VALIDATE', locationId: null, barcodeRaw: 'BARCODE-VALIDATE'
  };
  assert.equal(validateCommandPayload('scan', scan), scan);
  assert.throws(() => validateCommandPayload('scan', { ...scan, scopeId: undefined }), /scopeId/);

  const movement = {
    requestId: 'REQ-VALIDATE-MOVE', expectedRevision: 0, roundId: 'ROUND-VALIDATE',
    scopeId: 'SCOPE-VALIDATE', locationId: null, sourceLocationId: 'LOC-A',
    targetLocationId: null, productId: 'SKU-VALIDATE', movementType: 'other', quantity: 1
  };
  assert.equal(validateCommandPayload('recordMovement', movement), movement);

  const transfer = {
    requestId: 'REQ-VALIDATE-TRANSFER', expectedRevision: 0, productId: 'SKU-VALIDATE',
    fromLocationId: 'LOC-A', toLocationId: 'LOC-B', physicalQtyUnits: 1,
    roundId: 'ROUND-VALIDATE', scopeId: 'SCOPE-VALIDATE'
  };
  assert.equal(validateCommandPayload('transferLocation', transfer), transfer);
  assert.throws(() => validateCommandPayload('transferLocation', { ...transfer, movementType: 'sale' }), /movementType/);

  const finish = {
    requestId: 'REQ-VALIDATE-FINISH', expectedRevision: 0, roundId: 'ROUND-VALIDATE',
    confirmedScopeIds: ['SCOPE-VALIDATE'], confirmed: true
  };
  assert.equal(validateCommandPayload('finishRound', finish), finish);
  assert.throws(() => validateCommandPayload('finishRound', { ...finish, confirmed: false }), /确认/);
});

test('已确认操作具有业务领域入口', () => {
  const entry = join(root, 'src', 'domain', 'index.js');
  assert.equal(existsSync(entry), true, '缺少 src/domain/index.js，领域 registry 将返回空处理器');
});

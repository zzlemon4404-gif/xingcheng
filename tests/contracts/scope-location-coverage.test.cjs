'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { existsSync, readFileSync } = require('node:fs');
const { join } = require('node:path');

const root = join(__dirname, '..', '..');
const fixture = JSON.parse(readFileSync(join(root, 'tests', 'fixtures', 'scope-location-coverage.json'), 'utf8'));
const sharedContract = readFileSync(join(root, 'src', 'contracts', 'index.ts'), 'utf8');
const locationService = readFileSync(join(root, 'src', 'main', 'location-service.js'), 'utf8');
const migrationSource = readFileSync(join(root, 'src', 'main', 'migrations', '001-initial-schema.js'), 'utf8');
const cases = new Map(fixture.cases.map(item => [item.id, item]));

function getCase(id) {
  const result = cases.get(id);
  assert.ok(result, `缺少场景: ${id}`);
  return result;
}

function interfaceBody(name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = sharedContract.match(new RegExp(`export\\s+interface\\s+${escaped}\\b[^\\{]*\\{([\\s\\S]*?)\\n\\}`, 'm'));
  assert.ok(match, `共享契约缺少 interface ${name}`);
  return match[1];
}

test('覆盖矩阵将盘点 ScopeId 与实物 LocationId 分开，并包含 readModel 覆盖字段', () => {
  const item = getCase('scope-ids-and-location-ids-are-distinct');
  assert.ok(Array.isArray(item.readModel.availableScopes));
  assert.ok(Array.isArray(item.readModel.coverageByLocation));
  assert.equal(item.expected.scopeAndLocationIdsAreDisjoint, true);
  const scopeIds = new Set(item.readModel.availableScopes.map(row => row.scopeId));
  for (const row of item.readModel.coverageByLocation) assert.equal(scopeIds.has(row.locationId), false);
});

test('scan 与 adjustCount 场景均显式包含 scopeId 和 locationId（可为 null）', () => {
  const item = getCase('scope-ids-and-location-ids-are-distinct');
  const scan = item.commands.find(command => command.name === 'scan').request;
  const adjust = item.commands.find(command => command.name === 'adjustCount').request;
  for (const request of [scan, adjust]) {
    assert.equal(typeof request.scopeId, 'string');
    assert.equal(Object.hasOwn(request, 'locationId'), true);
  }
  assert.equal(adjust.locationId, null);
});

test('营业变动场景携带盘点段、货位和来源/目标位置字段', () => {
  const item = getCase('business-movement-carries-scope-location-and-endpoints');
  for (const field of ['scopeId', 'locationId', 'sourceLocationId', 'targetLocationId']) {
    assert.equal(Object.hasOwn(item.movementRequest, field), true, `营业变动缺少 ${field}`);
  }
  assert.equal(item.movementRequest.scopeId === item.movementRequest.locationId, false);
  assert.equal(item.movementRequest.targetLocationId, null);
});

test('缺少整轮实物范围确认时不结束为可同步状态', () => {
  const item = getCase('finish-round-without-physical-scope-confirmation-does-not-sync');
  assert.equal(item.finishRoundRequest.confirmed, true);
  assert.deepEqual(item.finishRoundRequest.confirmedScopeIds, []);
  assert.equal(item.expected.finishAccepted, false);
  assert.equal(item.expected.syncAllowed, false);
  assert.equal(item.expected.preservePreviousActualPhysicalUnits, item.previousActualPhysicalUnits);
});

test('整轮只同步范围已确认、所有已知货位完整且无 SKU 待核的商品', () => {
  const item = getCase('finish-sync-matrix-requires-confirmed-scope-full-locations-and-no-sku-pending');
  assert.equal(item.finishRoundRequest.confirmed, true);
  assert.ok(item.finishRoundRequest.confirmedScopeIds.length > 0);
  assert.equal(item.expected.roundFinishAccepted, true);
  const eligible = item.skus.filter(sku => sku.expectedSync === 'sync');
  assert.deepEqual(eligible.map(sku => sku.productId), item.expected.syncedProductIds);
  assert.equal(eligible.length, 1);
  for (const sku of eligible) {
    assert.equal(sku.inConfirmedPhysicalScope, true);
    assert.equal(sku.physicalScopeConfirmed, true);
    assert.equal(sku.pendingReview, false);
    assert.ok(sku.knownLocations.length > 0);
    assert.ok(sku.knownLocations.every(location => location.coverageState === 'complete'));
  }
  const preserved = item.skus.filter(sku => sku.expectedSync === 'preserve');
  assert.deepEqual(preserved.map(sku => sku.productId), item.expected.preservedProductIds);
  for (const sku of preserved) assert.equal(sku.expectedActualPhysicalUnits, sku.previousActualPhysicalUnits);
});

test('未知位置与未分配位置不被当成完整覆盖', () => {
  const item = getCase('unknown-and-unassigned-location-do-not-fake-complete-coverage');
  assert.equal(item.expected.unknownLocationCountsAsComplete, false);
  assert.equal(item.expected.unassignedLocationCountsAsComplete, false);
  assert.deepEqual(item.expected.syncedProductIds, []);
  for (const sku of item.skus) {
    assert.equal(sku.expectedSync, 'preserve');
    assert.equal(sku.expectedActualPhysicalUnits, sku.previousActualPhysicalUnits);
  }
  const unknown = item.skus.find(sku => sku.productId === 'SKU-UNKNOWN-LOCATION');
  const unassigned = item.skus.find(sku => sku.productId === 'SKU-UNASSIGNED-LOCATION');
  assert.equal(unknown.knownLocations[1].locationId, null);
  assert.equal(unknown.knownLocations[1].locationKnown, false);
  assert.equal(unassigned.knownLocations[0].locationId, null);
  assert.equal(unassigned.knownLocations[0].isUnassigned, true);
});

test('共享契约声明独立的 ScopeId 与 LocationId', () => {
  assert.match(sharedContract, /export\s+(?:type|interface)\s+ScopeId\b/);
  assert.match(sharedContract, /export\s+(?:type|interface)\s+LocationId\b/);
});

test('共享 ScanRequest 与 AdjustCountRequest 显式携带 ScopeId 和可空 LocationId', () => {
  for (const name of ['ScanRequest', 'AdjustCountRequest']) {
    const body = interfaceBody(name);
    assert.match(body, /\bscopeId\s*:\s*ScopeId\b/);
    assert.match(body, /\blocationId\s*:\s*LocationId\s*\|\s*null/);
  }
});

test('共享 RecordMovementRequest 携带范围、位置及来源/目标位置', () => {
  const body = interfaceBody('RecordMovementRequest');
  assert.match(body, /\bscopeId\s*:\s*ScopeId\s*\|\s*null/);
  assert.match(body, /\blocationId\s*:\s*LocationId\s*\|\s*null/);
  assert.match(body, /\bsourceLocationId\s*:\s*LocationId\s*\|\s*null/);
  assert.match(body, /\btargetLocationId\s*:\s*LocationId\s*\|\s*null/);
});

test('共享 ReadModelData 暴露 availableScopes 与 coverageByLocation', () => {
  const body = interfaceBody('ReadModelData');
  assert.match(body, /\bavailableScopes\s*:/);
  assert.match(body, /\bcoverageByLocation\s*:/);
});

test('共享 FinishRoundRequest 要求实物范围确认', () => {
  const body = interfaceBody('FinishRoundRequest');
  assert.match(body, /confirmedScopeIds\s*:\s*ScopeId\[\]/);
  assert.match(body, /confirmed\s*:\s*true/);
});

test('transferLocation 是独立货位命令：数量守恒、全店库存不变、相关覆盖与审核失效', () => {
  const item = getCase('transfer-location-conserves-stock-and-invalidates-round-coverage');
  assert.equal(item.operation, 'transferLocation');
  assert.equal(typeof item.request.requestId, 'string');
  assert.equal(typeof item.request.expectedRevision, 'number');
  assert.equal(Object.hasOwn(item.request, 'movementType'), false);
  assert.equal(item.before.sourcePhysicalUnits + item.before.targetPhysicalUnits,
    item.after.sourcePhysicalUnits + item.after.targetPhysicalUnits);
  assert.equal(item.before.wholeStorePhysicalUnits, item.after.wholeStorePhysicalUnits);
  assert.equal(item.before.expectedInventoryUnits, item.after.expectedInventoryUnits);
  assert.deepEqual(item.after.coverageByLocation, { 'LOC-RACK-A': 'needs_review', 'LOC-RACK-B': 'needs_review' });
  assert.equal(item.after.reviewStatus, 'invalidated');
  assert.equal(item.expected.separateFromBusinessEvents, true);
  assert.equal(item.expected.createsBusinessEvent, false);
  assert.equal(item.expected.relatedCoverageInvalidated, true);
  assert.equal(item.expected.reviewPending, true);
});

test('共享 TransferLocationRequest 明确 requestId/revision 与来源/目标货位', () => {
  const body = interfaceBody('TransferLocationRequest');
  const mutation = interfaceBody('MutationRequest');
  assert.match(mutation, /requestId\s*:\s*string/);
  assert.match(mutation, /expectedRevision\s*:\s*Revision/);
  assert.match(body, /fromLocationId\s*:\s*LocationId\s*\|\s*null/);
  assert.match(body, /toLocationId\s*:\s*LocationId\s*\|\s*null/);
  assert.match(body, /physicalQtyUnits\s*:\s*PhysicalQtyUnits/);
  assert.match(body, /scopeId\?\s*:\s*ScopeId/);
});

test('转位服务静态证据包含独立事件、总量守恒和覆盖/审核失效', () => {
  assert.match(locationService, /function transferLocation\(payload, context\)/);
  assert.match(locationService, /INSERT INTO location_transfer_event/);
  assert.match(locationService, /if \(before !== after\)/);
  assert.match(locationService, /coverage_state = 'needs_review'/);
  assert.match(locationService, /'invalidated'/);
  assert.doesNotMatch(locationService, /INSERT INTO business_event/);
  assert.match(migrationSource, /CREATE TABLE IF NOT EXISTS location_transfer_event/);
  assert.match(migrationSource, /quantity_units/);
});

test('转位命令已声明但领域处理器必须接入，不能仅靠存在 service 文件视为已验证', () => {
  const domainEntry = join(root, 'src', 'domain', 'index.js');
  assert.equal(existsSync(domainEntry), true, '缺少 src/domain/index.js，transferLocation 当前不能经 CommandBus 执行');
  const domainSource = readFileSync(domainEntry, 'utf8');
  assert.match(domainSource, /transferLocation/);
});

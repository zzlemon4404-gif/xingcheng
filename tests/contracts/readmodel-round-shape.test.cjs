'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const root = join(__dirname, '..', '..');
const contractSource = readFileSync(join(root, 'src/contracts/index.ts'), 'utf8');
const domainSource = readFileSync(join(root, 'src/domain/index.js'), 'utf8');
const adapterSource = readFileSync(join(root, 'src/main/domain-adapter.js'), 'utf8');
const originalUiSource = readFileSync(join(root, 'canonical-original-ui.js'), 'utf8');
const canonicalUiSource = readFileSync(join(root, 'canonical-ui.js'), 'utf8');
const prototypeSource = readFileSync(join(root, 'prototype-canonical.js'), 'utf8');

function interfaceBody(name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = contractSource.match(new RegExp(`export\\s+interface\\s+${escaped}\\b[^\\{]*\\{([\\s\\S]*?)\\n\\}`, 'm'));
  assert.ok(match, `共享契约缺少 interface ${name}`);
  return match[1];
}

function namedFunctionBody(source, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = source.match(new RegExp(`function\\s+${escaped}\\s*\\([^)]*\\)\\s*\\{([\\s\\S]*?)\\n  \\}`, 'm'));
  assert.ok(match, `源码缺少函数 ${name}`);
  return match[1];
}

test('ProductReadModel 契约包含服务端审核指纹字段', () => {
  assert.ok(interfaceBody('ProductReadModel').includes('reviewFingerprint: string'));
});

test('主 domain readModel 从 Inventory.basisFingerprint 透传审核依据', () => {
  assert.ok(namedFunctionBody(domainSource, 'readModel')
    .includes('Inventory.basisFingerprint(round, product.productId)'));
});

test('fallback domain-adapter readModel 也提供服务端审核指纹', () => {
  assert.ok(namedFunctionBody(adapterSource, 'readModel')
    .includes('Inventory.basisFingerprint(round, product.productId)'));
});

test('前端审核动作只透传 ProductReadModel.reviewFingerprint，不自行计算', () => {
  assert.ok(canonicalUiSource.includes('reviewFingerprint: product.reviewFingerprint'));
  const frontends = [originalUiSource, canonicalUiSource, prototypeSource].join('\n');
  assert.ok(!frontends.includes('basisFingerprint('), '前端不得自行计算审核指纹');
});

test('ReadRoundData 是 canonical shape，archiveSnapshot 可选，且不声明旧 wrapper', () => {
  const body = interfaceBody('ReadRoundData');
  assert.ok(body.includes('roundId: EntityId'));
  assert.ok(body.includes('state: RoundState'));
  assert.ok(body.includes('archiveSnapshot?: RoundArchiveSnapshot'));
  assert.ok(!/^\s*(?:round|archive)\s*:/m.test(body));
});

test('归档快照共享契约要求冻结 archiveId 与事件集合', () => {
  const body = interfaceBody('RoundArchiveSnapshot');
  assert.ok(body.includes('snapshotVersion: 1'));
  assert.ok(body.includes('archiveId: EntityId'));
  assert.ok(body.includes('events: RoundArchiveEvents'));
});

test('活动 scan ReadModel 从 active round events 暴露 businessEvents', () => {
  const body = namedFunctionBody(domainSource, 'readModel');
  assert.ok(body.includes("payload.view === 'scan'"));
  assert.ok(body.includes('result.events = {'));
  assert.ok(body.includes('businessEvents: structuredClone(round.businessEvents || events.businessEvents)'));
});

test('主 domain readRound 允许活动轮次没有 snapshot，只校验已完成轮次冻结 envelope', () => {
  const body = namedFunctionBody(domainSource, 'readRound');
  assert.ok(body.includes("round.state === 'completed'"));
  assert.ok(body.includes('normalizeArchiveSnapshot(round.archiveSnapshot, round.roundId)'));
  assert.ok(body.includes("round.state === 'completed' && !archiveSnapshot"));
  assert.ok(body.includes("'STORAGE'"));
  assert.ok(body.includes('roundId: round.roundId'));
  assert.ok(body.includes('state: round.state'));
  assert.ok(body.includes('archiveSnapshot'));
  assert.ok(!body.includes('round.events ='));
  assert.ok(!body.includes('return round;'));
});

test('fallback readRound 只要求已完成轮次具备冻结 snapshot，并返回 canonical shape', () => {
  const body = namedFunctionBody(adapterSource, 'readRound');
  assert.ok(body.includes("round.state === 'completed'"));
  assert.ok(body.includes('normalizeArchiveSnapshot(round.archiveSnapshot, round.roundId)'));
  assert.ok(body.includes("round.state === 'completed' && !archiveSnapshot"));
  assert.ok(body.includes("'STORAGE'"));
  assert.ok(body.includes('roundId: round.roundId'));
  assert.ok(body.includes('state: round.state'));
  assert.ok(body.includes('...(archiveSnapshot ? { archiveSnapshot: structuredClone(archiveSnapshot) } : {})'));
  assert.ok(!body.includes('return { round, archive:'));
});

test('fallback completed loader 从冻结 round_snapshot 读取，活动轮次才读取 state_json', () => {
  const start = adapterSource.indexOf('function loadRound(');
  const end = adapterSource.indexOf('\nfunction latestVisibleArchiveId', start);
  const body = adapterSource.slice(start, end);
  const completedBranch = body.indexOf("if (row.status === 'completed')");
  const frozenRead = body.indexOf('FROM round_snapshot');
  const liveRead = body.indexOf('SELECT state_json');
  assert.ok(completedBranch >= 0 && frozenRead > completedBranch);
  assert.ok(liveRead > frozenRead, 'state_json 只能作为 completed 之外的活动状态来源');
  assert.ok(body.includes('normalizeArchiveSnapshot(round?.archiveSnapshot ?? round?.archive, row.round_id)'));
});

test('默认原六页活动挂单读 readModel.events；完成轮次改读冻结 archiveSnapshot.events', () => {
  const eventsBody = namedFunctionBody(originalUiSource, 'getBusinessEvents');
  assert.ok(eventsBody.includes("data?.round?.state === 'completed'"));
  assert.ok(eventsBody.includes('data?.archiveSnapshot?.events?.businessEvents'));
  assert.ok(eventsBody.includes('data?.events?.businessEvents'));
  const holdsBody = namedFunctionBody(originalUiSource, 'showHolds');
  assert.ok(holdsBody.includes("read('scan')"));
  assert.ok(holdsBody.includes('getBusinessEvents(model)'));
  assert.ok(!holdsBody.includes('readRound('));
});

test('默认原六页 resolveHold 只按 holdEventId 继承 scope/location，不重复构造位置字段', () => {
  const body = namedFunctionBody(originalUiSource, 'resolveHold');
  assert.ok(body.includes('const payload = { holdEventId, resolution };'));
  assert.ok(body.includes("payload.saleEventId = await stableSaleId(holdEventId)"));
  assert.ok(body.includes("createHoldRequest('resolveHold', payload") && body.includes('sendHoldRequest(pending)'),
    'resolveHold 必须经 pending 队列提交原 payload（由 holdEventId 继承 scope/location）');
  assert.doesNotMatch(body, /payload\.(?:scopeId|locationId)\s*=/,
    'resolveHold UI payload 不得重复传 scopeId/locationId；由 holdEventId 继承原挂单字段');
  assert.doesNotMatch(body, /\b(?:scopeId|locationId)\s*:/,
    'resolveHold UI payload object 不得自行补入 scope/location 属性');
});

test('原六页归档历史事件和删除标识只取冻结 snapshot 的 events/archiveId', () => {
  const eventRowsBody = namedFunctionBody(originalUiSource, 'archiveEventRows');
  assert.ok(eventRowsBody.includes('data?.archiveSnapshot?.events'));
  assert.ok(eventRowsBody.includes('data.archiveSnapshot.productSnapshots'));
  const deleteBody = namedFunctionBody(originalUiSource, 'deleteArchive');
  assert.ok(deleteBody.includes('round?.archiveSnapshot?.archiveId'));
  assert.ok(deleteBody.includes('deleteArchive(request({archiveId'));
});

test('prototype-canonical gated 路径与默认产品路径分开跟踪', () => {
  assert.ok(prototypeSource.includes('model.round.state === \'completed\''));
  assert.ok(prototypeSource.includes('model.archiveSnapshot?.events?.businessEvents'));
  assert.ok(prototypeSource.includes('model.events?.businessEvents'));
  assert.ok(!prototypeSource.includes('api.readRound({ roundId:model.round.roundId })'));
  assert.ok(!originalUiSource.includes('roundResponse.data?.archiveSnapshot?.events'),
    '默认产品 active path 不得依赖 gated prototype readRound 的 archiveSnapshot 读取');
});

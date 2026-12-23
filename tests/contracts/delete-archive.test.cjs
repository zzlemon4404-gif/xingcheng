'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const contract = require('../../src/contracts/index.ts');
const { validateCommandPayload } = require('../../src/main/validators');
const { createIpcHandlers } = require('../../src/main/ipc');

const root = join(__dirname, '..', '..');
const fixture = JSON.parse(readFileSync(join(root, 'tests/fixtures/delete-archive.json'), 'utf8'));
const contractSource = readFileSync(join(root, 'src/contracts/index.ts'), 'utf8');
const domainSource = readFileSync(join(root, 'src/domain/index.js'), 'utf8');
const indexSource = readFileSync(join(root, 'index.html'), 'utf8');
const canonicalUi = readFileSync(join(root, 'canonical-ui.js'), 'utf8');

function same(a, b) { assert.deepEqual(a, b); }

test('deleteArchive 使用冻结的单条删除签名并返回只从历史移除的结果', () => {
  assert.ok(contract.COMMAND_NAMES.includes('deleteArchive'));
  assert.equal(contract.IPC_CHANNELS.deleteArchive, 'shishu:deleteArchive');
  assert.ok(contract.AFFECTED_VIEWS_BY_COMMAND.deleteArchive.includes('records'));
  assert.match(contractSource, /export interface DeleteArchiveRequest extends MutationRequest \{ archiveId: EntityId; confirmed: true; \}/);
  assert.match(contractSource, /export interface DeleteArchiveResult \{ archiveId: EntityId; removedFromHistory: true; \}/);
  assert.deepEqual(validateCommandPayload('deleteArchive', fixture.request), fixture.request);
  assert.throws(() => validateCommandPayload('deleteArchive', { ...fixture.request, confirmed: false }), error => error.code === 'VALIDATION');
});

test('合成 fixture 只删除所选归档，实际库存/当前账面/冻结账面/当前轮保持原样', () => {
  assert.equal(fixture.environment, 'isolated-memory-only');
  assert.equal(fixture.snapshotMayBeEdited, false);
  assert.deepEqual(fixture.foreignKeyPolicy, {
    mustRemainEnabled: true, mayDisableForDelete: false, balanceRowsMustRemainUnchanged: true
  });
  const removed = fixture.before.archives.filter(item => item.archiveId === fixture.request.archiveId);
  same(removed.map(item => item.archiveId), fixture.expectedRemovedArchiveIds);
  same(fixture.expectedAfter.archives, fixture.before.archives.filter(item => item.archiveId !== fixture.request.archiveId));
  for (const key of ['actualInventory', 'currentLedger', 'frozenLedger', 'currentRoundId']) {
    same(fixture.expectedAfter[key], fixture.before[key]);
  }
  assert.ok(fixture.before.archives.every(item => item.snapshotImmutable === true));
  same(fixture.expectedAfter.archives[0], fixture.before.archives[1]);
});

test('IPC 注册 deleteArchive channel 并原样透传请求', async t => {
  const handlers = new Map();
  const calls = [];
  const expected = {
    ok: true, requestId: fixture.request.requestId, revision: fixture.request.expectedRevision + 1,
    affectedViews: [...contract.AFFECTED_VIEWS_BY_COMMAND.deleteArchive],
    data: { archiveId: fixture.request.archiveId, removedFromHistory: true }
  };
  const commandBus = {
    databaseManager: { revision: fixture.request.expectedRevision },
    async dispatch(command, request) { calls.push({ command, request }); return expected; }
  };
  const ipcMain = {
    handle(channel, handler) { handlers.set(channel, handler); },
    removeHandler(channel) { handlers.delete(channel); }
  };
  const registration = createIpcHandlers({ ipcMain, commandBus, appRoot: root, getWindow: () => null });
  t.after(() => registration.dispose());
  const frame = { url: pathToFileURL(join(root, 'index.html')).href };
  const event = { sender: { mainFrame: frame }, senderFrame: frame };
  const response = await handlers.get(contract.IPC_CHANNELS.deleteArchive)(event, fixture.request);
  same(calls, [{ command: 'deleteArchive', request: fixture.request }]);
  same(response, expected);
});

test('实际入口加载 canonical UI，历史记录页只对所选单条调用 deleteArchive 并刷新', () => {
  assert.match(domainSource, /deleteArchive:\s*archive\.deleteArchive/);
  assert.ok(indexSource.indexOf('canonical-ui.js') >= 0 && indexSource.indexOf('app.js') > indexSource.indexOf('canonical-ui.js'));
  assert.match(canonicalUi, /data-archive="\$\{esc\(item\.roundId\)\}"/);
  assert.match(canonicalUi, /data-delete-archive=/);
  assert.match(canonicalUi, /window\.shishu\.deleteArchive\(request\(\{\s*archiveId:\s*deleteButton\.dataset\.deleteArchive,\s*confirmed:\s*true\s*\}\)\)/);
  assert.match(canonicalUi, /selectedArchive\s*=\s*'';\s*selectedArchiveRound\s*=\s*null;\s*selectedArchiveLogError\s*=\s*'';\s*await readAll\(\);\s*render\(\);/);
  assert.match(canonicalUi, /快照、流水和实际库存不变/);
  assert.match(canonicalUi, /ARCHIVE_EVENT_GROUPS[\s\S]*?businessEvents[\s\S]*?reviewEvents/);
  assert.match(canonicalUi, /window\.shishu\.readRound\(\{\s*roundId:\s*archiveId\s*\}\)/);
  assert.match(canonicalUi, /历史操作 \/ 审核流水（冻结快照，只读）/);
});

test.todo('仅用隔离内存数据，在外键约束保持启用时删除所选归档，验证不篡改其他快照、实盘或当前/冻结账面');

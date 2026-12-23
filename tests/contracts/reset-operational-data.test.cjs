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
const fixture = JSON.parse(readFileSync(join(root, 'tests/fixtures/reset-operational-data.json'), 'utf8'));
const contractSource = readFileSync(join(root, 'src/contracts/index.ts'), 'utf8');
const domainSource = readFileSync(join(root, 'src/domain/index.js'), 'utf8');
const indexSource = readFileSync(join(root, 'index.html'), 'utf8');
const canonicalUi = readFileSync(join(root, 'canonical-ui.js'), 'utf8');

function same(a, b) { assert.deepEqual(a, b); }

test('resetOperationalData 使用已确认的 canonical mutation 签名', () => {
  assert.equal(fixture.command, 'resetOperationalData');
  assert.ok(contract.COMMAND_NAMES.includes(fixture.command));
  assert.equal(contract.IPC_CHANNELS.resetOperationalData, 'shishu:resetOperationalData');
  assert.equal(contract.COMMAND_MODES.resetOperationalData, 'mutation');
  same(validateCommandPayload('resetOperationalData', fixture.request), fixture.request);
  assert.throws(() => validateCommandPayload('resetOperationalData', { ...fixture.request, confirmed: false }), error => error.code === 'VALIDATION');
  assert.match(contractSource, /export interface ResetOperationalDataRequest extends MutationRequest \{ confirmed: true; \}/);
  assert.match(contractSource, /export interface ResetOperationalDataResult[\s\S]*?removedCounts:[\s\S]*?preserved:[\s\S]*?inventoryBalances:[\s\S]*?ledgerSnapshots:[\s\S]*?products:[\s\S]*?locations:[\s\S]*?sceneReferences:/);
});

test('合成 fixture 精确列出测试清理要清除与必须保留的集合', () => {
  assert.equal(fixture.environment, 'isolated-memory-only');
  for (const collection of fixture.clearedCollections) {
    assert.deepEqual(fixture.expectedAfter[collection], [], `${collection} 必须被清空`);
    assert.equal(fixture.expectedRemovedCounts[collection], fixture.before[collection].length);
  }
  for (const collection of fixture.preservedCollections) {
    same(fixture.expectedAfter[collection], fixture.before[collection]);
  }
  same(Object.keys(fixture.expectedAfter).sort(), [...fixture.clearedCollections, ...fixture.preservedCollections].sort());
  same(fixture.expectedAfter.sceneAssets, fixture.before.sceneAssets);
  same(fixture.expectedAfter.locations, fixture.before.locations);
});

test('IPC 注册 resetOperationalData channel 并原样透传确认请求', async t => {
  const handlers = new Map();
  const calls = [];
  const expected = {
    ok: true, requestId: fixture.request.requestId, revision: fixture.request.expectedRevision + 1,
    affectedViews: [...contract.AFFECTED_VIEWS_BY_COMMAND.resetOperationalData],
    data: {
      reset: true,
      removedCounts: fixture.expectedRemovedCounts,
      preserved: {
        inventoryBalances: Object.keys(fixture.before.actualInventory).length,
        ledgerSnapshots: 2,
        products: fixture.before.productIdentityKeys.length,
        locations: fixture.before.locations.length,
        sceneReferences: fixture.before.sceneReferences.length
      }
    }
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
  const response = await handlers.get(contract.IPC_CHANNELS.resetOperationalData)(event, fixture.request);
  same(calls, [{ command: 'resetOperationalData', request: fixture.request }]);
  same(response, expected);
});

test('实际入口加载 canonical UI，清理入口显式确认并 dispatch resetOperationalData', () => {
  assert.match(domainSource, /resetOperationalData:\s*reset\.resetOperationalData/);
  assert.ok(indexSource.indexOf('canonical-ui.js') >= 0 && indexSource.indexOf('app.js') > indexSource.indexOf('canonical-ui.js'));
  assert.match(canonicalUi, /data-reset/);
  assert.match(canonicalUi, /window\.confirm\('[^']*清除盘点历史与轮次[\s\S]*?实际库存余额、账簿\/冻结账面/);
  assert.match(canonicalUi, /run\('resetOperationalData',\s*\{\s*confirmed:\s*true\s*\}/);
  assert.match(canonicalUi, /window\.shishu\[command\]\(request\(payload\)\)/);
});

test.todo('仅在隔离内存/合成数据上执行 resetOperationalData，并对比完整 expectedAfter；不得连接真实数据库');

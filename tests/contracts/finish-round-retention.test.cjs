'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const contract = require('../../src/contracts/index.ts');
const { createIpcHandlers } = require('../../src/main/ipc');

const root = join(__dirname, '..', '..');
const contractSource = readFileSync(join(root, 'src/contracts/index.ts'), 'utf8');
const domainSource = readFileSync(join(root, 'src/domain/index.js'), 'utf8');
const archiveSnapshotSource = readFileSync(join(root, 'src/domain/archive-snapshot.js'), 'utf8');
const indexSource = readFileSync(join(root, 'index.html'), 'utf8');
const canonicalUi = readFileSync(join(root, 'canonical-ui.js'), 'utf8');
const prototypeCanonical = readFileSync(join(root, 'prototype-canonical.js'), 'utf8');

test('finishRound contract 返回核定同步结果并刷新完整六页视图', () => {
  assert.ok(contract.COMMAND_NAMES.includes('finishRound'));
  assert.equal(contract.IPC_CHANNELS.finishRound, 'shishu:finishRound');
  const sixViews = ['workbench', 'inventory', 'scan', 'ledger', 'reconcile', 'records'];
  assert.deepEqual(contract.VIEW_KEYS, sixViews);
  for (const view of sixViews) {
    assert.ok(contract.AFFECTED_VIEWS_BY_COMMAND.finishRound.includes(view), `finishRound 未通知 ${view}`);
  }
  assert.deepEqual(contract.AFFECTED_VIEWS_BY_COMMAND.finishRound, sixViews);
  assert.ok(contract.COMMAND_NAMES.includes('deleteArchive'));
  assert.ok(contract.COMMAND_NAMES.includes('resetOperationalData'));
  assert.notEqual(contract.IPC_CHANNELS.finishRound, contract.IPC_CHANNELS.deleteArchive);
  assert.notEqual(contract.IPC_CHANNELS.finishRound, contract.IPC_CHANNELS.resetOperationalData);
  assert.match(contractSource, /export interface FinishRoundRequest[\s\S]*?confirmedScopeIds:\s*ScopeId\[\][\s\S]*?confirmed:\s*true/);
  assert.match(contractSource, /export interface FinishRoundResult[\s\S]*?syncedProductIds:[\s\S]*?finishedAt:/);
  assert.match(contractSource, /export interface ProductReadModel[\s\S]*?locationBreakdown:/);
});

test('finishRound IPC 注册 canonical channel 并完整透传含合格库存 ID 的成功结果', async t => {
  const handlers = new Map();
  const calls = [];
  const payload = {
    requestId: 'REQ-FINISH-IPC', expectedRevision: 3, roundId: 'ROUND-IPC',
    confirmedScopeIds: ['SCOPE-IPC'], confirmed: true
  };
  const expected = {
    ok: true, requestId: payload.requestId, revision: 4,
    affectedViews: [...contract.AFFECTED_VIEWS_BY_COMMAND.finishRound],
    data: {
      roundId: payload.roundId, state: 'completed', syncedProductIds: ['P-IPC'],
      preservedPendingProductIds: [], excludedServiceProductIds: [], finishedAt: '2026-12-22T12:00:00.000Z'
    }
  };
  const commandBus = {
    databaseManager: { revision: payload.expectedRevision },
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
  const handler = handlers.get(contract.IPC_CHANNELS.finishRound);
  assert.equal(typeof handler, 'function');
  const response = await handler(event, payload);

  assert.deepEqual(calls, [{ command: 'finishRound', request: payload }]);
  assert.deepEqual(response, expected);
  assert.deepEqual(response.data.syncedProductIds, ['P-IPC']);
});

test('领域源码静态注册 finishRound handler', () => {
  assert.match(domainSource, /finishRound:\s*roundCommand\('finishRound'\)/);
  assert.match(domainSource, /buildRoundArchiveSnapshot\(db, round\)/);
  assert.match(archiveSnapshotSource, /snapshotVersion:\s*1/);
  assert.match(archiveSnapshotSource, /event_type='round-finish-sync'/);
  assert.doesNotMatch(archiveSnapshotSource, /stock_adjustment_event/,
    '没有 round_id 的轮次外修正不得被推断为归档事件');
});

test('默认 HTML 入口保留原六页并接 canonical bridge；简化 UI 仅 query 显式启用', () => {
  assert.match(indexSource, /prototype-canonical\.js/);
  assert.match(indexSource, /canonical-ui\.js/);
  assert.match(indexSource, /src="app\.js/,
    'app.js 受 window.shishu 守护：Electron 下只启动 canonical 原六页 UI，不进 localStorage 原型分支');
  assert.doesNotMatch(indexSource, /src="(?:shared|inventory|ledger|review|transfers)\.js/,
    '默认入口不得直接加载其余 localStorage 原型脚本');
  assert.match(canonicalUi, /new URLSearchParams\(location\.search\)\.get\('canonical'\) !== '1'/,
    'canonical-ui 必须由 ?canonical=1 显式启用');
  const pages = { floor: '卖场工作台', inventory: '实际库存', scan: '扫码录入', ledger: '账面库存', reconciliation: '差异对账', records: '盘点记录' };
  for (const [id, label] of Object.entries(pages)) {
    assert.match(indexSource, new RegExp(`<section id="${id}"`), `默认入口缺少原页面 ${id}`);
    assert.match(indexSource, new RegExp(`data-action="${id}"`), `默认入口缺少 ${label} 导航`);
  }
  assert.match(prototypeCanonical, /api\.readModel\(\{\s*view/);
  assert.match(prototypeCanonical, /mutate\('finishRound'/);
  assert.match(prototypeCanonical, /mutate\('createHold'/);
  assert.match(prototypeCanonical, /mutate\('resolveHold',\{holdEventId:hold\.eventId/);
  assert.doesNotMatch(prototypeCanonical, /Stock\.applyHold/);
  for (const [view, label] of Object.entries({ workbench: '卖场工作台', inventory: '实际库存', scan: '扫码录入', ledger: '账面库存', reconcile: '差异对账', records: '盘点记录' })) {
    assert.match(canonicalUi, new RegExp(`${view}:\\s*'${label}'`), `内部 canonical UI 缺少 ${view} 页面`);
  }
  assert.match(canonicalUi, /window\.shishu\.readModel\(\{\s*view:\s*viewKey/);
  assert.match(canonicalUi, /window\.shishu\.readRound\(\{\s*roundId:\s*active\.round\.roundId\s*\}\)/);
  assert.match(canonicalUi, /window\.shishu\.finishRound\(request\(\{\s*roundId:\s*round\.roundId[\s\S]*?confirmedScopeIds:\s*round\.scopes\.map/);
  assert.match(canonicalUi, /await readAll\(\);\s*render\(\);/,
    'finishRound 成功后应重读主流程视图');
  for (const eventName of ['locationTransferEvents', 'noteEvents', 'inventoryBalanceEvents']) {
    assert.match(canonicalUi, new RegExp(eventName), `历史 UI 缺少 ${eventName} 流水`);
  }
  assert.match(canonicalUi, /结轮 actual 同步/);
  assert.match(canonicalUi, /冻结快照，只读/);
});

test('2.5D 区域商品投影仍由商品原货位映射驱动', () => {
  const index = readFileSync(join(root, 'index.html'), 'utf8');
  const prototype = readFileSync(join(root, 'prototype-canonical.js'), 'utf8');
  const stock = readFileSync(join(root, 'stock.js'), 'utf8');
  const scene = readFileSync(join(root, 'scene.js'), 'utf8');

  assert.match(index, /<canvas\s+id="scene"/);
  assert.match(prototype, /window\.createScene\(\$\('#scene'\)/);
  assert.match(prototype, /locationBreakdown\?\.some\(item => item\.locationId === selected\.locationId\)/);
  assert.match(scene, /racket:\[/);
  assert.match(scene, /shoes:\[/);
});

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const contract = require('../../src/contracts/index.ts');

const contractSource = readFileSync(join(__dirname, '../../src/contracts/index.ts'), 'utf8');
const REQUIRED_VIEWS = ['workbench', 'inventory', 'scan', 'ledger', 'reconcile', 'records'];
const REQUIRED_EVENT_GROUPS = [
  'countEvents', 'serviceEvents', 'businessEvents', 'reviewEvents',
  'locationTransferEvents', 'noteEvents', 'inventoryBalanceEvents'
];

function archiveDeclaration() {
  const start = contractSource.indexOf('export interface RoundArchiveSnapshot');
  if (start < 0) return '';
  const next = contractSource.slice(start + 1).search(/\nexport (?:interface|type) /);
  return contractSource.slice(start, next < 0 ? undefined : start + 1 + next);
}
function eventsDeclaration() {
  return contractSource.match(/export interface RoundArchiveEvents\s*\{[\s\S]*?\n\}/)?.[0] || '';
}

test('共享 contract 声明 RoundArchiveSnapshot，pageSnapshots 覆盖六页且冻结 productSnapshots 与事件组', () => {
  assert.deepEqual(contract.VIEW_KEYS, REQUIRED_VIEWS, '六页快照必须与 canonical ViewKey 一致');
  const declaration = archiveDeclaration();
  assert.ok(declaration, '共享 contract 必须导出 RoundArchiveSnapshot');
  assert.match(declaration, /\bpageSnapshots\s*:/, '快照须持有 pageSnapshots');
  assert.match(declaration, /\bproductSnapshots\s*:/, '快照须持有 productSnapshots');
  assert.match(declaration, /\bevents\s*:/, '快照须持有冻结事件集合');
  assert.match(declaration, /pageSnapshots\s*:\s*(?:Readonly\s*<\s*)?Record\s*<\s*ViewKey\s*,/,
    'pageSnapshots 应要求每个 canonical ViewKey 都有快照，不应使用可缺页的 Partial');
  const events = eventsDeclaration();
  assert.ok(events, '共享 contract 必须声明 RoundArchiveEvents');
  for (const group of REQUIRED_EVENT_GROUPS) {
    assert.match(events, new RegExp(`\\b${group}\\s*:`), `RoundArchiveEvents 缺少 ${group}`);
  }
});

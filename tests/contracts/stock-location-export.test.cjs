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
const fixture = JSON.parse(readFileSync(join(root, 'tests/fixtures/stock-location-export.json'), 'utf8'));
const contractSource = readFileSync(join(root, 'src/contracts/index.ts'), 'utf8');
const domainSource = readFileSync(join(root, 'src/domain/index.js'), 'utf8');
const indexSource = readFileSync(join(root, 'index.html'), 'utf8');
const canonicalUi = readFileSync(join(root, 'canonical-ui.js'), 'utf8');

function same(a, b) { assert.deepEqual(a, b); }

test('stock export contract accepts omitted location, explicit null, or one LocationId', () => {
  assert.ok(contract.COMMAND_NAMES.includes('exportReport'));
  assert.equal(contract.IPC_CHANNELS.exportReport, 'shishu:exportReport');
  const exportRequest = contractSource.match(/export interface ExportReportRequest extends MutationRequest \{([\s\S]*?)\n\}/)?.[1];
  assert.ok(exportRequest, '共享 contract 缺少 ExportReportRequest');
  assert.match(exportRequest, /kind: [\s\S]*?'stock'/);
  assert.match(exportRequest, /locationId\?: LocationId \| null/);
  assert.match(exportRequest, /confirmed: true/, 'stock export 使用 canonical confirmed:true 字段');
  for (const request of Object.values(fixture.requests)) {
    same(validateCommandPayload('exportReport', request), request);
  }
  const noConfirmation = { ...fixture.requests.all };
  delete noConfirmation.confirmed;
  assert.throws(() => validateCommandPayload('exportReport', noConfirmation), error => error.code === 'VALIDATION');
  assert.throws(() => validateCommandPayload('exportReport', {
    ...fixture.requests.locationA, kind: 'ledger'
  }), error => error.code === 'VALIDATION');
});

test('合成导出 fixture 的 LocationId 过滤集合与 null/省略语义明确', () => {
  assert.equal(fixture.environment, 'isolated-memory-only');
  const select = (request, products) => {
    if (!Object.hasOwn(request, 'locationId')) return products;
    if (request.locationId === null) return products.filter(product => product.locationIds.length === 0);
    return products.filter(product => product.locationIds.includes(request.locationId));
  };
  for (const [key, request] of Object.entries(fixture.requests)) {
    same(select(request, fixture.products).map(product => product.productId).sort(), [...fixture.expectedProductIds[key]].sort());
  }
  assert.deepEqual(fixture.locationIdSemantics, {
    omitted: 'all-locations', null: 'unassigned-only', id: 'that-location-only'
  });
});

test('IPC 注册 exportReport channel 并透传三种 locationId 请求', async t => {
  const handlers = new Map();
  const calls = [];
  const commandBus = {
    databaseManager: { revision: 20 },
    async dispatch(command, request) {
      calls.push({ command, request });
      return {
        ok: true, requestId: request.requestId, revision: 20,
        affectedViews: [...contract.AFFECTED_VIEWS_BY_COMMAND.exportReport],
        data: { fileName: `${request.requestId}.xlsx`, filePath: '/tmp/synthetic.xlsx', sourceRevision: 20, sha256: 'synthetic' }
      };
    }
  };
  const ipcMain = {
    handle(channel, handler) { handlers.set(channel, handler); },
    removeHandler(channel) { handlers.delete(channel); }
  };
  const registration = createIpcHandlers({ ipcMain, commandBus, appRoot: root, getWindow: () => null });
  t.after(() => registration.dispose());
  const frame = { url: pathToFileURL(join(root, 'index.html')).href };
  const event = { sender: { mainFrame: frame }, senderFrame: frame };
  for (const request of Object.values(fixture.requests)) {
    const response = await handlers.get(contract.IPC_CHANNELS.exportReport)(event, request);
    assert.equal(response.ok, true);
  }
  same(calls, Object.values(fixture.requests).map(request => ({ command: 'exportReport', request })));
});

test('实际入口库存页右上角统一菜单接 exportReport 的全量、null、指定货位三种范围', () => {
  assert.match(domainSource, /\bexportReport,\s*deleteArchive:/);
  assert.ok(indexSource.indexOf('canonical-ui.js') >= 0 && indexSource.indexOf('app.js') > indexSource.indexOf('canonical-ui.js'));
  assert.match(canonicalUi, /function inventory\(\)[\s\S]*?canonical-stock-tools/);
  assert.match(canonicalUi, /全部货位[\s\S]*?__all__/);
  assert.match(canonicalUi, /未分配货位[\s\S]*?__unassigned__/);
  assert.match(canonicalUi, /按货位导出 Excel/);
  assert.match(canonicalUi, /const payload = \{ kind: 'stock', confirmed: true \};[\s\S]*?value === '__unassigned__'\) payload\.locationId = null;[\s\S]*?value !== '__all__'\) payload\.locationId = value;[\s\S]*?run\('exportReport', payload/);
});

test('导出 UI 明确保留未分配 null 与全量省略语义', () => {
  const handler = canonicalUi.match(/const payload = \{ kind: 'stock', confirmed: true \};([\s\S]*?)const result = await run\('exportReport'/)?.[1] || '';
  assert.match(handler, /value === '__unassigned__'\) payload\.locationId = null/);
  assert.match(handler, /value !== '__all__'\) payload\.locationId = value/);
  assert.doesNotMatch(handler, /payload\.locationId\s*=\s*undefined/);
});

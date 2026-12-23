'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Stock = require('../../stock.js');

function makeState(expected = 10) {
  const item = Stock.products[0];
  const previousExpected = item.expected;
  item.expected = expected;
  const state = Stock.initial();
  state.catalog = structuredClone(Stock.products);
  state.ledger = { name: 'synthetic-ledger.xlsx' };
  state.rounds = [{
    id: 1,
    source: 'synthetic-ledger.xlsx',
    end: '',
    archived: false,
    voided: false,
    scanCounts: {},
    frozenExpected: Object.fromEntries(Stock.products.map(p => [p.code, expected])),
    frozenPrices: Object.fromEntries(Stock.products.map(p => [p.code, { retail: p.retail ?? 100, cost: p.cost ?? 50 }]))
  }];
  return {
    item,
    state,
    restore() { item.expected = previousExpected; }
  };
}

test('实盘数量只接受非负整数，0 可作为明确确认值', () => {
  assert.equal(Stock.quantity('0'), 0);
  assert.equal(Stock.quantity('12'), 12);
  for (const value of ['-1', '1.5', '', 'abc', '100000']) {
    assert.equal(Stock.quantity(value), null, `应拒绝 ${JSON.stringify(value)}`);
  }
});

test('逐件扫码每次增加一件并各自产生流水', t => {
  const { item, state, restore } = makeState(10);
  t.after(restore);
  assert.ok(Stock.recordRoundScan(state, item.id, 1));
  assert.ok(Stock.recordRoundScan(state, item.id, 1));
  assert.equal(Stock.roundCount(state, item.id), 2);
  assert.equal(state.logs.length, 2);
  assert.deepEqual(state.logs.map(row => row.qty), [1, 1]);
});

test('已结束轮次拒绝新增扫码', t => {
  const { item, state, restore } = makeState(10);
  t.after(restore);
  state.rounds[0].end = '2026-12-22T10:00:00.000Z';
  assert.equal(Stock.recordRoundScan(state, item.id, 1), null);
  assert.equal(Stock.roundCount(state, item.id), null);
});

test('仅保存挂单是待办，不应改变应有库存或实盘', t => {
  const { item, state, restore } = makeState(10);
  t.after(restore);
  const hold = Stock.addHold(state, item.id, 2, 'synthetic hold');
  assert.ok(hold);
  assert.equal(hold.status, 'pending');
  assert.equal(Stock.roundExpected(state, item), 10);
  assert.equal(Stock.roundCount(state, item.id), null);
});

test('确认已计入实盘的挂单应仅扣一次应有与实盘，正式销售不重复扣', t => {
  const { item, state, restore } = makeState(10);
  t.after(restore);
  state.rounds[0].scanCounts[item.id] = 11;

  const hold = Stock.addHold(state, item.id, 2, 'synthetic hold');
  assert.equal(Stock.applyHold(state, hold.ref, 'racket', true, true), true);
  assert.equal(Stock.roundCount(state, item.id), 9, '已在实盘中的售出/挂单数量应从实盘扣除');
  assert.equal(Stock.roundExpected(state, item), 8, '确认计入的数量应从冻结应有量扣除');

  assert.equal(Stock.closeHold(state, hold.ref, 'billed'), true);
  assert.equal(Stock.applyHold(state, hold.ref, 'racket', true, true), false, '同一挂单转正式销售不得再次计减');
  assert.equal(Stock.roundCount(state, item.id), 9);
  assert.equal(Stock.roundExpected(state, item), 8);
});

test('尚未计入实盘的挂单不得伪造扫码实盘数量', t => {
  const { item, state, restore } = makeState(10);
  t.after(restore);
  const hold = Stock.addHold(state, item.id, 2, 'synthetic hold');
  assert.equal(Stock.applyHold(state, hold.ref, 'racket', false, true), true);
  assert.equal(Stock.roundCount(state, item.id), null, '未扫码商品应保持未盘，而不是把挂单数写成实盘');
  assert.equal(Stock.roundExpected(state, item), 8);
});

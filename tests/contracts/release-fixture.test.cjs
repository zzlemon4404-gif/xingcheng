'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const fixture = JSON.parse(readFileSync(join(__dirname, '..', 'fixtures', 'live-sales-rounds.json'), 'utf8'));
const byId = new Map(fixture.cases.map(item => [item.id, item]));
const scenario = id => {
  const item = byId.get(id);
  assert.ok(item, `缺少验收场景: ${id}`);
  return item;
};

test('首版无京东实时销售接入，且同量不同营业事件使用独立 ID', () => {
  assert.equal(fixture.releaseConstraints.jdLiveSalesIntegration, false);
  const item = scenario('first-release-has-no-jd-live-sales-stream');
  assert.equal(item.expected.jdLiveSalesIntegration, false);
  const duplicates = scenario('duplicate-event-id-is-idempotent-but-equal-qty-sales-are-distinct');
  assert.equal(duplicates.expected.duplicateEventAppliedOnce, true);
  assert.equal(duplicates.expected.uniqueVerifiedEvents, 2);
  assert.notEqual(duplicates.events[0].eventId, duplicates.events[2].eventId);
  assert.equal(duplicates.events[0].eventId, duplicates.events[1].eventId);
});

test('挂单转销售关联原事件 ID，重放只计一次', () => {
  const item = scenario('hold-taken-and-counted-then-billed-once');
  const hold = item.events.find(event => event.type === 'hold');
  const sale = item.events.find(event => event.type === 'sale');
  const replay = item.events.find(event => event.type === 'sale-replay');
  assert.ok(hold.eventId);
  assert.equal(sale.linkedEventId, hold.eventId);
  assert.equal(replay.linkedEventId, hold.eventId);
  assert.equal(replay.eventId, sale.eventId);
  assert.equal(item.expected.effectiveDecrementCount, 1);
});

test('整轮可带待核归档，但待核、未盘、部分覆盖不得同步', () => {
  const item = scenario('finish-whole-round-archives-pending-but-syncs-only-trusted-complete-inventory');
  assert.equal(item.events.at(-1).type, 'finishRound');
  assert.equal(item.events.at(-1).scope, 'whole-round');
  assert.equal(item.expected.roundEnded, true);
  assert.equal(item.expected.pendingItemsArchived, true);
  assert.equal(item.expected.sync['SKU-COMPLETE'].action, 'update');
  assert.equal(item.expected.sync['SKU-COMPLETE-ZERO'].actualPieces, 0);
  for (const sku of ['SKU-PENDING', 'SKU-UNSCANNED', 'SKU-PARTIAL']) {
    assert.equal(item.expected.sync[sku].action, 'preserve-previous', `${sku} 不应入账`);
  }
  const partial = scenario('region-and-category-are-counting-segments-not-round-finish-scopes');
  assert.equal(partial.expected.roundRemainsActive, true);
  assert.equal(partial.expected.partialFinishAccepted, false);
});

test('同 SKU 多货位全部覆盖前不允许同步', () => {
  const item = scenario('same-sku-across-locations-requires-all-locations-before-sync');
  assert.equal(item.expected.beforeAllLocationsCovered.syncAllowed, false);
  assert.equal(item.expected.afterAllLocationsCovered.syncAllowed, true);
  assert.equal(item.expected.afterAllLocationsCovered.actualPieces, 8);
});

test('服务项、陌生码、缺价及未分配商品有独立验收边界', () => {
  assert.equal(scenario('service-items-are-counted-separately-from-physical-inventory').expected.inventorySyncContribution, 0);
  assert.equal(scenario('unknown-barcode-retains-scan-log-pending-review').expected.scanLogRetained, true);
  assert.equal(scenario('missing-price-does-not-block-verified-quantity').expected.quantityBlocked, false);
  assert.equal(scenario('unassigned-count-remains-in-whole-store-summary').expected.wholeStoreSummaryIncludesUnassigned, true);
});

test('定点数量夹具有精确整数换算而非浮点期望', () => {
  const item = scenario('fixed-point-decimal-quantity-compares-without-float-rounding');
  assert.equal(item.values.ledgerMilli, 1250);
  assert.equal(item.values.actualMilli, 1000);
  assert.equal(item.expected.differenceMilli, -250);
  assert.equal(item.expected.differenceDecimal, '-0.250');
  assert.equal(item.expected.usesBinaryFloatForArithmetic, false);
});

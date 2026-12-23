'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const root = join(__dirname, '..', '..');
const separation = JSON.parse(readFileSync(join(root, 'tests/fixtures/test-path-separation.json'), 'utf8'));

test('正常结轮、删除单条归档、测试清理、按货位导出使用完全独立的路径和 fixture', () => {
  assert.equal(separation.isolated, true);
  assert.equal(separation.realDatabaseAllowed, false);
  assert.equal(separation.noSharedMutationFixture, true);
  const paths = Object.values(separation.paths);
  assert.deepEqual(paths.map(item => item.command).sort(), [
    'deleteArchive', 'exportReport', 'finishRound', 'resetOperationalData'
  ]);
  assert.equal(new Set(paths.map(item => item.command)).size, paths.length);
  assert.equal(new Set(paths.map(item => item.fixture)).size, paths.length);
  assert.equal(separation.paths.finishRound.fixture, 'finish-round-retention.json');
  assert.equal(separation.paths.deleteArchive.fixture, 'delete-archive.json');
  assert.equal(separation.paths.resetOperationalData.fixture, 'reset-operational-data.json');
  assert.equal(separation.paths.exportReport.fixture, 'stock-location-export.json');
});

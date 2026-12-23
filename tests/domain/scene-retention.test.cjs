'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const root = join(__dirname, '..', '..');
const html = readFileSync(join(root, 'index.html'), 'utf8');
const app = readFileSync(join(root, 'app.js'), 'utf8');
const renderer = readFileSync(join(root, 'scene.js'), 'utf8');

test('现有 2.5D 主场景入口与 Canvas 渲染器仍接通', () => {
  assert.match(html, /<canvas\s+id="scene"[^>]*aria-label="可旋转的 2\.5D 卖场模型"/);
  assert.match(html, /<script\s+src="scene\.js[^\"]*"\s+defer><\/script>/);
  assert.match(renderer, /function createScene\(canvas, onDraw\)/);
  assert.match(renderer, /canvas\.getContext\('2d'\)/);
  assert.match(app, /createScene\(\$\('scene'\)/);
});

test('已有全景复位、旋转、缩放、拖拽及区域选择连接仍存在', () => {
  assert.match(html, /data-action="overview"[^>]*>回全景/);
  assert.match(html, /id="view-rotation"[^>]*type="range"/);
  assert.match(html, /data-action="zoom-in"/);
  assert.match(html, /data-action="zoom-out"/);
  assert.match(app, /action==='overview'\)\{overview\(\);return;\}/);
  assert.match(app, /camera\.orient\(Number\(rotation\.value\)\)/);
  assert.match(app, /camera\.zoom\(/);
  assert.match(app, /camera\.pan\(dx,dy\)/);
  assert.match(app, /sceneEl\.addEventListener\('click'/);
  assert.match(renderer, /focus\(id,refocus=false\)/);
  assert.match(renderer, /reset\(\)/);
});

test('货位移动场景画布仍在页面结构中保留', () => {
  assert.match(html, /<canvas\s+id="move-scene"[^>]*aria-label="选择放置商品的货架"/);
});

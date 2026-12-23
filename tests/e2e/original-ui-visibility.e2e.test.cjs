'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright');

const root = path.join(__dirname, '..', '..');
const indexHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const productPages = [
  ['floor', 'floor', '卖场工作台'],
  ['inventory', 'inventory', '实际库存'],
  ['scan', 'scan', '扫码录入'],
  ['ledger', 'ledger', '账面库存'],
  ['reconciliation', 'reconciliation', '差异对账'],
  ['records', 'records', '盘点记录']
];
const readModelViews = [
  ['workbench', '卖场工作台'],
  ['inventory', '实际库存'],
  ['scan', '扫码录入'],
  ['ledger', '账面库存'],
  ['reconcile', '差异对账'],
  ['records', '盘点记录']
];

test('默认 Electron 启动：原六页视觉/交互与 2.5D quick list 保留，六页 readModel 可用', { timeout: 90000 }, async () => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shishu-original-ui-e2e-'));
  let app;
  try {
    // 不传内部 canonical 测试开关：验证用户实际默认启动路径。
    app = await electron.launch({
      args: [root, `--user-data-dir=${userDataDir}`, '--no-sandbox'],
      cwd: root,
      env: { ...process.env, ELECTRON_DISABLE_SANDBOX: '1' },
      timeout: 25000
    });
    const page = await app.firstWindow();
    await page.waitForFunction(() => document.readyState === 'complete'
      && Boolean(document.querySelector('header.bar nav.nav')));
    await page.waitForFunction(() => typeof window.shishu?.readModel === 'function');

    const indexScripts = [...indexHtml.matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)]
      .map(([, src]) => src.split(/[?#]/, 1)[0].split('/').at(-1));
    assert.ok(indexScripts.includes('app.js'), `实际 index.html 必须接入原六页 app.js，当前脚本：${indexScripts.join(', ')}`);
    assert.ok(indexScripts.includes('scene.js'), `实际 index.html 必须保留原 2.5D scene.js，当前脚本：${indexScripts.join(', ')}`);
    assert.ok(!indexScripts.includes('prototype-canonical.js'),
      '简化适配器只能由明确条件加载，不能作为 index.html 的无条件 script src');
    assert.match(indexHtml, /get\('canonicalAdapter'\)\s*===\s*'1'/,
      'index.html 若保留简化适配器，必须由 canonicalAdapter=1 显式门控');
    assert.match(indexHtml, /adapter\.src\s*=\s*'prototype-canonical\.js/,
      '适配器加载器应只在显式门控分支中注入 prototype-canonical.js');
    for (const [label, fragment] of [
      ['原导航', /<nav class="nav"[^>]*aria-label="页面"/],
      ['卖场工作台', /<section id="floor"/],
      ['2.5D stage', /id="stage"/],
      ['2.5D canvas', /<canvas id="scene"/],
      ['2.5D 热点层', /id="map"/],
      ['扫码页', /<section id="scan"/],
      ['实际库存页', /<section id="inventory"/],
      ['账面库存页', /<section id="ledger"/],
      ['差异对账页', /<section id="reconciliation"/],
      ['盘点记录页', /<section id="records"/]
    ]) assert.match(indexHtml, fragment, `实际 index.html 必须保留${label}骨架`);

    const defaultUrl = new URL(page.url());
    assert.notEqual(defaultUrl.searchParams.get('canonical'), '1',
      '默认 Electron 启动不得启用 canonical=1 内部联调界面');
    assert.notEqual(defaultUrl.searchParams.get('canonicalAdapter'), '1',
      '默认 Electron 启动不得启用 canonicalAdapter=1 简化适配器');
    assert.equal(await page.locator('#canonical-app').count(), 0,
      '默认产品启动不得注入或显示替代原型页面的 canonical 内部界面');
    const scriptFiles = await page.locator('script[src]').evaluateAll(scripts => scripts.map(script =>
      new URL(script.getAttribute('src'), location.href).pathname.split('/').at(-1)));
    assert.ok(scriptFiles.includes('app.js'), `默认产品入口必须运行原六页交互脚本 app.js，当前脚本：${scriptFiles.join(', ')}`);
    assert.ok(scriptFiles.includes('scene.js'), `默认产品入口必须保留 2.5D scene.js，当前脚本：${scriptFiles.join(', ')}`);
    assert.ok(!scriptFiles.includes('prototype-canonical.js'),
      '默认产品入口不得加载会生成简化子内容并影响原页面/2.5D 的 prototype-canonical.js');
    assert.equal(await page.locator('header.bar nav.nav').isVisible(), true,
      '默认启动必须显示原型六页导航');

    await page.locator('header.bar nav.nav button[data-action="floor"]').click();
    await page.locator('#floor').waitFor({ state: 'visible' });
    await page.setViewportSize({ width: 390, height: 844 });
    const sceneContract = await page.evaluate(() => {
      const stage = document.querySelector('#floor #stage');
      const scene = document.querySelector('#floor canvas#scene');
      const map = document.querySelector('#floor #map');
      const controls = document.querySelector('#floor .view-controls');
      const quick = document.querySelector('#floor .list-only-in-mobile[aria-label="按名称选区域"]');
      const rect = element => {
        const box = element?.getBoundingClientRect();
        return box ? { width: box.width, height: box.height } : null;
      };
      return {
        stage: { present: Boolean(stage), position: stage && getComputedStyle(stage).position, rect: rect(stage) },
        scene: { present: Boolean(scene), display: scene && getComputedStyle(scene).display,
          position: scene && getComputedStyle(scene).position, rect: rect(scene), aria: scene?.getAttribute('aria-label') },
        map: { present: Boolean(map), pointerEvents: map && getComputedStyle(map).pointerEvents,
          hotspotCount: map?.querySelectorAll('button.hotspot').length ?? 0,
          hotspotPointerEvents: map?.querySelector('button.hotspot') && getComputedStyle(map.querySelector('button.hotspot')).pointerEvents },
        controls: { present: Boolean(controls), display: controls && getComputedStyle(controls).display,
          position: controls && getComputedStyle(controls).position },
        quick: { present: Boolean(quick), display: quick && getComputedStyle(quick).display,
          buttonCount: quick?.querySelectorAll('button[data-action="zone"]').length ?? 0 },
        rotation: document.querySelector('#view-rotation')?.type ?? null,
        angle: Boolean(document.querySelector('#view-angle')),
        status: Boolean(document.querySelector('#status.status')),
        moreSettings: Boolean(document.querySelector('#floor details.more-settings summary[aria-label="更多设置"]'))
      };
    });
    assert.equal(sceneContract.stage.present, true, '原卖场页必须保留 #stage');
    assert.equal(sceneContract.stage.position, 'relative', '原 2.5D stage 必须保留相对定位布局');
    assert.ok(sceneContract.stage.rect.width > 0 && sceneContract.stage.rect.height > 0, '原 2.5D stage 必须实际占据可见区域');
    assert.equal(sceneContract.scene.present, true, '原卖场页必须保留 canvas#scene');
    assert.match(sceneContract.scene.aria || '', /2\.5D/, '场景画布必须保留可访问名称');
    assert.equal(sceneContract.scene.display, 'block', '原场景画布应保留 block 绘制布局');
    assert.equal(sceneContract.scene.position, 'absolute', '原场景画布应继续铺满 stage');
    assert.ok(sceneContract.scene.rect.width > 0 && sceneContract.scene.rect.height > 0, '2.5D 画布必须实际可绘制');
    assert.equal(sceneContract.map.present, true, '原卖场页必须保留 #map 热点层');
    assert.equal(sceneContract.map.pointerEvents, 'none', '地图容器应继续让事件穿透至场景画布');
    assert.ok(sceneContract.map.hotspotCount > 0, '原 2.5D 地图必须保留区域热点');
    assert.equal(sceneContract.map.hotspotPointerEvents, 'auto', '区域热点仍须可交互');
    assert.equal(sceneContract.controls.present, true, '原视角控制组必须保留');
    assert.equal(sceneContract.controls.display, 'flex', '原视角控制组必须保留 flex 布局');
    assert.equal(sceneContract.controls.position, 'absolute', '视角控制组须覆盖在 2.5D 场景内');
    assert.equal(sceneContract.rotation, 'range', '原镜头旋转滑块必须保留');
    assert.equal(sceneContract.angle, true, '原视角角度输出必须保留');
    assert.equal(sceneContract.status, true, '原盘点进度状态区必须保留');
    assert.equal(sceneContract.moreSettings, true, '原导入/导出等更多设置入口必须保留');
    assert.equal(sceneContract.quick.present, true, '原移动端“按名称选区域” quick list 必须保留');
    assert.equal(sceneContract.quick.display, 'flex', '移动端 quick list 在窄视口必须可见');
    assert.ok(sceneContract.quick.buttonCount > 0, 'quick list 必须包含可操作区域');
    assert.equal(sceneContract.quick.buttonCount, sceneContract.map.hotspotCount,
      'quick list 的区域集合必须与 2.5D 地图热点一一对应');
    await page.locator('#floor .list-only-in-mobile button[data-action="zone"]').first().click();
    await page.locator('#floor #region-summary:not([hidden])').waitFor({ state: 'visible' });
    assert.ok((await page.locator('#floor #region-summary').innerText()).trim().length > 0,
      '点击区域 quick list 后必须呈现对应区域的动态概况');

    for (const [action, sectionId, label] of productPages) {
      const navigation = page.locator(`header.bar nav.nav button[data-action="${action}"]`);
      assert.equal(await navigation.count(), 1, `原型导航必须提供“${label}”入口`);
      await navigation.click();
      await page.waitForFunction(id => {
        const section = document.getElementById(id);
        return Boolean(section && !section.hidden && getComputedStyle(section).display !== 'none');
      }, sectionId);
      assert.equal(await page.locator(`#${sectionId}`).isVisible(), true,
        `默认 Electron 路径下“${label}”页面必须可见`);
      assert.equal(await navigation.getAttribute('aria-current'), 'page',
        `打开“${label}”后原型导航应标记当前页面`);
      const rendered = await page.locator(`#${sectionId}`).evaluate(section => ({
        textLength: (section.innerText || '').trim().length,
        controlCount: section.querySelectorAll('button,input,select,textarea,iframe,canvas').length,
        childCount: section.children.length
      }));
      assert.ok(rendered.childCount > 0 && (rendered.textLength > 0 || rendered.controlCount > 0),
        `“${label}”必须有实际运行时动态内容，不得只有空 section/导航：${JSON.stringify(rendered)}`);
      if (sectionId === 'scan') {
        assert.equal(await page.locator('#scanner form#scan-form input#barcode').count(), 1,
          '扫码页必须动态呈现可用扫码输入表单');
      }
      if (sectionId === 'reconciliation') {
        assert.equal(await page.locator('#reconcile-frame').isVisible(), true,
          '对账页必须显示原页面中的对账 iframe');
      }
    }

    for (const [view, label] of readModelViews) {
      const response = await page.evaluate(readView => window.shishu.readModel({ view: readView }), view);
      assert.equal(response?.ok, true,
        `默认产品页面“${label}”必须能调用真实 preload/IPC readModel：${JSON.stringify(response?.error)}`);
      assert.ok(Number.isSafeInteger(response.revision), `${label} readModel 应返回整数 revision`);
    }
  } finally {
    if (app) await app.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

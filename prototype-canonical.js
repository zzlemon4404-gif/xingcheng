'use strict';
(() => {
  const api = window.shishu;
  const params = new URLSearchParams(location.search);
  if (!api || params.get('canonicalAdapter') !== '1' || params.get('canonical') === '1') return;
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
  const reqId = () => globalThis.crypto?.randomUUID?.() || `shishu-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  function patchMarkup(node, markup) {
    const template = document.createElement('template');
    template.innerHTML = markup;
    const keyOf = child => child.nodeType === Node.ELEMENT_NODE ?
      (child.id || (child.dataset.action && child.dataset.id ? `${child.dataset.action}:${child.dataset.id}` : '')) : '';
    const sameKind = (a, b) => a.nodeType === b.nodeType &&
      (a.nodeType !== Node.ELEMENT_NODE || a.tagName === b.tagName);
    const sync = (current, next) => {
      if (!sameKind(current, next)) return next.cloneNode(true);
      if (current.nodeType === Node.TEXT_NODE || current.nodeType === Node.COMMENT_NODE) {
        if (current.nodeValue !== next.nodeValue) current.nodeValue = next.nodeValue;
        return current;
      }
      const focused = current === document.activeElement;
      for (const attr of [...current.attributes]) if (!next.hasAttribute(attr.name)) current.removeAttribute(attr.name);
      for (const attr of [...next.attributes]) if (current.getAttribute(attr.name) !== attr.value) current.setAttribute(attr.name, attr.value);
      const oldChildren = [...current.childNodes], used = new Set(), desiredChildren = [];
      [...next.childNodes].forEach((wanted, index) => {
        const key = keyOf(wanted);
        let match = key ? oldChildren.find(child => !used.has(child) && keyOf(child) === key && sameKind(child, wanted)) : null;
        if (!match) {
          const atIndex = oldChildren[index];
          if (atIndex && !used.has(atIndex) && !keyOf(atIndex) && sameKind(atIndex, wanted)) match = atIndex;
        }
        if (!match) match = oldChildren.find(child => !used.has(child) && !keyOf(child) && sameKind(child, wanted));
        const updated = match ? sync(match, wanted) : wanted.cloneNode(true);
        if (match) used.add(match);
        desiredChildren.push(updated);
      });
      desiredChildren.forEach((child, index) => {
        const at = current.childNodes[index] || null;
        if (child !== at) current.insertBefore(child, at);
      });
      for (const child of [...current.childNodes]) if (!desiredChildren.includes(child)) current.removeChild(child);
      if (current instanceof HTMLInputElement) {
        if (!focused) current.value = next.value;
        current.checked = next.checked;
      } else if (current instanceof HTMLTextAreaElement && !focused) current.value = next.value;
      else if (current instanceof HTMLSelectElement) current.value = next.value;
      return current;
    };
    const desiredRoot = node.cloneNode(false);
    desiredRoot.append(template.content.cloneNode(true));
    sync(node, desiredRoot);
  }
  const fmt = value => value == null ? '—' : Number(value).toLocaleString('zh-CN');
  const milli = value => value == null ? '—' : (Number(value) / 1000).toLocaleString('zh-CN', { maximumFractionDigits: 3 });
  const cents = value => value == null ? '待定' : (Number(value) / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const viewFor = { floor:'workbench', inventory:'inventory', scan:'scan', ledger:'ledger', reconciliation:'reconcile', records:'records' };
  const labelFor = { floor:'卖场工作台', inventory:'实际库存', scan:'扫码录入', ledger:'账面库存', reconciliation:'差异对账', records:'盘点记录' };
  const sectionIds = Object.keys(viewFor);
  const feedback = $('#feedback');
  const dialog = $('#detail');
  const state = {
    page:'floor', revision:0, models:{}, recordsRoundId:'', selectedSceneLocation:'',
    inventoryQuery:'', inventoryLocation:'', inventoryCategory:'', ledgerQuery:'', ledgerTab:'stock',
    compareModel:null, scanScopeId:'', scanLocationId:'', preview:null, busy:false, scene:null,
    recordSearch:'', recordModel:null, frameReady:false, holds:[], holdsLoadedRound:'', saleEventIds:new Map()
  };
  const errorText = result => result?.error?.message || result?.message || '操作失败，请重试。';
  function flash(message, isError = false) {
    if (!feedback) return;
    feedback.textContent = message || '';
    feedback.hidden = !message;
    feedback.classList.toggle('error', !!isError);
    if (message) window.clearTimeout(flash.timer), flash.timer = window.setTimeout(() => { feedback.hidden = true; }, isError ? 7000 : 3500);
  }
  function request(extra = {}) { return { requestId:reqId(), expectedRevision:state.revision, ...extra }; }
  async function saleEventIdFor(holdEventId) {
    const key = String(holdEventId);
    if (state.saleEventIds.has(key)) return state.saleEventIds.get(key);
    if (!globalThis.crypto?.subtle) throw new Error('当前环境不能生成稳定销售事件 ID，成交未提交。');
    const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
    const id = `SALE-${[...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2,'0')).join('')}`;
    state.saleEventIds.set(key, id);
    return id;
  }
  async function readModel(view, { filters = {}, roundId } = {}) {
    const response = await api.readModel({ view, filters, ...(roundId ? { roundId } : {}) });
    if (Number.isSafeInteger(response?.revision)) state.revision = response.revision;
    if (!response?.ok) throw new Error(errorText(response));
    state.models[view] = response.data;
    return response.data;
  }
  async function readCurrent() {
    if (state.page === 'records' && state.recordsRoundId) {
      state.recordModel = await readModel('records', { roundId:state.recordsRoundId });
      renderRecords();
      return state.recordModel;
    }
    const view = viewFor[state.page];
    if (!view || state.page === 'reconciliation') return null;
    const filters = state.page === 'inventory' && state.inventoryQuery ? { query:state.inventoryQuery } :
      state.page === 'ledger' && state.ledgerQuery ? { query:state.ledgerQuery } : {};
    const model = await readModel(view, { filters });
    if (state.page === 'scan' && model?.round?.roundId && state.holdsLoadedRound !== model.round.roundId) {
      const businessEvents = model.round.state === 'completed'
        ? model.archiveSnapshot?.events?.businessEvents
        : model.events?.businessEvents;
      if (!Array.isArray(businessEvents)) throw new Error('当前轮次缺少 canonical businessEvents 来源。');
      state.holds = businessEvents.filter(event => event.movementType === 'hold');
      state.holdsLoadedRound = model.round.roundId;
    }
    renderPage(state.page, model);
    return model;
  }
  async function mutate(command, args, successMessage = '已保存。', { refresh = true } = {}) {
    if (state.busy) return null;
    state.busy = true;
    try {
      const response = await api[command](request(args));
      if (Number.isSafeInteger(response?.revision)) state.revision = response.revision;
      if (!response?.ok) {
        flash(errorText(response), true);
        return response;
      }
      flash(successMessage);
      if (refresh) await readCurrent();
      return response;
    } catch (error) {
      flash(error?.message || '操作失败，请重试。', true);
      return null;
    } finally { state.busy = false; }
  }
  function openDialog(title, body) {
    if (!dialog) return;
    dialog.innerHTML = `<div class="dialog-head"><h1 id="detail-title" tabindex="-1">${esc(title)}</h1><button type="button" data-close-dialog aria-label="关闭">×</button></div><div class="dialog-body">${body}</div>`;
    if (!dialog.open) dialog.showModal();
    $('#detail-title', dialog)?.focus({ preventScroll:true });
  }
  function closeDialog() { if (dialog?.open) dialog.close(); }
  function locationName(model, locationId) {
    if (locationId == null) return '未分配';
    return model?.locations?.find(location => location.locationId === locationId)?.name || locationId;
  }
  function statusName(value) {
    return ({ unseen:'未盘', partial:'部分已盘', complete:'已完成', needs_review:'待复核', open:'进行中', paused:'已暂停', completed:'已结束', voided:'已作废' })[value] || value || '—';
  }
  function currentModel(page = state.page) { return state.models[viewFor[page]] || null; }
  function setPage(page, { fromHash = false } = {}) {
    if (!viewFor[page]) page = 'floor';
    state.page = page;
    for (const id of sectionIds) {
      const node = document.getElementById(id);
      if (node) node.hidden = id !== page;
    }
    for (const button of $$('.nav [data-action]')) {
      if (button.dataset.action === page) button.setAttribute('aria-current','page');
      else button.removeAttribute('aria-current');
    }
    if (page === 'reconciliation') {
      const frame = $('#reconcile-frame');
      if (frame && !frame.dataset.canonicalLoaded) {
        frame.dataset.canonicalLoaded = '1';
        frame.src = './reconciliation.html?embed=1&canonical=1&ui=6';
      } else if (state.frameReady) sendFrame({ kind:'refresh' });
    }
    if (page === 'floor' || page === 'inventory' || page === 'scan' || page === 'ledger' || page === 'records') {
      readCurrent().catch(error => flash(`SQLite 读取失败：${error.message}`, true));
    }
    if (!fromHash) history.replaceState(null, '', `#${page}`);
  }
  function showPageError(page, error) {
    const node = document.getElementById(page === 'floor' ? 'status' : page === 'scan' ? 'scanner' : page);
    if (node) patchMarkup(node, `<p class="warn" role="alert">SQLite 读取失败：${esc(error.message)}</p>`);
    flash(`SQLite 读取失败：${error.message}`, true);
  }
  function renderPage(page, model) {
    try {
      if (page === 'floor') renderWorkbench(model);
      if (page === 'inventory') renderInventory(model);
      if (page === 'scan') renderScan(model);
      if (page === 'ledger') renderLedger(model);
      if (page === 'records') renderRecords();
      const round = model?.round;
      const archiveLabel = $('#archive-label');
      if (archiveLabel) archiveLabel.textContent = round ? `${round.name || '当前盘点'} · ${round.state}` : '尚无活动盘点';
      const progress = $('#roundProgress');
      if (progress) {
        const done = model?.summary?.completeSkuCount;
        const total = model?.summary?.physicalSkus;
        progress.textContent = Number.isFinite(done) && Number.isFinite(total) ? `已完成 ${done} / ${total} 款` : '';
      }
    } catch (error) { showPageError(page, error); }
  }

  // 原版 2.5D 场景只读取 SQLite location.sceneRef；finishRound 不改 sceneRef/货位关系。
  const sceneKeys = new Set(['racket','shoes','bags','apparel','checkout']);
  function sceneLocation(model, key) { return model?.locations?.find(location => (location.sceneRef || location.locationId) === key); }
  function initScene() {
    if (state.scene || !window.createScene || !$('#scene')) return;
    const markers = $('#map');
    state.scene = window.createScene($('#scene'), (positions, camera) => {
      if ($('#view-angle')) $('#view-angle').textContent = `${camera.zoom}% · ${camera.angle}°`;
      const rotation = $('#view-rotation');
      if (rotation) rotation.value = camera.angle;
      for (const button of $$('[data-scene-key]', markers)) {
        const point = positions[button.dataset.sceneKey];
        if (!point) { button.hidden = true; continue; }
        button.hidden = point[0] < 42 || point[0] > camera.W - 42 || point[1] < 42 || point[1] > camera.H - 70;
        button.style.left = `${point[0]}px`; button.style.top = `${point[1]}px`;
      }
    });
    $('#view-rotation')?.addEventListener('input', event => state.scene.orient(Number(event.target.value)));
    $('#reset-camera')?.addEventListener('click', () => { state.selectedSceneLocation = ''; state.scene.reset(); renderWorkbench(currentModel('floor')); });
    $('#stage')?.addEventListener('click', event => {
      if (event.target.closest('[data-action="zoom-in"]')) state.scene.zoom(.2);
      if (event.target.closest('[data-action="zoom-out"]')) state.scene.zoom(-.2);
    });
    $('#scene')?.addEventListener('click', event => {
      const rect = event.currentTarget.getBoundingClientRect();
      const key = state.scene.hit(event.clientX - rect.left, event.clientY - rect.top);
      if (key) selectSceneLocation(key, currentModel('floor'));
    });
  }
  function selectSceneLocation(key, model) {
    const location = sceneLocation(model, key);
    if (!location) return;
    state.selectedSceneLocation = location.locationId;
    state.scene?.focus(key);
    renderWorkbench(model);
  }
  function updateSceneMarkers(locations) {
    const map = $('#map');
    if (!map) return;
    const sceneLocations = locations.filter(location => sceneKeys.has(location.sceneRef || location.locationId));
    const wanted = new Set(sceneLocations.map(location => String(location.locationId)));
    const existing = new Map($$('[data-scene-key]', map).map(button => [button.dataset.locationId, button]));
    for (const location of sceneLocations) {
      const locationId = String(location.locationId), key = location.sceneRef || location.locationId;
      let button = existing.get(locationId);
      if (!button) {
        button = document.createElement('button');
        button.type = 'button'; button.className = 'hotspot'; button.dataset.action = 'select-location';
        map.append(button);
      }
      button.dataset.id = locationId;
      button.dataset.locationId = locationId;
      button.dataset.sceneKey = key;
      button.setAttribute('aria-label', location.name);
      button.textContent = location.name;
    }
    for (const [locationId, button] of existing) if (!wanted.has(String(locationId))) button.remove();
  }
  function renderWorkbench(model) {
    initScene();
    const stageMap = $('#map');
    if (!stageMap) return;
    const locations = model?.locations || [];
    updateSceneMarkers(locations);
    const zoneSummary = $('#region-summary');
    const selected = locations.find(location => location.locationId === state.selectedSceneLocation);
    if (zoneSummary) {
      if (!selected) { zoneSummary.hidden = true; patchMarkup(zoneSummary, ''); }
      else {
        const products = (model.products || []).filter(product => product.locationBreakdown?.some(item => item.locationId === selected.locationId));
        zoneSummary.hidden = false;
        patchMarkup(zoneSummary, `<button type="button" class="side-close" data-action="close-location" aria-label="关闭区域概况">×</button><h2>${esc(selected.name)}</h2><p class="muted">货位商品 ${products.length} 款 · 数量与覆盖状态来自 SQLite</p><div>${products.slice(0,12).map(product => { const entry = product.locationBreakdown.find(item => item.locationId === selected.locationId); return `<p>${esc(product.productName)} · ${fmt(entry.physicalUnits)} 件 · ${esc(statusName(entry.coverageState))}</p>`; }).join('') || '<p class="muted">当前货位没有可显示商品。</p>'}</div><button type="button" data-action="inventory-at-location" data-id="${esc(selected.locationId)}">查看实际库存</button>`);
      }
    }
    if ($('#status')) {
      const summary = model?.summary || {};
      const round = model?.round;
      patchMarkup($('#status'), `<strong class="accent">商品 ${fmt(summary.totalSkus ?? 0)}</strong><span>实物 ${fmt(summary.physicalSkus ?? 0)}</span><span>完整 ${fmt(summary.completeSkuCount ?? 0)}</span><span>待复核 ${fmt(summary.pendingSkuCount ?? 0)}</span><span>未分配实盘 ${fmt(summary.unassignedPhysicalUnits ?? 0)}</span><span class="note">${round ? `${esc(round.name)} · ${esc(statusName(round.state))}` : '数据库中暂无活动盘点'}</span><button type="button" data-action="scan">进入扫码录入</button>${round?.state==='open'?'<button type="button" data-action="finish-round">结束本轮盘点</button>':''}`);
    }
    state.scene?.refresh();
  }

  function renderInventory(model) {
    const node = $('#inventory'); if (!node) return;
    const products = model?.products || [], locations = model?.locations || [], categories = model?.categories || [];
    const rows = products.filter(product => (!state.inventoryLocation || product.locationBreakdown?.some(row => String(row.locationId ?? '__unassigned__') === state.inventoryLocation)) &&
      (!state.inventoryCategory || product.categoryId === state.inventoryCategory));
    const locOptions = `<option value="">全部货位</option><option value="__unassigned__" ${state.inventoryLocation==='__unassigned__'?'selected':''}>未分配货位</option>${locations.map(location => `<option value="${esc(location.locationId)}" ${state.inventoryLocation===location.locationId?'selected':''}>${esc(location.name)}</option>`).join('')}`;
    const catOptions = `<option value="">全部品类</option>${categories.map(category => `<option value="${esc(category.categoryId)}" ${state.inventoryCategory===category.categoryId?'selected':''}>${esc(category.name)}</option>`).join('')}`;
    patchMarkup(node, `<div class="stock-screen-head"><h1 id="inventory-title" tabindex="-1">实际库存</h1><details class="stock-tools"><summary aria-label="更多设置">⋯ 更多 / 设置</summary><div class="stock-tools-panel"><form data-export-stock><label>导出货位<select name="locationId"><option value="__all__">全部货位</option><option value="__unassigned__">未分配货位</option>${locations.map(location => `<option value="${esc(location.locationId)}">${esc(location.name)}</option>`).join('')}</select></label><button type="submit">按货位导出 Excel</button></form><button type="button" data-action="reset-operational">手动测试清理</button><small>清理仅调用专用 resetOperationalData；会清除测试轮次、归档和操作事件，保留库存、账面及商品/货位身份。</small><small>商品备注当前不在 ProductReadModel 提供的字段中，备注编辑暂不可用。</small></div></details></div>
      <div class="inventory-dashboard"><div class="inventory-main"><div class="filter-bar stock-filter-bar"><form id="canonical-inventory-search" class="page-search" role="search"><input type="search" name="query" aria-label="搜索实际库存" value="${esc(state.inventoryQuery)}" placeholder="品名、款号或条码"><button type="submit">搜索</button></form><span class="row-stats">共 <b>${fmt(model?.summary?.totalSkus)}</b> 款 · 完整 <b>${fmt(model?.summary?.completeSkuCount)}</b> · 待复核 <b>${fmt(model?.summary?.pendingSkuCount)}</b> 款</span><label class="filter-select">货位<select id="canonical-inventory-location">${locOptions}</select></label><label class="filter-select">品类<select id="canonical-inventory-category">${catOptions}</select></label></div>
      <p class="muted">实际数量、账面数量和货位明细均来自 SQLite readModel；本页不在浏览器计算库存总量。</p>
      <div class="table-wrap stock-table" role="region" aria-label="实际库存列表" tabindex="0"><table id="canonical-stock-grid"><thead><tr><th>条码</th><th>款号</th><th>品名</th><th>品类</th><th>货位明细</th><th class="num">账面数量</th><th class="num">实际数量</th><th>覆盖</th><th>操作</th></tr></thead><tbody>${rows.map(product => `<tr><td class="code">${esc(product.barcode || '—')}</td><td>${esc(product.skuCode || '—')}</td><td>${esc(product.productName)}</td><td>${esc(product.categoryName || '未填品类')}</td><td>${(product.locationBreakdown || []).map(item => `${esc(locationName(model,item.locationId))}：${fmt(item.physicalUnits)} 件`).join('<br>') || '—'}</td><td class="num">${milli(product.ledgerQtyMilli)}</td><td class="num"><strong>${fmt(product.actualPhysicalUnits)}</strong></td><td>${esc(statusName(product.coverageState))}${product.pendingReasons?.length ? `<small>${esc(product.pendingReasons.join('；'))}</small>` : ''}</td><td><button type="button" data-action="edit-product" data-id="${esc(product.productId)}">改商品资料</button><button type="button" data-action="adjust-balance" data-id="${esc(product.productId)}">库存修正</button><button type="button" data-action="transfer-location" data-id="${esc(product.productId)}">移动货位</button></td></tr>`).join('') || '<tr><td colspan="9" class="empty">当前筛选下没有商品。</td></tr>'}</tbody></table></div></div></div>`);
  }
  function productEditDialog(product, model) {
    if (!product) return;
    openDialog('改商品资料', `<form id="canonical-product-form" data-product-id="${esc(product.productId)}"><label>品名<input name="productName" maxlength="200" value="${esc(product.productName)}" required></label><label>货号<input name="skuCode" maxlength="200" value="${esc(product.skuCode || '')}"></label><label>品类<select name="categoryId"><option value="">未填品类</option>${(model.categories || []).map(category => `<option value="${esc(category.categoryId)}" ${category.categoryId===product.categoryId?'selected':''}>${esc(category.name)}</option>`).join('')}</select></label><button type="submit" class="primary">保存</button><p class="muted">保存后将调用 updateProduct，并从 SQLite readModel 重读。</p></form>`);
  }
  function balanceDialog(product, model) {
    if (!product) return;
    const locations = product.locationBreakdown || [];
    openDialog('修正实际库存', `<p>${esc(product.productName)} · 当前实际 ${fmt(product.actualPhysicalUnits)} 件</p><form id="canonical-balance-form" data-product-id="${esc(product.productId)}"><label>货位<select name="locationId"><option value="__unassigned__">未分配</option>${(model.locations || []).map(location => `<option value="${esc(location.locationId)}" ${locations.some(item=>item.locationId===location.locationId)?'':'disabled'}>${esc(location.name)}</option>`).join('')}</select></label><label>调整数量（可正可负）<input name="deltaUnits" type="number" step="1" required></label><label>原因<input name="reason" maxlength="500" required></label><button type="submit" class="primary">确认修正</button></form>`);
  }
  function transferDialog(product, model) {
    if (!product) return;
    const places = (product.locationBreakdown || []).map(item => `<option value="${item.locationId == null ? '__unassigned__' : esc(item.locationId)}">${esc(locationName(model,item.locationId))} · ${fmt(item.physicalUnits)} 件</option>`).join('');
    const targets = `<option value="__unassigned__">未分配</option>${(model.locations || []).map(location => `<option value="${esc(location.locationId)}">${esc(location.name)}</option>`).join('')}`;
    openDialog('移动到货位', `<p>${esc(product.productName)}</p><form id="canonical-transfer-form" data-product-id="${esc(product.productId)}"><label>来源货位<select name="fromLocationId">${places}</select></label><label>目标货位<select name="toLocationId">${targets}</select></label><label>件数<input name="physicalQtyUnits" type="number" min="1" step="1" required></label><button type="submit" class="primary">确认移动</button></form>`);
  }

  function renderScan(model) {
    const node = $('#scanner'); if (!node) return;
    const round = model?.round, scopes = model?.availableScopes || [], locations = model?.locations || [], products = model?.products || [];
    const activeScopes = scopes.filter(scope => ['open','queued','paused'].includes(scope.status));
    if (!activeScopes.some(scope => scope.scopeId === state.scanScopeId)) state.scanScopeId = activeScopes[0]?.scopeId || '';
    const selectedScope = activeScopes.find(scope => scope.scopeId === state.scanScopeId);
    const scopeLocations = selectedScope?.locationId ? locations.filter(item => item.locationId === selectedScope.locationId) : locations;
    const locationOptions = `<option value="__unassigned__">未分配</option>${scopeLocations.map(location => `<option value="${esc(location.locationId)}" ${state.scanLocationId===location.locationId?'selected':''}>${esc(location.name)}</option>`).join('')}`;
    patchMarkup(node, `<div class="scan-header"><h1>扫码录入</h1><p>${round ? `第 ${esc(round.roundId)} 轮 · ${esc(statusName(round.state))}` : '当前没有可扫码的盘点轮次'}</p></div>
      <div class="scan-controls"><label>盘点范围<select id="canonical-scan-scope">${activeScopes.map(scope => `<option value="${esc(scope.scopeId)}" ${scope.scopeId===state.scanScopeId?'selected':''}>${esc(scope.label)} · ${esc(statusName(scope.status))}</option>`).join('')}</select></label><label>货位<select id="canonical-scan-location" ${selectedScope?.locationId?'disabled':''}>${locationOptions}</select></label>
      <form id="canonical-scan-form"><label>条码<input name="barcodeRaw" autocomplete="off" inputmode="text" placeholder="扫描或输入条码" required ${round?.state==='open'&&selectedScope?'':'disabled'}></label><button type="submit" class="primary" ${round?.state==='open'&&selectedScope?'':'disabled'}>扫码记入</button></form></div>
      <form id="canonical-hold-form" class="scan-hold-form" ${round?.state==='open'&&selectedScope?'':'hidden'}><h2>挂单 / 销售</h2><label>商品<select name="productId" required>${products.filter(product=>product.productKind==='physical').map(product=>`<option value="${esc(product.productId)}">${esc(product.productName)} · ${esc(product.barcode||product.skuCode||product.productId)}</option>`).join('')}</select></label><label>挂单数量<input name="quantity" type="number" min="1" step="1" value="1" required></label><label>说明（选填）<input name="note" maxlength="500"></label><button type="submit">创建挂单</button><small>创建使用 createHold（不改实际库存）；确认成交使用原 holdEventId 调用 resolveHold，并由领域层关联销售事件。</small></form>
      <section class="scan-holds"><h2>待处理挂单</h2>${state.holds.filter(event=>event.resolutionState==='open').map(event=>`<article><strong>${esc(products.find(item=>item.productId===event.productId)?.productName||event.productId)}</strong><span>${fmt(event.physicalQtyUnits)} 件 · ${esc(locationName(model,event.locationId))} · ${esc(event.occurredAt||'')}</span><button type="button" data-action="resolve-hold-sale" data-id="${esc(event.eventId)}">确认成交</button><button type="button" data-action="resolve-hold-cancel" data-id="${esc(event.eventId)}">取消挂单</button></article>`).join('')||'<p class="muted">当前没有待处理挂单。</p>'}</section>
      <p class="muted">每次扫码调用 scan，成功后只通过 SQLite readModel 重读。陌生码核销仍缺少可安全定位的实时 eventId；语音 / 图片识别也没有 canonical 命令。</p>
      <section class="scan-products"><h2>本轮商品状态</h2><div class="table-wrap stock-table"><table><thead><tr><th>条码</th><th>商品</th><th>品类</th><th>范围覆盖</th><th class="num">账面</th><th class="num">本轮实盘</th><th>操作</th></tr></thead><tbody>${products.map(product => `<tr><td class="code">${esc(product.barcode || '—')}</td><td>${esc(product.productName)}<small>${esc(product.skuCode || product.productId)}</small></td><td>${esc(product.categoryName || '未填品类')}</td><td>${esc(statusName(product.coverageState))}${product.pendingReasons?.length?`<small>${esc(product.pendingReasons.join('；'))}</small>`:''}</td><td class="num">${milli(product.ledgerQtyMilli)}</td><td class="num">${product.countedPhysicalUnits == null ? '未盘' : fmt(product.countedPhysicalUnits)}</td><td><button type="button" data-action="adjust-count" data-id="${esc(product.productId)}" ${round?.state==='open'&&selectedScope?'':'disabled'}>修正本范围数量</button></td></tr>`).join('') || '<tr><td colspan="7" class="empty">暂无商品。</td></tr>'}</tbody></table></div></section>
      <section class="scan-unsupported"><h2>原型辅助入口</h2><button type="button" disabled title="当前没有实时事件 ID readModel 字段">陌生码核销</button><button type="button" disabled title="当前没有挂单事件 ID readModel 字段">挂单核实</button><button type="button" disabled title="当前没有 OCR/语音命令">语音 / 图片补信息</button><small>保留原功能入口说明；当前契约缺少支撑字段或命令，不创建模拟事件。</small></section>`);
  }
  function countDialog(product, model) {
    const scopes = (model.availableScopes || []).filter(scope => ['open','queued','paused'].includes(scope.status));
    const allowed = (model.coverageByLocation || []).filter(item => item.productId === product.productId);
    const scopeOptions = scopes.map(scope => `<option value="${esc(scope.scopeId)}" ${scope.scopeId===state.scanScopeId?'selected':''}>${esc(scope.label)}</option>`).join('');
    const locOptions = allowed.map(item => `<option value="${item.locationId == null ? '__unassigned__' : esc(item.locationId)}" data-scope-id="${esc(item.scopeId)}">${esc(locationName(model,item.locationId))} · ${esc(statusName(item.coverageState))}</option>`).join('');
    openDialog('修正本范围实盘', `<p>${esc(product.productName)} · 本轮已记 ${product.countedPhysicalUnits == null ? '未盘' : fmt(product.countedPhysicalUnits)} 件</p><form id="canonical-count-form" data-product-id="${esc(product.productId)}"><label>范围<select name="scopeId">${scopeOptions}</select></label><label>货位覆盖<select name="locationId">${locOptions || '<option value="__unassigned__">当前范围</option>'}</select></label><label>本范围总数<input name="quantity" type="number" min="0" step="1" required></label><button type="submit" class="primary">提交修正</button></form>`);
  }

  function renderLedger(model) {
    const node = $('#ledger'); if (!node) return;
    const products = model?.products || [], categories = model?.categories || [];
    const tabs = [['stock','账面库存'],['compare','账面 / 本轮对比'],['detail','明细'],['history','导入记录']];
    const filtered = products.filter(product => !state.inventoryCategory || product.categoryId === state.inventoryCategory);
    let body = '';
    if (state.ledgerTab === 'stock') body = `<div class="table-wrap stock-table ledger-table"><table><thead><tr><th>条码</th><th>货号</th><th>品名</th><th>品类</th><th class="num">账面数量</th><th class="num">零售价</th><th class="num">进货价</th><th>操作</th></tr></thead><tbody>${filtered.map(product => `<tr><td class="code">${esc(product.barcode || '—')}</td><td>${esc(product.skuCode || '—')}</td><td>${esc(product.productName)}</td><td>${esc(product.categoryName || '未填品类')}</td><td class="num">${milli(product.ledgerQtyMilli)}</td><td class="num">${cents(product.retailPriceCents)}</td><td class="num">${cents(product.costPriceCents)}</td><td><button type="button" data-action="edit-product" data-id="${esc(product.productId)}">改资料</button></td></tr>`).join('') || '<tr><td colspan="8" class="empty">暂无账面商品。</td></tr>'}</tbody></table></div>`;
    if (state.ledgerTab === 'compare') {
      const compare = state.compareModel;
      body = compare ? `<div class="table-wrap stock-table ledger-table"><table><thead><tr><th>商品</th><th class="num">冻结账面</th><th class="num">本轮实盘</th><th class="num">差异</th><th>审核</th></tr></thead><tbody>${compare.products.map(product => `<tr><td>${esc(product.productName)}<small>${esc(product.skuCode || product.productId)}</small></td><td class="num">${milli(product.ledgerQtyMilli)}</td><td class="num">${product.countedPhysicalUnits == null ? '未盘' : fmt(product.countedPhysicalUnits)}</td><td class="num">${milli(product.differenceQtyMilli)}</td><td>${esc(product.reviewState)}</td></tr>`).join('') || '<tr><td colspan="5">暂无商品。</td></tr>'}</tbody></table></div>` : '<p class="muted">点击“账面 / 本轮对比”以读取 reconcile readModel。</p>';
    }
    if (state.ledgerTab === 'detail') body = `<div class="table-wrap stock-table ledger-table"><table><thead><tr><th>商品</th><th>品类</th><th class="num">账面</th><th class="num">本轮实盘</th><th>覆盖</th><th>待核原因</th></tr></thead><tbody>${products.map(product => `<tr><td>${esc(product.productName)}<small>${esc(product.barcode || product.productId)}</small></td><td>${esc(product.categoryName || '未填品类')}</td><td class="num">${milli(product.ledgerQtyMilli)}</td><td class="num">${product.countedPhysicalUnits == null ? '未盘' : fmt(product.countedPhysicalUnits)}</td><td>${esc(statusName(product.coverageState))}</td><td>${esc(product.pendingReasons?.join('；') || '—')}</td></tr>`).join('')}</tbody></table></div>`;
    if (state.ledgerTab === 'history') body = `<section class="ledger-history"><h2>账簿导入记录</h2><p>当前 canonical readModel 未提供独立的账簿导入批次/原始版本字段。下方盘点归档列表不是账簿导入批次，不用于伪造批次对比。</p><ul>${(state.models.records?.availableArchives || []).map(item => `<li>${esc(item.name)} · ${esc(item.frozenAt)} · ${esc(item.roundId)}</li>`).join('') || '<li>暂无可见归档。</li>'}</ul></section>`;
    patchMarkup(node, `<div class="filter-bar ledger-toolbar" id="ledger-title" tabindex="-1"><form id="canonical-ledger-search" class="page-search" role="search"><input name="query" type="search" aria-label="搜索账面库存" value="${esc(state.ledgerQuery)}" placeholder="品名、款号或条码"><button type="submit">搜索</button></form><span class="row-stats">共 <b>${fmt(model?.summary?.totalSkus)}</b> 款 · 账面数量 ${milli(model?.summary?.ledgerQtyMilli)}</span></div>
      <div class="ledger-tabs tab-row">${tabs.map(([id,label]) => `<button type="button" data-action="ledger-tab" data-id="${id}" aria-pressed="${state.ledgerTab===id}">${label}</button>`).join('')}</div>
      <div class="ledger-tools"><label>品类<select id="canonical-ledger-category"><option value="">全部品类</option>${categories.map(category => `<option value="${esc(category.categoryId)}" ${category.categoryId===state.inventoryCategory?'selected':''}>${esc(category.name)}</option>`).join('')}</select></label><form id="canonical-ledger-import"><label class="file-label">导入账簿<input type="file" name="file" accept=".xlsx,.csv,.tsv" required></label><label>新轮次名称（可选）<input name="roundName" maxlength="200"></label><button type="submit">预览导入</button></form><button type="button" data-action="category-manage">管理已有品类</button><p class="muted">canonical 仅提供已有品类 updateCategory；新增/删除品类与原导入批次比较字段尚未提供。</p></div>
      ${state.preview ? `<section class="ledger-review"><h2>导入预览 · ${esc(state.preview.sourceName || state.preview.fileName)}</h2><p>总行 ${fmt(state.preview.totalRows)} · 可接受 ${fmt(state.preview.acceptedRows)} · 待核 ${fmt(state.preview.pendingRows)} · 重复 ${fmt(state.preview.duplicateRows)} · 无效 ${fmt(state.preview.invalidRows)} · 未知商品 ${fmt(state.preview.unknownProducts)}</p>${state.preview.rowIssues?.length ? `<details><summary>预览问题 ${state.preview.rowIssues.length} 条</summary>${state.preview.rowIssues.map(issue => `<p>第 ${fmt(issue.rowNumber)} 行 · ${esc(issue.message)}</p>`).join('')}</details>`:''}<p>预览契约不返回逐商品接受行，页面仅展示真实汇总，不生成模拟预览表。</p><button type="button" class="primary" data-action="commit-ledger" ${state.preview.acceptedRows>0?'':'disabled'}>确认导入并开启新轮次</button><button type="button" data-action="cancel-ledger-preview">取消预览</button></section>`:''}
      ${body}`);
  }
  function categoryDialog(model) {
    const categories = model?.categories || [];
    openDialog('管理已有品类', `<p class="muted">只支持将现有品类改名；contracts 当前未提供新增、删除品类或批量移动商品的命令。</p>${categories.map(category => `<form class="canonical-category-form" data-category-id="${esc(category.categoryId)}"><label>${esc(category.name)}<input name="name" value="${esc(category.name)}" maxlength="200" required></label><button type="submit">保存名称</button></form>`).join('') || '<p>暂无品类。</p>'}`);
  }

  function renderRecords() {
    const node = $('#records'); if (!node) return;
    if (!state.recordsRoundId) {
      const model = state.models.records || {};
      const archives = model.availableArchives || [];
      const q = state.recordSearch.toLowerCase();
      const visible = archives.filter(item => !q || `${item.name} ${item.roundId} ${item.frozenAt}`.toLowerCase().includes(q));
      patchMarkup(node, `<div class="filter-bar" id="records-title" tabindex="-1"><form id="canonical-record-search" class="page-search"><input name="query" type="search" aria-label="搜索盘点记录" value="${esc(state.recordSearch)}" placeholder="日期、轮次或名称"><button>搜索</button></form><span class="row-stats">SQLite 冻结归档 ${visible.length} 条</span></div><div class="tab-row records-toolbar"><strong>盘点记录 · 只读冻结快照</strong></div><div class="table-wrap round-list-table"><table><thead><tr><th>归档名称</th><th>轮次 ID</th><th>冻结时间</th><th>操作</th></tr></thead><tbody>${visible.map(item => `<tr><td>${esc(item.name)}</td><td>${esc(item.roundId)}</td><td>${esc(item.frozenAt)}</td><td><button type="button" data-action="open-archive" data-id="${esc(item.roundId)}">查看详情</button></td></tr>`).join('') || '<tr><td colspan="4" class="empty">尚无已结束归档。</td></tr>'}</tbody></table></div><p class="muted">归档在 finishRound 时由 SQLite 冻结；本页不从当前商品主档重算历史。</p>`);
      return;
    }
    const model = state.recordModel || {};
    const products = model.products || [];
    const round = model.round || {};
    const selected = (model.availableArchives || []).find(item => String(item.roundId) === String(state.recordsRoundId));
    const snapshotEvents = model.archiveSnapshot?.events || {};
    const reviewEvents = Array.isArray(snapshotEvents.reviewEvents) ? snapshotEvents.reviewEvents : [];
    const eventGroups = [
      ['countEvents','盘点 / 扫码'], ['unknownScanEvents','陌生码'], ['businessEvents','营业 / 挂单'],
      ['serviceEvents','服务项'], ['reviewEvents','审核'], ['locationTransferEvents','货位转移'],
      ['noteEvents','备注'], ['inventoryBalanceEvents','库存 posting']
    ];
    const logHtml = eventGroups.map(([key,label]) => {
      const events = key === 'unknownScanEvents' ? (model.archiveSnapshot?.pageSnapshots?.scan?.unknownScanEvents || snapshotEvents[key] || []) : (snapshotEvents[key] || []);
      return `<details class="history-event-group"><summary>${label} · ${events.length} 条</summary>${events.map(event => {
        const time = event.occurredAt || event.physicalAt || event.recordedAt || event.createdAt || '时间缺失';
        const kind = event.eventType || event.operationType || event.reviewStatus || label;
        const content = [event.productId, event.barcodeRaw, event.quantityUnits ?? event.physicalQtyUnits, event.mark, event.reason ?? event.note, event.reviewNote].filter(value => value != null && value !== '').join(' · ') || '冻结事件';
        const eventId = event.eventId || event.reviewId || '';
        return `<p><time>${esc(time)}</time> · ${esc(kind)} · ${esc(content)}${eventId ? `<small>事件 ID：${esc(eventId)}</small>` : ''}</p>`;
      }).join('') || '<p>此类归档事件为空。</p>'}</details>`;
    }).join('');
    patchMarkup(node, `<div class="filter-bar" id="records-title" tabindex="-1"><span class="row-stats">${esc(selected?.name || round.name || '历史归档')} · ${esc(selected?.frozenAt || '')} · 轮次 ${esc(state.recordsRoundId)}</span></div><div class="tab-row records-toolbar"><button type="button" data-action="back-records">← 返回归档列表</button><strong>${esc(round.name || selected?.name || '归档详情')} · 冻结商品快照</strong><button type="button" class="danger" data-action="delete-archive" data-id="${esc(state.recordsRoundId)}">删除此条历史</button></div><div class="table-wrap records-detail-table"><table><thead><tr><th>商品</th><th>类型</th><th>品类</th><th class="num">冻结账面</th><th class="num">本轮实盘</th><th class="num">盘点前实际</th><th class="num">冻结差异</th><th>审核</th><th>待核原因</th></tr></thead><tbody>${products.map(product => `<tr><td>${esc(product.productName)}<small>${esc(product.skuCode || product.barcode || product.productId)}</small></td><td>${esc(product.productKind)}</td><td>${esc(product.categoryName || '未填品类')}</td><td class="num">${milli(product.ledgerQtyMilli)}</td><td class="num">${product.countedPhysicalUnits == null?'未盘':fmt(product.countedPhysicalUnits)}</td><td class="num">${product.actualPhysicalUnits == null?'—':fmt(product.actualPhysicalUnits)}</td><td class="num">${milli(product.differenceQtyMilli)}</td><td>${esc(product.reviewState)}</td><td>${esc(product.pendingReasons?.join('；') || '—')}</td></tr>`).join('') || '<tr><td colspan="9">归档中没有商品行。</td></tr>'}</tbody></table></div><section class="canonical-history-log"><h2>冻结事件流水</h2><p>审核流水按冻结快照的 <code>events.reviewEvents</code> 读取；不查询当前审核状态替代历史。</p>${logHtml}<p class="muted">月度汇报/自定义历史汇总未由 readModel 提供；当前仅展示单条冻结归档及快照内事件。</p></section>`);
  }

  async function exportStock(form) {
    const value = new FormData(form).get('locationId');
    const args = { kind:'stock', confirmed:true };
    if (value === '__unassigned__') args.locationId = null;
    else if (value !== '__all__') args.locationId = String(value);
    const response = await mutate('exportReport', args, '库存报表已导出。', { refresh:false });
    if (response?.ok && response.data?.filePath) flash(`已导出：${response.data.fileName} · ${response.data.filePath}`);
  }
  async function previewLedger(file, roundName) {
    if (!file) return;
    try {
      const response = await api.previewLedger({ fileName:file.name, fileData:await file.arrayBuffer() });
      if (Number.isSafeInteger(response?.revision)) state.revision = response.revision;
      if (!response?.ok) throw new Error(errorText(response));
      state.preview = { ...response.data, fileName:file.name, roundName:String(roundName || '').trim() };
      await readCurrent();
      flash('账簿预览已生成，请核对汇总后再确认导入。');
    } catch (error) { flash(error.message || '账簿预览失败。', true); }
  }
  async function resetOperational() {
    const text = '将调用 resetOperationalData 清除历史归档、测试轮次、扫码/修正/挂单/营业事件及商品位置分配；保留实际库存、账面/冻结账面和必要商品身份键。仅用于测试数据清理。继续？';
    if (!window.confirm(text)) return;
    await mutate('resetOperationalData', { confirmed:true }, '测试运营数据已清理。');
  }
  async function openArchive(roundId) {
    state.recordsRoundId = String(roundId);
    try { state.recordModel = await readModel('records', { roundId:state.recordsRoundId }); renderRecords(); }
    catch (error) { state.recordsRoundId=''; showPageError('records', error); }
  }
  async function removeArchive(roundId) {
    if (!window.confirm(`确认从历史列表移除归档 ${roundId}？只删除这一条历史索引，不回滚实际库存。`)) return;
    const response = await mutate('deleteArchive', { archiveId:String(roundId), confirmed:true }, '此条归档已从历史列表移除。', { refresh:false });
    if (response?.ok) { state.recordsRoundId=''; state.recordModel=null; await readCurrent(); }
  }

  async function handleSubmit(event) {
    const form = event.target;
    if (!(form instanceof HTMLFormElement)) return;
    if (form.id === 'canonical-inventory-search') {
      event.preventDefault(); state.inventoryQuery=String(new FormData(form).get('query')||'').trim();
      try { await readCurrent(); } catch (error) { showPageError('inventory',error); } return;
    }
    if (form.id === 'canonical-ledger-search') {
      event.preventDefault(); state.ledgerQuery=String(new FormData(form).get('query')||'').trim();
      try { await readCurrent(); } catch (error) { showPageError('ledger',error); } return;
    }
    if (form.id === 'canonical-record-search') {
      event.preventDefault(); state.recordSearch=String(new FormData(form).get('query')||'').trim(); renderRecords(); return;
    }
    if (form.id === 'canonical-scan-form') {
      event.preventDefault(); const model=currentModel('scan'), scope=(model?.availableScopes||[]).find(item=>item.scopeId===state.scanScopeId);
      const barcodeRaw=String(new FormData(form).get('barcodeRaw')||'').trim();
      if (!model?.round || !scope || !barcodeRaw) return flash('请确认活动轮次、盘点范围和条码。',true);
      const locationId = scope.locationId ?? (state.scanLocationId === '__unassigned__' ? null : state.scanLocationId || null);
      const result=await mutate('scan',{roundId:model.round.roundId,scopeId:scope.scopeId,locationId,barcodeRaw},'扫码事件已写入数据库。');
      if (result?.ok) { form.reset(); $('#scanner input[name="barcodeRaw"]')?.focus(); }
      return;
    }
    if (form.id === 'canonical-hold-form') {
      event.preventDefault(); const data=new FormData(form),model=currentModel('scan');
      const scope=(model?.availableScopes||[]).find(item=>item.scopeId===state.scanScopeId),quantity=Number(data.get('quantity'));
      if(!model?.round||!scope||!Number.isSafeInteger(quantity)||quantity<1)return flash('请确认活动轮次、盘点范围和挂单数量。',true);
      const locationId=scope.locationId??(state.scanLocationId==='__unassigned__'?null:state.scanLocationId||null);
      const result=await mutate('createHold',{roundId:model.round.roundId,scopeId:scope.scopeId,productId:String(data.get('productId')),quantity,note:String(data.get('note')||'').trim()||undefined,locationId},'挂单已写入数据库，实际库存未改变。');
      if(result?.ok){state.holds.unshift({eventId:result.data?.holdEventId,holdEventId:result.data?.holdEventId,movementType:'hold',productId:String(data.get('productId')),physicalQtyUnits:quantity,scopeId:scope.scopeId,locationId,resolutionState:'open',occurredAt:new Date().toISOString()});renderScan(currentModel('scan'));}
      return;
    }
    if (form.id === 'canonical-ledger-import') {
      event.preventDefault(); const data=new FormData(form); await previewLedger(data.get('file'),data.get('roundName')); return;
    }
    if (form.id === 'canonical-product-form') {
      event.preventDefault(); const data=new FormData(form), model=currentModel(), productId=form.dataset.productId;
      const old=model?.products?.find(item=>item.productId===productId); if(!old)return;
      const patch={}; const name=String(data.get('productName')||'').trim(),sku=String(data.get('skuCode')||'').trim(),cat=String(data.get('categoryId')||'')||null;
      if(name!==old.productName)patch.productName=name;
      if(sku!==(old.skuCode||''))patch.skuCode=sku||null;
      if(cat!==old.categoryId)patch.categoryId=cat;
      if(!Object.keys(patch).length){closeDialog();return flash('商品资料没有变化。');}
      closeDialog(); await mutate('updateProduct',{productId,patch},'商品资料已保存。'); return;
    }
    if (form.id === 'canonical-balance-form') {
      event.preventDefault(); const data=new FormData(form), delta=Number(data.get('deltaUnits'));
      if(!Number.isSafeInteger(delta)||!String(data.get('reason')||'').trim())return flash('调整数量必须是整数，并填写原因。',true);
      const locationId=String(data.get('locationId'))==='__unassigned__'?null:String(data.get('locationId'));
      closeDialog(); await mutate('adjustInventoryBalance',{productId:form.dataset.productId,locationId,deltaUnits:delta,reason:String(data.get('reason')).trim()},'实际库存修正已保存。'); return;
    }
    if (form.id === 'canonical-transfer-form') {
      event.preventDefault(); const data=new FormData(form), quantity=Number(data.get('physicalQtyUnits'));
      if(!Number.isSafeInteger(quantity)||quantity<1)return flash('移动件数须为正整数。',true);
      const from=String(data.get('fromLocationId')),to=String(data.get('toLocationId'));
      if(from===to)return flash('来源和目标货位必须不同。',true);
      closeDialog(); await mutate('transferLocation',{productId:form.dataset.productId,fromLocationId:from==='__unassigned__'?null:from,toLocationId:to==='__unassigned__'?null:to,physicalQtyUnits:quantity},'货位移动已保存。'); return;
    }
    if (form.id === 'canonical-count-form') {
      event.preventDefault(); const data=new FormData(form),model=currentModel('scan'),quantity=Number(data.get('quantity'));
      if(!Number.isSafeInteger(quantity)||quantity<0)return flash('实盘总数须为 0 或正整数。',true);
      const scopeId=String(data.get('scopeId')),locationId=String(data.get('locationId'))==='__unassigned__'?null:String(data.get('locationId'));
      closeDialog(); await mutate('adjustCount',{roundId:model.round.roundId,scopeId,locationId,productId:form.dataset.productId,action:'set-total',quantity,reason:'原型界面人工修正'},'本范围实盘已修正。'); return;
    }
    if (form.matches('.canonical-category-form')) {
      event.preventDefault(); const data=new FormData(form),name=String(data.get('name')||'').trim();
      const old=currentModel()?.categories?.find(item=>item.categoryId===form.dataset.categoryId);
      if(!old||!name)return flash('品类名称不能为空。',true);
      if(name===old.name)return flash('品类名称没有变化。');
      await mutate('updateCategory',{categoryId:old.categoryId,patch:{name}},'品类名称已更新。');
      const refreshed=currentModel('ledger'); if(refreshed)categoryDialog(refreshed); return;
    }
  }
  async function handleClick(event) {
    const button=event.target.closest('button,[data-action]'); if(!button)return;
    if(button.hasAttribute('data-close-dialog')) { closeDialog(); return; }
    const action=button.dataset.action;
    if(action && Object.hasOwn(labelFor,action)) { setPage(action); return; }
    if(action==='archive-new') { state.ledgerTab='stock'; setPage('ledger'); flash('新轮次由账簿预览后调用 commitLedger 创建；当前没有空白建轮命令。'); return; }
    if(action==='scan'||action==='open-scanner') { setPage('scan'); return; }
    if(action==='inventory-at-location') { state.inventoryLocation=button.dataset.id; setPage('inventory'); return; }
    if(action==='select-location') { const model=currentModel('floor'), location=model?.locations?.find(item=>item.locationId===button.dataset.id); if(location)selectSceneLocation(location.sceneRef||location.locationId,model); return; }
    if(action==='close-location') { state.selectedSceneLocation=''; state.scene?.reset(); renderWorkbench(currentModel('floor')); return; }
    if(action==='overview') { state.selectedSceneLocation=''; state.scene?.reset(); renderWorkbench(currentModel('floor')); return; }
    if(action==='inventory') { setPage('inventory'); return; }
    if(action==='records') { state.recordsRoundId=''; state.recordModel=null; setPage('records'); return; }
    if(action==='ledger-last') { state.recordsRoundId=''; setPage('records'); return; }
    if(action==='zoom-in') { state.scene?.zoom(.2); return; }
    if(action==='zoom-out') { state.scene?.zoom(-.2); return; }
    if(action==='ledger-tab') {
      state.ledgerTab=button.dataset.id; state.compareModel=null;
      if(state.ledgerTab==='compare') { try { state.compareModel=await readModel('reconcile'); renderLedger(currentModel('ledger')); } catch(error){flash(`SQLite 读取失败：${error.message}`,true);} }
      else renderLedger(currentModel('ledger'));
      return;
    }
    if(action==='edit-product') {
      const model=currentModel(), product=model?.products?.find(item=>item.productId===button.dataset.id); productEditDialog(product,model); return;
    }
    if(action==='adjust-balance') { const model=currentModel(),product=model?.products?.find(item=>item.productId===button.dataset.id); balanceDialog(product,model); return; }
    if(action==='transfer-location') { const model=currentModel(),product=model?.products?.find(item=>item.productId===button.dataset.id); transferDialog(product,model); return; }
    if(action==='adjust-count') { const model=currentModel('scan'),product=model?.products?.find(item=>item.productId===button.dataset.id); if(product)countDialog(product,model); return; }
    if(action==='category-manage') { categoryDialog(currentModel('ledger')); return; }
    if(action==='commit-ledger') {
      if(!state.preview) return;
      const accepted=state.preview.acceptedRows||0;
      if(!window.confirm(`确认提交导入预览？可接受 ${accepted} 行；commitLedger 会开启新轮次。`))return;
      const result=await mutate('commitLedger',{previewToken:state.preview.previewToken,...(state.preview.roundName?{roundName:state.preview.roundName}:{})},'账簿已提交并开启新轮次。');
      if(result?.ok)state.preview=null; return;
    }
    if(action==='cancel-ledger-preview') { state.preview=null; renderLedger(currentModel('ledger')); return; }
    if(action==='reset-operational') { await resetOperational(); return; }
    if(action==='open-archive') { await openArchive(button.dataset.id); return; }
    if(action==='back-records') { state.recordsRoundId=''; state.recordModel=null; await readCurrent(); return; }
    if(action==='delete-archive') { await removeArchive(button.dataset.id); return; }
    if(action==='backup') {
      const response=await mutate('createBackup',{confirmed:true},'数据库备份已创建。',{refresh:false});
      if(response?.ok)flash(`备份已创建：${response.data?.fileName || '文件'} · ${response.data?.filePath || ''}`); return;
    }
    if(button.hasAttribute('data-export')) {
      const response=await mutate('exportReport',{kind:'stock',confirmed:true},'全部货位库存报表已导出。',{refresh:false});
      if(response?.ok)flash(`已导出：${response.data?.fileName || '库存报表'} · ${response.data?.filePath || ''}`);
      return;
    }
    if(action==='finish-round') {
      const model=currentModel('floor'),round=model?.round;
      if(!round||round.state!=='open')return;
      if(!window.confirm(`确认结束「${round.name||round.roundId}」？将冻结本轮；现有商品货位与 2.5D 场景位置保持不变。`))return;
      await mutate('finishRound',{roundId:round.roundId,confirmedScopeIds:(model.availableScopes||[]).map(scope=>scope.scopeId),confirmed:true},'本轮已结束并冻结；货位关系保留。');
      return;
    }
    if(action==='resolve-hold-sale'||action==='resolve-hold-cancel') {
      const hold=state.holds.find(item=>item.eventId===button.dataset.id);
      if(!hold||hold.resolutionState!=='open')return;
      const resolution=action==='resolve-hold-sale'?'confirm-sale':'cancel';
      if(!window.confirm(resolution==='confirm-sale'?'确认将该挂单转为销售？会沿用当前 holdEventId 关联销售事件。':'确认取消该挂单？'))return;
      const saleEventId=resolution==='confirm-sale'?await saleEventIdFor(hold.eventId):undefined;
      const result=await mutate('resolveHold',{holdEventId:hold.eventId,resolution,...(saleEventId?{saleEventId}:{})},resolution==='confirm-sale'?'挂单已转销售，并关联原 holdEventId。':'挂单已取消。');
      if(result?.ok){hold.resolutionState=resolution==='confirm-sale'?'sold':'cancelled';hold.linkedSaleEventId=result.data?.linkedSaleEventId??null;renderScan(currentModel('scan'));}
      return;
    }
  }
  async function handleChange(event) {
    if(event.target.id==='canonical-inventory-location') { state.inventoryLocation=event.target.value; renderInventory(currentModel('inventory')); }
    if(event.target.id==='canonical-inventory-category') { state.inventoryCategory=event.target.value; renderInventory(currentModel('inventory')); }
    if(event.target.id==='canonical-ledger-category') { state.inventoryCategory=event.target.value; renderLedger(currentModel('ledger')); }
    if(event.target.id==='canonical-scan-scope') { state.scanScopeId=event.target.value; state.scanLocationId=''; renderScan(currentModel('scan')); }
    if(event.target.id==='canonical-scan-location') { state.scanLocationId=event.target.value; }
    if(event.target.matches('input[data-import-file]')) {
      const file=event.target.files?.[0]; if(file){ setPage('ledger'); await previewLedger(file,''); }
    }
  }
  async function handleFrameMessage(event) {
    const frame=$('#reconcile-frame');
    if (!frame || event.source !== frame.contentWindow || event.data?.channel !== 'shishu-ui-bridge') return;
    const message=event.data;
    if(message.kind==='ready') {
      state.frameReady=true;
      try { const model=await readModel('reconcile'); state.models.reconciliation=model; sendFrame({kind:'model',model,revision:state.revision}); }
      catch(error){sendFrame({kind:'error',message:error.message});}
      return;
    }
    if(message.kind==='refresh') {
      try {
        const model=await readModel('reconcile'); state.models.reconciliation=model;
        sendFrame({kind:'model',model,revision:state.revision});
        if(message.requestId)sendFrame({kind:'response',requestId:message.requestId,result:{ok:true,data:model,revision:state.revision}});
      } catch(error) {
        const failure={ok:false,error:{message:error.message||'SQLite 读取失败。'}};
        if(message.requestId)sendFrame({kind:'response',requestId:message.requestId,result:failure});
        else sendFrame({kind:'error',message:failure.error.message});
      }
      return;
    }
    if(message.kind==='read-round') {
      const current=currentModel('reconciliation');
      if(!current?.round?.roundId || String(message.roundId)!==String(current.round.roundId)) return sendFrame({kind:'response',requestId:message.requestId,result:{ok:false,error:{message:'只允许读取当前 readModel 对应的轮次。'}}});
      try {
        const response=await api.readRound({roundId:current.round.roundId});
        if(Number.isSafeInteger(response?.revision))state.revision=response.revision;
        sendFrame({kind:'response',requestId:message.requestId,result:response});
      } catch(error) { sendFrame({kind:'response',requestId:message.requestId,result:{ok:false,error:{message:error.message||'读取事件失败。'}}}); }
      return;
    }
    if(message.kind==='mutate') {
      const allowed=new Set(['reviewItem','adjustCount','finishRound','pauseRound','resumeRound','voidRound']);
      if(!allowed.has(message.command)) return sendFrame({kind:'response',requestId:message.requestId,result:{response:{ok:false,error:{message:'该命令不允许从差异页调用。'}},model:null}});
      try {
        const response=await api[message.command](request(message.args || {}));
        if(Number.isSafeInteger(response?.revision))state.revision=response.revision;
        let model=null;
        if(response?.ok) {
          model=await readModel('reconcile'); state.models.reconciliation=model;
          if(state.page==='reconciliation')sendFrame({kind:'model',model,revision:state.revision});
        }
        sendFrame({kind:'response',requestId:message.requestId,result:{response,model,revision:state.revision}});
      } catch(error) { sendFrame({kind:'response',requestId:message.requestId,result:{response:{ok:false,error:{message:error.message || '操作失败'}},model:null,revision:state.revision}}); }
      return;
    }
    if(message.kind==='navigate') {
      const pages=new Set(['floor','inventory','scan','ledger','reconciliation','records']);
      if(pages.has(message.page))setPage(message.page);
    }
  }
  function sendFrame(payload) { $('#reconcile-frame')?.contentWindow?.postMessage({channel:'shishu-ui-bridge',...payload}, '*'); }
  async function backupFile(file) {
    if(!file)return;
    if(!window.confirm('确认使用所选数据库备份替换当前 SQLite 数据？此操作会覆盖当前数据库。'))return;
    try {
      const response=await api.restoreBackup(request({fileName:file.name,fileData:await file.arrayBuffer(),confirmed:true}));
      if(Number.isSafeInteger(response?.revision))state.revision=response.revision;
      if(!response?.ok)throw new Error(errorText(response));
      flash('数据库备份已恢复。'); await readCurrent();
    } catch(error) { flash(error.message || '恢复备份失败。',true); }
  }
  document.addEventListener('submit', event => { handleSubmit(event).catch(error => flash(error.message,true)); });
  document.addEventListener('change', event => { handleChange(event).catch(error => flash(error.message,true)); });
  document.addEventListener('click', event => { handleClick(event).catch(error => flash(error.message,true)); });
  document.addEventListener('change', event => { if(event.target.matches('input[data-restore-file]'))backupFile(event.target.files?.[0]); });
  $('#search')?.addEventListener('submit', event => {
    event.preventDefault(); const query=String($('#search-text')?.value||'').trim();
    if(state.page==='ledger') state.ledgerQuery=query; else state.inventoryQuery=query;
    setPage(state.page==='ledger'?'ledger':'inventory');
  });
  window.addEventListener('message', handleFrameMessage);
  api.onDataChanged(change => {
    if(Number.isSafeInteger(change?.revision))state.revision=Math.max(state.revision,change.revision);
    if(state.page==='reconciliation') sendFrame({kind:'refresh'});
    else if(state.page==='records' && state.recordsRoundId) readCurrent().catch(error=>flash(error.message,true));
    else readCurrent().catch(error=>flash(`数据库已变化，重读失败：${error.message}`,true));
  });
  const initialHash=location.hash.replace(/^#/,'');
  setPage(viewFor[initialHash] ? initialHash : 'floor', {fromHash:true});
})();

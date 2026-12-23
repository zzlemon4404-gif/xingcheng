'use strict';

(() => {
  if (!window.shishu || new URLSearchParams(location.search).get('canonical') !== '1') return;

  const labels = { workbench: '卖场工作台', inventory: '实际库存', scan: '扫码录入', ledger: '账面库存', reconcile: '差异对账', records: '盘点记录' };
  const navKeys = { floor: 'workbench', inventory: 'inventory', scan: 'scan', ledger: 'ledger', reconciliation: 'reconcile', records: 'records' };
  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const id = () => globalThis.crypto?.randomUUID?.() || `req-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  let revision = 0;
  let view = 'workbench';
  let active = null;
  let allModels = {};
  let preview = null;
  let selectedArchive = '';
  let selectedArchiveRound = null;
  let selectedArchiveLogError = '';
  let busy = false;
  const main = document.querySelector('.shell main');
  if (!main) return;
  const panel = document.createElement('section');
  panel.id = 'canonical-app';
  panel.setAttribute('aria-live', 'polite');
  main.prepend(panel);
  const hidePrototype = () => {
    for (const node of main.querySelectorAll(':scope > section:not(#canonical-app)')) node.hidden = true;
    panel.hidden = false;
  };
  const banner = message => {
    const host = panel.querySelector('[data-feedback]');
    if (host) host.textContent = message;
  };
  const request = extra => ({ requestId: id(), expectedRevision: revision, ...extra });
  async function read(viewKey, roundId) {
    const response = await window.shishu.readModel({ view: viewKey, ...(roundId ? { roundId } : {}) });
    if (Number.isSafeInteger(response?.revision)) revision = response.revision;
    if (!response?.ok) return { error: response?.error?.message || '读取数据库视图失败。' };
    return response.data;
  }
  async function readAll() {
    const keys = Object.keys(labels);
    const results = await Promise.all(keys.map(async key => [key, await read(key)]));
    allModels = Object.fromEntries(results.map(([key, data]) => [key, data?.error ? null : data]));
    active = allModels[view] || allModels.workbench;
    return active;
  }
  async function run(command, payload, successText) {
    if (busy) return;
    busy = true;
    banner('正在保存到 SQLite…');
    try {
      const result = await window.shishu[command](request(payload));
      if (Number.isSafeInteger(result?.revision)) revision = result.revision;
      if (!result?.ok) throw new Error(result?.error?.message || '操作未通过校验。');
      banner(successText || '已保存。');
      await readAll();
      render();
      return result.data;
    } catch (error) {
      banner(error.message || '操作失败。');
      render();
    } finally { busy = false; }
  }
  function nav() {
    return `<nav class="canonical-nav" aria-label="SQLite 主流程">${Object.entries(labels).map(([key, label]) => `<button type="button" data-cview="${key}" ${view === key ? 'aria-current="page"' : ''}>${label}</button>`).join('')}</nav>`;
  }
  function frame(content) {
    const round = active?.round;
    const summary = active?.summary || {};
    return `<header class="canonical-head"><div><strong>SQLite 实时数据</strong><span>${esc(round?.name || '尚未导入账簿')}${round ? ` · ${esc(round.state)} · ${esc(round.roundId)}` : ''}</span></div><button type="button" data-refresh>刷新</button></header>${nav()}<div class="canonical-summary"><span>商品 ${summary.totalSkus ?? 0}</span><span>实物 ${summary.physicalSkus ?? 0}</span><span>完整 ${summary.completeSkuCount ?? 0}</span><span>待复核 ${summary.pendingSkuCount ?? 0}</span><span>未分配实盘 ${summary.unassignedPhysicalUnits ?? 0}</span></div><p class="canonical-feedback" data-feedback role="status"></p><section class="canonical-content">${content}</section>`;
  }
  function options(items, valueKey, labelKey, emptyLabel) {
    return `<option value="">${esc(emptyLabel)}</option>${(items || []).map(item => `<option value="${esc(item[valueKey])}">${esc(item[labelKey])}</option>`).join('')}`;
  }
  function productTable(products, mode = 'plain') {
    if (!products?.length) return '<p class="canonical-empty">目前没有商品行。</p>';
    const actualLabel = mode === 'archive' ? '盘点前实际' : '当前实际';
    const rows = products.map(product => {
      const locations = product.locationBreakdown?.map(location => `${location.locationName || (location.isUnassigned ? '未分配' : location.locationId)}：${location.physicalUnits} (${location.coverageState})`).join('；') || '—';
      const action = mode === 'review' && product.reviewState !== 'approved' && active?.round?.state === 'open'
        ? `<button type="button" data-review="${esc(product.productId)}">确认此项</button>` : '';
      return `<tr><td>${esc(product.productName)}<small>${esc(product.skuCode || product.barcode || product.productId)}</small></td><td>${esc(product.productKind)}</td><td>${product.ledgerQtyMilli == null ? '待核' : (product.ledgerQtyMilli / 1000)}</td><td>${product.countedPhysicalUnits ?? '未盘'}</td><td>${product.actualPhysicalUnits ?? '—'}</td><td>${esc(product.coverageState)} / ${esc(product.reviewState)}</td><td>${esc(locations)}${product.pendingReasons?.length ? `<small>${esc(product.pendingReasons.join('、'))}</small>` : ''}</td><td>${action}</td></tr>`;
    }).join('');
    return `<div class="canonical-table-wrap"><table><thead><tr><th>商品</th><th>类型</th><th>账面</th><th>本轮实盘</th><th>${actualLabel}</th><th>覆盖 / 审核</th><th>货位明细与待核原因</th><th>操作</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }
  const ARCHIVE_EVENT_GROUPS = [
    { key: 'countEvents', label: '盘点 / 扫码' },
    { key: 'unknownScanEvents', label: '陌生码' },
    { key: 'businessEvents', label: '营业 / 挂单' },
    { key: 'serviceEvents', label: '服务项' },
    { key: 'reviewEvents', label: '审核' },
    { key: 'locationTransferEvents', label: '货位转移' },
    { key: 'noteEvents', label: '备注' },
    { key: 'inventoryBalanceEvents', label: '结轮 actual 同步' }
  ];
  const ARCHIVE_EVENT_TYPE_LABELS = {
    scan: '扫码', 'unknown-scan': '陌生码扫码', append: '追加数量', 'set-total': '设定总数', 'confirm-zero': '确认零库存', 'service-count': '服务项记录',
    reverse: '冲销', restore: '恢复', 'transfer-location': '转移货位',
    sale: '销售', hold: '挂单', return: '退货', receipt: '收货',
    'transfer-in': '转入', 'transfer-out': '转出', 'internal-transfer': '内部转移', loss: '损耗', other: '其他营业变动',
    approved: '审核通过', rejected: '审核拒绝', pending: '待审核', reviewed: '已审核',
    blocked: '审核未通过', stale: '审核失效', note: '备注', 'round-finish-sync': '结轮 actual 同步',
    'location-transfer': '货位转移', 'missing-event-type': '快照未提供事件类型'
  };
  function archiveEventsForGroup(archive, group) {
    if (group.key === 'unknownScanEvents') return archive.pageSnapshots?.scan?.unknownScanEvents;
    return archive.events?.[group.key];
  }
  function archiveEventRows(round) {
    const rows = [];
    let order = 0;
    const archive = round?.archiveSnapshot;
    for (const group of ARCHIVE_EVENT_GROUPS) {
      const events = archiveEventsForGroup(archive || {}, group);
      if (!Array.isArray(events)) continue;
      for (const event of events) {
        if (!event || typeof event !== 'object') continue;
        const originalTime = group.key === 'businessEvents'
          ? (event.physicalAt ?? event.occurredAt)
          : group.key === 'reviewEvents' ? (event.occurredAt ?? event.reviewedAt)
            : (event.occurredAt ?? event.createdAt ?? event.recordedAt);
        const timeText = typeof originalTime === 'string' ? originalTime : '';
        const parsedTime = timeText ? Date.parse(timeText) : NaN;
        const rawType = group.key === 'reviewEvents'
          ? (event.decision ?? event.reviewStatus ?? 'missing-event-type')
          : group.key === 'unknownScanEvents'
            ? (event.eventType ?? 'unknown-scan')
            : group.key === 'serviceEvents' ? (event.eventType ?? 'service-count')
              : group.key === 'noteEvents' ? 'note'
                : group.key === 'inventoryBalanceEvents' ? (event.eventType ?? 'round-finish-sync')
                  : (event.movementType ?? event.eventType ?? 'missing-event-type');
        const type = ARCHIVE_EVENT_TYPE_LABELS[rawType] || rawType;
        rows.push({ group: group.label, type, event, timeText, sortTime: Number.isFinite(parsedTime) ? parsedTime : null, order: order++ });
      }
    }
    return rows.sort((a, b) => {
      if (a.sortTime === null && b.sortTime !== null) return 1;
      if (a.sortTime !== null && b.sortTime === null) return -1;
      return (a.sortTime ?? 0) - (b.sortTime ?? 0) || a.order - b.order;
    });
  }
  function archiveEventContent(event) {
    const fields = [
      ['事件 ID', event.eventId], ['请求 ID', event.requestId],
      ['商品 ID', event.productId], ['解析商品 ID', event.resolvedProductId], ['条码', event.barcodeRaw],
      ['实盘件数', event.physicalQtyUnits], ['数量（千分单位）', event.quantityMilli],
      ['变更前', event.beforePhysicalQtyUnits], ['变更后', event.afterPhysicalQtyUnits],
      ['实盘变化件数', event.physicalDeltaUnits], ['预期数量变化（千分单位）', event.expectedDeltaMilli],
      ['账面数量变化（千分单位）', event.ledgerDeltaMilli], ['计入盘点投影', event.isInCountProjection],
      ['货位 ID', event.locationId], ['来源货位 ID', event.sourceLocationId ?? event.fromLocationId], ['目标货位 ID', event.targetLocationId ?? event.toLocationId],
      ['同步前 actual 件数', event.previousQuantityUnits], ['同步后 actual 件数', event.newQuantityUnits],
      ['任务段 ID', event.scopeId], ['状态', event.status], ['审核状态', event.reviewStatus],
      ['审核决定', event.decision], ['标记', event.mark], ['标签', event.tags],
      ['原因', event.reason], ['待核原因', event.pendingReason], ['审核备注', event.reviewNote],
      ['备注', event.noteText ?? event.note], ['备注是否已隐藏', event.isDeleted], ['证据说明', event.evidenceNote],
      ['原事件 ID', event.originalEventId], ['关联事件 ID', event.relatedEventId ?? event.saleEventId],
      ['来源单据键', event.sourceDocumentKey], ['实际发生时间', event.physicalAt], ['账面时间', event.ledgerAt],
      ['陌生码核实时间', event.resolvedAt], ['审核依据指纹', event.reviewBasisFingerprint ?? event.reviewFingerprint],
      ['记录时间', event.recordedAt]
    ];
    const visible = fields.filter(([, value]) => value !== undefined && value !== null && value !== '');
    const format = value => typeof value === 'object' ? JSON.stringify(value) : String(value);
    const raw = JSON.stringify(event, null, 2);
    return `<div class="canonical-event-fields">${visible.map(([label, value]) => `<div><strong>${esc(label)}：</strong>${esc(format(value))}</div>`).join('') || '<span>快照未提供可显示字段。</span>'}<details><summary>查看冻结事件原始字段</summary><pre>${esc(raw)}</pre></details></div>`;
  }
  function archiveEventSection(round) {
    const archive = round?.archiveSnapshot;
    if (!archive) return `<section class="canonical-history-log"><h2>历史操作 / 审核流水</h2><p class="canonical-empty">${esc(selectedArchiveLogError || '未能读取该归档的冻结快照。')}</p></section>`;
    const missing = ARCHIVE_EVENT_GROUPS.filter(group => !Array.isArray(archiveEventsForGroup(archive, group))).map(group => group.key);
    const rows = archiveEventRows(round);
    const missingNote = missing.length
      ? `<p class="canonical-empty">此归档 payload 未提供以下事件数组，无法展示：${esc(missing.join('、'))}。</p>` : '';
    const table = rows.length ? `<div class="canonical-table-wrap"><table><thead><tr><th>原始发生时间</th><th>记录类别</th><th>事件类型</th><th>事件内容（冻结字段）</th></tr></thead><tbody>${rows.map(row => `<tr><td>${row.timeText ? esc(row.timeText) : '快照未提供原始时间'}</td><td>${esc(row.group)}</td><td>${esc(row.type)}</td><td>${archiveEventContent(row.event)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="canonical-empty">快照中没有可展示的事件记录。</p>';
    return `<section class="canonical-history-log"><h2>历史操作 / 审核流水（冻结快照，只读）</h2><p>按快照事件时间排序，展示盘点/扫码、陌生码、营业/挂单、服务项、审核、货位转移、备注及结轮 actual 同步。跨轮库存修正没有轮次关联，不纳入本轮归档；商品资料编辑历史目前没有独立事件来源。</p>${missingNote}${table}</section>`;
  }
  function workbench() {
    const summary = active?.summary || {};
    const round = active?.round;
    return `<h1>卖场工作台</h1><p>${round ? `当前轮次：${esc(round.name)}；整轮状态：${esc(round.state)}。` : '先导入账簿创建 SQLite 盘点轮次。'}</p><div class="canonical-cards"><article><strong>${summary.totalSkus ?? 0}</strong><span>商品</span></article><article><strong>${summary.completeSkuCount ?? 0}</strong><span>完整覆盖</span></article><article><strong>${summary.pendingSkuCount ?? 0}</strong><span>待复核</span></article><article><strong>${summary.serviceSkus ?? 0}</strong><span>服务项（不计实物）</span></article></div><div class="canonical-actions"><button data-cview="scan">开始扫码</button><button data-cview="ledger">导入账簿</button><button data-cview="inventory">查看库存</button><button data-cview="reconcile">差异复核</button><button data-cview="records">盘点记录</button>${round && ['open','paused'].includes(round.state) ? '<button class="primary" data-finish>确认结束整轮</button>' : ''}</div>${productTable(active?.products)}`;
  }
  function inventory() {
    const locations = active?.locations || [];
    return `<div class="canonical-stock-heading"><h1>实际库存</h1><details class="canonical-stock-tools"><summary>⋯ 更多 / 设置</summary><div class="canonical-stock-tools-panel"><form class="canonical-export" data-export-stock><label>导出货位<select name="locationId"><option value="__all__">全部货位</option><option value="__unassigned__">未分配货位</option>${locations.map(item => `<option value="${esc(item.locationId)}">${esc(item.name)}</option>`).join('')}</select></label><button type="submit">按货位导出 Excel (.xlsx)</button></form><button type="button" class="danger" data-reset>手动测试清理</button><small>清除盘点历史与操作事件、清空商品货位分配；保留实际库存、账簿、商品/货位身份及 2.5D 场景。</small></div></details></div><p>库存按货位显示；未分配库存独立列出。数量修正与货位转移分别记账。</p>${productTable(active?.products)}<div class="canonical-forms"><form data-adjust><h2>修正单个货位库存</h2><label>商品<select name="productId" required>${options(active?.products, 'productId', 'productName', '选择商品')}</select></label><label>货位<select name="locationId"><option value="">未分配货位</option>${(locations || []).map(item => `<option value="${esc(item.locationId)}">${esc(item.name)}</option>`).join('')}</select></label><label>增减件数<input name="deltaUnits" type="number" step="1" required></label><label>原因<input name="reason" maxlength="200" required></label><button type="submit">保存修正</button></form><form data-transfer><h2>转移货位</h2><label>商品<select name="productId" required>${options(active?.products, 'productId', 'productName', '选择商品')}</select></label><label>从<select name="fromLocationId"><option value="">未分配货位</option>${(locations || []).map(item => `<option value="${esc(item.locationId)}">${esc(item.name)}</option>`).join('')}</select></label><label>到<select name="toLocationId"><option value="">未分配货位</option>${(locations || []).map(item => `<option value="${esc(item.locationId)}">${esc(item.name)}</option>`).join('')}</select></label><label>件数<input name="physicalQtyUnits" type="number" min="1" step="1" required></label><button type="submit">确认转位</button></form></div>`;
  }
  function scan() {
    const round = active?.round;
    if (!round) return '<h1>扫码录入</h1><p>请先在账面库存页导入账簿。</p>';
    return `<h1>扫码录入</h1><p>每次扫码作为独立事件写入数据库；陌生码保留为待核，不会自动入账。</p><form data-scan><label>条码<input name="barcodeRaw" autocomplete="off" required autofocus></label><label>任务段<select name="scopeId" required>${options(active?.availableScopes, 'scopeId', 'label', '选择任务段')}</select></label><label>货位<select name="locationId"><option value="">未分配 / 未知货位</option>${(active?.locations || []).map(item => `<option value="${esc(item.locationId)}">${esc(item.name)}</option>`).join('')}</select></label><button type="submit">登记扫码</button></form>${productTable(active?.products)}`;
  }
  function ledger() {
    const status = preview ? `<div class="canonical-preview"><p>预览：${preview.totalRows} 行；可接收 ${preview.acceptedRows}；待核 ${preview.pendingRows}；重复 ${preview.duplicateRows}；无效 ${preview.invalidRows}</p><button data-commit-ledger>确认提交并创建轮次</button></div>` : '';
    return `<h1>账面库存</h1><p>先预览文件，再确认提交；数量按千分单位存储，原始价格精度保留。</p><form data-ledger><label>账簿文件<input name="file" type="file" accept=".xlsx,.csv,.tsv" required></label><label>轮次名称<input name="roundName" maxlength="120" placeholder="使用文件名"></label><button type="submit">预览账簿</button></form>${status}${productTable(active?.products)}`;
  }
  function reconcile() {
    const round = active?.round;
    return `<h1>差异对账</h1><p>全轮结束前，逐项检查覆盖、审核和待核原因；分区域/品类任务不能单独入账。</p>${round && ['open','paused'].includes(round.state) ? '<button class="primary" data-finish>确认结束整轮</button>' : ''}${productTable(active?.products, 'review')}`;
  }
  function records() {
    const archives = active?.availableArchives || [];
    const selected = selectedArchive && archives.some(item => item.roundId === selectedArchive);
    const archivedRound = selectedArchiveRound && String(selectedArchiveRound.roundId) === String(selectedArchive) ? selectedArchiveRound : null;
    return `<h1>盘点记录</h1><div class="canonical-archives">${archives.map(item => `<div><button data-archive="${esc(item.roundId)}">${esc(item.name)} · ${esc(item.frozenAt)} · 第 ${esc(item.roundId)} 轮</button>${item.roundId === selectedArchive ? '<button class="danger" data-delete-archive="'+esc(item.roundId)+'">删除此条历史</button>' : ''}</div>`).join('') || '<p>尚无已结束的轮次。</p>'}</div>${selected ? `${productTable(active?.products, 'archive')}${archiveEventSection(archivedRound)}` : '<p>选择一条归档查看只读快照；删除只将该条从历史列表隐藏，不删除快照或回滚实际库存。</p>'}`;
  }
  function render() {
    hidePrototype();
    const content = view === 'workbench' ? workbench() : view === 'inventory' ? inventory() : view === 'scan' ? scan() : view === 'ledger' ? ledger() : view === 'reconcile' ? reconcile() : records();
    panel.innerHTML = frame(content);
    for (const button of document.querySelectorAll('.nav button')) {
      const target = navKeys[button.dataset.action];
      if (target === view) button.setAttribute('aria-current', 'page'); else if (target) button.removeAttribute('aria-current');
    }
  }
  async function goto(next) {
    if (!labels[next]) return;
    view = next;
    if (next === 'records' && selectedArchive) {
      const archiveId = selectedArchive;
      const [response, roundResponse] = await Promise.all([
        window.shishu.readModel({ view: 'records', roundId: archiveId }),
        window.shishu.readRound({ roundId: archiveId })
      ]);
      if (archiveId !== selectedArchive || view !== 'records') return;
      if (Number.isSafeInteger(response?.revision)) revision = Math.max(revision, response.revision);
      if (Number.isSafeInteger(roundResponse?.revision)) revision = Math.max(revision, roundResponse.revision);
      if (response?.ok) active = { ...response.data, availableArchives: allModels.records?.availableArchives || [] };
      else { selectedArchive = ''; selectedArchiveRound = null; selectedArchiveLogError = ''; active = allModels.records; }
      if (response?.ok && roundResponse?.ok && String(roundResponse.data?.roundId) === String(archiveId)) {
        selectedArchiveRound = roundResponse.data;
        selectedArchiveLogError = '';
      } else if (response?.ok) {
        selectedArchiveRound = null;
        selectedArchiveLogError = roundResponse?.error?.message || 'readRound 未返回该归档的冻结事件 payload。';
      }
    } else active = allModels[next] || await read(next);
    render();
  }
  async function finishRound() {
    if (!active?.round) return banner('当前没有可结束的轮次。');
    if (!window.confirm('确认结束整轮？只有完整覆盖、身份已核实、审核有效且无待核事件的商品会同步实际库存；商品、货位和场景引用会保留。')) return;
    const response = await window.shishu.readRound({ roundId: active.round.roundId });
    if (!response?.ok) return banner(response?.error?.message || '读取当前轮次失败。');
    revision = response.revision;
    const round = response.data;
    const scanModel = await window.shishu.readModel({ view: 'scan', roundId: round.roundId });
    const scopes = scanModel?.data?.availableScopes || active?.availableScopes || [];
    const finished = await window.shishu.finishRound(request({ roundId: round.roundId, confirmedScopeIds: scopes.map(scope => scope.scopeId), confirmed: true }));
    if (Number.isSafeInteger(finished?.revision)) revision = finished.revision;
    if (!finished?.ok) { banner(finished?.error?.message || '结束轮次失败。'); return; }
    banner('整轮已结束；合格实物已同步，待核项和服务项均已保留。');
    await readAll(); render();
  }
  document.addEventListener('click', async event => {
    const navButton = event.target.closest('[data-cview]');
    if (navButton) { event.preventDefault(); event.stopImmediatePropagation(); await goto(navButton.dataset.cview); return; }
    const nativeNav = event.target.closest('button[data-action]');
    if (nativeNav && navKeys[nativeNav.dataset.action]) { event.preventDefault(); event.stopImmediatePropagation(); await goto(navKeys[nativeNav.dataset.action]); return; }
    if (event.target.closest('[data-refresh]')) { event.preventDefault(); await readAll(); render(); return; }
    if (event.target.closest('[data-finish]')) { event.preventDefault(); await finishRound(); return; }
    const archiveButton = event.target.closest('[data-archive]');
    if (archiveButton) { selectedArchive = archiveButton.dataset.archive; selectedArchiveRound = null; selectedArchiveLogError = ''; await goto('records'); return; }
    const deleteButton = event.target.closest('[data-delete-archive]');
    if (deleteButton) {
      if (!window.confirm('将这条归档从历史列表移除？快照、流水和实际库存不变。')) return;
      const result = await window.shishu.deleteArchive(request({ archiveId: deleteButton.dataset.deleteArchive, confirmed: true }));
      if (Number.isSafeInteger(result?.revision)) revision = result.revision;
      if (!result?.ok) { banner(result?.error?.message || '移除归档失败。'); return; }
      banner('已从历史列表移除该归档。');
      selectedArchive = '';
      selectedArchiveRound = null;
      selectedArchiveLogError = '';
      await readAll(); render();
      return;
    }
    const review = event.target.closest('[data-review]');
    if (review) {
      const product = active?.products?.find(item => item.productId === review.dataset.review);
      if (!product?.reviewFingerprint) return banner('当前读模型缺少审核指纹，请刷新后重试。');
      await run('reviewItem', { roundId: active.round.roundId, productId: product.productId, status: 'approved', reviewFingerprint: product.reviewFingerprint });
      return;
    }
    if (event.target.closest('[data-reset]')) {
      if (!window.confirm('将清除盘点历史与轮次、扫码/修正/挂单/营业事件，并清空商品货位分配；保留实际库存余额、账簿/冻结账面、商品和货位身份及 2.5D 场景。此操作不可撤销。确定继续？')) return;
      await run('resetOperationalData', { confirmed: true }, '测试清理完成；实际库存、账簿和场景结构已保留，商品货位分配已清空。');
    }
  }, true);
  document.addEventListener('submit', async event => {
    const form = event.target;
    if (form.matches('[data-scan]')) {
      event.preventDefault(); const data = new FormData(form);
      await run('scan', { roundId: active.round.roundId, scopeId: data.get('scopeId'), locationId: data.get('locationId') || null, barcodeRaw: data.get('barcodeRaw') });
    } else if (form.matches('[data-adjust]')) {
      event.preventDefault(); const data = new FormData(form); const location = data.get('locationId');
      await run('adjustInventoryBalance', { productId: data.get('productId'), locationId: location || null, deltaUnits: Number(data.get('deltaUnits')), reason: data.get('reason') });
    } else if (form.matches('[data-transfer]')) {
      event.preventDefault(); const data = new FormData(form);
      await run('transferLocation', { productId: data.get('productId'), fromLocationId: data.get('fromLocationId') || null, toLocationId: data.get('toLocationId') || null, physicalQtyUnits: Number(data.get('physicalQtyUnits')), ...(active?.round ? { roundId: active.round.roundId } : {}) });
    } else if (form.matches('[data-ledger]')) {
      event.preventDefault(); const data = new FormData(form); const file = data.get('file');
      try {
        const result = await window.shishu.previewLedger({ fileName: file.name, fileData: await file.arrayBuffer() });
        if (!result?.ok) throw new Error(result?.error?.message || '账簿预览失败。');
        revision = result.revision; preview = { ...result.data, roundName: data.get('roundName') };
        banner('账簿预览已生成，请检查行数后再确认提交。'); render();
      } catch (error) { banner(error.message); }
    } else if (form.matches('[data-export-stock]')) {
      event.preventDefault(); const value = new FormData(form).get('locationId');
      const payload = { kind: 'stock', confirmed: true };
      if (value === '__unassigned__') payload.locationId = null;
      else if (value !== '__all__') payload.locationId = value;
      const result = await run('exportReport', payload, '库存报表已导出。');
      if (result?.filePath) banner(`已导出：${result.fileName}（${result.filePath}）`);
    }
  }, true);
  panel.addEventListener('click', async event => {
    if (!event.target.closest('[data-commit-ledger]')) return;
    if (!preview) return;
    const result = await run('commitLedger', { previewToken: preview.previewToken, ...(preview.roundName ? { roundName: preview.roundName } : {}) }, '账簿已提交并开启新轮次。');
    if (result) preview = null;
  });
  window.shishu.onDataChanged(change => {
    if (Number.isSafeInteger(change?.revision)) revision = Math.max(revision, change.revision);
    readAll().then(render).catch(() => banner('数据已变化，请点刷新重读 SQLite。'));
  });
  const style = document.createElement('style');
  style.textContent = `#canonical-app{padding:18px;max-width:1500px;margin:0 auto;color:#171717} .canonical-head,.canonical-nav,.canonical-summary,.canonical-actions,.canonical-forms{display:flex;gap:10px;align-items:center;flex-wrap:wrap}.canonical-head{justify-content:space-between;padding:10px 0;border-bottom:1px solid #ddd}.canonical-head span{display:block;color:#666;font-size:.9rem;margin-top:4px}.canonical-nav{margin:14px 0}.canonical-nav button[aria-current],.canonical-actions .primary{background:#111;color:#fff}.canonical-summary{padding:10px;background:#f4f4f4;border-radius:8px}.canonical-summary span{margin-right:12px}.canonical-feedback{min-height:1.4em;color:#555}.canonical-content{background:#fff;border:1px solid #ddd;border-radius:10px;padding:18px}.canonical-content h1{margin-top:0}.canonical-cards{display:flex;gap:12px;flex-wrap:wrap}.canonical-cards article{min-width:125px;background:#f5f5f5;padding:14px;border-radius:8px}.canonical-cards strong,.canonical-cards span{display:block}.canonical-cards strong{font-size:1.4rem}.canonical-actions{margin:16px 0}.canonical-table-wrap{overflow:auto;margin:16px 0}.canonical-table-wrap table{width:100%;border-collapse:collapse}.canonical-table-wrap th,.canonical-table-wrap td{padding:9px;border-bottom:1px solid #ddd;text-align:left;vertical-align:top}.canonical-table-wrap small{display:block;color:#666;margin-top:4px}.canonical-forms{align-items:stretch}.canonical-forms form,.canonical-content form{display:flex;gap:10px;align-items:end;flex-wrap:wrap;margin:12px 0;padding:12px;background:#f7f7f7;border-radius:8px}.canonical-content label{display:grid;gap:4px;font-size:.9rem}.canonical-content input,.canonical-content select{min-height:36px;padding:5px;border:1px solid #bbb;border-radius:5px}.canonical-content button{min-height:36px;padding:6px 12px}.canonical-content .danger{color:#a00}.canonical-archives>div{display:flex;gap:8px;margin:8px 0}.canonical-empty{padding:20px;color:#666}`;
  style.textContent += `.canonical-stock-heading{display:flex;align-items:center;justify-content:space-between;gap:12px}.canonical-stock-heading h1{margin:0}.canonical-stock-tools{position:relative}.canonical-stock-tools summary{cursor:pointer;padding:7px 9px;color:#444}.canonical-stock-tools-panel{position:absolute;right:0;top:calc(100% + 8px);z-index:12;width:min(390px,85vw);display:grid;gap:8px;padding:12px;background:#fff;border:1px solid #ddd;border-radius:6px;box-shadow:0 6px 20px #0002}.canonical-stock-tools-panel form{display:flex;align-items:end;gap:8px;flex-wrap:wrap;margin:0;padding:0;background:none}.canonical-stock-tools-panel small{color:#666;line-height:1.5}`;
  style.textContent += `.canonical-history-log{margin-top:22px;padding-top:14px;border-top:1px solid #ddd}.canonical-history-log pre{max-width:70vw;max-height:320px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere}.canonical-history-log details summary{cursor:pointer}.canonical-event-fields{display:grid;gap:4px;min-width:260px}`;
  document.head.appendChild(style);
  hidePrototype();
  readAll().then(render).catch(error => { panel.innerHTML = `<p>SQLite 数据读取失败：${esc(error.message)}</p>`; });
})();

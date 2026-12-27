'use strict';
window.CANONICAL_UI_MODE = true;
(() => {
  const COLUMNS = ['序号', '条码', '款号', '品名', '品类', '账面数量', '实盘数量', '差异', '零售价', '差异金额', '进货价', '差异成本', '状态', '处理提示', '异常标注', '备注', '核对'];
  const COL_WIDTHS = [3, 8.5, 5, 9.5, 6.5, 5, 5, 4, 5, 5.5, 5, 5.5, 4.5, 9.3, 6.5, 9, 3.2];
  const NUMERIC_COLS = new Set([5, 6, 7, 8, 9, 10, 11]);
  const SUMMARY_HEADERS = ['品类', '已计款数', '可比账面数量', '实盘数量', '盘亏', '盘盈', '净差异', '差异金额', '差异成本'];
  const STATUSES = ['相符', '盘盈', '盘亏', '漏扫', '陌生', '未处理'];
  // 用户口径：盘点阶段叫「实盘未扫」，扫完第二遍才叫「漏扫」；这里仅改显示文案
  const statusLabel = value => (value === '漏扫' ? '实盘未扫' : value);
  const MARK_OPTIONS = ['特别标注', '疑似卖出', '回架核对', '少货待查', '多货待查', '待确认'];

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const code128Patterns={"0":"BaBbBb","1":"BbBaBb","2":"BbBbBa","3":"AbAbBc","4":"AbAcBb","5":"AcAbBb","6":"AbBbAc","7":"AbBcAb","8":"AcBbAb","9":"BbAbAc","10":"BbAcAb","11":"BcAbAb","12":"AaBbCb","13":"AbBaCb","14":"AbBbCa","15":"AaCbBb","16":"AbCaBb","17":"AbCbBa","18":"BbCbAa","19":"BbAaCb","20":"BbAbCa","21":"BaCbAb","22":"BbCaAb","23":"CaBaCa","24":"CaAbBb","25":"CbAaBb","26":"CbAbBa","27":"CaBbAb","28":"CbBaAb","29":"CbBbAa","30":"BaBaBc","31":"BaBcBa","32":"BcBaBa","33":"AaAcBc","34":"AcAaBc","35":"AcAcBa","36":"AaBcAc","37":"AcBaAc","38":"AcBcAa","39":"BaAcAc","40":"BcAaAc","41":"BcAcAa","42":"AaBaCc","43":"AaBcCa","44":"AcBaCa","45":"AaCaBc","46":"AaCcBa","47":"AcCaBa","48":"CaCaBa","49":"BaAcCa","50":"BcAaCa","51":"BaCaAc","52":"BaCcAa","53":"BaCaCa","54":"CaAaBc","55":"CaAcBa","56":"CcAaBa","57":"CaBaAc","58":"CaBcAa","59":"CcBaAa","60":"CaDaAa","61":"BbAdAa","62":"DcAaAa","63":"AaAbBd","64":"AaAdBb","65":"AbAaBd","66":"AbAdBa","67":"AdAaBb","68":"AdAbBa","69":"AaBbAd","70":"AaBdAb","71":"AbBaAd","72":"AbBdAa","73":"AdBaAb","74":"AdBbAa","75":"BdAbAa","76":"BbAaAd","77":"DaCaAa","78":"BdAaAb","79":"AcDaAa","80":"AaAbDb","81":"AbAaDb","82":"AbAbDa","83":"AaDbAb","84":"AbDaAb","85":"AbDbAa","86":"DaAbAb","87":"DbAaAb","88":"DbAbAa","89":"BaBaDa","90":"BaDaBa","91":"DaBaBa","92":"AaAaDc","93":"AaAcDa","94":"AcAaDa","95":"AaDaAc","96":"AaDcAa","97":"DaAaAc","98":"DaAcAa","99":"AaCaDa","100":"AaDaCa","101":"CaAaDa","102":"DaAaCa","103":"BaAdAb","104":"BaAbAd","105":"BaAbCb","106":"BcCaAaB"};
  function r05BarcodeSvg(code){
    code=String(code||'').trim().slice(0,40);
    if(!code||/[^ -~]/.test(code)) return '<span class="r05-barcode-num">—</span>';
    const ids=[104,...Array.from(code,c=>c.charCodeAt(0)-32)];
    const seq=[...ids,ids.reduce((v,n,i)=>v+n*(i||1),0)%103,106].map(k=>code128Patterns[k]).join('');
    let x=10,path='';
    for(const k of seq){const w=k.toLowerCase().charCodeAt(0)-96;if(k===k.toUpperCase())path+='M'+x+' 0h'+w+'v34h-'+w+'Z';x+=w;}
    return '<svg class="scan-barcode-svg" preserveAspectRatio="none" viewBox="0 0 '+(x+10)+' 34" role="img" aria-label="条形码 '+esc(code)+'"><rect width="100%" height="100%" fill="#ffffff"/><path d="'+path+'" fill="#111111"/></svg><span class="r05-barcode-num">'+esc(code)+'</span>';
  }
  const id = () => globalThis.crypto?.randomUUID?.() || `r05-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const embedded = window.parent !== window;
  const api = !embedded ? window.shishu : null;

  let model = null, revision = 0, viewRoundId = null;
  let tab = 'detail';
  let detailPage = 1;
  const DETAIL_PAGE_SIZE = 50;
  let showFinanceColumns = false, goodsTypeFilter = 'all';
  let query = '', level1Id = '', level2Id = '', statusFilter = 'all', reviewFilter = 'all', markFilter = 'all', onlyAbnormal = true;
  let headerCategoryMulti = [];
  let afterUnlock = null, loading = null, refreshAgain = false, feedbackTimer = null, pendingRefreshWhileEditing = false;
  const pending = new Map();

  function feedback(message, error = false) {
    const node = $('#feedback');
    if (!node) return;
    node.textContent = message || '';
    node.hidden = !message;
    node.classList.toggle('warn', Boolean(error));
    if (feedbackTimer) clearTimeout(feedbackTimer);
    if (message && !error) feedbackTimer = setTimeout(() => { node.hidden = true; }, 4500);
  }
  function fmtQtyMilli(milli) {
    if (milli == null) return '—';
    return Number((milli / 1000).toFixed(3)).toLocaleString('zh-CN', { maximumFractionDigits: 3 });
  }
  function fmtUnits(value) {
    if (value == null) return '—';
    return Number(value).toLocaleString('zh-CN', { maximumFractionDigits: 3 });
  }
  function fmtMoney(cents) {
    if (cents == null) return '待补';
    return (cents / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function priceInputText(cents) { return cents == null ? '' : (cents / 100).toFixed(2); }
  function parsePrice(text) {
    const raw = String(text ?? '').trim();
    if (raw === '') return { ok: true, cents: null };
    const num = Number(raw);
    if (!Number.isFinite(num) || num < 0) return { ok: false };
    return { ok: true, cents: Math.round(num * 100) };
  }
  function isAbnormalRow(row) {
    return !row.isServiceExcluded && (row.status !== '相符' || Boolean(row.mark));
  }
  function roundStageText(state) {
    return ({ open: '扫码中', paused: '已扫完', completed: '已结束', voided: '已作废' })[state] || state || '—';
  }
  function isEditingInline() {
    const active = document.activeElement;
    return Boolean(active && active.matches && active.matches('input[data-note-id], select[data-mark-id]')) || Boolean($('#ask')?.open);
  }

  function initDom() {
    document.body.classList.add('tidy-workflow');
    if (!document.querySelector('link[href^="reconcile-05.css"]')) {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = 'reconcile-05.css?v=1';
      document.head.append(link);
    }
    const filterBar = $('.filter-bar');
    // 密码解锁入口已按整改清单废除；编辑能力由本轮阶段只读状态控制
    const searchInput = $('#recon-search');
    if (searchInput) {
      searchInput.addEventListener('input', () => { query = searchInput.value.trim(); render(); });
    }

    const oldCat = $('.category-filters');
    if (oldCat && !$('#r05-cat-l1')) {
      const wrap = document.createElement('div');
      wrap.className = 'r05-cat-rows';
      oldCat.parentNode.insertBefore(wrap, oldCat);
      oldCat.id = 'r05-cat-l1';
      const second = document.createElement('div');
      second.className = 'category-filters';
      second.id = 'r05-cat-l2';
      wrap.append(oldCat, second);
    }

    const tabRow = $('.tab-row');
    if (tabRow && !$('#r05-view-bar')) {
      const viewBar = document.createElement('div');
      viewBar.id = 'r05-view-bar';
      viewBar.innerHTML = `<div class="workflow-heading"><div><h1>差异对账</h1><p id="r05-stage-label"></p></div>
        <div id="r05-view-tabs" aria-label="差异视图"><button type="button" data-tab="detail" class="active">商品明细</button><button type="button" data-tab="summary">商品汇总</button></div></div>`;
      filterBar.before(viewBar);
      const extraFilters = document.createElement('details');
      extraFilters.className = 'workflow-more';
      extraFilters.id = 'r05-extra-filters';
      extraFilters.innerHTML = `<summary>更多筛选</summary><div class="workflow-more-panel">
        <div id="r05-scope-switch"><button type="button" data-scope-view="abnormal" class="active">默认异常</button><button type="button" data-scope-view="all">包含未扫</button></div></div>`;
      extraFilters.querySelector('.workflow-more-panel').append(tabRow);
      extraFilters.open = true;
      extraFilters.classList.add('r05-flat');
      filterBar.append(extraFilters);
    }

    const wrap = $('.wrap');
    if (wrap) wrap.classList.add('show-finance');
    if (wrap && !$('#r05-toolbar')) {
      const toolbar = document.createElement('div');
      toolbar.id = 'r05-toolbar';
      toolbar.innerHTML = `<div class="r05-actions">
          <button type="button" id="r05-finance-toggle">隐藏金额列</button>
          <details id="r05-more-actions" class="workflow-more"><summary>核对操作</summary><div class="workflow-more-panel">
            <button type="button" id="r05-review-all">核对本轮</button>
            <button type="button" id="r05-batch-review">核对当前显示</button>
            <button type="button" id="r05-batch-revoke">撤销当前核对</button>
            <button type="button" id="r05-edit-selected">修改所选商品</button>
          </div></details>
        </div>`;
      wrap.parentNode.insertBefore(toolbar, wrap);
      const fb = document.createElement('p');
      fb.id = 'feedback';
      fb.setAttribute('role', 'status');
      fb.hidden = true;
      wrap.parentNode.insertBefore(fb, wrap);
      const summary = document.createElement('section');
      summary.id = 'r05-summary-panel';
      summary.hidden = true;
      wrap.insertAdjacentElement('afterend', summary);
    }

    const progress = $('.progress');
    if (progress) progress.innerHTML = `核对进度<div class="track"><i id="r05-progress-bar" style="width:0%"></i></div><b id="r05-progress-text">0 / 0 项</b><span class="muted" id="r05-scan-coverage"></span>`;
    const caption=$('#caption');
    if(progress&&caption){
      const line=document.createElement('div');line.id='r05-bottom-status';
      caption.before(line);line.append(caption,progress);
    }
    const endBtn = $('.end');
    if (endBtn) {
      endBtn.textContent = '结束盘点';
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.id = 'r05-stage-toggle';
      endBtn.parentNode.insertBefore(toggle, endBtn);
      const note = document.createElement('span');
      note.id = 'r05-footer-note';
      endBtn.parentNode.insertBefore(note, endBtn);
      const records = document.createElement('button');
      records.type = 'button';
      records.className = 'primary';
      records.id = 'r05-open-records';
      records.textContent = '去盘点记录导出';
      records.hidden = true;
      endBtn.after(records);
    }
    for (const selector of ['#syncStock', '#nextRound', '#archiveExit', '#blankNew', '[data-export]', '#scope', '#export-workbook', '#events']) {
      for (const el of $$(selector)) { el.hidden = true; if (selector === '#export-workbook') el.remove(); }
    }
    const scopesLabel = $('#scope');
    if (scopesLabel) scopesLabel.hidden = true;
    const eventsBtn = $('#events');
    if (eventsBtn) eventsBtn.hidden = true;
    const historyBtn = $('#history'); if (historyBtn) historyBtn.textContent = '盘点记录（06）';
    const scanBtn = $('#scan'); if (scanBtn) scanBtn.textContent = '扫码录入（03）';
    const importBtn = $('#importGo'); if (importBtn) importBtn.textContent = '账面库存 / 导入（04）';
    /* sourceLabel 已随残留清理移除 */

    // 内嵌模式下表内导航链接交给主页面切页，不在 iframe 内套娃加载 index.html。
    document.addEventListener('click', event => {
      const link = event.target.closest('header nav a[href*="#"]');
      if (!link) return;
      event.preventDefault();
      navigate(link.getAttribute('href').split('#')[1]);
    });
  }

  function parentRequest(kind, payload = {}) {
    return new Promise((resolve, reject) => {
      const requestId = id();
      const timer = setTimeout(() => {
        pending.delete(requestId);
        reject(new Error('主页面未在限定时间内返回差异页结果，请检查连接后重试。'));
      }, 20000);
      pending.set(requestId, { resolve, reject, timer });
      window.parent.postMessage({ channel: 'shishu-ui-bridge', kind, requestId, ...payload }, '*');
    });
  }
  async function fetchModel(roundId = null) {
    if (embedded) {
      const response = await parentRequest('refresh', roundId ? { roundId } : {});
      if (!response?.ok) throw new Error(response?.error?.message || '读取差异页失败。');
      return { data: response.data, revision: response.revision };
    }
    if (!api) throw new Error('当前环境没有 window.shishu IPC。');
    const response = await api.readModel({ view: 'reconcile', ...(roundId ? { roundId } : {}) });
    if (!response?.ok) throw new Error(response?.error?.message || '读取差异页失败。');
    return { data: response.data, revision: response.revision };
  }
  async function loadModel({ roundId = null, silent = false } = {}) {
    if (isEditingInline() && !roundId) { pendingRefreshWhileEditing = true; return; }
    if (loading) { refreshAgain = true; return loading; }
    loading = (async () => {
      try {
        const next = await fetchModel(roundId || (silent ? viewRoundId : null));
        model = next.data;
        if (Number.isSafeInteger(next.revision)) revision = next.revision;
        render();
      } catch (error) {
        if (!silent) feedback(`读取差异数据失败：${error.message}`, true);
      }
    })().finally(() => {
      loading = null;
      if (refreshAgain) { refreshAgain = false; void loadModel({ silent: true }); }
    });
    return loading;
  }

  async function invoke(command, args, { silentSuccess = false } = {}) {
    try {
      let response, nextModel, nextRevision = revision;
      if (embedded) {
        const result = await parentRequest('mutate', { command, args });
        response = result?.response;
        nextModel = result?.model;
      } else {
        response = await api[command]({ requestId: id(), expectedRevision: revision, ...args });
        if (Number.isSafeInteger(response?.revision)) revision = response.revision;
        if (response?.ok) {
          const refreshed = await fetchModel(viewRoundId && command !== 'finishRound' ? viewRoundId : null);
          nextModel = refreshed.data; nextRevision = refreshed.revision;
        }
      }
      if (!response?.ok) {
        if (nextModel) { model = nextModel; render(); }
        feedback(response?.error?.message || '操作失败，未确认保存。', true);
        return response || { ok: false };
      }
      if (command === 'finishRound') {
        viewRoundId = response.data?.roundId || args.roundId;
        const frozen = await fetchModel(viewRoundId);
        nextModel = frozen.data; nextRevision = frozen.revision;
      } else if (!nextModel) {
        const refreshed = await fetchModel(viewRoundId);
        nextModel = refreshed.data; nextRevision = refreshed.revision;
      }
      model = nextModel;
      if (Number.isSafeInteger(nextRevision)) revision = nextRevision;
      render();
      if (!silentSuccess) feedback('已保存并重新读取。');
      return response;
    } catch (error) {
      feedback(error.message || '操作失败。', true);
      return { ok: false, error: { message: error.message } };
    }
  }

  function rowL1Key(row) { return row.categoryLevel1Id || `name:${row.categoryLevel1 || '未分类'}`; }
  function rowL2Key(row) { return row.categoryLevel2Id || `name:${row.categoryLevel2 || ''}`; }
  function matchesCategory(row) {
    if (headerCategoryMulti.length) return headerCategoryMulti.some(id => rowL1Key(row) === id || rowL2Key(row) === id);
    return (!level1Id || rowL1Key(row) === level1Id) && (!level2Id || rowL2Key(row) === level2Id);
  }
  function visibleProducts() {
    // 05 按最近有效扫码的实际流水序号排列，账面顺序仅用于未扫商品。
    const latest = new Map();
    for(const entry of model?.scanFlow || []) if(!entry.deletedAt) latest.set(entry.productId,Math.max(latest.get(entry.productId)||0,entry.seq||0));
    const products = [...(model?.products || [])].reverse().sort((a,b)=>(latest.get(b.productId)||0)-(latest.get(a.productId)||0));
    const q = query.toLocaleLowerCase();
    return products.filter(row => {
      if (!matchesCategory(row)) return false;
      if (statusFilter !== 'all' && row.status !== statusFilter) return false;
      if (goodsTypeFilter !== 'all' && (goodsTypeFilter === 'unknown' ? ['标品', '非标品'].includes(row.goodsType) : row.goodsType !== goodsTypeFilter)) return false;
      if (reviewFilter === 'unreviewed' && (row.isReviewed || row.reviewState === 'invalidated')) return false;
      if (reviewFilter === 'hide-reviewed' && row.isReviewed) return false;
      if (reviewFilter === 'pending' && !(row.requiresReview && !row.isReviewed)) return false;
      if (reviewFilter === 'reviewed' && !row.isReviewed) return false;
      if (reviewFilter === 'invalidated' && row.reviewState !== 'invalidated') return false;
      if (markFilter === 'marked' && !row.mark) return false;
      else if (!['all', 'marked'].includes(markFilter) && row.mark !== markFilter) return false;
      if (!isAbnormalRow(row) && statusFilter !== '相符') return false; // 默认异常视图仍排除相符；用户明确选择相符时允许显示
      if (onlyAbnormal && row.status === '漏扫' && model?.round?.state === 'open') return false; // 只看异常只在扫码中排除实盘未扫，扫完后自动算回异常
      if (q && !`${row.barcode || ''} ${row.skuCode || ''} ${row.productName || ''} ${row.categoryPath || ''} ${row.mark || ''} ${row.note || ''}`.toLocaleLowerCase().includes(q)) return false;
      return true;
    });
  }

  function cellMoney(diffMilli, cents) {
    if (diffMilli == null) return '<span class="r05-muted">未核实</span>';
    return cents == null ? '<span class="r05-muted">待补</span>' : esc(fmtMoney(cents));
  }
  function markOptionsHtml(row) {
    const current = row.mark || '';
    const options = [['', '无'], ...MARK_OPTIONS.map(m => [m, m])];
    if (current && !MARK_OPTIONS.includes(current)) options.push([current, current]);
    return options.map(([value, label]) => `<option value="${esc(value)}"${value === current ? ' selected' : ''}>${esc(label)}</option>`).join('');
  }
  function reviewCellHtml(row, readOnly) {
    if (row.isServiceExcluded) return '<span class="r05-muted">不计实物</span>';
    if (row.isUnresolvedStranger) {
      if (readOnly) return '<span class="r05-muted">未关联档案</span>';
      return `<div class="r05-review-cell"><button type="button" class="r05-primary-check" data-act="register-stranger" data-id="${esc(row.productId)}">补录并关联</button></div>`;
    }
    if (readOnly) return row.isReviewed ? '<span class="r05-check is-on" aria-label="已更正">已更正</span>' : '<span class="r05-muted">—</span>';
    if (!row.requiresReview && !row.isReviewed) return '<span class="r05-muted">—</span>';
    const deleteButton = row.status==='陌生' && !row.hasLedger && row.physicalQtyUnits>0
      ? `<button type="button" class="r05-delete-stranger" data-act="delete-stranger" data-id="${esc(row.productId)}" title="删除本轮陌生商品扫码" aria-label="删除陌生商品">×</button>` : '';
    if (row.isReviewed) return `<div class="r05-review-cell"><button type="button" class="r05-check is-on" data-act="revoke-one" data-id="${esc(row.productId)}" title="点击取消已更正" aria-pressed="true">已更正</button>${deleteButton}</div>`;
    const strong = row.reviewState === 'invalidated' || row.status === '漏扫' ? ' is-strong' : '';
    const tip = row.reviewState === 'invalidated' ? '依据已变化，点击重新核对' : '点击核对';
    return `<div class="r05-review-cell"><button type="button" class="r05-check${strong}" data-act="review-one" data-id="${esc(row.productId)}" title="${tip}" aria-pressed="false">标记已更正</button>${deleteButton}</div>`;
  }

  function renderDetail(rows) {
    const readOnly = Boolean(model?.gateStatus?.isReadOnly);
    const totalRows = rows.length;
    const totalPages = Math.max(1, Math.ceil(totalRows / DETAIL_PAGE_SIZE));
    detailPage = Math.min(Math.max(1, detailPage), totalPages);
    const offset = (detailPage - 1) * DETAIL_PAGE_SIZE;
    rows = rows.slice(offset, offset + DETAIL_PAGE_SIZE);
    $('#cols').innerHTML = COL_WIDTHS.map(w => `<col style="width:${w}%">`).join('');
    const table = $('.wrap table');
    table.style.setProperty('width', '100%', 'important');
    $('#head').innerHTML = COLUMNS.map((name, index) => `<th class="${NUMERIC_COLS.has(index) ? 'r05-num' : ''}">${esc(name)}</th>`).join('');
    $('#body').innerHTML = rows.map((row, index) => {
      const bookText = row.hasLedger ? fmtQtyMilli(row.bookQtyMilli) : '0';
      const physicalText = row.physicalQtyUnits == null ? (row.status === '漏扫' ? '未核实' : '—') : fmtUnits(row.physicalQtyUnits);
      const diffText = row.differenceQtyMilli == null ? (row.status === '漏扫' ? '未核实' : '—') : fmtUnits(row.differenceQtyMilli / 1000);
      const retailText = row.retailPriceCents == null ? '<span class="r05-muted">待补</span>' : esc(fmtMoney(row.retailPriceCents));
      const costText = row.costPriceCents == null ? '<span class="r05-muted">待补</span>' : esc(fmtMoney(row.costPriceCents));
      const markCell = row.isUnresolvedStranger
        ? '<span class="r05-muted">补录后可标</span>'
        : `<select class="r05-mark-select" data-mark-id="${esc(row.productId)}" aria-label="异常标注" ${readOnly ? 'disabled' : ''}>${markOptionsHtml(row)}</select>`;
      const noteCell = row.isUnresolvedStranger
        ? '<span class="r05-muted">—</span>'
        : `<input type="text" class="r05-note-input" data-note-id="${esc(row.productId)}" value="${esc(row.note || '')}" data-original-note="${esc(row.note || '')}" maxlength="2000" placeholder="备注" aria-label="备注" ${readOnly ? 'disabled' : ''}>`;
      const nameCell = readOnly || row.isUnresolvedStranger
        ? `<span>${esc(row.productName)}</span>`
        : `<button type="button" class="r05-link" data-act="edit-row" data-id="${esc(row.productId)}" title="点击打开修改窗口">${esc(row.productName)}</button>`;
      return `<tr class="${row.isReviewed ? 'r05-row-done' : ''}" data-pid="${esc(row.productId)}">
        <td>${offset + index + 1}</td>
        <td class="r05-code">${row.barcode ? `<button type="button" class="r05-code-btn r05-barcode-btn" data-act="zoom-barcode" data-code="${esc(row.barcode)}" title="点击放大条码">${r05BarcodeSvg(row.barcode)}</button>` : '—'}</td>
        <td>${esc(row.skuCode || '—')}</td>
        <td>${nameCell}</td>
        <td class="r05-cat"><span>${esc(row.categoryLevel1 || '未分类')}</span>${row.categoryLevel2 ? `<small>${esc(row.categoryLevel2)}</small>` : ''}</td>
        <td class="r05-num" title="${row.hasLedger ? '本轮账面' : '无本轮账面（非真实 0）'}">${esc(bookText)}</td>
        <td class="r05-num">${esc(physicalText)}</td>
        <td class="r05-num">${esc(diffText)}</td>
        <td class="r05-num">${retailText}</td>
        <td class="r05-num">${cellMoney(row.differenceQtyMilli, row.retailDifferenceCents)}</td>
        <td class="r05-num">${costText}</td>
        <td class="r05-num">${cellMoney(row.differenceQtyMilli, row.costDifferenceCents)}</td>
        <td><span class="flag" data-r05-status="${esc(row.status)}">${esc(statusLabel(row.status))}</span></td>
        <td class="r05-hint" title="${esc(row.processingHint || '')}"><span>${esc(row.processingHint || '')}</span></td>
        <td>${markCell}</td>
        <td>${noteCell}</td>
        <td>${reviewCellHtml(row, readOnly)}</td>
      </tr>`;
    }).join('') || '<tr><td colspan="17" style="text-align:center;height:100px;color:#666">没有符合当前筛选条件的商品。</td></tr>';
    // 表头与每一行使用同一顺序，移除两个显示列；底层记录继续保留。
    const displayOrder = [0, 3, 2, 1, 4, 8, 10, 5, 6, 7, 9, 11, 12, 16, 15];
    const header = $('#head');
    const heads = Array.from(header.children);
    const cols = Array.from($('#cols').children);
    const widths = [46,176,78,136,96,76,76,64,64,70,82,82,80,140,155];
    header.replaceChildren(...displayOrder.map(i => heads[i]));
    $('#cols').replaceChildren(...displayOrder.map(i => cols[i]));
    Array.from($('#cols').children).forEach((col, i) => col.style.setProperty('width', widths[i] ? widths[i] + 'px' : 'auto', 'important'));
    for (const tr of $('#body').rows) {
      const cells = Array.from(tr.cells);
      if (cells.length !== COLUMNS.length) { if (cells[0]) cells[0].colSpan = displayOrder.length; continue; }
      tr.replaceChildren(...displayOrder.map(i => cells[i]));
    }
    header.children[13].textContent = '已更正';
    const financeIndices = [6, 10, 11]; // 进货价、差异金额、差异成本
    for (const i of financeIndices) {
      for (const row of [header, ...$('#body').rows]) {
        if (row.cells.length === displayOrder.length) row.cells[i].style.setProperty('display', showFinanceColumns ? '' : 'none', 'important');
      }
      $('#cols').children[i].style.setProperty('display', showFinanceColumns ? '' : 'none', 'important');
    }
    table.style.setProperty('min-width',(widths.reduce((sum,w,i)=>sum+(!showFinanceColumns&&financeIndices.includes(i)?0:w),0))+'px','important');
    const financeButton = $('#r05-finance-toggle');
    if (financeButton) financeButton.textContent = showFinanceColumns ? '隐藏金额列' : '显示金额列';
    let pagerEl = document.getElementById('r05-pager');
    if (!pagerEl) { pagerEl = document.createElement('div'); pagerEl.id = 'r05-pager'; table.parentNode.insertBefore(pagerEl, table.nextSibling); }
    pagerEl.innerHTML = `<span>共 ${totalRows} 条 · 第 ${detailPage} / ${totalPages} 页</span><button type="button" id="r05-page-prev" ${detailPage <= 1 ? 'disabled' : ''}>上一页</button><button type="button" id="r05-page-next" ${detailPage >= totalPages ? 'disabled' : ''}>下一页</button>`;
  }

  function sumMoney(values) {
    let sum = 0, pending = 0;
    for (const value of values) { if (value == null) pending += 1; else sum += value; }
    return { cents: sum, pendingCount: pending };
  }
  function aggregateGroup(groupRows) {
    const bookMilli = groupRows.reduce((s, r) => s + (r.bookQtyMilli || 0), 0);
    const physicalMilli = groupRows.reduce((s, r) => s + (r.physicalQtyMilli || 0), 0);
    const diffMilli = groupRows.reduce((s, r) => s + (r.differenceQtyMilli || 0), 0);
    const retail = sumMoney(groupRows.map(r => r.retailDifferenceCents));
    const cost = sumMoney(groupRows.map(r => r.costDifferenceCents));
    return { skuCount: groupRows.length, bookMilli, physicalMilli, diffMilli, retail, cost };
  }
  function isComparable(row) {
    return !row.isServiceExcluded && ['相符', '盘盈', '盘亏'].includes(row.status);
  }

  function summarizeGroup(rows) {
    const included = rows.filter(isComparable);
    const missing = rows.filter(row => !row.isServiceExcluded && row.status === '漏扫');
    return {
      ...aggregateGroup(included),
      gain: aggregateGroup(included.filter(row => row.differenceQtyMilli > 0)),
      loss: aggregateGroup(included.filter(row => row.differenceQtyMilli < 0)),
      missingCount: missing.length,
      missingBookMilli: missing.reduce((sum, row) => sum + (row.bookQtyMilli || 0), 0)
    };
  }

  function renderSummary(rows) {
    const panel = $('#r05-summary-panel');
    const tree = model.categoryTree || [];
    const scope = (headerCategoryMulti.length ? headerCategoryMulti : [level1Id, level2Id].filter(Boolean)).map(key =>
      tree.find(item => item.categoryId === key)?.name || key.replace(/^name:/, '')).join(' / ') || '整轮';
    const total = summarizeGroup(rows);
    const groups = new Map();
    for (const row of rows) {
      if (row.isServiceExcluded || !['相符', '盘盈', '盘亏', '漏扫'].includes(row.status)) continue;
      const key = JSON.stringify([rowL1Key(row), rowL2Key(row)]);
      if (!groups.has(key)) groups.set(key, { first: row.categoryLevel1 || '未分类', second: row.categoryLevel2, rows: [] });
      groups.get(key).rows.push(row);
    }

    const categories = [...groups.values()].sort((a, b) =>
      a.first.localeCompare(b.first, 'zh-CN') || (a.second || '').localeCompare(b.second || '', 'zh-CN'));
    const categoryTotals = categories.map(group => summarizeGroup(group.rows));
    const maxDifference = Math.max(1, ...categoryTotals.flatMap(group => [-group.loss.diffMilli, group.gain.diffMilli]));
    const signQty = qty => esc((qty > 0 ? '+' : '') + fmtQtyMilli(qty));
    const moneyCell = ({ cents, pendingCount }, skuCount) => {
      if (!skuCount) return '—';
      if (pendingCount === skuCount) return '待补';
      return esc(fmtMoney(cents)) + (pendingCount ? '*' : '');
    };
    const signClass = qty => qty < 0 ? 'r05-sum-loss' : qty > 0 ? 'r05-sum-gain' : '';
    function movementCell(group, showBar) {
      const qty = group.diffMilli;
      if (!qty) return '—';
      return `<span class="r05-sum-movement ${signClass(qty)}">
        <b>${signQty(qty)}</b><small>${group.skuCount} 款</small>
        ${showBar ? `<span class="r05-sum-track" aria-hidden="true"><i style="width:${Math.abs(qty) / maxDifference * 100}%"></i></span>` : ''}
      </span>`;
    }
    function sumRow(label, group, isTotal = false) {
      const qty = value => group.skuCount ? esc(fmtQtyMilli(value)) : '—';
      return `<tr${isTotal ? ' class="r05-total-row"' : ''}>
        <td class="r05-sum-category">${label}${group.missingCount ? `<small class="r05-sum-unscanned">实盘未扫 ${group.missingCount} 款</small>` : ''}</td>
        <td class="r05-sum-num">${group.skuCount}</td>
        <td class="r05-sum-num">${qty(group.bookMilli)}</td><td class="r05-sum-num">${qty(group.physicalMilli)}</td>
        <td>${movementCell(group.loss, !isTotal)}</td><td>${movementCell(group.gain, !isTotal)}</td>
        <td class="r05-sum-num ${signClass(group.diffMilli)}">${group.skuCount ? signQty(group.diffMilli) : '—'}</td>
        <td class="r05-sum-num">${moneyCell(group.retail, group.skuCount)}</td>
        <td class="r05-sum-num">${moneyCell(group.cost, group.skuCount)}</td>
      </tr>`;
    }

    const strangers = rows.filter(row => !row.isServiceExcluded && row.status === '陌生');
    const excluded = [
      strangers.length && `陌生商品 ${strangers.length} 款，实盘 ${fmtUnits(strangers.reduce((sum, row) => sum + (row.physicalQtyUnits || 0), 0))} 件`,
      rows.some(row => row.isServiceExcluded) && `服务 / 课程 ${rows.filter(row => row.isServiceExcluded).length} 项`,
      rows.some(row => !row.isServiceExcluded && row.status === '未处理') && `属性待确认 ${rows.filter(row => !row.isServiceExcluded && row.status === '未处理').length} 项`
    ].filter(Boolean);
    panel.innerHTML = `<div class="r05-sum-head"><h2>商品汇总</h2><span class="r05-sum-context">${esc(scope)} · 共 ${rows.length} 款 · 已计 ${total.skuCount} 款</span></div>
      ${total.missingCount ? `<div class="r05-sum-alert">
        <span><b>实盘未扫 ${total.missingCount} 款</b> · 涉及账面 ${esc(fmtQtyMilli(total.missingBookMilli))} 件，核实前不计入盘亏。</span>
        <button type="button" data-summary-missing>查看未扫明细</button>
      </div>` : ''}
      <div class="r05-sum-table-wrap"><table class="r05-sum-table">
        <thead><tr>${SUMMARY_HEADERS.map(heading => `<th scope="col">${heading}</th>`).join('')}</tr></thead>
        <tbody>${sumRow(total.missingCount ? '暂计合计' : '合计', total, true)}
        ${categories.map((group, index) => sumRow(`<span>${esc(group.first)}</span>${group.second ? `<small>${esc(group.second)}</small>` : ''}`, categoryTotals[index])).join('') ||
          '<tr><td colspan="9">当前品类没有可汇总的实物。</td></tr>'}</tbody>
      </table></div>
      <p class="r05-sum-note">可比账面数量只统计已有实盘数的商品。差异金额按零售价计算，差异成本按进货价计算。</p>
      ${total.retail.pendingCount || total.cost.pendingCount ? '<p class="r05-sum-note">* 为已计小计，缺价部分待补。</p>' : ''}
      ${excluded.length ? `<p class="r05-sum-note">另列（未纳入实物合计）：${esc(excluded.join(' · '))}。</p>` : ''}`;
  }

  function render() {
    if (!$('#head') || !model) {
      if ($('#body')) $('#body').innerHTML = `<tr><td colspan="17" style="text-align:center;height:100px">正在读取差异数据…</td></tr>`;
      return;
    }
    const round = model.round;
    const products = model.products || [];
    const rows = tab === 'summary' ? products.filter(matchesCategory) : visibleProducts();

    // 顶部权限按钮已移除（密码解锁入口按整改清单废除）；编辑能力由本轮阶段只读状态控制
    if ($('#recon-search') && $('#recon-search').value !== query && document.activeElement !== $('#recon-search')) $('#recon-search').value = query;
    const rowStats = $('.row-stats');
    if (rowStats) {
      const diffCount = rows.filter(isAbnormalRow).length;
      rowStats.innerHTML = `共 <b>${products.length}</b> 款（显示 ${rows.length}） · 异常 <b>${diffCount}</b> 款 · 未核实实盘未扫 <b>${model.gateStatus?.unverifiedMissingCount ?? 0}</b> 款 · 待核对异常 <b>${model.reviewProgress?.requiredPendingCount ?? 0}</b> 项`;
    }

    // 明细 / 汇总与完整表 / 只看异常切换
    $$('#r05-view-tabs button').forEach(btn => btn.classList.toggle('active', btn.dataset.tab === tab));
    $$('#r05-scope-switch button').forEach(btn => btn.classList.toggle('active', (btn.dataset.scopeView === 'abnormal') === onlyAbnormal));
    const isSummary = tab === 'summary';
    $('.filter-bar').hidden = isSummary;
    $('.tab-row').hidden = isSummary;
    $('#r05-scope-switch').hidden = isSummary;
    $('.wrap').hidden = isSummary;
    $('#r05-summary-panel').hidden = tab !== 'summary';
    $('#r05-batch-review').hidden = tab !== 'detail' || Boolean(model.gateStatus?.isReadOnly);
    $('#r05-batch-revoke').hidden = tab !== 'detail' || Boolean(model.gateStatus?.isReadOnly);
    $('#r05-edit-selected').hidden = isSummary || Boolean(model.gateStatus?.isReadOnly);
    $('#r05-review-all').hidden = isSummary || Boolean(model.gateStatus?.isReadOnly);
    $('#r05-toolbar').hidden = isSummary || Boolean(model.gateStatus?.isReadOnly);

    // 状态、核对、标注筛选条
    const statusCounts = Object.fromEntries(STATUSES.map(st => [st, products.filter(r => r.status === st).length]));
    const distinctMarks = [...new Set(products.map(r => r.mark).filter(Boolean))];
    const filters = $('.tab-row .filters');
    if (filters) {
      const markChoices = [['all', '全部标注'], ['marked', '仅有异常标注'], ...distinctMarks.map(m => [m, m])];
      if (!markChoices.some(([v]) => v === markFilter)) markFilter = 'all';
      filters.innerHTML = [
        `<button type="button" data-status="all" class="${statusFilter === 'all' ? 'active' : ''}">全部<em>${products.length}</em></button>`,
        ...STATUSES.map(st => `<button type="button" data-status="${st}" class="${statusFilter === st ? 'active' : ''}">${statusLabel(st)}<em>${statusCounts[st]}</em></button>`),
        `<select id="r05-type-filter" aria-label="按商品类型筛选"><option value="all">全部商品类型</option><option value="标品">标品</option><option value="非标品">非标品</option><option value="unknown">类型未填写</option></select>`,
        `<select id="r05-review-filter" aria-label="按更正状态筛选"><option value="all">全部更正状态</option><option value="hide-reviewed">不显示已更正</option><option value="unreviewed">未更正</option><option value="reviewed">已更正</option><option value="invalidated">更正已失效</option><option value="pending">待核对异常</option></select>`
      ].join('');
      const reviewSel = $('#r05-review-filter'); if (reviewSel) reviewSel.value = reviewFilter;
      const typeSel = $('#r05-type-filter'); if (typeSel) typeSel.value = goodsTypeFilter;
    }

    // 两级分类两排
    const tree = model.categoryTree || [];
    const roots = tree.filter(item => !item.parentId);
    if (level1Id && !level1Id.startsWith('name:') && !roots.some(item => item.categoryId === level1Id)) { level1Id = ''; level2Id = ''; }
    const l1Bar = $('#r05-cat-l1'), l2Bar = $('#r05-cat-l2');
    if (l1Bar && l2Bar) {
      l1Bar.innerHTML = `<span class="cat-label">一级品类</span><button type="button" data-l1="" class="${level1Id === '' ? 'active' : ''}">全部</button>` +
        roots.map(item => `<button type="button" data-l1="${esc(item.categoryId)}" class="${level1Id === item.categoryId ? 'active' : ''}">${esc(item.name)}</button>`).join('');
      l2Bar.hidden = !level1Id;
      if (!level1Id) {
        l2Bar.innerHTML = `<span class="cat-label">二级品类</span><span class="cat-label">选择上方一级品类后显示对应二级分类</span>`;
      } else {
        const children = tree.filter(item => item.parentId === level1Id);
        l2Bar.innerHTML = `<span class="cat-label">二级品类</span><button type="button" data-l2="" class="${level2Id === '' ? 'active' : ''}">全部二级</button>` +
          (children.length ? children.map(item => `<button type="button" data-l2="${esc(item.categoryId)}" class="${level2Id === item.categoryId ? 'active' : ''}">${esc(item.name)}</button>`).join('') : '<span class="cat-label">该一级品类下暂无二级分类</span>');
      }
    }

    // 阶段标签、上游状态与底部进度
    const gate = model.gateStatus || {};
    const state = round?.state;
    $('#r05-stage-label').textContent = round ? `${round.name || round.roundName || '本轮盘点'} · ${roundStageText(state)}` : '当前没有盘点轮次';
    const activeFilters = Number(statusFilter !== 'all') + Number(reviewFilter !== 'all') + Number(markFilter !== 'all') + Number(!onlyAbnormal);
    const filterLabel = $('#r05-extra-filters summary');
    if (filterLabel) filterLabel.textContent = activeFilters ? `更多筛选（${activeFilters}）` : '更多筛选';
    const progress = model.reviewProgress || { requiredReviewedCount: 0, requiredCount: 0, percent: 0 };
    $('#r05-progress-text').textContent = `${progress.requiredReviewedCount} / ${progress.requiredCount} 项`;
    $('#r05-progress-bar').style.width = `${progress.percent || 0}%`;
    const scannedCount = products.filter(r => r.hasLedger && !r.isServiceExcluded && !r.missingUnconfirmed).length;
    const ledgerSkuCount = products.filter(r => r.hasLedger && !r.isServiceExcluded).length;
    $('#r05-scan-coverage').textContent = `（独立于扫码覆盖：已扫 ${scannedCount}/${ledgerSkuCount} 款）`;

    // 底部按钮：只有已扫完显示结束盘点
    const toggle = $('#r05-stage-toggle'), endBtn = $('.end'), footerNote = $('#r05-footer-note');
    if (toggle && endBtn) {
      toggle.hidden = !(state === 'open' || state === 'paused');
      toggle.textContent = state === 'paused' ? '还没扫完' : '扫完了';
      toggle.dataset.nextState = state === 'paused' ? 'resumeRound' : 'pauseRound';

      endBtn.hidden = state !== 'paused'; // 先点「扫完了」，才显示「结束盘点」
      endBtn.textContent = '结束盘点';
      footerNote.textContent = state === 'completed' ? '本轮已归档' : '';
      footerNote.hidden = state !== 'completed';
      $('#r05-open-records').hidden = state !== 'completed';
    }
    const captionText = round
      ? `${model.round.roundName || model.round.name || ''} · ${roundStageText(state)} · 显示 ${rows.length} / ${products.length} 款`
      : '当前没有正在进行的盘点轮次。请到「账面库存（04）」导入京东账面后开启下一轮盘点。';
    $('#caption').textContent = captionText;
    $('.caption').textContent = captionText;

    if (tab === 'detail') {
      renderDetail(rows);
      const selected = headerCategoryMulti.length ? headerCategoryMulti : [level2Id || level1Id].filter(Boolean);
      window.ShishuCategoryFilter?.mount($('.wrap table'), tree, selected, ids => {
        const id = ids.length === 1 ? ids[0] : '';
        const item = tree.find(item => item.categoryId === id);
        headerCategoryMulti = ids.length > 1 ? ids : [];
        level1Id = item?.parentId || id;
        level2Id = item?.parentId ? id : '';
        detailPage = 1;
        render();
      }, l1Bar);
    }
    else renderSummary(rows);
  }

  function openModal(html) {
    const modal = $('#ask');
    modal.innerHTML = html;
    if (!modal.open) modal.showModal();
  }
  function closeModal() { const modal = $('#ask'); if (modal?.open) modal.close(); }
  function modalHead(title) {
    return `<div class="r05-modal-head"><h2>${esc(title)}</h2><button type="button" class="r05-close" data-close-modal aria-label="关闭">×</button></div>`;
  }

  function requireUnlocked(next) {
    next();
  }

  function openBarcodeZoom(barcode) {
    if (window.parent && window.parent !== window) {
      window.parent.postMessage({ channel: 'shishu-ui-bridge', kind: 'barcode-zoom', barcode }, '*');
      return;
    }
    const pop = $('#pop');
    if (!pop) return;
    pop.innerHTML = `<div class="barcode-zoom-card"><button type="button" class="r05-close" data-zoom-close aria-label="关闭">×</button><div class="barcode-zoom-body" data-zoom-body>${esc(barcode)}</div><small class="barcode-zoom-num">${esc(barcode)}</small><div class="r05-modal-actions"><button type="button" data-zoom-copy>复制条码号</button></div></div>`;
    pop.hidden = false;
    window.parent?.postMessage({ channel: 'shishu-ui-bridge', kind: 'barcode-svg', requestId: `bwz-${Date.now()}`, barcode }, '*');
  }
  function closeBarcodeZoom() { const pop = $('#pop'); if (pop) { pop.hidden = true; pop.innerHTML = ''; } }
  function handleBarcodeSvgResult(message) {
    if (message?.kind !== 'barcode-svg-result') return;
    const body = $('#pop [data-zoom-body]');
    if (body) body.innerHTML = message.svg || `<span class="barcode-zoom-text">${esc(message.barcode || '')}</span>`;
  }

  function openMissingDialog(row) {
    openModal(`${modalHead(`实盘未扫核实 · ${row.productName}`)}
      <p>账面数量：<b>${esc(fmtQtyMilli(row.bookQtyMilli))}</b> 件；本轮尚未扫到，实盘当前为「未核实」，不会提前计入确认亏损。</p>
      <p class="r05-muted">按定版规则：确认仓库确实无货，才把实盘确认为 0；若仓库有货，请去补扫或使用修改功能。</p>
      <div class="r05-modal-actions">
        <button type="button" class="primary" data-missing-zero="${esc(row.productId)}">确认无货，实盘记 0 并核对</button>
        <button type="button" data-go-scan>仓库有货，返回扫码页补扫</button>
        <button type="button" data-missing-adjust="${esc(row.productId)}">有货或数量有误，修改实盘</button>
      </div>`);
  }

  function reviewAllItems() {
    if (model?.gateStatus?.isReadOnly) return feedback('本轮已结束，只读不能核对。', true);
    const pending = (model.products || []).filter(r => r.requiresReview && !r.isReviewed && !r.isServiceExcluded);
    if (!pending.length) return feedback('没有待核对的项。');
    const missing = pending.filter(r => r.status === '漏扫');
    openModal(`${modalHead('全部核对（本轮全部）')}
      <p>共 <b>${pending.length}</b> 项待核对${missing.length ? `，其中实盘未扫 <b>${missing.length}</b> 项将按无货记 0` : ''}。</p>
      <p class="r05-muted">核对只标记“已核对”，不改账面、实盘和价格。</p>
      <div class="r05-modal-actions-row"><button type="button" class="primary" id="r05-review-all-confirm">确认全部核对（${pending.length} 项）</button><button type="button" data-close-modal>取消</button></div>`);
    $('#r05-review-all-confirm')?.addEventListener('click', async () => {
      closeModal();
      await invoke('reviewItem', { roundId: model.round.roundId, source: 'reconcile', mode: 'review', status: 'approved', items: pending.map(r => ({ productId: r.productId, reviewFingerprint: r.reconcileFingerprint || r.reviewFingerprint })), confirmMissingZero: true, reason: '05全部核对（含漏扫确认无货）' });
    });
  }

  function openBatchReviewDialog() {
    if (model?.gateStatus?.isReadOnly) return feedback('本轮已结束，只读不能核对。', true);
    const candidates = visibleProducts().filter(r => r.requiresReview && !r.isReviewed);
    if (!candidates.length) return feedback('当前显示范围内没有待核对的异常或实盘未扫（相符无需逐条核对）。');
    const missing = candidates.filter(r => r.status === '漏扫');
    const normal = candidates.filter(r => r.status !== '漏扫');
    const toItem = r => ({ productId: r.productId, reviewFingerprint: r.reconcileFingerprint || r.reviewFingerprint });
    openModal(`${modalHead('批量核对（当前显示范围）')}
      <p>本次范围共 <b>${candidates.length}</b> 项待核对异常（相符无需逐条核对）。其中：${normal.length} 项非实盘未扫异常，${missing.length} 项实盘未扫。</p>
      <p class="r05-muted">核对只标记“已核对”，不会改动账面、实盘或价格；如之后数量/价格/账面变化，受影响 SKU 会自动失效重核。${model.round?.state === 'open' ? '<br>当前仍是扫码中，现在核对属于实时预览核对，建议「扫完了」后复核。' : ''}</p>
      <div class="r05-modal-actions">
        ${normal.length ? `<button type="button" class="primary" id="r05-do-batch-normal">核对非实盘未扫项（${normal.length} 项，实盘未扫保持未核实）</button>` : ''}
        <button type="button" data-close-modal>取消</button>
      </div>
      ${missing.length ? `<div class="r05-section-title">实盘未扫处理（${missing.length} 项，涉及账面 ${esc(fmtQtyMilli(missing.reduce((s, r) => s + (r.bookQtyMilli || 0), 0)))} 件）</div>
        <p class="r05-muted">“全部核对”不得未经明确确认把所有实盘未扫变为 0。如上方非实盘未扫按钮已被点击，本弹窗关闭后实盘未扫仍保持未核实。</p>
        <label class="r05-check-line"><input type="checkbox" id="r05-batch-missing-check"> <span>我已逐项确认这批实盘未扫仓库确实无货，同意将这 ${missing.length} 项实盘全部记为 0 并核对</span></label>
        <div class="r05-modal-actions"><button type="button" id="r05-do-batch-with-missing" disabled>已确认无货：含实盘未扫记 0 一起核对（${candidates.length} 项）</button></div>` : ''}`);
    $('#r05-do-batch-normal')?.addEventListener('click', async () => {
      closeModal();
      await invoke('reviewItem', { roundId: model.round.roundId, source: 'reconcile', mode: 'review', status: 'approved', items: normal.map(toItem) });
    });
    $('#r05-batch-missing-check')?.addEventListener('change', event => {
      $('#r05-do-batch-with-missing').disabled = !event.target.checked;
    });
    $('#r05-do-batch-with-missing')?.addEventListener('click', async () => {
      closeModal();
      await invoke('reviewItem', { roundId: model.round.roundId, source: 'reconcile', mode: 'review', status: 'approved', items: candidates.map(toItem), confirmMissingZero: true, reason: '批量核对中明确确认漏扫无货' });
    });
  }

  async function batchRevoke() {
    if (model?.gateStatus?.isReadOnly) return feedback('本轮已结束，只读不能撤销核对。', true);
    const reviewed = visibleProducts().filter(r => r.isReviewed);
    if (!reviewed.length) return feedback('当前显示范围内没有已核对的项目。');
    if (!window.confirm(`确认撤销当前显示范围内 ${reviewed.length} 项已核对标记？撤销后回到未核对状态（已确认的实盘数量不变）。`)) return;
    await invoke('reviewItem', { roundId: model.round.roundId, source: 'reconcile', mode: 'revoke', items: reviewed.map(r => ({ productId: r.productId, reviewFingerprint: r.reviewFingerprint })), reason: '05批量撤销核对' });
  }

  function categorySelectHtml(selectedId) {
    const tree = model?.categoryTree || [];
    return `<option value="">未分类</option>` + tree.map(item => `<option value="${esc(item.categoryId)}"${item.categoryId === selectedId ? ' selected' : ''}>${item.parentId ? '　└ ' : ''}${esc(item.path || item.name)}</option>`).join('');
  }
  function catL1Options(selectedId) {
    const tree = model?.categoryTree || [];
    const l1s = tree.filter(item => !item.parentId);
    const l1 = l1s.find(item => item.categoryId === selectedId) || (selectedId ? null : null);
    const curL1 = l1 ? l1.categoryId : (selectedId && tree.find(t => t.categoryId === selectedId)?.parentId) || '';
    return `<option value="">未分类</option>` + l1s.map(item => `<option value="${esc(item.categoryId)}"${item.categoryId === curL1 ? ' selected' : ''}>${esc(item.name)}</option>`).join('');
  }
  function catL2Options(selectedId) {
    const tree = model?.categoryTree || [];
    const sel = selectedId ? tree.find(t => t.categoryId === selectedId) : null;
    const l1Id = sel ? (sel.parentId || sel.categoryId) : '';
    const subs = l1Id ? tree.filter(item => item.parentId === l1Id) : [];
    return `<option value="">（不选二级）</option>` + subs.map(item => `<option value="${esc(item.categoryId)}"${item.categoryId === selectedId ? ' selected' : ''}>${esc(item.name)}</option>`).join('');
  }
  function catL2OptionsFor(l1Id) {
    const tree = model?.categoryTree || [];
    const subs = l1Id ? tree.filter(item => item.parentId === l1Id) : [];
    return `<option value="">（不选二级）</option>` + subs.map(item => `<option value="${esc(item.categoryId)}">${esc(item.name)}</option>`).join('');
  }
  function openAdjustDialog(productId) {
    if (model?.gateStatus?.isReadOnly) return feedback('本轮已结束，只读不能修正。', true);
    const row = (model?.products || []).find(item => item.productId === productId);
    if (!row) return feedback('未找到该商品，请刷新后重试。', true);
    if (row.isUnresolvedStranger) return feedback('该陌生条码尚未关联商品档案，请先点击「补录并关联」。');
    requireUnlocked(() => renderAdjustForm(row));
  }
  function openRegisterStrangerDialog(row) {
    if (model?.round?.state !== 'open') {
      return feedback('当前不在「扫码中」阶段，底层陌生商品关联需在扫码中进行：请先点底部「还没扫完」，补录关联后再回 05 核对。');
    }
    openModal(`${modalHead(`陌生条码补录关联 · ${row.barcode}`)}
      <form id="r05-stranger-form" data-id="${esc(row.productId)}">
        <p class="r05-muted">本次未关联有效扫码 <b>${row.physicalQtyUnits}</b> 件（事件 ${row.unmatchedEventIds.length} 笔）。补录后仍保留「陌生」属性，不自动并入普通盘盈、不增加账面。</p>
        <div class="r05-grid">
          <label>商品名称（必填）<input name="productName" maxlength="300" required placeholder="例如：新到羽毛球拍"></label>
          <label>款号<input name="skuCode" maxlength="200" placeholder="可留空"></label>
          <label>商品类型<select name="productKind"><option value="physical">实物</option><option value="service">服务</option></select></label>
        </div>
        <div class="r05-modal-actions-row"><button type="submit" class="primary">补录关联并保留陌生属性</button><button type="button" data-close-modal>取消</button></div>
      </form>`);
  }
  async function submitStrangerForm(form) {
    const row = model?.products?.find(item => item.productId === form.dataset.id);
    if (!row || !row.isUnresolvedStranger) { closeModal(); return feedback('陌生行状态已变化，请刷新后重试。', true); }
    const data = new FormData(form);
    const productName = String(data.get('productName') || '').trim();
    const skuCode = String(data.get('skuCode') || '').trim();
    const productKind = String(data.get('productKind') || 'physical');
    if (!productName) return feedback('请填写商品名称。', true);
    closeModal();
    const ids = row.unmatchedEventIds || [];
    let linkedProductId = null;
    for (let i = 0; i < ids.length; i += 1) {
      const args = i === 0
        ? { eventId: ids[i], newProduct: { productName, productKind, ...(skuCode ? { skuCode } : {}) } }
        : { eventId: ids[i], productId: linkedProductId };
      const res = await invoke('resolveUnmatched', args, { silentSuccess: true });
      if (!res?.ok) return feedback(`陌生条码部分补录未完成（已成功 ${i}/${ids.length} 笔）：${res?.error?.message || ''}`, true);
      linkedProductId = res.data?.productId || linkedProductId;
    }
    feedback(`已补录并关联陌生商品「${productName}」（保留陌生属性）；请确认价格后点击该行「核对」。`);
  }
  function renderAdjustForm(row) {
    const canPhysical = row.hasLedger && row.productKind === 'physical' && !row.isServiceExcluded;
    openModal(`${modalHead(`修改商品信息 · ${row.productName}`)}
      <form id="r05-adjust-form" data-product-id="${esc(row.productId)}" data-has-ledger="${row.hasLedger ? '1' : '0'}" data-can-physical="${canPhysical ? '1' : '0'}">
        <p class="r05-muted">条码：${esc(row.barcode || '—')} · 当前状态：${esc(row.status)} · 保存后记录原因与前后值。</p>
        <div class="r05-grid">
          <label>品名<input name="productName" maxlength="300" value="${esc(row.productName || '')}"></label>
          <label>款号<input name="skuCode" maxlength="200" value="${esc(row.skuCode || '')}"></label>
          <label>一级品类<select name="catL1" data-cat-l1>${catL1Options(row.categoryId)}</select></label>
          <label>二级品类<select name="catL2" data-cat-l2>${catL2Options(row.categoryId)}</select></label>
          ${row.hasLedger ? `<label>属性<select name="attribute">${row.attribute ? '' : '<option value="" selected disabled>待确认（请选择）</option>'}${['实物', '服务', '课程', '其他'].map(a => `<option value="${a}"${row.attribute === a ? ' selected' : ''}>${a}</option>`).join('')}</select></label>` : `<label>商品类型<select name="productKind"><option value="physical"${row.productKind !== 'service' ? ' selected' : ''}>实物</option><option value="service"${row.productKind === 'service' ? ' selected' : ''}>服务</option></select></label>`}
          ${row.hasLedger ? `<label>账面数量（件）<input type="number" name="bookQty" min="0" step="0.001" value="${esc(row.bookQtyMilli / 1000)}"></label>` : ''}
          <label>零售价（元，留空为待补）<input name="retailPrice" inputmode="decimal" value="${esc(priceInputText(row.retailPriceCents))}" placeholder="留空待补，0 为真实 0 元"></label>
          <label>进货价（元，留空为待补）<input name="costPrice" inputmode="decimal" value="${esc(priceInputText(row.costPriceCents))}" placeholder="留空待补，0 为真实 0 元"></label>
          ${canPhysical ? `<label>实盘数量修正（件）<input type="number" name="physicalQty" min="0" step="1" value="${row.physicalQtyUnits == null ? '' : esc(row.physicalQtyUnits)}" placeholder="未核实"></label>` : ''}
        </div>
        ${!row.hasLedger ? '<p class="r05-muted">陌生商品补录后仍保留“陌生”属性，不自动转为普通盘盈，也不自动增加账面。实盘来自扫码流水。</p>' : ''}
        ${canPhysical ? '<p class="r05-muted">实盘修正记录为数量纠错（set-total / confirm-zero），不新增扫码次数，保存后立即更新 05 明细与汇总。</p>' : ''}
        <label class="r05-field">修改原因（必填）<input name="reason" maxlength="2000" required placeholder="例如：复核货架清点 / 回架补登 / 补录档案"></label>
        <div class="r05-modal-actions-row"><button type="submit" class="primary">保存修改</button><button type="button" data-close-modal>取消</button></div>
      </form>`);
    $('[data-cat-l1]')?.addEventListener('change', ev => {
      const l2 = $('[data-cat-l2]');
      if (l2) l2.innerHTML = catL2OptionsFor(ev.target.value);
    });
  }

  async function submitAdjustForm(form) {
    const pid = form.dataset.productId;
    const row = model.products.find(item => item.productId === pid);
    if (!row) return feedback('商品信息已变化，请重新打开修正弹窗。', true);
    const data = new FormData(form);
    const reason = String(data.get('reason') || '').trim();
    if (!reason) return feedback('请填写修改原因后再保存。', true);
    const retail = parsePrice(data.get('retailPrice')), cost = parsePrice(data.get('costPrice'));
    if (!retail.ok || !cost.ok) return feedback('价格必须是不小于 0 的数字，或留空表示待补（真 0 请填 0）。', true);

    const steps = [];
    const hasLedger = form.dataset.hasLedger === '1';
    const name = String(data.get('productName') || '').trim();
    if (!name) return feedback('品名不能为空。', true);
    const sku = String(data.get('skuCode') || '').trim();
    const catId = String(data.get('catL2') || data.get('catL1') || '') || null;

    if (hasLedger) {
      const patch = {};
      if (name !== (row.productName || '')) patch.productName = name;
      if (sku !== (row.skuCode || '')) patch.skuCode = sku || null;
      if (catId !== (row.categoryId || null)) patch.categoryId = catId;
      const nextAttr = String(data.get('attribute') || '');
      if (!nextAttr && data.get('attribute') !== null) return feedback('请先明确选择商品属性（实物/服务/课程/其他）。', true);
      if (nextAttr && nextAttr !== (row.attribute || null)) patch.attribute = nextAttr;
      const bookNum = Number(data.get('bookQty'));
      if (!Number.isFinite(bookNum) || bookNum < 0) return feedback('账面数量须为不小于 0 的数字。', true);
      const bookMilli = Math.round(bookNum * 1000);
      if (bookMilli !== row.bookQtyMilli) patch.bookQtyMilli = bookMilli;
      if (retail.cents !== row.retailPriceCents) patch.retailPriceCents = retail.cents;
      if (cost.cents !== row.costPriceCents) patch.costPriceCents = cost.cents;
      if (Object.keys(patch).length) steps.push({ label: '账面/商品档案', command: 'editLedger', args: { productId: pid, patch, reason } });
    } else {
      const patch = { productKind: String(data.get('productKind')) === 'service' ? 'service' : 'physical', productName: name };
      patch.skuCode = sku || null;
      patch.categoryId = catId;
      patch.retailPriceCents = retail.cents;
      patch.costPriceCents = cost.cents;
      steps.push({ label: '陌生商品补录', command: 'updateProduct', args: { productId: pid, patch } });
    }

    if (form.dataset.canPhysical === '1') {
      const rawQty = String(data.get('physicalQty') ?? '').trim();
      if (rawQty !== '') {
        const qty = Number(rawQty);
        if (!Number.isSafeInteger(qty) || qty < 0) return feedback('实盘修正数量必须是大于等于 0 的整数。', true);
        if (qty !== row.physicalQtyUnits) steps.push({
          label: '实盘数量', command: 'adjustCount',
          args: { roundId: model.round.roundId, productId: pid, action: qty === 0 ? 'confirm-zero' : 'set-total', quantity: qty, reason, source: 'reconcile' }
        });
      }
    }
    if (!steps.length) { closeModal(); return feedback('没有需要保存的变更。'); }

    closeModal();
    const done = [];
    for (const step of steps) {
      const response = await invoke(step.command, step.args, { silentSuccess: true });
      if (!response?.ok) {
        feedback(`${done.length ? `已保存：${done.join('、')}；` : ''}${step.label}未保存：${response?.error?.message || '操作失败'}（请核对后重试）。`, true);
        return;
      }
      done.push(step.label);
    }
    feedback(`已保存 ${done.join('、')}；相关商品若已核对且计算依据变化，会自动标记为待重核。`);
  }

  function openGateDialog() {
    const gate = model?.gateStatus;
    if (!gate) return;
    openModal(`${modalHead('暂时不能结束盘点')}
      <p>按定版收尾规则，结束盘点前必须进入「已扫完」、未核实实盘未扫为 0、未核对异常为 0。当前未满足：</p>
      <ul>${gate.blockingReasons.map(text => `<li style="margin:8px 0">${esc(text)}</li>`).join('')}</ul>
      <p class="r05-muted">相符商品无需逐条核对；服务/课程项不计实物。结束操作在数据库事务中原子完成，失败不会清空扫码、备注或挂单。</p>
      <div class="r05-modal-actions">
        ${gate.unverifiedMissingCount > 0 ? '<button type="button" class="primary" data-gate-filter="missing">去查看未核实实盘未扫</button>' : ''}
        ${gate.unreviewedExceptionCount > 0 ? '<button type="button" class="primary" data-gate-filter="unreviewed">去查看未核对异常</button>' : ''}
        <button type="button" data-close-modal>关闭</button>
      </div>`);
  }
  function confirmFinishDialog() {
    const round = model?.round, scopes = model?.availableScopes || [];
    if (!round) return feedback('当前没有活动盘点轮次。', true);
    if (round.state === 'open') {
      // 扫码中直接点结束盘点：先自动置为「已扫完」再继续
      void invoke('pauseRound', { roundId: round.roundId }).then(res => { if (res?.ok) confirmFinishDialog(); });
      return;
    }
    if (round.state !== 'paused') return feedback('本轮已结束。', true);
    if (!model.gateStatus?.canFinish) {
      const pending = (model.products || []).filter(r => r.requiresReview && !r.isReviewed && !r.isServiceExcluded);
      const missing = pending.filter(r => r.status === '漏扫');
      openModal(`${modalHead('结束盘点')}
      <p>还有 <b>${pending.length}</b> 项未核对${missing.length ? `（含实盘未扫 ${missing.length} 项，将按无货记 0）` : ''}。点下面按钮会把它们全部标记已核对，然后立刻结束盘点。</p>
      <div class="r05-modal-actions-row"><button type="button" class="primary" id="r05-review-all-finish">全部核对并结束（${pending.length} 项）</button><button type="button" data-close-modal>取消</button></div>`);
      $('#r05-review-all-finish')?.addEventListener('click', async () => {
        closeModal();
        const res = await invoke('reviewItem', { roundId: round.roundId, source: 'reconcile', mode: 'review', status: 'approved', items: pending.map(r => ({ productId: r.productId, reviewFingerprint: r.reconcileFingerprint || r.reviewFingerprint })), confirmMissingZero: true, reason: '结束前全部核对（含漏扫确认无货）' });
        if (!res?.ok) return;
        await invoke('finishRound', { roundId: round.roundId, confirmedScopeIds: scopes.length ? scopes.map(s => s.scopeId) : [], confirmed: true, source: 'reconcile' });
      });
      return;
    }
    openModal(`${modalHead('结束盘点确认')}
      <p>盘点名称：${esc(round.roundName || round.name || round.roundId)}</p>
      <p>当前为「已扫完」，未核实实盘未扫 0 项、未核对异常 0 项。结束后本轮原子归档并冻结为只读，03–05 不再显示为活动轮。</p>
      <p class="r05-muted">按现有底层结轮规则，只有满足覆盖、货位与核对条件的商品才同步改写 02 实际库存，其余保留原库存并记录待核原因。</p>
      <div class="r05-modal-actions-row"><button type="button" class="primary" id="r05-confirm-finish">确认结束盘点</button><button type="button" data-close-modal>取消</button></div>`);
    $('#r05-confirm-finish')?.addEventListener('click', async () => {
      closeModal();
      const scopeIds = scopes.length ? scopes.map(s => s.scopeId) : [];
      await invoke('finishRound', { roundId: round.roundId, confirmedScopeIds: scopeIds, confirmed: true, source: 'reconcile' });
    });
  }

  function navigate(page) {
    if (embedded) window.parent.postMessage({ channel: 'shishu-ui-bridge', kind: 'navigate', page }, '*');
    else location.assign(`./index.html#${page}`);
  }

  async function submitHandler(event) {
    const form = event.target;
    if (form.id === 'recon-search-form') {
      event.preventDefault();
      query = String($('#recon-search')?.value || '').trim();
      render();
      return;
    }
    if (form.id === 'r05-adjust-form') { event.preventDefault(); await submitAdjustForm(form); return; }
    if (event.target.matches?.('[data-cat-l1]')) {
      const formEl = event.target.closest('form');
      const l2 = formEl?.querySelector('[data-cat-l2]');
      if (l2) l2.innerHTML = catL2OptionsFor(event.target.value);
      return;
    }
    if (form.id === 'r05-stranger-form') { event.preventDefault(); await submitStrangerForm(form); }
  }

  function clickHandler(event) {
    const target = event.target;
    const reviewMenu = $('#r05-more-actions');
    if (reviewMenu?.open && (!reviewMenu.contains(target) || target.closest('#r05-more-actions .workflow-more-panel button'))) {
      reviewMenu.open = false;
    }
    if (target.matches('header nav a')) return; // 已由上方专门拦截
    const button = target.closest('button');
    if (!button) {
      if (target === $('#ask')) closeModal();
      return;
    }
    if (button.dataset.closeModal !== undefined || button.dataset.closeEvents !== undefined) { afterUnlock = null; closeModal(); return; }
    if (button.dataset.zoomClose !== undefined) { closeBarcodeZoom(); return; }
    if (button.dataset.zoomCopy !== undefined) {
      const code = $('#pop .barcode-zoom-num')?.textContent?.trim() || '';
      if (code) { navigator.clipboard?.writeText(code).catch(() => {}); feedback('条码号已复制。'); }
      return;
    }
    if (button.id === 'r05-open-records') { navigate('records'); return; }
    if (button.dataset.tab) { tab = button.dataset.tab; render(); return; }
    if (button.dataset.scopeView) {
      onlyAbnormal = button.dataset.scopeView === 'abnormal';
      // Explicitly returning to the default view clears the conflicting missing filter.
      if (onlyAbnormal && statusFilter === '漏扫') statusFilter = 'all';
      detailPage = 1;
      render();
      return;
    }
    if (button.dataset.status) {
      statusFilter = button.dataset.status;
      // Clicking the missing status explicitly expresses the intent to include it.
      if (statusFilter === '漏扫') onlyAbnormal = false;
      detailPage = 1;
      render();
      return;
    }
    if (button.dataset.l1 !== undefined) { headerCategoryMulti = []; level1Id = button.dataset.l1; level2Id = ''; render(); return; }
    if (button.dataset.l2 !== undefined) { headerCategoryMulti = []; level2Id = button.dataset.l2; render(); return; }
    if (button.hasAttribute('data-summary-missing')) {
      tab = 'detail';
      onlyAbnormal = false;
      statusFilter = '漏扫';
      reviewFilter = 'all';
      markFilter = 'all';
      query = '';
      detailPage = 1;
      render();
      return;
    }
    if (button.dataset.gateFilter) {
      closeModal(); tab = 'detail'; onlyAbnormal = false;
      if (button.dataset.gateFilter === 'missing') { statusFilter = '漏扫'; reviewFilter = 'all'; }
      else { statusFilter = 'all'; reviewFilter = 'pending'; }
      render();
      return;
    }
    if (button.id === 'r05-finance-toggle') { showFinanceColumns = !showFinanceColumns; render(); return; }
    if (button.id === 'r05-page-prev') { detailPage -= 1; render(); return; }
    if (button.id === 'r05-page-next') { detailPage += 1; render(); return; }
    if (button.id === 'r05-batch-review') { openBatchReviewDialog(); return; }
    if (button.id === 'r05-review-all') { reviewAllItems(); return; }
    if (button.id === 'r05-batch-revoke') { void batchRevoke(); return; }
    if (button.id === 'r05-edit-selected') {
      const candidates = visibleProducts().filter(r => !r.isServiceExcluded);
      if (!candidates.length) return feedback('当前显示范围内没有可修正的商品。');
      if (candidates.length === 1) { openAdjustDialog(candidates[0].productId); return; }
      // 多行时提示点击品名列选择目标商品，避免误改不可见行
      feedback('请点击表格中具体商品的「品名」打开该商品的修改窗口（避免批量误改）。');
      return;
    }
    if (button.dataset.goScan !== undefined || button.id === 'scan') { closeModal(); navigate('scan'); return; }
    if (button.dataset.missingAdjust) { closeModal(); openAdjustDialog(button.dataset.missingAdjust); return; }
    if (button.dataset.missingZero) {
      const row = model.products.find(r => r.productId === button.dataset.missingZero);
      if (!row) return;
      button.disabled = true;
      closeModal();
      void invoke('reviewItem', {
        roundId: model.round.roundId, source: 'reconcile', mode: 'review', status: 'approved',
        productId: row.productId, reviewFingerprint: row.reconcileFingerprint || row.reviewFingerprint, confirmMissingZero: true, reason: '05漏扫核实无货'
      });
      return;
    }
    if (button.dataset.act === 'review-one') {
      const row = model.products.find(r => r.productId === button.dataset.id);
      if (!row) return;
      if (model.gateStatus?.isReadOnly) return feedback('本轮已结束，只读不能核对。', true);
      if (row.status === '漏扫') { openMissingDialog(row); return; }
      void invoke('reviewItem', { roundId: model.round.roundId, source: 'reconcile', mode: 'review', status: 'approved', productId: row.productId, reviewFingerprint: row.reconcileFingerprint || row.reviewFingerprint });
      return;
    }
    if (button.dataset.act === 'delete-stranger') {
      const row=model.products.find(r=>r.productId===button.dataset.id);
      if (!row || row.status!=='陌生' || row.hasLedger || model.gateStatus?.isReadOnly) return;
      const roundId=model.round.roundId;
      openModal(`${modalHead('删除陌生商品确认')}
        <p>删除「${esc(row.productName || row.barcode)}」本轮全部扫码（${esc(row.physicalQtyUnits)} 件）？</p>
        <p class="r05-muted">确认后该商品从本轮差异页消失；原扫码流水保留删除及恢复记录，不删除永久商品档案。</p>
        <div class="r05-modal-actions-row"><button type="button" data-close-modal autofocus>取消</button><button type="button" class="primary" id="r05-confirm-delete-stranger">确认删除</button></div>`);
      $('#r05-confirm-delete-stranger')?.addEventListener('click',async()=>{
        closeModal();
        const current=model?.products?.find(r=>r.productId===row.productId);
        if(model?.round?.roundId!==roundId||!current||current.reconcileFingerprint!==row.reconcileFingerprint) return feedback('盘点数据已变化，请重新确认。',true);
        await invoke('deleteStrangerScans',{roundId,productId:row.productId,confirmed:true});
      },{once:true});
      return;
    }
    if (button.dataset.act === 'revoke-one') {
      const row = model.products.find(r => r.productId === button.dataset.id);
      if (!row || !row.isReviewed) return;
      if (model.gateStatus?.isReadOnly) return feedback('本轮已结束，只读不能核对。', true);
      const roundId = model.round.roundId;
      openModal(`${modalHead('撤销已更正确认')}
        <p>是否撤销「${esc(row.productName || row.barcode || '该商品')}」的已更正标记？</p>
        <p class="r05-muted">撤销后恢复为未更正；账面、实盘、扫码记录及备注均不删除。</p>
        <div class="r05-modal-actions-row"><button type="button" data-close-modal autofocus>取消</button><button type="button" class="primary" id="r05-confirm-revoke">确认撤销</button></div>`);
      $('#r05-confirm-revoke')?.addEventListener('click', async () => {
        const current = model?.products?.find(r => r.productId === row.productId);
        closeModal();
        if (model?.round?.roundId !== roundId || model?.gateStatus?.isReadOnly || !current?.isReviewed || current.reviewFingerprint !== row.reviewFingerprint) {
          return feedback('核对状态已变化，请刷新后重试。', true);
        }
        await invoke('reviewItem', { roundId, source: 'reconcile', mode: 'revoke', productId: current.productId, reviewFingerprint: current.reviewFingerprint, reason: '05撤销核对' });
      }, { once: true });
      return;
    }
    if (button.dataset.act === 'edit-row') { openAdjustDialog(button.dataset.id); return; }
    if (button.dataset.act === 'zoom-barcode') { openBarcodeZoom(button.dataset.code); return; }
    if (button.dataset.act === 'register-stranger') {
      const row = model.products.find(r => r.productId === button.dataset.id);
      if (row) openRegisterStrangerDialog(row);
      return;
    }
    if (button.classList.contains('end')) { confirmFinishDialog(); return; }
    if (button.id === 'r05-stage-toggle') {
      const command = button.dataset.nextState;
      if (command === 'resumeRound' || command === 'pauseRound') {
        void invoke(command, { roundId: model.round.roundId }).then(res => {
          if (command === 'resumeRound' && res?.ok) navigate('scan');
        });
      }
      return;
    }
    if (button.id === 'history') { navigate('records'); return; }
    if (button.id === 'importGo') { navigate('ledger'); return; }
    if (button.id === 'void') {
      if (!model?.round || !['open', 'paused'].includes(model.round.state)) return;
      const reason = window.prompt('填写作废当前盘点轮次的原因（不可恢复）：');
      if (!reason?.trim()) return;
      if (!window.confirm(`确认作废「${model.round.roundName || model.round.roundId}」？原因：${reason.trim()}`)) return;
      void invoke('voidRound', { roundId: model.round.roundId, reason: reason.trim() });
    }
  }

  function changeHandler(event) {
    const target = event.target;
    if (target.id === 'r05-type-filter') { goodsTypeFilter = target.value; detailPage = 1; render(); return; }
    if (target.id === 'r05-review-filter') { reviewFilter = target.value; render(); return; }
    if (target.id === 'r05-mark-filter') { markFilter = target.value; render(); return; }
    if (target.id === 'r05-missing-zero-check') {
      const btn = $('[data-missing-zero]');
      if (btn) btn.disabled = !target.checked;
      return;
    }
    if (target.dataset.markId) {
      const value = target.value || null;
      void invoke('reviewItem', { roundId: model.round.roundId, source: 'reconcile', mode: 'annotate', productId: target.dataset.markId, mark: value }, { silentSuccess: true });
    }
  }
  function focusOutHandler(event) {
    const input = event.target;
    if (input?.dataset?.noteId) {
      if (input.dataset.cancelled === '1') { input.dataset.cancelled = '0'; input.value = input.dataset.originalNote || ''; return; }
      const nextNote = input.value;
      if (nextNote !== (input.dataset.originalNote || '')) {
        input.dataset.originalNote = nextNote;
        void invoke('reviewItem', { roundId: model.round.roundId, source: 'reconcile', mode: 'annotate', productId: input.dataset.noteId, note: nextNote }, { silentSuccess: true });
      }
    }
    if (pendingRefreshWhileEditing) {
      setTimeout(() => { if (!isEditingInline()) { pendingRefreshWhileEditing = false; void loadModel({ silent: true }); } }, 80);
    }
  }
  function keyDownHandler(event) {
    const reviewMenu = $('#r05-more-actions');
    if (event.key === 'Escape' && reviewMenu?.open) {
      event.preventDefault();
      reviewMenu.open = false;
      reviewMenu.querySelector('summary')?.focus();
      return;
    }
    const input = event.target;
    if (input?.dataset?.noteId) {
      if (event.key === 'Enter') { event.preventDefault(); input.blur(); }
      if (event.key === 'Escape') { event.preventDefault(); input.dataset.cancelled = '1'; input.value = input.dataset.originalNote || ''; input.blur(); }
    }
  }
  function receive(event) {
    if (embedded && event.source !== window.parent) return;
    if (event.data?.channel !== 'shishu-ui-bridge') return;
    const message = event.data;
    if (message.kind === 'model') {
      model = message.model || null;
      if (Number.isSafeInteger(message.revision)) revision = message.revision;
      render();
      return;
    }
    if (message.kind === 'refresh-request') { void loadModel({ silent: true }); return; }
    if (message.kind === 'barcode-svg-result') { handleBarcodeSvgResult(message); return; }
    if (message.kind === 'error') { feedback(message.message || '差异页读取失败。', true); return; }
    if (message.kind === 'response' && message.requestId && pending.has(message.requestId)) {
      const item = pending.get(message.requestId);
      pending.delete(message.requestId);
      clearTimeout(item.timer);
      item.resolve(message.result ?? message);
    }
  }

  document.addEventListener('submit', event => { void submitHandler(event); });
  document.addEventListener('click', event => { clickHandler(event); });
  document.addEventListener('change', event => { changeHandler(event); });
  document.addEventListener('focusout', event => { focusOutHandler(event); });
  document.addEventListener('keydown', event => { keyDownHandler(event); });
  window.addEventListener('message', receive);
  document.addEventListener('dblclick', event => {
    if (model?.gateStatus?.isReadOnly) return;
    const tr = event.target.closest('tr[data-pid]');
    if (tr && !event.target.closest('input,select,button')) {
      const row = model?.products?.find(r => r.productId === tr.dataset.pid);
      if (row && !row.isUnresolvedStranger) openAdjustDialog(tr.dataset.pid);
    }
  });

  initDom();
  render();
  if (embedded) {
    window.parent.postMessage({ channel: 'shishu-ui-bridge', kind: 'ready' }, '*');
    // ready 后主动拉取一次最新模型，确保拿到实时 permission 与最新轮次。
    setTimeout(() => { if (!model || model.round === null) void loadModel({ silent: true }); }, 300);
  } else {
    void loadModel();
  }
})();

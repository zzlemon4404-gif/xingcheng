'use strict';

(() => {
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const requestId = () => globalThis.crypto?.randomUUID?.() || `shishu-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const byId = id => document.getElementById(id);
  const money = cents => cents == null ? '待定' : (Number(cents) / 100).toLocaleString('zh-CN', { style:'currency', currency:'CNY' });
  const milli = value => value == null ? '待核' : (Number(value) / 1000).toLocaleString('zh-CN', { maximumFractionDigits:3 });
  const int = value => value == null ? '未盘' : Number(value).toLocaleString('zh-CN');
  const time = value => value ? String(value).replace('T',' ').replace(/\.\d+Z?$/,'') : '时间未提供';
  const shortTime = value => { if (!value) return '—'; const m = String(value).match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}:\d{2})/); return m ? `${m[2]}-${m[3]} ${m[4]}` : String(value).slice(5, 16).replace('T', ' '); };
  function pendingFeatures(items, id = '') {
    return `<aside${id ? ` id="${esc(id)}"` : ''} class="callout" role="note"><strong>适配状态：这不是原六页操作流程的完整恢复；以下功能尚未接入 canonical IPC。</strong><ul>${items.map(item => `<li>${esc(item)}</li>`).join('')}</ul></aside>`;
  }
  const statusLabel = product => ({unseen:'未盘',partial:'部分已盘',complete:'完整已盘',needs_review:'待复核'})[product?.coverageState] || product?.coverageState || '—';
  const reviewLabel = value => ({none:'未审核',pending:'待审核',approved:'已审核',rejected:'已驳回',invalidated:'审核已失效'})[value] || value || '—';
  const SCENE_ZONES = [
    {id:'racket',label:'球拍墙'}, {id:'shoes',label:'鞋墙'}, {id:'bags',label:'球包架'},
    {id:'apparel',label:'服装墙'}, {id:'checkout',label:'收银台'}
  ];
  const viewForPage = {floor:'workbench',inventory:'inventory',scan:'scan',ledger:'ledger',reconciliation:'reconcile',records:'records'};
  const ALL_PAGES = ['floor','inventory','scan','ledger','reconciliation','records','assistant','settings'];
  let revision = 0;
  let currentPage = 'floor';
  let models = {};
  const headerCategoryMulti = { inventory: [], scan: [], ledger: [] };
  function matchHeaderCategory(row, keys, tree, chainOf, allowPath = false) {
    const chain = chainOf(row.categoryId);
    return keys.some(id => {
      const cat = tree.find(item => item.categoryId === id);
      if (!cat) return false;
      if (cat.sourceName === 'manual') return categoryNameMatch(row, cat.name);
      return chain.includes(id) || (allowPath && !chain.length && String(row.categoryPath || '').split('/').includes(cat.name));
    });
  }
  function mountHeaderCategory(page, table, tree, single, render) {
    const parent = table?.closest(page === 'scan' ? '#scanner' : '#'+page);
    const picked = headerCategoryMulti[page].length ? headerCategoryMulti[page] : [single].filter(Boolean);
    window.ShishuCategoryFilter?.mount(table, tree, picked, ids => {
      const id = ids.length === 1 ? ids[0] : '';
      const item = tree.find(item => item.categoryId === id);
      const root = item?.parentId || id;
      const sub = item?.parentId ? id : '';
      headerCategoryMulti[page] = ids.length > 1 ? ids : [];
      if (page === 'inventory') { inventoryCatL1 = root; inventoryCategoryFilter = id; inventoryPage = 1; }
      else if (page === 'scan') { scanCatL1 = root; scanCatL2 = sub; }
      else { ledgerCatL1 = root; ledgerCatL2 = sub; ledgerPage = 1; }
      render();
    }, parent?.querySelector('.cat-row'));
  }
  let filterQuery = '';
  let ledgerQuery = '';
  let ledgerStockFilter = '';
  let ledgerView = 'book';
  let ledgerCompareBatchId = '';
  let scanQuery = '';
  let scanStatus = '';
  let scanCatL1 = '';
  let scanCatL2 = '';
  let scanEditEntryId = '';
  let ledgerCatL1 = '';
  let ledgerCatL2 = '';
  let ledgerPage = 1;
  let ledgerPageSize = 50;
  let ledgerEditProductId = '';
  let preview = null;
  let ledgerPreviewSerial = 0;
  let unresolvedLedgerCommit = null;
  let lastLedgerFile = null;
  let lastLedgerRoundName = '';
  let scene = null;
  let selectedZone = '';
  let selectedArchiveId = '';
  let selectedArchiveModel = null;
  let selectedArchiveRound = null;
  let selectedArchiveReconcile = null;
  let recordsQuery = '';
  let recordsLedgerQuery = '', recordsLedgerL1 = '', recordsLedgerL2 = '', recordsLedgerMulti = [];
  let recordsScanQuery = '';
  let recordsScanCat = '';
  let recordsStatusFilter = '';
  let recordsDateFrom = '';
  let recordsDateTo = '';
  let recordsDetailTab = 'summary';
  let recordsReopenTarget = '';
  let reconciliationStarted = false;
  let reconciliationFrameReady = false;
  let reconcileSuppressRefreshUntil = 0;
  let feedbackTimer = 0;
  let busy = false;
  let drainingScans = false;
  let scanQueueBlocked = false;
  const scanQueue = [];
  const scanFailures = [];
  let inventoryCategoryFilter = '';
  let inventoryCatL1 = '';
  const catUi = { open: false, activeL1Id: '', editId: '', deleteId: '', mergeSourceId: '', dragId: null, dragParent: '' }; /* CATEGORY_COMPONENT_V1 */
  let inventoryLocationFilter = '__all__';
  let inventorySortMode = 'default';
  let inventoryPage = 1;
  let inventoryPageSize = 50;
  let inventoryShowMoney = false;
  let inventoryViewMode = 'stock';
  let inventoryBatchId = '';
  let inventoryBatchModel = null;
  let inventoryBatchError = '';
  let inventoryBatchSeq = 0;
  let inventoryMovementType = '';
  let inventoryMovementRound = '';
  let inventoryMovementFrom = '';
  let inventoryMovementTo = '';
  let inventoryMovementQuery = '';
  let inventoryMovementPage = 1;
  let inventoryMovementPageSize = 50;
  let scanScopeSelection = '';
  let scanLocationSelection = '__unassigned__';
  let unresolvedCountRequest = null;
  let unresolvedHoldRequest = null;

const code128Patterns={"0":"BaBbBb","1":"BbBaBb","2":"BbBbBa","3":"AbAbBc","4":"AbAcBb","5":"AcAbBb","6":"AbBbAc","7":"AbBcAb","8":"AcBbAb","9":"BbAbAc","10":"BbAcAb","11":"BcAbAb","12":"AaBbCb","13":"AbBaCb","14":"AbBbCa","15":"AaCbBb","16":"AbCaBb","17":"AbCbBa","18":"BbCbAa","19":"BbAaCb","20":"BbAbCa","21":"BaCbAb","22":"BbCaAb","23":"CaBaCa","24":"CaAbBb","25":"CbAaBb","26":"CbAbBa","27":"CaBbAb","28":"CbBaAb","29":"CbBbAa","30":"BaBaBc","31":"BaBcBa","32":"BcBaBa","33":"AaAcBc","34":"AcAaBc","35":"AcAcBa","36":"AaBcAc","37":"AcBaAc","38":"AcBcAa","39":"BaAcAc","40":"BcAaAc","41":"BcAcAa","42":"AaBaCc","43":"AaBcCa","44":"AcBaCa","45":"AaCaBc","46":"AaCcBa","47":"AcCaBa","48":"CaCaBa","49":"BaAcCa","50":"BcAaCa","51":"BaCaAc","52":"BaCcAa","53":"BaCaCa","54":"CaAaBc","55":"CaAcBa","56":"CcAaBa","57":"CaBaAc","58":"CaBcAa","59":"CcBaAa","60":"CaDaAa","61":"BbAdAa","62":"DcAaAa","63":"AaAbBd","64":"AaAdBb","65":"AbAaBd","66":"AbAdBa","67":"AdAaBb","68":"AdAbBa","69":"AaBbAd","70":"AaBdAb","71":"AbBaAd","72":"AbBdAa","73":"AdBaAb","74":"AdBbAa","75":"BdAbAa","76":"BbAaAd","77":"DaCaAa","78":"BdAaAb","79":"AcDaAa","80":"AaAbDb","81":"AbAaDb","82":"AbAbDa","83":"AaDbAb","84":"AbDaAb","85":"AbDbAa","86":"DaAbAb","87":"DbAaAb","88":"DbAbAa","89":"BaBaDa","90":"BaDaBa","91":"DaBaBa","92":"AaAaDc","93":"AaAcDa","94":"AcAaDa","95":"AaDaAc","96":"AaDcAa","97":"DaAaAc","98":"DaAcAa","99":"AaCaDa","100":"AaDaCa","101":"CaAaDa","102":"DaAaCa","103":"BaAdAb","104":"BaAbAd","105":"BaAbCb","106":"BcCaAaB"};
function barcodeFigure(code){
  code=String(code||'').trim().slice(0,40);
  if(!code||/[^\x20-\x7e]/.test(code))return '<span class="scan-barcode-empty">—</span>';
  const ids=[104,...Array.from(code,c=>c.charCodeAt(0)-32)];
  const seq=[...ids,ids.reduce((v,n,i)=>v+n*(i||1),0)%103,106].map(k=>code128Patterns[k]).join('');
  let x=10,path='';
  for(const k of seq){const w=k.toLowerCase().charCodeAt(0)-96;if(k===k.toUpperCase())path+='M'+x+' 0h'+w+'v34h-'+w+'Z';x+=w;}
  return '<svg class="scan-barcode-svg" preserveAspectRatio="none" viewBox="0 0 '+(x+10)+' 34" role="img" aria-label="条形码 '+esc(code)+'"><rect width="100%" height="100%" fill="#ffffff"/><path d="'+path+'" fill="#111111"/></svg>'
    +'<button type="button" class="scan-code-copy" style="all:unset!important;display:block!important;width:100%!important;text-align:center!important;font:10px/1.2 Consolas,monospace!important;color:#444!important;cursor:pointer!important;border:0!important;background:transparent!important;padding:0!important;margin:2px 0 0!important;height:auto!important" data-copy-code="'+esc(code)+'" title="点击复制条码数字"><span class="barcode-num">'+esc(code)+'</span><span class="barcode-copy-icon" aria-hidden="true">⧉</span></button>';
}

  /* ==== 扫码声音反馈：正常=清脆双音，陌生商品=刺耳方波 ==== */
  const scanSound = {
    muted: localStorage.getItem('scanSoundMuted') === '1',
    volume: Number(localStorage.getItem('scanSoundVolume') ?? 60),
    ctx: null,
    speak(text) {
      if (this.muted) return;
      try {
        if (!('speechSynthesis' in window)) return;
        const u = new SpeechSynthesisUtterance(text);
        u.lang = 'zh-CN';
        u.rate = 1.05;
        u.volume = Math.max(0.1, Math.min(1, this.volume / 100));
        const voices = window.speechSynthesis.getVoices() || [];
        const zh = voices.find(v => /zh|Chinese|Huihui|Xiaoxiao|Yaoyao|Kangkang/i.test((v.lang || '') + (v.name || '')));
        if (zh) u.voice = zh;
        window.speechSynthesis.cancel();
        window.speechSynthesis.speak(u);
      } catch (err) { /* 忽略语音失败 */ }
    },
    beep(kind) {
      if (this.muted) return;
      try {
        this.ctx = this.ctx || new (window.AudioContext || window.webkitAudioContext)();
        const ctx = this.ctx;
        if (ctx.state === 'suspended') void ctx.resume();
        const t = ctx.currentTime;
        const gain = ctx.createGain();
        gain.connect(ctx.destination);
        const base = Math.max(0, Math.min(100, this.volume)) / 100;
        if (kind === 'stranger') {
          const o = ctx.createOscillator();
          o.type = 'square';
          o.frequency.setValueAtTime(2000, t);
          o.frequency.setValueAtTime(1200, t + 0.05);
          o.frequency.setValueAtTime(2000, t + 0.1);
          o.frequency.setValueAtTime(1200, t + 0.15);
          gain.gain.setValueAtTime(Math.max(0.12, base * 1.0), t);
          gain.gain.exponentialRampToValueAtTime(0.001, t + 0.32);
          o.connect(gain); o.start(t); o.stop(t + 0.34);
        } else {
          const o = ctx.createOscillator();
          o.type = 'sine';
          o.frequency.setValueAtTime(920, t);
          o.frequency.setValueAtTime(1240, t + 0.07);
          gain.gain.setValueAtTime(Math.max(0.08, base * 0.7), t);
          gain.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
          o.connect(gain); o.start(t); o.stop(t + 0.2);
        }
      } catch (err) { /* 忽略音频失败 */ }
    }
  };
  async function openMobileSyncDialog() {
    if(typeof window.shishu.mobileSync!=='function') { feedback('手机同步需要重新启动新版软件。',true);return; }
    let dialog=byId('mobile-sync-dialog');
    if(dialog){if(!dialog.open)dialog.showModal();return;}
    dialog=document.createElement('dialog');dialog.id='mobile-sync-dialog';document.body.append(dialog);
    let pairTimer,pollBusy=false,actionBusy=false,announced=false;dialog.addEventListener('close',()=>{clearInterval(pairTimer);dialog.remove();},{once:true});
    let state=await window.shishu.mobileSync({action:'status'});
    function paint(message=''){
      const choices=(state.interfaces||[]).map(x=>`<option value="${esc(x.address)}">${esc(x.name)} · ${esc(x.address)}</option>`).join('');
      dialog.innerHTML=`<div class="dialog-head"><h2>手机同步 · 扫码页</h2><button type="button" data-mobile="close">×</button></div><p>手机和电脑连接同一个可信 Wi-Fi / 局域网，电脑保持软件开启。可浏览扫码记录、修改数量、查看详情及删除单笔，不上传云端。</p>${state.active?`${state.qr?`<img class="mobile-sync-qr" src="${esc(state.qr)}" alt="手机同步二维码" width="240" height="240">`:''}<div id="mobile-pair-status" role="status" style="margin:8px 0;padding:10px 12px;border-radius:6px;background:#f4f4f4;text-align:center;font-weight:600"></div><label>手机访问链接<input class="mobile-link" readonly value="${esc(state.url||'')}"></label><p class="muted">配对链接含临时访问凭证，请勿公开转发。停止同步后失效。</p><div class="actions"><button type="button" data-mobile="copy">复制链接</button><button type="button" data-mobile="stop">停止同步</button></div>`:`<label>选择连接手机的网络<select id="mobile-sync-address">${choices||'<option value="">未找到私有网络地址</option>'}</select></label><div class="actions"><button type="button" class="primary" data-mobile="start" ${choices?'':'disabled'}>开启同步</button></div>`}<p role="status" class="muted">${esc(message||state.error||'')}</p>`;
      updatePairStatus();
    }
    function updatePairStatus(){
      const el=dialog.querySelector('#mobile-pair-status');
      if(!el)return;
      el.textContent=state.connected?'✓ 手机连接成功 · 数据已同步':state.lastSeen?'手机暂时离线 · 等待重连':'等待手机扫描二维码并打开链接…';
      el.style.background=state.connected?'#dcfce7':'#f4f4f4';el.style.color=state.connected?'#166534':'#555';

      if(state.connected&&!announced){announced=true;scanSound.beep('ok');}
    }
    dialog.addEventListener('click',async event=>{
      const button=event.target.closest('[data-mobile]');if(!button)return;
      event.preventDefault();event.stopPropagation();
      const action=button.dataset.mobile;if(action==='close'){dialog.close();return;}
      button.disabled=true;actionBusy=true;
      try{
        const result=await window.shishu.mobileSync({action,...(action==='start'?{address:byId('mobile-sync-address')?.value}:{})});
        if(result?.ok){state=result;if(action==='stop'||action==='start')announced=false;paint(action==='copy'?'链接已复制，发到自己的手机即可打开。':action==='start'?'已开启，手机打开链接即可。':'同步已停止。');}
        else{paint(result?.error||'操作失败');}
      }catch(error){paint(error.message||'操作失败');}finally{actionBusy=false;}
    });
    paint();dialog.showModal();
    pairTimer=setInterval(async()=>{
      if(!dialog.open||!state.active||pollBusy||actionBusy)return;
      pollBusy=true;
      try{
        const next=await window.shishu.mobileSync({action:'status'});
        if(next?.ok&&dialog.open&&!actionBusy){const wasActive=state.active;state=next;if(wasActive!==state.active)paint();else updatePairStatus();}
      }catch{}finally{pollBusy=false;}
    },800);
  }
  function scanSoundControls() {
    const icon = scanSound.muted ? '🔇' : '🔊';
    return `<span class="scan-sound"><button type="button" data-action="scan-sound-toggle" title="扫码声音开关">${icon}</button><input id="scan-sound-volume" type="range" min="0" max="100" step="5" value="${scanSound.volume}" aria-label="扫码声音音量"><span class="scan-sound-val">${scanSound.volume}%</span></span>`;
  }
  function feedback(message, error = false) {
    const node = byId('feedback');
    if (!node) return;
    node.textContent = message || '';
    node.classList.toggle('error', Boolean(error));
    node.hidden = !message;
    clearTimeout(feedbackTimer);
    if (message) feedbackTimer = setTimeout(() => { node.hidden = true; }, error ? 8000 : 5000);
  }
  let savedToastTimer;
  function savedScanToast(message) {
    let el=byId('scan-saved-toast');
    if(!el){
      el=document.createElement('div');el.id='scan-saved-toast';el.setAttribute('role','status');
      el.style.cssText='position:fixed;bottom:68px;left:50%;transform:translateX(-50%);max-width:80vw;background:#166534;color:white;padding:8px 16px;border-radius:7px;font-size:14px;z-index:10000;pointer-events:none;box-shadow:0 2px 8px #0002';
      document.body.appendChild(el);
    }
    el.textContent='✓ '+message;el.hidden=false;clearTimeout(savedToastTimer);
    savedToastTimer=setTimeout(()=>{el.hidden=true;},2600);
  }
  function request(extra = {}) { return { requestId: requestId(), expectedRevision: revision, ...extra }; }
  function countCommandLabel(command) { return command === 'scan' ? '扫码' : '手动计数'; }
  function createCountRequest(command, fields, successText) {
    if (unresolvedCountRequest) return null;
    const pending = { command, payload: request(fields), successText, status: 'submitting', retrying: false };
    unresolvedCountRequest = pending;
    showPendingCountStatus(pending, `${countCommandLabel(command)}正在等待命令回执；新的扫码或手动计数暂不可提交。`, false);
    return pending;
  }
  function settleCountRequest(pending) {
    if (unresolvedCountRequest === pending) unresolvedCountRequest = null;
  }
  function showPendingCountStatus(pending, message, error = true) {
    const node = byId('feedback');
    if (!node) return;
    node.textContent = message;
    node.classList.toggle('error', Boolean(error));
    node.hidden = false;
    clearTimeout(feedbackTimer);
    if (pending.status === 'submitting') return;
    const retryButton = document.createElement('button');
    retryButton.type = 'button';
    retryButton.className = 'primary';
    retryButton.textContent = '重放原操作';
    retryButton.addEventListener('click', () => { void retryPendingCountRequest(pending); });
    node.append(document.createTextNode(' '), retryButton);
  }
  function blockNewCountOperation() {
    const pending = unresolvedCountRequest;
    if (!pending) return false;
    const label = countCommandLabel(pending.command);
    const message = pending.status === 'submitting'
      ? `上一笔${label}正在等待回执；新的扫码或手动计数暂不可提交。`
      : `上一笔${label}结果待确认；新操作已暂停，请先重放原操作。`;
    showPendingCountStatus(pending, message, pending.status !== 'submitting');
    return true;
  }
  function reportCountRequestError(label, error, pending) {
    const message = error?.message || error;
    if (pending && unresolvedCountRequest === pending) {
      pending.status = 'unresolved';
      showPendingCountStatus(pending, `${label}提交状态待确认：${message}。新计数暂不可提交；请重放原操作以复用本次 requestId。`);
      return;
    }
    feedback(`${label}未提交：${message}`, true);
  }
  async function sendCountRequest(pending) {
    const response = await window.shishu[pending.command](pending.payload);
    const refreshed = await refreshAfterWrite(pending.successText, response);
    if (response?.ok === false || (response?.ok === true && refreshed)) {
      settleCountRequest(pending);
      return refreshed;
    }
    if (response?.ok !== true) {
      pending.status = 'unresolved';
      showPendingCountStatus(pending, `${countCommandLabel(pending.command)}未收到明确回执；新计数暂不可提交。请重放原操作以复用原 requestId 并确认结果。`);
      return false;
    }
    pending.status = 'refresh-pending';
    showPendingCountStatus(pending, `${countCommandLabel(pending.command)}已收到命令回执，但数据刷新未完成；新计数暂不可提交。请重试提交以复用原请求并刷新。`);
    return false;
  }
  async function retryPendingCountRequest(pending) {
    if (unresolvedCountRequest !== pending || pending.status === 'submitting' || pending.retrying) return;
    pending.status = 'submitting';
    pending.retrying = true;
    showPendingCountStatus(pending, `${countCommandLabel(pending.command)}原操作正在重放；新计数暂不可提交。`, false);
    try { await sendCountRequest(pending); }
    catch (error) { reportCountRequestError(countCommandLabel(pending.command), error, pending); }
    finally { pending.retrying = false; }
  }
  function createHoldRequest(command, fields, successText, operationLabel) {
    if (unresolvedHoldRequest) return null;
    const pending = { command, payload: request(fields), successText, operationLabel, status: 'submitting', retrying: false };
    unresolvedHoldRequest = pending;
    showPendingHoldStatus(pending, `${operationLabel}正在等待命令回执；新的挂单或处理操作暂不可提交。`, false);
    return pending;
  }
  function settleHoldRequest(pending) {
    if (unresolvedHoldRequest === pending) unresolvedHoldRequest = null;
  }
  function showPendingHoldStatus(pending, message, error = true) {
    const node = byId('feedback');
    if (!node) return;
    node.textContent = message;
    node.classList.toggle('error', Boolean(error));
    node.hidden = false;
    clearTimeout(feedbackTimer);
    if (pending.status === 'submitting') return;
    const retryButton = document.createElement('button');
    retryButton.type = 'button';
    retryButton.className = 'primary';
    retryButton.textContent = '重放原挂单操作';
    retryButton.addEventListener('click', () => { void retryPendingHoldRequest(pending); });
    node.append(document.createTextNode(' '), retryButton);
  }
  function blockNewHoldOperation() {
    const pending = unresolvedHoldRequest;
    if (!pending) return false;
    const message = pending.status === 'submitting'
      ? `上一笔${pending.operationLabel}正在等待回执；新的挂单或处理操作暂不可提交。`
      : `上一笔${pending.operationLabel}结果待确认；新操作已暂停，请先重放原挂单操作。`;
    showPendingHoldStatus(pending, message, pending.status !== 'submitting');
    return true;
  }
  function reportHoldRequestError(error, pending) {
    const message = error?.message || error;
    if (pending && unresolvedHoldRequest === pending) {
      pending.status = 'unresolved';
      showPendingHoldStatus(pending, `${pending.operationLabel}提交状态待确认：${message}。新挂单或处理操作暂不可提交；请重放原操作以复用本次 requestId。`);
      return;
    }
    feedback(`挂单操作未提交：${message}`, true);
  }
  async function sendHoldRequest(pending) {
    const response = await window.shishu[pending.command](pending.payload);
    const refreshed = await refreshAfterWrite(pending.successText, response);
    if (response?.ok === false || (response?.ok === true && refreshed)) {
      settleHoldRequest(pending);
      if (response?.ok === true && refreshed && byId('detail')?.open) await showHolds();
      return refreshed;
    }
    if (response?.ok !== true) {
      pending.status = 'unresolved';
      showPendingHoldStatus(pending, `${pending.operationLabel}未收到明确回执；新挂单或处理操作暂不可提交。请重放原操作以复用原 requestId 并确认结果。`);
      return false;
    }
    pending.status = 'refresh-pending';
    showPendingHoldStatus(pending, `${pending.operationLabel}已收到命令回执，但数据刷新未完成；新操作暂不可提交。请重试提交以复用原请求并刷新。`);
    return false;
  }
  async function retryPendingHoldRequest(pending) {
    if (unresolvedHoldRequest !== pending || pending.status === 'submitting' || pending.retrying) return;
    pending.status = 'submitting';
    pending.retrying = true;
    showPendingHoldStatus(pending, `${pending.operationLabel}原操作正在重放；新挂单或处理操作暂不可提交。`, false);
    try { await sendHoldRequest(pending); }
    catch (error) { reportHoldRequestError(error, pending); }
    finally { pending.retrying = false; }
  }
  function showPendingLedgerCommitStatus(pending, message, error = true) {
    pending.message = message;
    const node = byId('feedback');
    if (node) {
      node.textContent = message;
      node.classList.toggle('error', Boolean(error));
      node.hidden = false;
      clearTimeout(feedbackTimer);
    }
    if (currentPage === 'ledger') renderLedger();
  }
  function blockNewLedgerImport() {
    const pending = unresolvedLedgerCommit;
    if (!pending) return false;
    const message = pending.status === 'submitting'
      ? '上一笔账簿提交正在等待回执；新的预览或提交暂不可开始。'
      : '上一笔账簿提交结果待确认；新导入已暂停，请先重放原提交请求。';
    showPendingLedgerCommitStatus(pending, message, pending.status !== 'submitting');
    return true;
  }
  function reportLedgerCommitError(error, pending) {
    if (pending && unresolvedLedgerCommit === pending) {
      pending.status = 'unresolved';
      showPendingLedgerCommitStatus(pending,
        `账簿提交状态待确认：${error?.message || error}。新导入暂不可开始；请重放原请求以复用本次 requestId。`);
      return;
    }
    feedback(`账簿提交失败：${error?.message || error}`, true);
  }
  async function retryPendingLedgerCommit(pending) {
    if (unresolvedLedgerCommit !== pending || pending.status === 'submitting' || pending.retrying || busy) return;
    pending.status = 'submitting';
    pending.retrying = true;
    busy = true;
    showPendingLedgerCommitStatus(pending, '账簿原提交请求正在重放；新导入暂不可开始。', false);
    try { await sendLedgerCommit(pending); }
    catch (error) { reportLedgerCommitError(error, pending); }
    finally {
      pending.retrying = false;
      busy = false;
      if (currentPage === 'ledger') renderLedger();
    }
  }
  async function read(view, extra = {}) {
    const query = view === 'ledger' ? ledgerQuery : filterQuery;
    const filters = {};
    if (query && ['inventory','ledger','reconcile','workbench'].includes(view)) filters.query = query;
    if (view === 'ledger' && ledgerCompareBatchId && ledgerView === 'imports') filters.batchId = ledgerCompareBatchId;
    const response = await window.shishu.readModel({ view, ...(Object.keys(filters).length ? {filters} : {}), ...extra });
    if (Number.isSafeInteger(response?.revision)) revision = Math.max(revision, response.revision);
    if (!response?.ok) throw new Error(response?.error?.message || `读取 ${view} 数据失败。`);
    return response.data;
  }
  async function roundData(roundId) {
    const response = await window.shishu.readRound({ roundId });
    if (Number.isSafeInteger(response?.revision)) revision = Math.max(revision, response.revision);
    if (!response?.ok) throw new Error(response?.error?.message || `读取历史轮次 ${roundId} 失败。`);
    if (!response.data || response.data.roundId !== roundId) throw new Error('readRound 未返回所选轮次的冻结数据。');
    return response.data;
  }
  function pushReconcileModel() {
    const frame = byId('reconcile-frame');
    if (frame?.contentWindow && models.reconciliation) {
      frame.contentWindow.postMessage({ channel: 'shishu-ui-bridge', kind: 'model', model: models.reconciliation, revision }, '*');
    }
  }
  async function readAll() {
    const entries = await Promise.all(Object.entries(viewForPage).map(async ([page, view]) => [page, await read(view)]));
    models = Object.fromEntries(entries);
    pushReconcileModel();
    return models;
  }
  async function readCurrentPage() {
    // 只重读当前页的 readModel（切页时会重读），避免每次按键都把 6 个页面全量重读
    const view = viewForPage[currentPage];
    if (!view) return models;
    try { models[currentPage] = await read(view); } catch { /* 保留旧模型，交给调用方按需提示 */ }
    pushReconcileModel();
    return models;
  }
  async function refreshAfterWrite(successText, response) {
    if (!response?.ok) {
      feedback(`保存失败：${response?.error?.message || '数据库命令未通过。'}`, true);
      return false;
    }
    if (Number.isSafeInteger(response.revision)) revision = Math.max(revision, response.revision);
    try {
      // 只重读当前页的 readModel（切页时会重读），避免每次按键都把 5 个页面全量重读
      const curView = viewForPage[currentPage];
      if (curView) models[currentPage] = await read(curView);
      pushReconcileModel();
      await refreshSelectedArchiveIfNeeded();
      await refreshInventoryBatchIfNeeded();
      renderCurrent();
      feedback(successText || '已保存；页面数据已刷新。');
      return true;
    } catch (error) {
      feedback(`操作已提交，但数据刷新失败：${error.message}`, true);
      return false;
    }
  }
  async function mutate(command, args, successText) {
    if (busy) return null;
    busy = true;
    try {
      const response = await window.shishu[command](request(args));
      const refreshed = await refreshAfterWrite(successText, response);
      return response?.ok && refreshed ? response.data : null;
    } catch (error) {
      feedback(`保存失败：${error.message || error}`, true);
      return null;
    } finally {
      busy = false;
      if (['scan', 'ledger'].includes(currentPage)) renderCurrent();
    }
  }
  function navTo(page) {
    if (!viewForPage[page] && page !== 'assistant' && page !== 'settings') return;
    if (currentPage === 'scan' && page !== 'scan') {
      if (scanQueue.length || scanFailures.length) return feedback('请先处理待保存和未保存的扫码记录。', true);
      const unsent = byId('barcode')?.value.trim();
      if (unsent && !window.confirm('条码尚未提交。离开扫码页并放弃这段输入吗？')) return;
    }
    currentPage = page;
    for (const name of ALL_PAGES) {
      const section = byId(name);
      if (section) section.hidden = name !== page;
    }
    for (const button of document.querySelectorAll('header.bar nav.nav button[data-action]')) {
      if (button.dataset.action === page) button.setAttribute('aria-current','page');
      else button.removeAttribute('aria-current');
    }
    if (location.hash !== `#${page}`) history.pushState(null, '', `#${page}`);
    if (page === 'reconciliation') {
      // 每次进入 05 都重新加载 iframe，保证按钮/阶段状态跟数据库一致（之前只加载一次，暂停/恢复后状态会残留）
      const frame = byId('reconcile-frame');
      if (frame) { reconciliationStarted = true; frame.src = `./reconciliation.html?embed=1&ui=6&v=${Date.now()}&round=`; }
      else loadReconciliationFrame();
    }
    renderCurrent();
    window.scrollTo(0, page === 'floor' || page === 'scan' ? 0 : 0);
    if (page === 'scan') setTimeout(() => byId('barcode')?.focus({preventScroll:true}), 0);
  }
  function loadReconciliationFrame() {
    if (reconciliationStarted) return;
    const frame = byId('reconcile-frame');
    if (!frame) return;
    reconciliationStarted = true;
    frame.src = './reconciliation.html?embed=1&ui=6&v=28&round=';
  }
  function renderScene() {
    const stage = byId('stage'), canvas = byId('scene'), map = byId('map');
    if (!stage || !canvas || !map || typeof window.createScene !== 'function') return;
    const quick = document.createElement('div');
    quick.className = 'list-only-in-mobile';
    quick.setAttribute('aria-label','按名称选区域');
    stage.after(quick);
    const buttons = (zones, hotspot = false) => zones.map(zone => `<button type="button"${hotspot ? ' class="hotspot"' : ''} data-action="zone" data-id="${esc(zone.id)}" aria-pressed="false">${esc(zone.label)}</button>`).join('');
    quick.innerHTML = buttons(SCENE_ZONES);
    map.innerHTML = buttons(SCENE_ZONES, true);
    const markers = [...map.children];
    const rotation = byId('view-rotation');
    let scrubbing = false;
    scene = window.createScene(canvas, (positions, state) => {
      const angle = byId('view-angle');
      if (angle) angle.textContent = `${state.zoom}% · ${state.angle}°`;
      if (rotation && !scrubbing) rotation.value = state.angle;
      if (rotation) rotation.style.setProperty('--progress', `${(Number(rotation.value) + 180) / 3.6}%`);
      const reset = byId('reset-camera');
      if (reset) reset.hidden = !selectedZone && state.zoom === 100 && state.angle === 0 && !state.panned;
      for (const button of markers) {
        const point = positions[button.dataset.id];
        if (!point) { button.hidden = true; continue; }
        const [x,y] = point;
        button.hidden = x < 42 || x > state.W - 42 || y < 42 || y > state.H - 70;
        button.style.left = `${x}px`; button.style.top = `${y}px`;
      }
    });
    rotation?.addEventListener('pointerdown', () => { scrubbing = true; });
    rotation?.addEventListener('input', () => scene?.orient(Number(rotation.value)));
    for (const event of ['pointerup','pointercancel']) document.addEventListener(event, () => {
      if (scrubbing) { scrubbing = false; scene?.refresh(); }
    });
    document.querySelector('[data-action="zoom-in"]')?.addEventListener('click', () => scene?.zoom(.2));
    document.querySelector('[data-action="zoom-out"]')?.addEventListener('click', () => scene?.zoom(-.2));
    document.querySelector('[data-action="overview"]')?.addEventListener('click', () => { selectedZone=''; scene?.reset(); renderFloor(); });
    window.addEventListener('resize', () => scene?.refresh());
  }
  function selectZone(zoneId) {
    selectedZone = zoneId;
    scene?.focus(zoneId, true);
    for (const button of document.querySelectorAll('#map [data-action="zone"], .list-only-in-mobile [data-action="zone"]')) {
      button.setAttribute('aria-pressed', String(button.dataset.id === zoneId));
    }
    renderFloor();
  }
  function renderFloor() {
    const model = models.floor;
    const summary = model?.summary || {};
    const status = byId('status');
    if (status) status.innerHTML = `<strong class="accent">完整覆盖 ${int(summary.completeSkuCount ?? 0)} 款</strong><span>部分覆盖 ${int(summary.partialSkuCount ?? 0)} 款</span><span>未盘 ${int(summary.unseenSkuCount ?? 0)} 款</span><span>待复核 ${int(summary.pendingSkuCount ?? 0)} 款</span><span class="note">${model?.round ? `${esc(model.round.name)} · ${esc(({open:'扫码中',paused:'已扫完',completed:'已结束'})[model.round.state] || model.round.state)}` : '当前没有活动盘点轮次'}</span>`;
    const panel = byId('region-summary');
    if (!panel) return;
    panel.hidden = !selectedZone || selectedZone === 'checkout';
    if (panel.hidden) return;
    const location = (model?.locations || []).find(item => item.sceneRef === selectedZone);
    const products = location ? (model?.products || []).filter(product => (product.locationBreakdown || []).some(row => row.locationId === location.locationId)) : [];
    const label = SCENE_ZONES.find(item => item.id === selectedZone)?.label || selectedZone;
    panel.innerHTML = `<button type="button" class="side-close" data-action="region-close" aria-label="关闭区域概况">×</button><h2>${esc(location?.name || label)}</h2><p class="muted">${location ? `${products.length} 个商品有该货位明细` : '暂无与此场景区域关联的货位记录'}</p><small>${model?.round ? `本轮：${esc(model.round.name)} · ${esc(({open:'扫码中',paused:'已扫完',completed:'已结束'})[model.round.state] || model.round.state)}` : '当前没有活动轮次'}</small><button type="button" data-action="inventory">在实际库存查看</button>`;
  }
  function productTable(model, options = {}) {
    const products = model?.products || [];
    const actualLabel = options.archive ? '盘点前实际' : '当前实际';
    const rows = products.map(product => {
      const locations = (product.locationBreakdown || []).map(location => `${location.locationName || (location.isUnassigned ? '未分配' : location.locationId)}：${int(location.physicalUnits)}`).join('；') || '—';
      const attrs = options.archive ? product.productAttributes || {} : {};
      const frozenDetails = [attrs.brand && `品牌 ${attrs.brand}`, attrs.modelCode && `型号 ${attrs.modelCode}`, attrs.color && `颜色 ${attrs.color}`, attrs.size && `尺码 ${attrs.size}`, attrs.specification && `规格 ${attrs.specification}`].filter(Boolean).join(' · ');
      const archivedUnits = key => {
        if (!Object.prototype.hasOwnProperty.call(product, key)) return '不可用（快照字段缺失）';
        return product[key] == null ? '不可用' : int(product[key]);
      };
      const actualCells = options.archive
        ? `<td class="num">${archivedUnits('previousActualPhysicalUnits')}</td><td class="num">${archivedUnits('postFinishActualPhysicalUnits')}</td>`
        : `<td class="num">${int(product.actualPhysicalUnits)}</td>`;
      return `<tr data-product-id="${esc(product.productId)}"><td><span class="stock-name">${esc(product.productName || '未命名商品')}</span><small class="meta">${esc(product.skuCode || product.barcode || '—')}</small>${frozenDetails ? `<small class="meta">${esc(frozenDetails)}</small>` : ''}</td><td class="code">${esc(product.barcode || '—')}</td><td>${esc(product.categoryName || product.categoryPath || '未填品类')}</td><td class="num">${milli(product.ledgerQtyMilli)}</td><td class="num">${int(product.countedPhysicalUnits)}</td>${actualCells}<td>${esc(statusLabel(product))} · ${esc(reviewLabel(product.reviewState))}${product.pendingReasons?.length ? `<small class="meta">${esc(product.pendingReasons.join('；'))}</small>` : ''}</td><td>${esc(locations)}</td></tr>`;
    }).join('');
    return `<div class="table-wrap stock-table"><table><thead><tr><th>商品 / 货号</th><th>条码</th><th>品类</th><th class="num">账面数量</th><th class="num">本轮实盘</th><th class="num">${actualLabel}</th>${options.archive ? '<th class="num">结轮后实际</th>' : ''}<th>状态</th><th>货位明细</th></tr></thead><tbody>${rows || (options.archive ? '<tr><td colspan="9" class="empty">archiveSnapshot.pageSnapshots.records 未提供冻结商品行；详情保持为空。</td></tr>' : '<tr><td colspan="8" class="empty">暂无商品行；请先在账面库存页预览并确认导入。</td></tr>')}</tbody></table></div>`;
  }
  const inventoryCategoryName = product => product.categoryPath || product.categoryName || '未填品类';
  const inventoryCellUnits = value => value == null ? '—' : Number(value).toLocaleString('zh-CN');
  const inventoryPriceText = cents => cents == null ? '待补' : money(cents);
  const inventoryPercentText = value => value == null ? '—' : `${Number(value).toFixed(2)}%`;
  const inventorySummaryAmount = (cents, state) => cents != null ? money(cents) : (state && state !== 'empty' ? '待补价' : '—');
  function inventoryLocationText(product) {
    const parts = (product.locationBreakdown || []).map(item => `${item.locationName || (item.isUnassigned ? '未分配' : item.locationId || '货位待核')} ${inventoryCellUnits(item.physicalUnits)}`);
    return parts.join(' / ') || '无货位';
  }
  function inventoryArchivedUnits(product, key) {
    if (!product || !Object.prototype.hasOwnProperty.call(product, key)) return '不可用（快照字段缺失）';
    return product[key] == null ? '不可用' : int(product[key]);
  }
  function inventoryKpi(label, value, hint = '') {
    return `<div class="inventory-kpi"><span>${esc(label)}</span><strong>${esc(value)}</strong>${hint ? `<small>${esc(hint)}</small>` : ''}</div>`;
  }
  function inventoryRowsForDisplay(model, productList) {
    let rows = [...(productList || model?.products || [])];
    if (headerCategoryMulti.inventory.length) {
      const tree = models.inventory?.categoryTree || model?.categoryTree || model?.categories || [];
      const chain = categoryChainBuilder(tree);
      rows = rows.filter(product => matchHeaderCategory(product, headerCategoryMulti.inventory, tree, chain));
    } else if (inventoryCategoryFilter) {
      const chainOf = categoryChainBuilder(models.inventory?.categoryTree || model?.categoryTree || model?.categories || []);
      const mc = manualCategoryById(inventoryCategoryFilter);
      rows = rows.filter(product => mc ? categoryNameMatch(product, mc.name) : product.categoryId && chainOf(product.categoryId).includes(inventoryCategoryFilter));
    }
    if (inventoryLocationFilter === '__unassigned__') {
      rows = rows.filter(product => (product.locationBreakdown || []).some(item => item.isUnassigned === true));
    } else if (inventoryLocationFilter === '__assigned__') {
      rows = rows.filter(product => (product.locationBreakdown || []).some(item => item.locationId != null && item.isUnassigned !== true));
    } else if (inventoryLocationFilter !== '__all__') {
      rows = rows.filter(product => (product.locationBreakdown || []).some(item => item.locationId === inventoryLocationFilter));
    }
    if (inventorySortMode === 'category') rows.sort((a,b) => inventoryCategoryName(a).localeCompare(inventoryCategoryName(b), 'zh-CN') || String(a.productName || '').localeCompare(String(b.productName || ''), 'zh-CN'));
    return rows;
  }
  function inventoryPager(total, first, last, pageCount) {
    const pages = [...new Set([1, inventoryPage - 1, inventoryPage, inventoryPage + 1, pageCount])].filter(page => page >= 1 && page <= pageCount).sort((a,b) => a-b);
    if (pageCount <= 5) pages.splice(0, pages.length, ...Array.from({length:pageCount}, (_, index) => index + 1));
    const pageButton = (label, target, disabled = false, current = false) => `<button type="button" data-action="stock-page" data-id="${target}" ${disabled ? 'disabled' : ''} ${current ? 'aria-current="page"' : ''}>${label}</button>`;
    return `<div class="stock-pager"><span role="status">共 ${int(total)} 款${total ? `，显示第 ${int(first + 1)}–${int(last)} 款` : ''}</span><div class="stock-pagination" aria-label="库存分页"><label for="stock-page-size">每页</label><select id="stock-page-size">${[20,50,100].map(size => `<option value="${size}" ${size === inventoryPageSize ? 'selected' : ''}>${size} 条</option>`).join('')}</select>${pageButton('上一页', inventoryPage - 1, inventoryPage === 1)}${pages.map((page,index) => (index && page > pages[index-1] + 1 ? '<span aria-hidden="true">…</span>' : '') + pageButton(page, page, false, page === inventoryPage)).join('')}${pageButton('下一页', inventoryPage + 1, inventoryPage === pageCount)}</div></div>`;
  }
  function inventoryTransferForm(productOptions, transferLocationOptions) {
    return `<section class="ledger-review"><h2>货位转移</h2><p class="muted">选择商品、来源货位、目标货位和件数；只改变货位分布，不改变商品总实物数量。活动盘点中受影响商品的覆盖会重新待核。</p><form id="inventory-transfer-form" class="entry"><label>商品<select name="productId" required><option value="">选择商品</option>${productOptions}</select></label><label>来源货位<select name="fromLocationId" required>${transferLocationOptions}</select></label><label>目标货位<select name="toLocationId" required>${transferLocationOptions}</select></label><label>转移件数<input name="physicalQtyUnits" type="number" min="1" step="1" required></label><button type="submit">确认货位转移</button></form></section>`;
  }
  function inventoryMovementRow(movement, serial) {
    const delta = movement.deltaUnits;
    const deltaText = delta == null ? '—' : (delta > 0 ? `+${int(delta)}` : int(delta));
    const note = movement.reason || movement.note || '—';
    const locationText = movement.locationName || (movement.eventType === 'manual-adjustment' ? '未分配货位' : '—');
    return `<tr data-movement-id="${esc(movement.eventId || '')}" data-movement-type="${esc(movement.eventType || '')}"><td class="stock-check"><span class="stock-row-number">${int(serial)}</span></td><td>${esc(time(movement.createdAt))}</td><td class="code">${esc(movement.barcode || '—')}</td><td class="code">${esc(movement.skuCode || '—')}</td><td class="stock-name" title="${esc(movement.productName || '')}">${esc(movement.productName || '未命名商品')}</td><td>${esc(movement.categoryPath || movement.categoryName || '未填品类')}</td><td><span class="movement-type-chip movement-type-${esc(movement.eventType || 'other')}">${esc(movement.typeLabel || movement.eventType || '—')}</span></td><td class="num">${esc(inventoryCellUnits(movement.previousQuantityUnits))}</td><td class="num"><strong>${esc(deltaText)}</strong></td><td class="num"><strong>${esc(inventoryCellUnits(movement.newQuantityUnits))}</strong></td><td title="${esc(movement.sourceLabel || '')}">${esc(movement.sourceLabel || '—')}</td><td>${esc(locationText)}</td><td title="${esc(note)}">${esc(note)}</td></tr>`;
  }
  function inventoryMovementRows(model, forcedRound) {
    const roundFilter = forcedRound || inventoryMovementRound;
    const query = inventoryMovementQuery.toLocaleLowerCase();
    return (model?.movements || []).filter(movement => {
      if (inventoryMovementType && movement.eventType !== inventoryMovementType) return false;
      if (roundFilter === '__manual__') { if (movement.sourceRoundId != null) return false; }
      else if (roundFilter && String(movement.sourceRoundId || '') !== String(roundFilter)) return false;
      const day = String(movement.createdAt || '').slice(0, 10);
      if (inventoryMovementFrom && day < inventoryMovementFrom) return false;
      if (inventoryMovementTo && day > inventoryMovementTo) return false;
      if (query) {
        const haystack = `${movement.productName || ''} ${movement.skuCode || ''} ${movement.barcode || ''} ${movement.categoryName || movement.categoryPath || ''} ${movement.sourceLabel || ''} ${movement.typeLabel || ''} ${movement.reason || ''} ${movement.note || ''} ${movement.locationName || ''} ${movement.productId || ''}`.toLocaleLowerCase();
        if (!haystack.includes(query)) return false;
      }
      return true;
    });
  }
  function inventoryMovementPager(total, first, last, pageCount) {
    const pages = [...new Set([1, inventoryMovementPage - 1, inventoryMovementPage, inventoryMovementPage + 1, pageCount])].filter(page => page >= 1 && page <= pageCount).sort((a,b) => a-b);
    if (pageCount <= 5) pages.splice(0, pages.length, ...Array.from({length:pageCount}, (_, index) => index + 1));
    const pageButton = (label, target, disabled = false, current = false) => `<button type="button" data-action="inventory-movement-page" data-id="${target}" ${disabled ? 'disabled' : ''} ${current ? 'aria-current="page"' : ''}>${label}</button>`;
    return `<div class="stock-pager"><span role="status">共 ${int(total)} 条${total ? `，显示第 ${int(first + 1)}–${int(last)} 条` : ''}</span><div class="stock-pagination" aria-label="变动记录分页"><label for="movement-page-size">每页</label><select id="movement-page-size">${[20,50,100].map(size => `<option value="${size}" ${size === inventoryMovementPageSize ? 'selected' : ''}>${size} 条</option>`).join('')}</select>${pageButton('上一页', inventoryMovementPage - 1, inventoryMovementPage === 1)}${pages.map((page,index) => (index && page > pages[index-1] + 1 ? '<span aria-hidden="true">…</span>' : '') + pageButton(page, page, false, page === inventoryMovementPage)).join('')}${pageButton('下一页', inventoryMovementPage + 1, inventoryMovementPage === pageCount)}</div></div>`;
  }
  function inventoryStockRow(product, serial, isHistory) {
    const name = product.productName || '未命名商品';
    const category = inventoryCategoryName(product);
    const locationsText = inventoryLocationText(product);
    const goodsType = product.goodsType || '—';
    const attribute = product.attribute || (product.productKind === 'service' ? '服务' : product.productKind === 'unknown' ? '其他' : '实物');
    const actualText = isHistory ? inventoryArchivedUnits(product, 'postFinishActualPhysicalUnits') : inventoryCellUnits(product.actualPhysicalUnits);
    const previousText = isHistory ? inventoryArchivedUnits(product, 'previousActualPhysicalUnits') : '';
    const mobile = `<div class="stock-mobile-data"><span>${esc(product.skuCode || product.barcode || '—')} · ${esc(product.barcode || '—')}</span><span>${esc(locationsText)} · 实际库存 ${esc(actualText)}</span></div>`;
    const historyNote = isHistory ? `<small class="stock-row-note stock-history-prev">盘点前实际 ${esc(previousText)}</small>` : '';
    return `<tr data-stock-row="${esc(product.productId)}" data-sku="${esc(product.productId)}" tabindex="-1"><td class="stock-check"><span class="stock-row-number">${int(serial)}</span></td><td class="code barcode-cell"><figure class="table-barcode">${barcodeFigure(product.barcode)}</figure></td><td class="code stock-sku-cell" title="${esc(product.skuCode || product.barcode || '—')}">${esc(product.skuCode || '—')}</td><td class="stock-name" title="${esc(name)}">${esc(name)}${mobile}${historyNote}</td><td class="stock-category-cell" title="${esc(category)}">${workflowCategory(category)}</td><td class="stock-type-cell col-center">${esc(goodsType)}</td><td class="stock-attr-cell col-center">${esc(attribute)}</td><td class="num stock-desktop stock-actual-cell"${isHistory ? ' title="结轮后实际"' : ''}><strong>${esc(actualText)}</strong></td><td class="num stock-price-cell">${esc(inventoryPriceText(product.retailPriceCents))}</td><td class="num stock-price-cell">${esc(inventoryPriceText(product.memberPriceCents))}</td><td class="num stock-price-cell">${esc(inventoryPriceText(product.costPriceCents))}</td><td class="stock-location-cell" title="${esc(locationsText)}">${esc(locationsText)}</td><td class="stock-note-cell" title="${esc(product.note || '—')}">${esc(product.note || '—')}</td></tr>`;
  }
  async function refreshInventoryBatchIfNeeded() {
    if (!inventoryBatchId) return;
    const batch = (models.inventory?.inventoryBatches || []).find(item => String(item.roundId) === String(inventoryBatchId));
    if (!batch) { inventoryBatchId = ''; inventoryBatchModel = null; inventoryBatchError = ''; return; }
    const seq = ++inventoryBatchSeq;
    try {
      const snapshot = await read('inventory', { roundId: inventoryBatchId });
      if (seq !== inventoryBatchSeq) return;
      inventoryBatchModel = snapshot;
      inventoryBatchError = '';
    } catch (error) {
      if (seq !== inventoryBatchSeq) return;
      inventoryBatchModel = null;
      inventoryBatchError = error.message || String(error);
    }
  }
  async function loadInventoryBatch(batchId) {
    inventoryBatchId = batchId || '';
    inventoryBatchModel = null;
    inventoryBatchError = '';
    inventoryPage = 1;
    inventoryMovementPage = 1;
    if (inventoryBatchId) await refreshInventoryBatchIfNeeded();
    if (currentPage === 'inventory') renderCurrent();
  }
  async function submitInventoryPermission(event) {
    event.preventDefault();
    feedback('调整入口已可直接使用，无需密码授权。', true);
  }
  function catInlineAddHtml(level) {
    return `<button type="button" class="cat-plus" data-action="cat-add-dialog" data-level="${level}" title="新增${level === 'l1' ? '一级' : '二级'}分类">＋</button>`;
  }
  function categoryKeywordHits(words) {
    const list = String(words || '').split(/[,，、;；|]/).map(w => w.trim().toLowerCase()).filter(Boolean);
    if (!list.length) return [];
    const products = models.ledger?.products || [];
    // 用户要求：不挪用已分类的商品，只匹配“还没分类”的
    return products.filter(p => {
      if (p.categoryId) return false;
      const hay = `${p.productName || ''} ${p.skuCode || ''}`.toLowerCase();
      return list.some(w => hay.includes(w));
    });
  }
  async function applyKeywordsToExisting(categoryId, name) {
    // 自定义分类 = 按名字匹配的“视图”：点它就显示名字含该分类名的商品，不挪动商品原分类
    const hits = categoryKeywordHits(name).length;
    feedback(hits ? `「${name}」已创建：点这个分类就能看到名字含「${name}」的 ${hits} 个商品（原分类不变）。` : `「${name}」已创建：目前没有商品名字含「${name}」。`);
  }
  function scanInlineRename(span) {
    const entryId = span.dataset.scanEdit || '';
    if (!entryId || span.querySelector('input')) return;
    const field = span.dataset.field || 'productName';
    const kind = span.dataset.kind || 'text';
    const oldValue = String(span.dataset.value ?? span.textContent ?? '');
    const input = document.createElement('input');
    input.type = kind === 'text' ? 'text' : 'text'; input.value = oldValue; input.maxLength = 300;
    if (kind === 'int') input.inputMode = 'numeric';
    input.style.cssText = 'width:100%;font-size:13px;padding:2px 6px;box-sizing:border-box';
    span.textContent = ''; span.appendChild(input); input.focus(); input.select();
    let done = false;
    const finish = async (save, keepInvalid = false) => {
      if (done) return;
      done = true;
      if (!save) { renderScan(); return; }
      const nextRaw = String(input.value ?? '').trim();
      const patch = {};
      if (kind === 'int') {
        const n = Number(nextRaw);
        if (!Number.isSafeInteger(n) || n < 1 || n > 99999) {
          feedback('本次数量须为 1~99999 的整数。', true);
          if (keepInvalid) { done = false; input.select(); }
          else renderScan();
          return;
        }
        if (String(n) !== String(oldValue)) patch.quantity = n;
      } else if (kind === 'price') {
        const cents = ledgerYuanToCents(nextRaw);
        if (!Number.isSafeInteger(cents) && cents !== null) { feedback('价格须为非负金额（最多两位小数），留空表示待补。', true); renderScan(); return; }
        const target = field === 'retailPrice' ? 'retailPriceCents' : 'costPriceCents';
        const cur = field === 'retailPrice' ? entryId && (models.scan?.scanFlow || []).find(e => e.entryId === entryId)?.retailPriceCents : (models.scan?.scanFlow || []).find(e => e.entryId === entryId)?.costPriceCents;
        if (cents !== cur) patch[target] = cents;
      } else {
        if (!save || nextRaw === oldValue) { renderScan(); return; }
        if (field === 'productName' && !nextRaw) { feedback('品名不能为空。', true); renderScan(); return; }
        patch[field] = nextRaw;
      }
      if (!save || !Object.keys(patch).length) { renderScan(); return; }
      const res = await mutate('editScanEntry', { entryId, patch, reason: '扫码页行内修改' }, '已保存。');
      renderScan();
    };
    input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); void finish(true, true); } else if (e.key === 'Escape') { e.preventDefault(); void finish(false); } });
    input.addEventListener('blur', () => { void finish(true); });
  }
  function openCatAddDialog(level) {
    let dlg = document.getElementById('cat-add-dialog');
    if (!dlg) {
      dlg = document.createElement('dialog');
      dlg.id = 'cat-add-dialog';
      dlg.innerHTML = `<form id="cat-add-form"><div class="dialog-head"><h2>新增分类</h2></div><label>分类名称<input name="name" maxlength="60" required placeholder="例如：李宁"></label><p class="muted" style="font-size:12px">保存后会自动用这个名字去匹配商品（品名/款号里含这几个字），确认后归入。</p><div class="actions"><button type="submit" class="primary">保存并匹配商品</button><button type="button" data-cat-add-cancel>取消</button></div></form>`;
      document.body.appendChild(dlg);
      dlg.addEventListener('cancel', () => {});
    }
    dlg.dataset.level = level;
    dlg.querySelector('h2').textContent = level === 'l2' ? '新增二级分类' : '新增一级分类';
    const input = dlg.querySelector('input[name=name]');
    input.value = '';
    dlg.querySelector('[data-cat-add-cancel]').onclick = () => dlg.close();
    dlg.querySelector('#cat-add-form').onsubmit = ev => {
      ev.preventDefault();
      const cname = String(new FormData(ev.target).get('name') || '').trim();
      if (!cname) return;
      const hashPage = String(location.hash || '').replace('#', '');
      const parentId = level === 'l2' ? (hashPage === 'inventory' ? inventoryCatL1 : hashPage === 'scan' ? scanCatL1 : ledgerCatL1) : null;
      if (level === 'l2' && !parentId) { feedback('请先选一个一级分类，再加二级。', true); return; }
      dlg.close();
      void mutate('updateCategory', { action: 'create', parentId, name: cname, keywords: cname }, '分类已新增。').then(res => {
        const created = res?.categoryId || sharedCategoryTree().find(c => c.name === cname && (c.parentId || null) === (parentId || null))?.categoryId;
        if (created) void applyKeywordsToExisting(created, cname, cname);
      });
    };
    dlg.showModal();
    input.focus();
  }
  function workflowHeading(id, title, context = '', actions = '') {
    return `<div class="workflow-heading"><div><h1 id="${id}" tabindex="-1">${esc(title)}</h1>
      ${context ? `<p>${esc(context)}</p>` : ''}</div>
      ${actions ? `<div class="workflow-heading-actions">${actions}</div>` : ''}</div>`;
  }
  function workflowMore(id, label, content, active = false) {
    const open = byId(id)?.open || active;
    return `<details id="${id}" class="workflow-more"${open ? ' open' : ''}><summary>${esc(label)}</summary><div class="workflow-more-panel">${content}</div></details>`;
  }
  function workflowCategory(path) {
    const [first, ...rest] = String(path || '未分类').split('/').map(part => part.trim());
    return `<span class="workflow-category">${esc(first)}${rest.length ? `<small>${esc(rest.join(' / '))}</small>` : ''}</span>`;
  }

  // 只调整可见表格的列；商品数据、导入与导出字段保持原样。
  function reorderProductColumns(table) {
    if (!table) return;
    const header = table.tHead?.rows[0];
    if (!header) return;
    const labels = Array.from(header.cells, cell => cell.textContent.trim());
    if (labels.slice(0, 5).join('|') !== '序号|条码|款号|品名|品类') return;
    const order = table.closest('#scanner') && labels.join('|') === '序号|条码|款号|品名|品类|账面数量|本次数量|同码累计|当前差异|零售价|进货价|状态|备注|时间|操作'
      ? [0, 3, 2, 1, 4, 9, 10, 5, 6, 7, 8, 11, 12, 13, 14]
      : [0, 3, 2, 1, ...labels.map((_, i) => i).slice(4)];
    for (const row of [header, ...table.tBodies[0].rows]) {
      const cells = Array.from(row.cells);
      if (cells.length !== labels.length) continue; // 空表的 colspan 不重排
      order.forEach(i => row.appendChild(cells[i]));
    }
    const commonWidths={'序号':46,'品名':176,'款号':78,'条码':136,'品类':96,'商品类型':70,'属性':60,'实际库存':70,'账面数量':64,'本次数量':64,'同码累计':64,'当前差异':70,'零售价':76,'会员价':76,'进货价':76,'状态':80,'货位':96,'时间':102,'操作':110,'备注':150};
    const orderedLabels=order.map(i=>labels[i]);
    // Keep the first five columns identical across the product grids.
    const scanWidths = { '零售价':72, '进货价':72, '账面数量':58, '本次数量':58,
      '同码累计':58, '当前差异':58, '状态':68, '备注':75, '时间':85, '操作':90 };
    const compareWidths = { '商品类型':60, '属性':46, '账面数量':58, '零售价':70,
      '会员价':70, '进货价':70, '备注':70, '本次数量':58, '当前差异':58, '状态':68, '操作':60 };
    const widths = {...commonWidths};
    if (table.closest('#scanner')) Object.assign(widths, scanWidths);
    if (table.closest('#ledger') && labels.includes('当前差异')) Object.assign(widths, compareWidths);
    const sizes=orderedLabels.map(label=>widths[label]??72);
    const group=document.createElement('colgroup');
    for(const size of sizes){const col=document.createElement('col');col.style.width=size?size+'px':'auto';group.append(col);}
    if(table.querySelector('colgroup'))table.querySelector('colgroup').replaceWith(group);else table.prepend(group);
    table.style.setProperty('table-layout','fixed','important');
    for(const cell of header.cells){cell.style.setProperty('box-sizing','border-box','important');cell.style.setProperty('min-width','0','important');cell.style.setProperty('width','auto','important');}
    table.style.setProperty('width','100%','important');
    table.style.setProperty('min-width',(sizes.reduce((sum,n)=>sum+n,0))+'px','important');
  }
  function renderInventory() {
    const model = models.inventory;
    const batches = model?.inventoryBatches || [];
    if (inventoryBatchId && !batches.some(item => String(item.roundId) === String(inventoryBatchId))) {
      inventoryBatchId = ''; inventoryBatchModel = null; inventoryBatchError = '';
    }
    const isHistory = Boolean(inventoryBatchId);
    const selectedBatch = isHistory ? batches.find(item => String(item.roundId) === String(inventoryBatchId)) : null;
    const historyModel = isHistory ? inventoryBatchModel : null;
    const summary = isHistory ? (historyModel?.summary || {}) : (model?.summary || {});
    const locations = model?.locations || [];
    const allProducts = isHistory ? (historyModel?.products || []) : (model?.products || []);
    const liveProducts = model?.products || [];
    const perm = model?.permission || { unlocked: false, hasPassword: false };
    const viewMode = inventoryViewMode === 'movements' ? 'movements' : 'stock';
    const catList = model?.categoryTree || model?.categories || [];
    const chainOfInv = categoryChainBuilder(catList);
    const invL1 = catList.filter(item => !item.parentId);
    const invL2 = catList.filter(item => item.parentId && (!inventoryCatL1 || item.parentId === inventoryCatL1));
    const invCount = id => { const mc = manualCategoryById(id); return allProducts.filter(product => mc ? categoryNameMatch(product, mc.name) : product.categoryId && chainOfInv(product.categoryId).includes(id)).length; };
    const invBtn = (key, label, count, level) => { const active = level === 'l1' ? inventoryCatL1 === key : inventoryCategoryFilter === key && Boolean(key); const _b = `<button type="button" class="cat-btn${active ? ' active' : ''}" data-action="stock-cat-filter" data-id="${esc(key)}" data-level="${level}" aria-pressed="${active}">${esc(label)} <b>${int(count)}</b></button>`; const _manual = key && sharedCategoryTree().find(c => c.categoryId === key)?.sourceName === 'manual'; return _manual ? `<span class="cat-chip">${_b}<button type="button" class="cat-x" data-action="cat-quick-delete" data-id="${esc(key)}" data-name="${esc(label)}" title="删除该自定义分类">×</button></span>` : _b; };
    const inventoryCatRow1 = `<div class="cat-row cat-buttons" role="group" aria-label="一级分类筛选"><span class="cat-label">一级品类</span>${invBtn('', '全部', allProducts.length, 'l1')}${invL1.map(item => invBtn(item.categoryId, item.name, invCount(item.categoryId), 'l1')).join('')}${catInlineAddHtml('l1')}</div>`;
    const inventoryCatRow2 = inventoryCatL1 ? `<div class="cat-row cat-buttons" role="group" aria-label="二级分类筛选"><span class="cat-label">二级品类</span>${invBtn('', '全部二级', invCount(inventoryCatL1), 'l2')}${invL2.map(item => invBtn(item.categoryId, item.name, invCount(item.categoryId), 'l2')).join('')}${catInlineAddHtml('l2')}</div>` : '';
    const locationOptions = locations.map(location => `<option value="${esc(location.locationId)}" ${inventoryLocationFilter === location.locationId ? 'selected' : ''}>${esc(location.name)}</option>`).join('');
    const productOptions = liveProducts.filter(item => item.productKind === 'physical').map(item => `<option value="${esc(item.productId)}">${esc(item.productName)} · ${esc(item.productId)}</option>`).join('');
    const transferLocationOptions = `<option value="">选择货位</option><option value="__unassigned__">未分配货位</option>${locations.map(location => `<option value="${esc(location.locationId)}">${esc(location.name)}</option>`).join('')}`;
    const sourceName = isHistory ? (selectedBatch?.name || inventoryBatchId) : (summary.sourceRoundName || '尚未同步盘点');
    const sourceDateValue = isHistory ? (selectedBatch?.finishedAt || selectedBatch?.frozenAt || null) : (summary.sourceRoundDate || null);
    const inventorySkuCount = summary.inventorySkuCount ?? summary.totalSkus ?? 0;
    const inventoryUnits = summary.inventoryUnits ?? 0;
    const missingRetail = summary.missingRetailPriceSkuCount ?? 0;
    const missingCost = summary.missingCostPriceSkuCount ?? 0;
    const valuationHint = (missingRetail || missingCost) ? `缺零售价 ${missingRetail} 款 · 缺进货价 ${missingCost} 款` : '';
    const valuationState = summary.valuationState || '';
    const summaryHtml = `<div class="workflow-inventory-summary" role="group" aria-label="库存汇总">
      <span>已确认 <b>${int(inventorySkuCount)}</b> 款 · <b>${int(inventoryUnits)}</b> 件</span>
      <span class="workflow-context">来源 ${esc(sourceName)}${sourceDateValue ? ` · ${esc(time(sourceDateValue))}` : ''}</span>
      ${workflowMore('inventory-value-more', '查看货值', `<div class="inventory-summary">
        ${inventoryKpi('零售总货值', inventorySummaryAmount(summary.retailValueCents, valuationState), valuationHint)}
        ${inventoryKpi('进货总成本', inventorySummaryAmount(summary.costValueCents, valuationState), valuationHint)}
        ${inventoryKpi('预计毛利', inventorySummaryAmount(summary.grossProfitCents, valuationState), '按库存估算')}
        ${inventoryKpi('预计毛利率', inventoryPercentText(summary.grossMarginPercent), valuationHint)}
      </div>`)}
    </div>`;
    const historyNotice = isHistory ? `<div class="inventory-readonly-banner" role="status">历史批次只读：正在查看冻结快照 ${esc(selectedBatch?.name || inventoryBatchId)}（${esc(time(selectedBatch?.finishedAt || selectedBatch?.frozenAt || ''))}），与 06 盘点记录共用同一份归档快照；不可修改或手工调整。</div>` : '';
    const historyErrorNotice = isHistory && inventoryBatchError ? `<div class="inventory-readonly-banner is-error" role="alert">历史快照读取失败：${esc(inventoryBatchError)}</div>` : '';
    const batchOptions = `<option value="">当前库存（实时）</option>${batches.map(item => `<option value="${esc(item.roundId)}" ${String(inventoryBatchId) === String(item.roundId) ? 'selected' : ''}>${esc(item.name || item.roundId)} · ${esc(time(item.finishedAt || item.frozenAt))}（历史只读）</option>`).join('')}`;
    const viewTabs = `<div class="tab-row inventory-view-tabs" role="tablist" aria-label="库存视图">
      <button type="button" role="tab" data-action="inventory-view" data-view="stock" aria-selected="${viewMode === 'stock'}">库存总表</button>
      <button type="button" role="tab" data-action="inventory-view" data-view="movements" aria-selected="${viewMode === 'movements'}">库存变动记录</button>
      <label class="filter-select" for="inventory-batch">批次<select id="inventory-batch">${batchOptions}</select></label>
      <span class="row-stats">${isHistory ? '历史快照 · 只读' : `实时库存 · 已确认 ${int(inventorySkuCount)} 款 / ${int(inventoryUnits)} 件`}</span>
    </div>`;
    const stockToolbar = `<div class="filter-bar stock-filter-bar workflow-query">
      <form id="inventory-search" class="page-search" role="search"><input id="inventory-search-text" name="query" type="search" aria-label="搜索实际库存" value="${esc(filterQuery)}" placeholder="品名、款号或条码"><button type="submit">搜索</button></form>
      <label class="filter-select" for="stock-location">货位<select id="stock-location"><option value="__all__" ${inventoryLocationFilter === '__all__' ? 'selected' : ''}>全部货位</option><option value="__unassigned__" ${inventoryLocationFilter === '__unassigned__' ? 'selected' : ''}>未分配货位</option><option value="__assigned__" ${inventoryLocationFilter === '__assigned__' ? 'selected' : ''}>已分配货位</option>${locationOptions}</select></label>
      ${workflowMore('inventory-sort-more','排序',`<label class="filter-select" for="stock-sort">排序<select id="stock-sort"><option value="default" ${inventorySortMode === 'default' ? 'selected' : ''}>默认顺序</option><option value="category" ${inventorySortMode === 'category' ? 'selected' : ''}>按品类</option></select></label>`,inventorySortMode !== 'default')}
    </div>`;
    const stockRows = inventoryRowsForDisplay(model, allProducts);
    const pageCount = Math.max(1, Math.ceil(stockRows.length / inventoryPageSize));
    inventoryPage = Math.min(inventoryPage, pageCount);
    const first = (inventoryPage - 1) * inventoryPageSize;
    const visible = stockRows.slice(first, first + inventoryPageSize);
    const rowHtml = visible.map((product, index) => inventoryStockRow(product, first + index + 1, isHistory)).join('');
    const stockEmptyText = isHistory ? (inventoryBatchError ? '历史快照不可用。' : '该历史快照没有商品行。') : (allProducts.length ? '当前筛选下没有商品' : '暂无库存商品；导入账面或结束盘点后会同步已核对实盘。');
    const stockTable = `<div class="table-wrap stock-table inventory-stock-table" role="region" aria-label="实际库存列表" tabindex="0">
      <table id="stock-grid">
        <thead><tr><th class="stock-check">序号</th><th>条码</th><th>款号</th><th>品名</th><th>品类</th><th class="col-center">商品类型</th><th class="col-center">属性</th><th class="num">实际库存</th><th class="num">零售价</th><th class="num">会员价</th><th class="num">进货价</th><th>货位</th><th>备注</th></tr></thead>
        <tbody>${rowHtml || `<tr><td colspan="13" class="empty">${esc(stockEmptyText)}</td></tr>`}</tbody>
      </table>
    </div>${inventoryPager(stockRows.length, first, Math.min(stockRows.length, first + visible.length), pageCount)}`;
    const movementRowsAll = inventoryMovementRows(model, isHistory ? inventoryBatchId : '');
    const movementPageCount = Math.max(1, Math.ceil(movementRowsAll.length / inventoryMovementPageSize));
    inventoryMovementPage = Math.min(inventoryMovementPage, movementPageCount);
    const mFirst = (inventoryMovementPage - 1) * inventoryMovementPageSize;
    const mVisible = movementRowsAll.slice(mFirst, mFirst + inventoryMovementPageSize);
    const movementRowHtml = mVisible.map((movement, index) => inventoryMovementRow(movement, mFirst + index + 1)).join('');
    const movementTypeOptions = [['','全部类型'],['round-finish-sync','盘点同步'],['manual-adjustment','人工调整'],['initial-import-reference','初始导入参考'],['restore','恢复']].map(([value, label]) => `<option value="${value}" ${inventoryMovementType === value ? 'selected' : ''}>${label}</option>`).join('');
    const movementRoundOptions = `<option value="">全部批次</option><option value="__manual__" ${inventoryMovementRound === '__manual__' ? 'selected' : ''}>仅人工调整（无批次）</option>${batches.map(item => `<option value="${esc(item.roundId)}" ${inventoryMovementRound === item.roundId ? 'selected' : ''}>${esc(item.name || item.roundId)}</option>`).join('')}`;
    const movementToolbar = `<div class="filter-bar stock-filter-bar inventory-movement-filters">
      <form id="movement-search-form" class="page-search" role="search"><input id="movement-search-text" name="query" type="search" aria-label="搜索库存变动记录" value="${esc(inventoryMovementQuery)}" placeholder="品名、款号、条码、来源或原因"><button type="submit">搜索</button></form>
      <label class="filter-select" for="movement-type">类型<select id="movement-type">${movementTypeOptions}</select></label>
      <label class="filter-select" for="movement-round">批次<select id="movement-round" ${isHistory ? 'disabled title="历史批次已固定"' : ''}>${movementRoundOptions}</select></label>
      <label class="filter-select" for="movement-from">从<input id="movement-from" type="date" value="${esc(inventoryMovementFrom)}"></label>
      <label class="filter-select" for="movement-to">到<input id="movement-to" type="date" value="${esc(inventoryMovementTo)}"></label>
      <button type="button" data-action="inventory-movement-reset">重置筛选</button>
    </div>`;
    const movementTable = `<div class="table-wrap stock-table inventory-movement-table" role="region" aria-label="库存变动记录列表" tabindex="0">
      <table id="inventory-movement-grid">
        <thead><tr><th>序号</th><th>时间</th><th>条码</th><th>款号</th><th>品名</th><th>品类</th><th>变动类型</th><th class="num">变动前</th><th class="num">变动数量</th><th class="num">变动后</th><th>来源单号</th><th>货位</th><th>原因 / 备注</th></tr></thead>
        <tbody>${movementRowHtml || `<tr><td colspan="13" class="empty">${(model?.movements || []).length ? '当前筛选下没有变动记录。' : '暂无库存变动记录；结束盘点同步或手工调整后会在此留痕。'}</td></tr>`}</tbody>
      </table>
    </div>${inventoryMovementPager(movementRowsAll.length, mFirst, Math.min(movementRowsAll.length, mFirst + mVisible.length), movementPageCount)}`;
    const productSelectOptions = liveProducts.filter(item => item.productKind === 'physical').map(item => `<option value="${esc(item.productId)}">${esc(item.productName)} · ${esc(item.productId)}</option>`).join('');
    const adjustSection = isHistory ? '' : `<section class="ledger-review" id="inventory-adjust-section">
      <div class="section-cap"><h2>手工调整实际库存</h2></div>
      <p class="muted">填写原因后保存；同步写入库存余额与库存变动流水（人工调整），不改写活动轮次冻结账面与历史。</p>
      <form id="inventory-adjust-form" class="entry"><label>商品<select name="productId" required><option value="">选择商品</option>${productSelectOptions}</select></label><label>货位<select name="locationId"><option value="__unassigned__">未分配货位</option>${locationOptions}</select></label><label>增减件数<input name="deltaUnits" type="number" step="1" required></label><label>调整原因<input name="reason" maxlength="2000" required placeholder="必填：说明调整原因"></label><button type="submit">保存调整并记流水</button></form>
    </section>`;
    const stockTools = workflowMore('inventory-more','更多操作',`<button type="button" data-action="db-backup">备份数据库</button>
      <button type="button" data-action="db-restore">恢复备份…</button>
      <input type="file" id="restore-backup-file" accept=".sqlite,.db,.sqlite3" hidden><span class="meta">导入 Excel 请到「账面库存」页完成。</span><form id="inventory-export-form" class="entry"><label>导出货位<select name="locationId"><option value="__all__">全部货位</option><option value="__unassigned__">未分配货位</option>${locations.map(location => `<option value="${esc(location.locationId)}">${esc(location.name)}</option>`).join('')}</select></label><button type="submit">按货位导出 Excel (.xlsx)</button></form><button type="button" data-action="reset-operational">手动测试清理</button><small>测试清理调用专用命令；不调用全库清空。此操作需二次确认。</small>`);
    const maintenance = isHistory || viewMode === 'movements' ? '' :
      workflowMore('inventory-maintenance','库存维护',adjustSection+inventoryTransferForm(productOptions, transferLocationOptions));
    const tools = workflowHeading('inventory-title','实际库存','',maintenance + stockTools);
    const bodyHtml = viewMode === 'movements'
      ? `${viewTabs}${historyNotice}${historyErrorNotice}${movementToolbar}${movementTable}`
      : `${viewTabs}${historyNotice}${historyErrorNotice}${stockToolbar}${inventoryCatRow1}${inventoryCatRow2}${stockTable}`;
    const emptyGuideHtml = (!isHistory && !allProducts.length) ? '<div class="empty-guide" role="status"><strong>还没有库存数据</strong><span>先到「账面库存」导入京东账簿并创建轮次；结束盘点后这里会显示实际库存。</span><button type="button" class="primary" data-action="ledger">去导入账簿</button></div>' : '';
    // 搜索框统一放在页面左上（标题行下方第一行）
    byId('inventory').innerHTML = `${tools}${emptyGuideHtml}${summaryHtml}<div class="inventory-dashboard"><div class="inventory-main">${bodyHtml}</div></div>`;
    reorderProductColumns(byId('inventory').querySelector('#stock-grid'));
    mountHeaderCategory('inventory', byId('inventory').querySelector('#stock-grid'), catList, inventoryCategoryFilter, renderInventory);
    const movementGrid = byId('inventory').querySelector('#inventory-movement-grid');
    if (movementGrid) {
      const order = [0, 4, 3, 2, 5, 6, 7, 8, 9, 1, 10, 11, 12];
      for (const row of [movementGrid.tHead.rows[0], ...movementGrid.tBodies[0].rows]) {
        const cells = Array.from(row.cells);
        if (cells.length === order.length) order.forEach(i => row.appendChild(cells[i]));
      }
    }
    // 适配状态/开发说明已移除（用户要求删除无用的说明文字）
  }
  function renderScan() {
    const oldBarcode = byId('barcode');
    const oldQuantity = byId('scan-quantity');
    const activeId = document.activeElement?.id;
    const draftBarcode = oldBarcode?.value || '';
    const draftQuantity = oldQuantity?.value;
    const model = models.scan;
    const round = model?.round;
    const flow = model?.scanFlow || [];
    const summary = model?.scanSummary || { scannedSkus: 0, ledgerSkus: 0, remainingSkus: 0, scanCount: 0, physicalUnits: 0, deletedCount: 0 };
    const scopes = (model?.availableScopes || []).filter(scope => ['open', 'queued', 'paused'].includes(scope.status));
    const locations = model?.locations || [];
    if (!scopes.some(scope => scope.scopeId === scanScopeSelection)) scanScopeSelection = '';
    const selectedScope = scopes.find(scope => scope.scopeId === scanScopeSelection);
    const locationSelection = selectedScope?.scopeType === 'location' && selectedScope.locationId != null
      ? scanLocationSelection === selectedScope.locationId ? scanLocationSelection : ''
      : scanLocationSelection;
    const scopeOptions = `<option value="" ${scanScopeSelection ? '' : 'selected'}>请选择盘点范围</option>${scopes.map(scope => `<option value="${esc(scope.scopeId)}" ${scope.scopeId === scanScopeSelection ? 'selected' : ''}>${esc(scope.label)} · ${esc(({open:'扫码中',paused:'已扫完',completed:'已结束',active:'进行中',closed:'已关闭'})[scope.status] || scope.status)}</option>`).join('')}`;
    const locationOptions = selectedScope?.scopeType === 'location' && selectedScope.locationId != null
      ? `<option value="" ${locationSelection ? '' : 'selected'}>请选择该范围货位</option>${locations.filter(location => location.locationId === selectedScope.locationId).map(location => `<option value="${esc(location.locationId)}" ${locationSelection === location.locationId ? 'selected' : ''}>${esc(location.name)}</option>`).join('')}`
      : `<option value="__unassigned__" ${locationSelection === '__unassigned__' || locationSelection == null ? 'selected' : ''}>未指定货位</option>${locations.map(location => `<option value="${esc(location.locationId)}" ${location.locationId === locationSelection ? 'selected' : ''}>${esc(location.name)}</option>`).join('')}`;
    const countableProducts = (model?.products || []).filter(product => product.productKind === 'physical' &&
      Array.isArray(product.pendingReasons) && !product.pendingReasons.includes('IDENTITY_UNVERIFIED') &&
      (product.allowedActions || []).includes('adjustCount'));
    const productOptions = `<option value="" selected>请选择已知实物商品</option>${countableProducts.map(product => `<option value="${esc(product.productId)}">${esc(product.productName)} · ${esc(product.skuCode || product.barcode || '—')} · ${esc(product.barcode || '无主条码')}</option>`).join('')}`;
    const scanAvailable = Boolean(round && round.state === 'open');
    const canScanInput = Boolean(round && (round.state === 'open' || round.state === 'paused'));
    const countAvailable = Boolean(round && round.state === 'open' && (model?.availableActions || []).includes('adjustCount') && scopes.length && countableProducts.length);
    const lastSeq = Math.max(0, ...flow.map(entry => entry.seq));
    // The domain accumulates by stable productId; expose the live status only on the latest effective row.
    const latestScanByProduct = new Map();
    const scanKey = entry => entry.productId || entry.barcodeRaw;
    for (const entry of flow) {
      if (entry.deletedAt) continue;
      const key = scanKey(entry);
      if (!latestScanByProduct.has(key) || entry.seq > latestScanByProduct.get(key).seq) latestScanByProduct.set(key, entry);
    }
    const isLatestEffective = entry => !entry.deletedAt && latestScanByProduct.get(scanKey(entry))?.entryId === entry.entryId;
    const shownScanStatus = entry => entry.deletedAt ? '已删除' : isLatestEffective(entry) ? entry.status : '';
    const query = scanQuery.toLocaleLowerCase();
    const catTree = model?.categoryTree || [];
    const l1 = catTree.filter(item => !item.parentId);
    const l2 = catTree.filter(item => item.parentId && (!scanCatL1 || item.parentId === scanCatL1));
    const scanChainOf = categoryChainBuilder(catTree);
    const scanCatCount = id => { const mc = manualCategoryById(id); return flow.filter(entry => mc ? categoryNameMatch(entry, mc.name) : scanChainOf(entry.categoryId).includes(id)).length; };
    const filtered = flow.filter(entry => {
      if (scanStatus && shownScanStatus(entry) !== scanStatus) return false;
      if (headerCategoryMulti.scan.length && !matchHeaderCategory(entry, headerCategoryMulti.scan, catTree, scanChainOf, true)) return false;
      const chainOfScan = scanChainOf(entry.categoryId);
      const m1 = manualCategoryById(scanCatL1), m2 = manualCategoryById(scanCatL2);
      if (scanCatL1 && (m1 ? !categoryNameMatch(entry, m1.name) : !(chainOfScan.length ? chainOfScan.includes(scanCatL1) : String(entry.categoryPath || '').split('/').includes(l1.find(item => item.categoryId === scanCatL1)?.name || '\u0000')))) return false;
      if (scanCatL2 && (m2 ? !categoryNameMatch(entry, m2.name) : !(chainOfScan.length ? chainOfScan.includes(scanCatL2) : String(entry.categoryPath || '').split('/').includes(l2.find(item => item.categoryId === scanCatL2)?.name || '\u0000')))) return false;
      if (query && !`${entry.barcodeRaw} ${entry.skuCode || ''} ${entry.productName || ''} ${entry.categoryPath || ''} ${entry.note || ''}`.toLocaleLowerCase().includes(query)) return false;
      return true;
    });
    const columns = ['序号', '条码', '款号', '品名', '品类', '账面数量', '本次数量', '同码累计', '当前差异', '零售价', '进货价', '状态', '备注', '时间', '操作'];
    const isScanned = round?.state === 'paused';
    const stageLabel = round ? (isScanned ? '已扫完' : round.state === 'open' ? '扫码中' : round.state) : '无活动轮次';
    const rows = filtered.map(entry => `<tr data-scan-entry="${esc(entry.entryId)}" data-scan-source="${esc(entry.source || 'scan')}" class="${entry.deletedAt ? 'scan-deleted' : ''} ${entry.seq === lastSeq && !entry.deletedAt ? 'scan-latest' : ''}" title="${entry.deletedAt ? '已删除，可恢复；禁止直接编辑' : '单击可编辑框修改'}"><td class="num col-center">${int(entry.seq)}</td><td class="code barcode-cell"><figure class="table-barcode">${barcodeFigure(entry.barcodeRaw)}</figure></td><td class="code"><span class="scan-edit-cell" data-scan-edit="${esc(entry.entryId)}" data-field="skuCode" data-kind="text" data-value="${esc(entry.skuCode || '')}" title="单击改款号">${esc(entry.skuCode || '—')}</span></td><td class="stock-name"><span class="scan-inline-name" data-scan-edit="${esc(entry.entryId)}" data-scan-inline-name="${esc(entry.productId || '')}" data-field="productName" data-kind="text" data-value="${esc(entry.productName || '')}" title="单击改品名">${esc(entry.productName || '陌生商品（待补录）')}</span></td><td title="${esc(entry.categoryPath || '')}">${workflowCategory(entry.categoryPath || '—')}</td><td class="num">${entry.hasLedger ? ledgerQtyText(entry.bookQtyMilli) : '无账面'}</td><td class="num"><span class="scan-edit-cell" data-scan-edit="${esc(entry.entryId)}" data-field="quantity" data-kind="int" data-value="${int(entry.quantity)}" title="单击改本次数量">${int(entry.quantity)}</span></td><td class="num">${int(entry.cumulativeQty)}</td><td class="num ${isLatestEffective(entry) ? (entry.differenceQtyMilli < 0 ? 'neg' : entry.differenceQtyMilli > 0 ? 'pos' : '') : ''}">${isLatestEffective(entry) && entry.hasLedger ? milli(entry.differenceQtyMilli) : '—'}</td><td class="num"><span class="scan-edit-cell" data-scan-edit="${esc(entry.entryId)}" data-field="retailPrice" data-kind="price" data-value="${esc(scanPriceText(entry.retailPriceCents))}" title="单击改零售价">${ledgerMoneyText(entry.retailPriceCents)}</span></td><td class="num"><span class="scan-edit-cell" data-scan-edit="${esc(entry.entryId)}" data-field="costPrice" data-kind="price" data-value="${esc(scanPriceText(entry.costPriceCents))}" title="单击改进货价">${ledgerMoneyText(entry.costPriceCents)}</span></td><td class="col-center" data-scan-status="${esc(shownScanStatus(entry))}"><span class="scan-status-pill">${esc(shownScanStatus(entry) || "—")}</span></td><td><span class="scan-edit-cell" data-scan-edit="${esc(entry.entryId)}" data-field="note" data-kind="text" data-value="${esc(entry.note || '')}" title="单击改备注">${entry.note ? esc(entry.note) : '<em class="note-empty">单击加备注</em>'}</span></td><td class="scan-row-time" title="${esc(time(entry.occurredAt))}">${esc(shortTime(entry.occurredAt))}</td><td><button type="button" class="quiet" data-action="scan-product-detail" data-product-id="${esc(entry.productId || '')}" data-barcode="${esc(entry.barcodeRaw || '')}">详情</button> ${entry.source === 'manual-count' ? '' : entry.deletedAt ? `<button type="button" data-action="scan-restore" data-entry-id="${esc(entry.entryId)}" ${busy || !canScanInput ? 'disabled' : ''} style="color:#111!important;border-color:#111!important;background:#fff!important;opacity:1!important;text-decoration:none!important">恢复</button>` : `<button type="button" data-action="scan-delete" data-entry-id="${esc(entry.entryId)}" ${busy || !scanAvailable ? 'disabled' : ''}>删除</button>`}</td></tr>`).join('');
    const feedbackState = !round ? '请先在账面库存页导入并确认账簿，以创建盘点轮次。'
      : round.state === 'completed' ? '本轮已结束，扫码录入为只读。'
        : !scopes.length ? '当前 readModel 未提供可用盘点范围。' : '';
    const catButton = (id, label, extra = '', count) => { const _b = `<button type="button" class="cat-btn" data-action="scan-cat" data-id="${esc(id)}" data-level="${extra}" aria-pressed="${(extra === 'l1' ? scanCatL1 : scanCatL2) === id}">${esc(label)} <span>${int(count ?? 0)}</span></button>`; const _manual = id && sharedCategoryTree().find(c => c.categoryId === id)?.sourceName === 'manual'; return _manual ? `<span class="cat-chip">${_b}<button type="button" class="cat-x" data-action="cat-quick-delete" data-id="${esc(id)}" data-name="${esc(label)}" title="删除该自定义分类">×</button></span>` : _b; };
    const canEdit = ledgerCanEdit();
    const editEntry = scanEditEntryId ? flow.find(item => item.entryId === scanEditEntryId) : null;
    const editDialogHtml = editEntry ? `<dialog id="scan-edit-dialog"><form id="scan-edit-form" class="ledger-edit-form"><div class="dialog-head"><h2>编辑扫码流水 · 序号 ${int(editEntry.seq)}</h2><button type="button" data-action="scan-edit-close">取消</button></div><p class="muted">条码 ${esc(editEntry.barcodeRaw)}；改单次数量与备注无需解锁，改商品信息 / 价格 / 账面数量需解锁并同步 04/05。Enter 保存，Esc 取消。</p><input type="hidden" name="entryId" value="${esc(editEntry.entryId)}"><div class="ledger-edit-grid"><label>本次数量<input name="quantity" type="number" min="1" max="99999" step="1" value="${int(editEntry.quantity)}" required></label><label>备注<input name="note" maxlength="2000" value="${esc(editEntry.note || '')}"></label><label>品名<input name="productName" maxlength="300" value="${esc(editEntry.productName || '')}" ${canEdit ? '' : 'disabled'}></label><label>款号<input name="skuCode" maxlength="200" value="${esc(editEntry.skuCode || '')}" ${canEdit ? '' : 'disabled'}></label><label>品类<select name="categoryId" ${canEdit ? '' : 'disabled'}>${catTree.map(item => {
      const selected = String(editEntry.categoryId || '') === item.categoryId;
      return `<option value="${esc(item.categoryId)}" ${selected ? 'selected' : ''}>${esc(item.path || item.name)}</option>`;
    }).join('')}</select></label><label>零售价（元）<input name="retailPrice" type="number" min="0" step="0.01" value="${editEntry.retailPriceCents == null ? '' : (editEntry.retailPriceCents / 100).toFixed(2)}" ${canEdit ? '' : 'disabled'}></label><label>进货价（元）<input name="costPrice" type="number" min="0" step="0.01" value="${editEntry.costPriceCents == null ? '' : (editEntry.costPriceCents / 100).toFixed(2)}" ${canEdit ? '' : 'disabled'}></label><label>账面数量（件）<input name="bookQty" type="number" min="0" step="0.001" value="${esc(ledgerQtyText(editEntry.bookQtyMilli))}" ${canEdit ? '' : 'disabled'}></label></div><label class="ledger-edit-reason">修改原因<input name="reason" maxlength="2000" placeholder="修改商品信息、价格或账面数量时必填"></label><div class="actions"><button type="submit" class="primary" ${busy ? 'disabled' : ''}>保存</button><button type="button" data-action="scan-edit-close">取消</button></div></form></dialog>` : '';
    const scanAction = !canScanInput
      ? '<button type="button" class="primary" data-action="ledger">去导入账面</button>'
      : isScanned
        ? `<button type="button" data-action="scan-finish" class="primary" ${busy ? 'disabled' : ''}>去核对差异</button>`
        : `<button type="button" data-action="scan-toggle-stage" class="primary" ${busy ? 'disabled' : ''}>扫完了，去对账</button>`;
    const scanMore = canScanInput ? workflowMore('scan-other-actions', '更多操作', `<button type="button" class="hold-main-btn" data-action="holds" ${round?.state === 'open' ? '' : 'disabled'}>挂单</button>
      ${isScanned ? '<button type="button" data-action="scan-toggle-stage">继续扫码</button>' : ''}
      <details class="more-settings"><summary>手动追加计数</summary><section class="scan-compact-editor" aria-label="手动追加已知商品计数"><form class="entry scan-count-entry" id="scan-count-form"><input type="search" id="scan-count-filter" placeholder="输入品名/条码/款号筛选" aria-label="筛选商品" style="width:170px;height:28px;font-size:12px" ${countAvailable ? '' : 'disabled'}><label>商品<select name="productId" required ${countAvailable ? '' : 'disabled'}>${productOptions}</select></label><label>数量<input name="quantity" type="number" min="1" max="99999" step="1" value="1" required ${countAvailable ? '' : 'disabled'}></label><button type="submit" class="primary" ${countAvailable ? '' : 'disabled'}>追加已知商品计数</button></form></section></details>`) : '';
    const scanHeading = workflowHeading('scan-page-title','扫码录入',
      canScanInput ? `${round.name || '本轮盘点'} · ${stageLabel}` : '导入京东表后即可开始扫码', scanSoundControls() + scanMore + (typeof window.shishu.mobileSync==='function'?'<button type="button" data-action="mobile-sync">手机同步</button>':'') + scanAction);
    byId('scanner').innerHTML = `${scanHeading}<div class="scan-layout"><div class="scan-main-col"><section class="scan-hero"${canScanInput ? '' : ' hidden'}><div class="scan-work-row"><form class="scan-main-form" id="scan-form" novalidate><label class="scan-input-label" for="barcode">条码</label><input id="barcode" class="scan-main-input" name="barcodeRaw" inputmode="text" autocomplete="off" maxlength="500" required autofocus placeholder="${scanAvailable ? '扫码枪扫这里，或输入条码按回车' : (round && round.state === 'paused' ? '已扫完，直接扫或输入条码回车：会自动恢复扫码' : '请先在账面库存导入账簿')}" ${canScanInput ? '' : 'disabled'}><label class="scan-input-label" for="scan-quantity">数量</label><input id="scan-quantity" class="scan-qty-input" name="quantity" type="number" min="1" max="99999" step="1" value="1" inputmode="numeric" ${canScanInput ? '' : 'disabled'}><button type="submit" class="primary scan-main-btn" ${canScanInput ? '' : 'disabled'}>录入</button></form></div><div id="scan-queue-status" class="callout" role="status" hidden></div><div class="scan-progress-strip"><span>已扫 <b>${int(summary.scannedSkus)}</b> / <b>${int(summary.ledgerSkus)}</b> 款</span><span>未扫 <b>${int(summary.remainingSkus)}</b></span><span>实盘件数 <b>${int(summary.physicalUnits)}</b></span><span>扫码次数 <b>${int(summary.scanCount)}</b></span>${summary.deletedCount ? `<span>已删除 <b>${int(summary.deletedCount)}</b> 行</span>` : ''}</div>${feedbackState ? `<p class="callout" role="status">${esc(feedbackState)}</p>` : ''}</section><section class="scan-compact-log" aria-label="扫码录入流水"><div class="workflow-query"><form id="scan-search-form" class="page-search" role="search"><input id="scan-search-text" name="query" type="search" aria-label="搜索扫码流水" value="${esc(scanQuery)}" placeholder="条码、款号、品名或品类"><button type="submit">搜索</button>${scanQuery ? '<button type="button" class="quiet" data-action="scan-clear">清除</button>' : ''}</form><span class="scan-status-inline"><label>状态<select id=\"scan-status\"><option value=\"\">全部状态</option>${['相符','盘盈','盘亏','陌生商品','新补录','已删除'].map(item => `<option value=\"${item}\" ${scanStatus === item ? 'selected' : ''}>${item}</option>`).join('')}</select></label></span></div><div class="cat-row cat-buttons" role="group" aria-label="一级分类"><span class="cat-label">一级品类</span>${catButton('', '全部', 'l1', flow.length)}${l1.map(item => catButton(item.categoryId, item.name, 'l1', scanCatCount(item.categoryId))).join('')}${catInlineAddHtml('l1')}</div>${scanCatL1 ? `<div class="cat-row cat-buttons" role="group" aria-label="二级分类"><span class="cat-label">二级品类</span>${catButton('', '全部二级', 'l2', flow.length)}${l2.map(item => catButton(item.categoryId, item.name, 'l2', scanCatCount(item.categoryId))).join('')}${catInlineAddHtml('l2')}</div>` : ''}<div class="scan-table-wrap"><table class="scan-table scan-flow-table"><thead><tr>${columns.map(col => `<th${['账面数量','本次数量','同码累计','当前差异','零售价','进货价'].includes(col) ? ' class="num"' : ['序号','状态','商品类型','属性'].includes(col) ? ' class="col-center"' : ''}>${col}</th>`).join('')}</tr></thead><tbody>${rows || `<tr><td colspan="15" class="empty">${flow.length ? '当前筛选下没有流水' : '尚无扫码流水；扫码枪扫条码或手输条码按回车即可新增。'}</td></tr>`}</tbody></table></div></section></div></div>${editDialogHtml}${scanVoiceDialogHtml()}${scanImageDialogHtml()}`;
    reorderProductColumns(byId('scanner').querySelector('.scan-flow-table'));
    mountHeaderCategory('scan', byId('scanner').querySelector('.scan-flow-table'), catTree, scanCatL2 || scanCatL1, renderScan);
    if (canScanInput) {
      byId('barcode').value = draftBarcode;
      if (draftQuantity != null) byId('scan-quantity').value = draftQuantity;
      if (activeId === 'barcode' || activeId === 'scan-quantity') byId(activeId)?.focus({ preventScroll: true });
    }
    paintScanQueue();
  }

  function getBusinessEvents(data) {
    return data?.round?.state === 'completed'
      ? data?.archiveSnapshot?.events?.businessEvents
      : data?.events?.businessEvents;
  }
  function openSaleDialog() {
    const dialog = byId('detail');
    if (!dialog) return;
    const round = models.scan?.round;
    if (!round || round.state !== 'open') { feedback('当前不在扫码中，不能登记销售。', true); return; }
    const products = (models.scan?.products || []).filter(p => p.productKind === 'physical' && p.identityStatus === 'verified');
    dialog.innerHTML = `<div class="dialog-head hold-head"><div><h1>销售登记</h1><small>登记一笔实际卖出的商品：保存后生成销售出库，实盘会扣掉卖出的件数。</small></div><button type="button" data-action="close-detail">关闭</button></div><div class="dialog-body"><form class="entry hold-create" id="sale-form"><label class="barcode">商品<input name="productId" list="sale-products" required placeholder="输入品名/条码/款号" autocomplete="off"><datalist id="sale-products">${products.map(p => `<option value="${esc(p.productId)}">${esc(p.productName || '')} · ${esc(p.barcode || '')}</option><option value="${esc(p.barcode || '')}">${esc(p.productName || '')}</option>`).filter(o => !o.includes('value=""')).join('')}</datalist></label><label>数量<input class="quantity" name="quantity" type="number" min="1" step="1" value="1" required></label><label>备注<input name="note" maxlength="200" placeholder="可不填"></label><div class="r05-modal-actions-row"><button type="submit" class="primary">确认销售</button></div></form></div>`;
    if (!dialog.open) dialog.showModal();
  }
  async function showHolds() {
    const dialog = byId('detail');
    if (!dialog) return;
    let model;
    try { model = await read('scan'); models.scan = model; }
    catch (error) { feedback(`挂单读取失败：${error.message}`, true); return; }
    if (!model?.round) { feedback('当前没有活动轮次，不能创建挂单。', true); return; }
    const businessEvents = getBusinessEvents(model);
    if (!Array.isArray(businessEvents)) {
      const source = model.round.state === 'completed' ? 'archiveSnapshot.events.businessEvents' : 'readModel.events.businessEvents';
      dialog.innerHTML = `<div class="dialog-head hold-head"><div><h1 id="detail-title" tabindex="-1">临时挂单</h1></div><button type="button" data-action="close-detail" aria-label="关闭">关闭</button></div><div class="dialog-body"><p class="callout" role="alert">缺少 ${esc(source)}；当前挂单读取与新建/处理已关闭，避免遗漏既有挂单。</p></div>`;
      if (!dialog.open) dialog.showModal();
      return;
    }
    const products = model.products || [];
    const holdProducts = products.filter(product => isKnownPhysicalProduct(product));
    const holds = businessEvents.filter(event => event.movementType === 'hold');
    const rows = holds.map(event => {
      const product = products.find(item => item.productId === event.productId);
      const isOpen = event.resolutionState === 'open';
      const label = isOpen ? '待核实' : event.resolutionState === 'sold' ? '已确认成交' : event.resolutionState || '已关闭';
      const operations = isOpen ? `<label>本笔已扫入实盘
        <select data-hold-counted aria-label="本笔成交商品是否已扫入实盘">
          <option value="">请选择</option><option value="yes">已扫</option><option value="no">未扫</option>
        </select></label> <button type="button" data-action="hold-confirm-sale" data-hold-id="${esc(event.eventId)}" ${event.scopeId ? '' : 'disabled title="原挂单 readModel 未提供 scopeId，不能安全按原范围确认成交"'}>确认成交</button><button type="button" data-action="hold-cancel" data-hold-id="${esc(event.eventId)}">取消挂单</button>` : '';
      return `<li><div class="hold-info"><strong>${esc(product?.productName || event.productName || event.productId)} · ${int(event.physicalQtyUnits)} 件</strong><small class="meta">${esc(event.eventId)} · ${esc(label)}${event.scopeId ? ` · 范围 ${esc(event.scopeId)}` : ' · 范围字段未提供'}${event.locationId ? ` · 货位 ${esc(event.locationId)}` : ' · 未指定货位'}${event.note ? ` · ${esc(event.note)}` : ''}</small></div>${operations}</li>`;
    }).join('');
    const available = (model.availableScopes || []).filter(scope => ['open','queued','paused'].includes(scope.status));
    const canCreate = model.round.state === 'open' && available.length > 0 && (model.availableActions || []).includes('createHold');
    const scopeOptions = available.map((item, i) => `<option value="${esc(item.scopeId)}"${i === 0 ? ' selected' : ''}>${esc(item.label)} · ${esc(item.status)}</option>`).join('');
    const locationOptions = (model.locations || []).filter(location => location.locationId !== '__unassigned__').map(location => `<option value="${esc(location.locationId)}">${esc(location.name)}</option>`).join('');
    dialog.innerHTML = `<div class="dialog-head hold-head"><div><h1 id="detail-title" tabindex="-1">临时挂单</h1><small>选品类→选商品→填数量，点「保存挂单」；确认成交后自动生成一笔销售，并从实盘扣掉卖出的件数。</small></div><button type="button" data-action="close-detail" aria-label="关闭">关闭</button></div><div class="dialog-body"><form class="entry hold-create" id="hold-create"><label>一级品类<select id="hold-cat-l1" ${canCreate ? '' : 'disabled'}><option value="">全部</option>${((model.categoryTree || []).filter(t => !t.parentId)).map(t => `<option value="${esc(t.categoryId)}">${esc(t.name)}</option>`).join('')}</select></label><label>二级品类<select id="hold-cat-l2" ${canCreate ? '' : 'disabled'}><option value="">全部</option></select></label><label class="barcode">商品<input id="hold-product-input" name="product" list="hold-products" required placeholder="输入商品 ID、条码或品名" autocomplete="off" ${canCreate ? '' : 'disabled'}><datalist id="hold-products">${holdProducts.map(product => `<option value="${esc(product.productId)}">${esc(product.productName)} · ${esc(product.barcode || '')}</option><option value="${esc(product.barcode || '')}">${esc(product.productName)}</option>`).filter(option=>!option.includes('value=""')).join('')}</datalist></label><label>数量<input class="quantity" name="amount" type="number" min="1" max="99999" step="1" value="1" required ${canCreate ? '' : 'disabled'}></label><span style="display:none"><label>盘点范围<select name="scopeId" required ${canCreate ? '' : 'disabled'}>${scopeOptions}</select></label><label>挂单货位（可选；未选传 null）<select name="locationId" ${canCreate ? '' : 'disabled'}><option value="" selected>未指定 / 位置未知</option>${locationOptions}</select></label></span><label>备注<input name="note" maxlength="2000" placeholder="可不填" ${canCreate ? '' : 'disabled'}></label><button class="primary" ${canCreate ? '' : 'disabled'}>保存挂单</button></form><p id="hold-create-error" class="warn" role="alert"></p>${canCreate ? '' : '<p class="callout">当前轮次或 readModel 没有创建挂单所需的可用命令 / 范围。</p>'}<ul class="log hold-list" id="hold-list">${rows || '<li class="muted">暂无挂单记录。</li>'}</ul></div>`;
    const holdScopeSelect = dialog.querySelector('select[name="scopeId"]');
    const holdLocationSelect = dialog.querySelector('select[name="locationId"]');
    const updateHoldLocationOptions = () => {
      const selectedScope = available.find(item => item.scopeId === holdScopeSelect?.value);
      if (selectedScope?.scopeType === 'location' && selectedScope.locationId != null) {
        const fixed = (model.locations || []).find(location => location.locationId === selectedScope.locationId);
        holdLocationSelect.innerHTML = `<option value="" selected>请选择该范围货位</option>${fixed ? `<option value="${esc(fixed.locationId)}">${esc(fixed.name)}</option>` : ''}`;
        holdLocationSelect.required = true;
      } else {
        holdLocationSelect.innerHTML = `<option value="" selected>未指定 / 位置未知</option>${locationOptions}`;
        holdLocationSelect.required = false;
      }
    };
    holdScopeSelect?.addEventListener('change', updateHoldLocationOptions);
    updateHoldLocationOptions();
    {
      const treeAll = model.categoryTree || [];
      const byId = new Map(treeAll.map(t => [t.categoryId, t]));
      const chainOf = id => { const out = []; let cur = byId.get(id); while (cur) { out.push(cur.categoryId); cur = cur.parentId ? byId.get(cur.parentId) : null; } return out; };
      const dl = dialog.querySelector('#hold-products');
      const l1Sel = dialog.querySelector('#hold-cat-l1');
      const l2Sel = dialog.querySelector('#hold-cat-l2');
      const rebuild = () => {
        const l1 = l1Sel.value, l2 = l2Sel.value;
        const hit = holdProducts.filter(p => (!l1 || chainOf(p.categoryId).includes(l1)) && (!l2 || chainOf(p.categoryId).includes(l2)));
        if (dl) dl.innerHTML = hit.map(product => `<option value="${esc(product.productId)}">${esc(product.productName)} · ${esc(product.barcode || '')}</option><option value="${esc(product.barcode || '')}">${esc(product.productName)}</option>`).filter(o => !o.includes('value=""')).join('');
      };
      l1Sel?.addEventListener('change', () => {
        const l1 = l1Sel.value;
        const subs = l1 ? treeAll.filter(t => t.parentId === l1) : [];
        if (l2Sel) l2Sel.innerHTML = `<option value="">全部</option>` + subs.map(t => `<option value="${esc(t.categoryId)}">${esc(t.name)}</option>`).join('');
        rebuild();
      });
      l2Sel?.addEventListener('change', rebuild);
    }
    if (!dialog.open) dialog.showModal();
    byId('hold-product-input')?.focus({preventScroll:true});
  }
  function ledgerCanEdit() { return true; }
  function scanPriceText(cents) { return cents == null ? '' : String((Number(cents) / 100).toFixed(2)).replace(/\.00$/, ''); }
  function ledgerQtyText(milli) { return milli == null ? '待核' : (Number(milli) / 1000).toLocaleString('zh-CN', { maximumFractionDigits: 3 }); }
  function ledgerMoneyText(cents) { return cents == null ? '待补' : money(cents); }
  function ledgerCategoryTree() { return models.ledger?.categoryTree || []; }
  function ledgerLevel1() { return ledgerCategoryTree().filter(item => !item.parentId); }
  function ledgerLevel2(parentId) { return ledgerCategoryTree().filter(item => item.parentId && (!parentId || item.parentId === parentId)); }
  function ledgerCategoryOptionList(includeBlank = true, selected = '') {
    return `${includeBlank ? '<option value="">不指定</option>' : ''}${ledgerCategoryTree().map(item =>
      `<option value="${esc(item.categoryId)}" ${item.categoryId === selected ? 'selected' : ''}>${esc(item.path || item.name)}${item.confirmed ? '' : ' · 推荐'}</option>`).join('')}`;
  }
  function ledgerChainOf(categoryId) {
    const byId = new Map(ledgerCategoryTree().map(item => [item.categoryId, item]));
    const chain = [];
    let cursor = byId.get(categoryId);
    const seen = new Set();
    while (cursor && !seen.has(cursor.categoryId)) {
      seen.add(cursor.categoryId);
      chain.unshift(cursor.categoryId);
      cursor = cursor.parentId ? byId.get(cursor.parentId) : null;
    }
    return chain;
  }
  function ledgerManualCat(catId) {
    if (!catId) return null;
    const cat = (models.ledger?.categoryTree || []).find(c => c.categoryId === catId);
    return cat && cat.sourceName === 'manual' ? cat : null;
  }
  function ledgerManualMatch(product, cat) {
    if (!cat) return false;
    const hay = `${product.productName || ''} ${product.skuCode || ''}`.toLowerCase();
    return hay.includes(String(cat.name || '').toLowerCase());
  }
  function ledgerFilteredProducts() {
    const query = ledgerQuery.toLocaleLowerCase();
    return (models.ledger?.products || []).filter(product => {
      const chain = ledgerChainOf(product.categoryId);
      const path = product.categoryPath || product.categoryName || '';
      if (headerCategoryMulti.ledger.length && !matchHeaderCategory(product, headerCategoryMulti.ledger, models.ledger?.categoryTree || [], ledgerChainOf)) return false;
      const m1 = ledgerManualCat(ledgerCatL1), m2 = ledgerManualCat(ledgerCatL2);
      if (ledgerCatL1 && (m1 ? !ledgerManualMatch(product, m1) : !chain.includes(ledgerCatL1))) return false;
      if (ledgerCatL2 && (m2 ? !ledgerManualMatch(product, m2) : !chain.includes(ledgerCatL2))) return false;
      if (query && !`${product.barcode || ''} ${product.skuCode || ''} ${product.productName || ''} ${path}`.toLocaleLowerCase().includes(query)) return false;
      if (ledgerStockFilter) {
        const qty = Number(product.ledgerQtyMilli ?? 0) / 1000;
        const hasMember = Boolean(product.memberPriceCents && Number(product.memberPriceCents) > 0);
        if (ledgerStockFilter === 'stock' && !(qty > 0)) return false;
        if (ledgerStockFilter === 'zero' && qty > 0) return false;
        if (ledgerStockFilter === 'member' && hasMember) return false;
        if (ledgerStockFilter.startsWith('type:') && (product.goodsType || '') !== ledgerStockFilter.slice(5)) return false;
        if (ledgerStockFilter.startsWith('attr:') && (product.attribute || '') !== ledgerStockFilter.slice(5)) return false;
      }
      return true;
    });
  }
  function ledgerPagerHtml(total, first, last) {
    const pages = Math.max(1, Math.ceil(total / ledgerPageSize));
    if (pages <= 1) return `<span class="row-stats">显示 ${int(first)}–${int(last)} / ${int(total)} 行</span>`;
    return `<span class="row-stats">显示 ${int(first)}–${int(last)} / ${int(total)} 行</span><button type="button" class="quiet" data-action="ledger-page" data-id="${ledgerPage - 1}" ${ledgerPage <= 1 ? 'disabled' : ''}>上一页</button><span class="row-stats">第 ${ledgerPage} / ${pages} 页</span><button type="button" class="quiet" data-action="ledger-page" data-id="${ledgerPage + 1}" ${ledgerPage >= pages ? 'disabled' : ''}>下一页</button>`;
  }
  function ledgerPermissionDialogHtml() {
    return '';
  }
  function ledgerEditDialogHtml() {
    const product = (models.ledger?.products || []).find(item => item.productId === ledgerEditProductId);
    if (!product) return '';
    const l1 = ledgerLevel1();
    const l2 = ledgerLevel2();
    const currentChain = ledgerChainOf(product.categoryId);
    const cat1Id = currentChain[0] || '';
    const cat2Id = currentChain[1] || '';
    return `<dialog id="ledger-edit-dialog"><form id="ledger-edit-form" class="ledger-edit-form"><div class="dialog-head"><h2>修改商品信息 · ${esc(product.productName || '商品')}</h2><button type="button" data-action="ledger-dialog-close" data-id="ledger-edit-dialog">取消</button></div><p class="muted">条码 ${esc(product.barcode || '—')}；改动写入字段级留痕并实时联动 03/05。原始导入行保持不变。</p><input type="hidden" name="productId" value="${esc(product.productId)}"><div class="ledger-edit-grid"><label>款号<input name="skuCode" value="${esc(product.skuCode || '')}"></label><label>品名<input name="productName" value="${esc(product.productName || '')}" required></label><label>一级品类<select id="ledger-edit-cat1" name="categoryL1"><option value="">不指定</option>${l1.map(item => `<option value="${esc(item.categoryId)}" ${item.categoryId === cat1Id ? 'selected' : ''}>${esc(item.name)}</option>`).join('')}</select></label><label>二级品类<select id="ledger-edit-cat2" name="categoryId"><option value="">不指定</option>${l2.filter(item => !cat1Id || item.parentId === cat1Id).map(item => `<option value="${esc(item.categoryId)}" ${item.categoryId === cat2Id ? 'selected' : ''}>${esc(item.name)}</option>`).join('')}</select></label><label>商品类型<select name="goodsType"><option value="">保留原值（${esc(product.goodsType || '未标注')}）</option><option value="标品">标品</option><option value="非标品">非标品</option></select></label><label>属性<select name="attribute"><option value="">保留原值（${esc(product.attribute || '未标注')}）</option><option value="实物">实物</option><option value="服务">服务</option><option value="课程">课程</option><option value="其他">其他</option></select></label><label>账面数量（件）<input name="bookQty" type="number" min="0" step="0.001" value="${esc(ledgerQtyText(product.ledgerQtyMilli))}" required></label><label>零售价（元）<input name="retailPrice" type="number" min="0" step="0.01" value="${product.retailPriceCents == null ? '' : (product.retailPriceCents / 100).toFixed(2)}"></label><label>会员价（元）<input name="memberPrice" type="number" min="0" step="0.01" value="${product.memberPriceCents == null ? '' : (product.memberPriceCents / 100).toFixed(2)}"></label><label>进货价（元）<input name="costPrice" type="number" min="0" step="0.01" value="${product.costPriceCents == null ? '' : (product.costPriceCents / 100).toFixed(2)}"></label><label>备注<input name="note" value="${esc(product.note || '')}"></label><label class="ledger-edit-reason">修改原因（数量/价格变动必填）<input name="reason" maxlength="2000" placeholder="例如：实盘核对、商品调价"></label></div><div class="actions"><button type="submit" class="primary">保存修改</button><button type="button" data-action="ledger-dialog-close" data-id="ledger-edit-dialog">取消</button></div></form></dialog>`;
  }
  function ledgerCategoryDialogHtml() {
    return '';
  }
  function ledgerCategoryDialogHtmlLegacy() {
    const catNameOf = id => ledgerCategoryTree().find(item => item.categoryId === id)?.name || id;
    const rows = ledgerCategoryTree().map(item => `<tr><td>${esc(item.path || item.name)}</td><td>${esc(item.keywords || '—')}</td><td>${item.confirmed ? '已确认' : '推荐待确认'}</td><td>${esc(({manual:'手工',jd:'京东导入',system:'系统'})[item.sourceName] || item.sourceName || '手工')}</td><td>${item.autoMatchedTo ? (String(item.autoMatchedTo).startsWith('CONFLICT:') ? `冲突待处理：${esc(String(item.autoMatchedTo).slice(9).split(',').map(catNameOf).join(' / '))}` : `自动匹配：${esc(catNameOf(item.autoMatchedTo))}`) : '—'}</td></tr>`).join('');
    return `<dialog id="ledger-category-dialog"><div class="dialog-head"><h2>两级分类管理</h2><button type="button" data-action="ledger-dialog-close" data-id="ledger-category-dialog">关闭</button></div><p class="muted">第一排一级，第二排对应二级；在一级设置名称/款号关键词（逗号分隔），保存后自动匹配未确认的 JD 二级分类，人工确认优先、多匹配标冲突待处理；删除分类前先迁移商品与下级，不删商品、不改历史快照。</p><div class="table-wrap"><table><thead><tr><th>分类层级</th><th>关键词</th><th>状态</th><th>来源</th><th>自动匹配</th></tr></thead><tbody>${rows || '<tr><td colspan="5" class="empty">暂无分类</td></tr>'}</tbody></table></div><form id="ledger-category-create-form" class="entry"><strong>新增分类</strong><label>上一级<select name="parentId"><option value="">无（一级分类）</option>${ledgerLevel1().map(item => `<option value="${esc(item.categoryId)}">${esc(item.name)}</option>`).join('')}</select></label><label>名称<input name="name" maxlength="200" required></label><label>名称/款号关键词<input name="keywords" maxlength="1000"></label><button type="submit">新增</button></form><form id="ledger-category-update-form" class="entry"><strong>改名 / 关键词 / 确认</strong><label>分类<select name="categoryId">${ledgerCategoryOptionList(false)}</select></label><label>名称<input name="name" maxlength="200"></label><label>名称/款号关键词<input name="keywords" maxlength="1000"></label><label>上一级<select name="parentId">${ledgerCategoryOptionList(true)}</select></label><label><input type="checkbox" name="confirmed" value="1"> 人工确认</label><button type="submit">保存分类</button></form><form id="ledger-category-delete-form" class="entry"><strong>删除分类</strong><label>分类<select name="categoryId">${ledgerCategoryOptionList(false)}</select></label><label>迁移至<select name="migrateToCategoryId">${ledgerCategoryOptionList(true)}</select></label><button type="submit">删除并迁移</button></form></dialog>`;
  }
  function renderLedger() {
    const model = models.ledger;
    const allProducts = model?.products || [];
    const products = ledgerFilteredProducts();
    const canEdit = ledgerCanEdit();
    const perm = model?.permission || { unlocked: false, hasPassword: false };
    const issues = Array.isArray(preview?.data?.rowIssues) ? preview.data.rowIssues : null;
    const activeRound = ['open','paused'].includes(model?.round?.state);
    // A search or refresh can shrink the result set while a later page is selected.
    ledgerPage = Math.min(ledgerPage, Math.max(1, Math.ceil(products.length / ledgerPageSize)));
    const first = (ledgerPage - 1) * ledgerPageSize;
    const visible = products.slice(first, first + ledgerPageSize);
    const l1 = ledgerLevel1();
    const l2 = ledgerLevel2(ledgerCatL1);
    const catCount = id => { const mc = ledgerManualCat(id); return allProducts.filter(product => mc ? ledgerManualMatch(product, mc) : ledgerChainOf(product.categoryId).includes(id)).length; };
    const subCount = id => { const mc = ledgerManualCat(id); return allProducts.filter(product => {
      if (mc) return ledgerManualMatch(product, mc);
      const chain = ledgerChainOf(product.categoryId);
      return chain.includes(id) && (!ledgerCatL1 || chain.includes(ledgerCatL1));
    }).length; };
    const columns = ['序号','条码','款号','品名','品类','商品类型','属性','账面数量','零售价','会员价','进货价','备注','操作'];
    const rowHtml = visible.map((product, index) => {
      const compareCells = ledgerView === 'compare'
        ? `<td class="num">${int(product.countedPhysicalUnits)}</td><td class="num">${milli(product.differenceQtyMilli)}</td><td class="col-center">${esc(statusLabel(product))}</td>`
        : '';
      return `<tr data-ledger-product="${esc(product.productId)}"><td class="stock-check">${int(first + index + 1)}</td><td class="code barcode-cell"><figure class="table-barcode">${barcodeFigure(product.barcode)}</figure></td><td class="code">${esc(product.skuCode || '—')}</td><td class="stock-name">${esc(product.productName || '未命名商品')}</td><td title="${esc(product.categoryPath || '')}">${workflowCategory(product.categoryPath || product.categoryName || '未填品类')}</td><td class="col-center">${esc(product.goodsType || '—')}</td><td class="col-center">${esc(product.attribute || '—')}</td><td class="num">${ledgerQtyText(product.ledgerQtyMilli)}</td><td class="num">${ledgerMoneyText(product.retailPriceCents)}</td><td class="num">${ledgerMoneyText(product.memberPriceCents)}</td><td class="num">${ledgerMoneyText(product.costPriceCents)}</td><td>${esc(product.note || '')}</td>${compareCells}<td><button type="button" class="quiet" data-action="ledger-open-edit" data-product-id="${esc(product.productId)}">修改</button></td></tr>`;
    }).join('');
    const compareExtra = ledgerView === 'compare' ? ['本次数量','当前差异','状态'] : [];
    // The operation cell always follows the optional comparison cells.
    const ledgerColumns = [...columns.slice(0, -1), ...compareExtra, columns.at(-1)];
    const colSpan = ledgerColumns.length;
    const issueRows = issues?.map(issue => `<li>第 ${int(issue.rowNumber)} 行 · ${esc(issue.code)} · ${esc(issue.message)}</li>`).join('') || '';
    const pendingCommit = unresolvedLedgerCommit;
    const pendingCommitHtml = pendingCommit ? `<p class="callout" role="status">${esc(pendingCommit.message || '账簿提交状态待确认。')}${pendingCommit.status === 'submitting' ? '' : ` <button type="button" data-action="retry-ledger-commit" class="primary" ${busy ? 'disabled' : ''}>重放原提交请求</button>`}</p>` : '';
    const previewHtml = preview?.data ? `<section class="ledger-review"><h2>导入预览 · ${esc(preview.data.sourceName || 'SaaS 账簿')}</h2><p>共 ${int(preview.data.totalRows)} 行 · 可接收 ${int(preview.data.acceptedRows)} · 待核 ${int(preview.data.pendingRows)} · 重复 ${int(preview.data.duplicateRows)} · 无效 ${int(preview.data.invalidRows)} · 未匹配商品 ${int(preview.data.unknownProducts)}</p><p class="muted">核对项来自导入预览结果。确认后会一并提交待核行；重复与无效行按服务端校验结果排除。</p>${issues === null ? '<p class="warn">预览未返回核对项明细，待核行状态以提交结果为准。</p>' : issues.length ? `<details class="import-errors"><summary>查看 ${int(issues.length)} 条核对项</summary><ul>${issueRows}</ul></details>` : '<p class="muted">无核对项，校验通过。</p>'}${activeRound ? `<p class="callout" role="status">当前轮次「${esc(model.round.name || '未命名盘点')}」${esc(({open:'扫码中',paused:'已扫完',completed:'已结束'})[model.round.state] || model.round.state)}，需先处理该轮次才能提交新账簿。</p>` : ''}${pendingCommitHtml}<div class="actions"><button type="button" data-action="commit-ledger" class="primary" ${activeRound || busy || pendingCommit ? `disabled title="${activeRound ? '请先处理当前轮次' : pendingCommit ? '上一笔提交状态待确认' : '正在提交'}"` : ''}>${pendingCommit ? (pendingCommit.status === 'submitting' ? '提交状态确认中…' : '提交状态待确认') : busy ? '正在提交…' : '确认提交并创建轮次'}</button><button type="button" data-action="discard-ledger-preview" ${busy || pendingCommit ? 'disabled' : ''}>放弃预览</button></div></section>` : '';
    const roundLabel = model?.round ? `当前轮次：${model.round.name || '未命名盘点'} · ${({open:'扫码中',paused:'已扫完',completed:'已结束',void:'已作废'})[model.round.state] || model.round.state}` : '当前没有活动盘点轮次';
    const importLocked = busy || Boolean(pendingCommit);
    const viewTab = (key, label) => `<button type="button" data-action="ledger-view" data-id="${key}" aria-pressed="${ledgerView === key}">${label}</button>`;
    const catButton = (id, label, count, extra = '') => { const _b = `<button type="button" class="cat-btn" data-action="ledger-cat" data-id="${esc(id)}" data-level="${extra}" aria-pressed="${(extra === 'l1' ? ledgerCatL1 : ledgerCatL2) === id}">${esc(label)} <span>${int(count)}</span></button>`; const _manual = id && sharedCategoryTree().find(c => c.categoryId === id)?.sourceName === 'manual'; return _manual ? `<span class="cat-chip">${_b}<button type="button" class="cat-x" data-action="cat-quick-delete" data-id="${esc(id)}" data-name="${esc(label)}" title="删除该自定义分类">×</button></span>` : _b; };
    let bodyHtml = '';
    if (ledgerView === 'detail' || ledgerView === 'logs') {
      const logs = model?.editLogs || [];
      const importIssues = model?.importIssues || [];
      const nameOf = id => allProducts.find(p => p.productId === id)?.productName || id || '—';
      bodyHtml = `<section class="ledger-review"><h2>字段修改留痕</h2><p class="muted">按时间倒序展示修改的时间、字段、前后值与原因；原始导入行不可改写。</p><div class="table-wrap"><table><thead><tr><th>时间</th><th>商品</th><th>字段</th><th>修改前</th><th>修改后</th><th>原因</th></tr></thead><tbody>${logs.map(log => `<tr><td>${esc(time(log.createdAt))}</td><td>${esc(nameOf(log.productId))}</td><td>${esc(log.field)}</td><td>${esc(log.beforeValue ?? '空')}</td><td>${esc(log.afterValue ?? '空')}</td><td><span class="log-reason" data-log-seq="${log.sequence}" data-reason="${esc(log.reason || '')}" title="点击修改原因">${esc(log.reason || '—')}</span></td></tr>`).join('') || '<tr><td colspan="6" class="empty">暂无修改记录。</td></tr>'}</tbody></table></div></section><section class="ledger-review"><h2>原始导入异常行明细</h2><p class="muted">异常行已隔离，不会写入账面；确认跳过仅记录操作员决定，不改写原始行。</p><div class="table-wrap"><table><thead><tr><th>批次来源</th><th>行号</th><th>条码</th><th>行状态</th><th>核对项</th><th>跳过确认</th><th>操作</th></tr></thead><tbody>${importIssues.map(issue => `<tr><td>${esc(issue.sourceName || issue.batchId || '—')}</td><td>${int(issue.rowNumber)}</td><td class="code">${esc(issue.barcode || '—')}</td><td>${esc(issue.rowStatus)}</td><td>${esc((issue.issues || []).map(item => item.message).join('；'))}</td><td>${issue.skipConfirmedAt ? `${esc(time(issue.skipConfirmedAt))} · ${esc(issue.skipReason || '确认跳过')}` : '待确认'}</td><td>${issue.rowStatus === 'accepted' || issue.skipConfirmedAt ? '—' : `<button type="button" data-action="ledger-skip-issue" data-batch-id="${esc(issue.batchId)}" data-row-number="${int(issue.rowNumber)}" ${busy ? 'disabled' : ''}>明确跳过</button>`}</td></tr>`).join('') || '<tr><td colspan="7" class="empty">当前账簿没有异常行。</td></tr>'}</tbody></table></div></section>`;
    } else if (ledgerView === 'imports') {
      const batches = model?.importBatches || [];
      const cmp = model?.batchComparison;
      if (ledgerCompareBatchId && !cmp) ledgerCompareBatchId = '';
      const cmpStatus = { added: '新增', removed: '移除', quantity: '数量变动', price: '价格变动', 'quantity-and-price': '数量与价格变动' };
      const batchOptions = batches.map(batch => `<option value="${esc(batch.batchId)}" ${batch.batchId === ledgerCompareBatchId ? 'selected' : ''}>${esc(time(batch.importedAt))} · ${esc(batch.sourceName)}</option>`).join('');
      const cmpHtml = cmp ? `<section class="ledger-review"><h2>批次对比 · ${esc(cmp.sourceName)}</h2><p class="muted">以该批次冻结快照为基准，与当前账面（含修改）逐商品对比；新增 ${int(cmp.summary.added)} · 移除 ${int(cmp.summary.removed)} · 数量变动 ${int(cmp.summary.quantityChanged)} · 价格变动 ${int(cmp.summary.priceChanged)} · 无变化 ${int(cmp.summary.unchanged)}。</p><div class="table-wrap"><table><thead><tr><th>条码</th><th>品名</th><th>变动类型</th><th>账面数量（原→现）</th><th>零售价（原→现）</th><th>进货价（原→现）</th></tr></thead><tbody>${cmp.rows.map(row => `<tr><td class="code">${esc(row.barcode || '—')}</td><td>${esc(row.productName || '—')}</td><td>${esc(cmpStatus[row.status] || row.status)}</td><td class="num">${ledgerQtyText(row.beforeQtyMilli)} → ${ledgerQtyText(row.afterQtyMilli)}</td><td class="num">${ledgerMoneyText(row.beforeRetailCents)} → ${ledgerMoneyText(row.afterRetailCents)}</td><td class="num">${ledgerMoneyText(row.beforeCostCents)} → ${ledgerMoneyText(row.afterCostCents)}</td></tr>`).join('') || '<tr><td colspan="6" class="empty">该批次快照与当前账面完全一致。</td></tr>'}</tbody></table></div></section>` : '';
      bodyHtml = `<section class="ledger-review"><h2>导入批次记录</h2><p class="muted">来源文件、时间、行数与异常排除均取自导入批次；原始行留痕不随账面修正改变。</p><div class="table-wrap"><table><thead><tr><th>导入时间</th><th>来源文件</th><th>总行数</th><th>接收行数</th><th>待核 / 排除</th><th>异常行</th><th>已跳过 / 待确认</th><th>状态</th><th>操作</th></tr></thead><tbody>${batches.map(batch => `<tr><td>${esc(time(batch.importedAt))}</td><td>${esc(batch.sourceName)}</td><td class="num">${int(batch.rowCount)}</td><td class="num">${int(batch.acceptedRowCount)}</td><td class="num">${int(batch.pendingRowCount)} / ${int(batch.excludedRows)}</td><td class="num">${int(batch.issueRows)}</td><td class="num">${int(batch.skippedRows)} / ${int(batch.unskippedRows)}</td><td>${esc(({committed:'已提交',pending:'待提交',preview:'预览',failed:'失败'})[batch.status] || batch.status)}</td><td><button type="button" class="quiet" data-action="ledger-batch-compare" data-id="${esc(batch.batchId)}">查看明细</button></td></tr>`).join('') || '<tr><td colspan="9" class="empty">暂无导入批次。</td></tr>'}</tbody></table></div></section>${batches.length ? `<form id="ledger-compare-form" class="entry"><label>选择导入批次与当前账面对比<select id="ledger-compare-batch" name="batchId" required><option value="">请选择批次</option>${batchOptions}</select></label><button type="submit" ${busy ? 'disabled' : ''}>对比当前账面</button>${ledgerCompareBatchId ? '<button type="button" data-action="ledger-compare-clear" class="quiet">清除对比</button>' : ''}</form>${cmpHtml}` : ''}`;
    } else {
      bodyHtml = `<div class="cat-row cat-buttons" role="group" aria-label="一级分类"><span class="cat-label">一级品类</span>${catButton('', '全部', allProducts.length, 'l1')}${l1.map(item => catButton(item.categoryId, item.name, catCount(item.categoryId), 'l1')).join('')}${catInlineAddHtml('l1')}</div>${ledgerCatL1 ? `<div class="cat-row cat-buttons" role="group" aria-label="二级分类"><span class="cat-label">二级品类</span>${catButton('', '全部二级', allProducts.length, 'l2')}${l2.map(item => catButton(item.categoryId, item.name, subCount(item.categoryId), 'l2')).join('')}${catInlineAddHtml('l2')}</div>` : ''}<div class="table-wrap stock-table ledger-table"><table><thead><tr>${ledgerColumns.map(col => `<th${['账面数量','零售价','会员价','进货价','本次数量','当前差异'].includes(col) ? ' class="num"' : ''}>${col}</th>`).join('')}</tr></thead><tbody>${rowHtml || `<tr><td colspan="${colSpan}" class="empty">${allProducts.length ? '当前筛选下没有商品' : '暂无账面商品行；可选择京东 SaaS .xlsx 文件生成预览。'}</td></tr>`}</tbody></table></div><div class="ledger-pager">${ledgerPagerHtml(products.length, products.length ? first + 1 : 0, Math.min(first + ledgerPageSize, products.length))}</div>`;
    }
    const importControls = `<div class="ledger-controls"><form id="ledger-form" class="entry"><button type="button" class="primary" data-action="choose-ledger-file" ${importLocked ? 'disabled' : ''}>选择京东 Excel</button>
      <input id="ledger-file" name="file" type="file" accept=".xlsx" data-import-file ${lastLedgerFile ? '' : 'required'} ${importLocked ? 'disabled' : ''} hidden>
      ${lastLedgerFile ? `<span class="workflow-context">${esc(lastLedgerFile.name)}</span>` : ''}<button type="submit" ${importLocked ? 'disabled' : ''} ${lastLedgerFile ? '' : 'hidden'}>重新预览</button></form></div>`;
    const ledgerHeading = workflowHeading('ledger-title','账面库存',activeRound ? roundLabel : '选择京东导出的 Excel，预览并确认后开始扫码。',
      activeRound ? workflowMore('ledger-import-more','导入新账面',importControls) + (model.round.state === 'paused'
        ? '<button type="button" class="primary" data-action="reconciliation">去核对差异</button>'
        : '<button type="button" class="primary" data-action="scan">继续扫码</button>') : '');
    const ledgerViews = '<span class="ledger-view-tabs">' + viewTab('compare','账面与实盘比对')+viewTab('logs','改动记录')+viewTab('imports','导入记录') + '</span>';
    const searchLedger = `<div class="filter-bar ledger-toolbar workflow-query"><form id="ledger-search-form" class="page-search" role="search"><input id="ledger-search-text" name="query" type="search" aria-label="搜索账面库存" value="${esc(ledgerQuery)}" placeholder="品名、款号或条码"><button type="submit">搜索</button>${ledgerQuery ? '' : ''}</form>
      <label class="ledger-status-filter">状态<select id="ledger-stock-filter"><option value=""${!ledgerStockFilter?' selected':''}>全部状态</option><optgroup label="库存状态"><option value="stock"${ledgerStockFilter==='stock'?' selected':''}>账面有货</option><option value="zero"${ledgerStockFilter==='zero'?' selected':''}>账面为 0</option><option value="member"${ledgerStockFilter==='member'?' selected':''}>会员价待补</option></optgroup><optgroup label="商品类型"><option value="type:标品"${ledgerStockFilter==='type:标品'?' selected':''}>标品</option><option value="type:非标品"${ledgerStockFilter==='type:非标品'?' selected':''}>非标品</option></optgroup><optgroup label="商品属性"><option value="attr:实物"${ledgerStockFilter==='attr:实物'?' selected':''}>实物</option><option value="attr:服务"${ledgerStockFilter==='attr:服务'?' selected':''}>服务</option><option value="attr:课程"${ledgerStockFilter==='attr:课程'?' selected':''}>课程</option><option value="attr:其他"${ledgerStockFilter==='attr:其他'?' selected':''}>其他</option></optgroup></select></label>
      <span class="workflow-context">${int(products.length)} 款</span></div>`;
    byId('ledger').innerHTML = `${ledgerHeading}
      ${activeRound ? '' : importControls}${previewHtml}
      ${allProducts.length || ledgerView !== 'book' ? `<div class="ledger-tabs tab-row" role="group" aria-label="账面库存视图">${viewTab('book','商品账面')}${ledgerViews}</div>${['book','compare'].includes(ledgerView) ? searchLedger : ''}` : ''}
      ${allProducts.length || ledgerView !== 'book' ? bodyHtml : ''}${ledgerPermissionDialogHtml()}${ledgerEditDialogHtml()}${ledgerCategoryDialogHtml()}`;
    reorderProductColumns(byId('ledger').querySelector('.ledger-table table'));
    mountHeaderCategory('ledger', byId('ledger').querySelector('.ledger-table table'), models.ledger?.categoryTree || [], ledgerCatL2 || ledgerCatL1, renderLedger);
  }

  function archiveEventRows(data) {
    const events = data?.archiveSnapshot?.events;
    if (!events || typeof events !== 'object') return [];
    const productNames = new Map((data.archiveSnapshot.productSnapshots || []).map(product => [product.productId, product.productName]));
    const groups = [
      ['countEvents','盘点 / 扫码'], ['businessEvents','营业 / 挂单'], ['serviceEvents','服务项'],
      ['reviewEvents','审核'], ['locationTransferEvents','货位转移'], ['noteEvents','备注'], ['inventoryBalanceEvents','库存 posting']
    ];
    const list = [];
    for (const [key, label] of groups) for (const event of Array.isArray(events[key]) ? events[key] : []) {
      const occurred = event.occurredAt || event.physicalAt || event.recordedAt || event.createdAt || '';
      const type = event.decision || event.reviewStatus || event.movementType || event.eventType || label;
      const frozenProductName = event.productName || productNames.get(event.productId);
      const content = [frozenProductName, event.productId && `商品 ${event.productId}`, event.barcodeRaw && `条码 ${event.barcodeRaw}`, event.physicalQtyUnits != null && `${event.physicalQtyUnits} 件`, event.previousQuantityUnits != null && `原数量 ${event.previousQuantityUnits}`, event.newQuantityUnits != null && `新数量 ${event.newQuantityUnits}`, event.mark && `标记 ${event.mark}`, Array.isArray(event.tags) && event.tags.length ? `标签 ${event.tags.join('、')}` : '', event.reason || event.reviewNote, event.pendingReason, event.resolutionState && ({open:'待处理',sold:'已成交',cancelled:'已取消'})[event.resolutionState], event.scopeType && `范围 ${event.scopeType}:${event.scopeId || ''}`, event.sourceLocationId && `来源货位 ${event.sourceLocationId}`, event.targetLocationId && `目标货位 ${event.targetLocationId}`, event.noteText || event.note || event.evidenceNote].filter(Boolean).join(' · ');
      list.push({ occurred, label, type, content:content || '冻结事件未提供更多内容', id:event.eventId || event.reviewId || '' });
    }
    return list.sort((a,b)=>String(a.occurred).localeCompare(String(b.occurred)));
  }
  async function refreshSelectedArchiveIfNeeded() {
    if (!selectedArchiveId) return;
    try {
      const round = await roundData(selectedArchiveId);
      selectedArchiveModel = round?.archiveSnapshot?.pageSnapshots?.records || null;
      selectedArchiveRound = round;
      selectedArchiveReconcile = null;
      try {
        const response = await window.shishu.readModel({ view:'reconcile', roundId:selectedArchiveId });
        if (Number.isSafeInteger(response?.revision)) revision = Math.max(revision, response.revision);
        if (response?.ok) selectedArchiveReconcile = response.data;
      } catch (error) { selectedArchiveReconcile = null; }
      if (!selectedArchiveModel || !round?.archiveSnapshot?.events) {
        feedback('历史冻结详情不可用：readRound 缺少 archiveSnapshot.pageSnapshots.records 或 archiveSnapshot.events。', true);
      }
    } catch (error) {
      selectedArchiveModel = null;
      selectedArchiveRound = null;
      selectedArchiveReconcile = null;
      feedback(`历史快照读取失败：${error.message}`, true);
    }
  }
  async function openArchive(archiveId) {
    selectedArchiveId = archiveId;
    selectedArchiveModel = null;
    selectedArchiveRound = null;
    selectedArchiveReconcile = null;
    recordsDetailTab = 'summary'; recordsLedgerQuery=''; recordsLedgerL1=''; recordsLedgerL2=''; recordsLedgerMulti=[];
    try {
      await refreshSelectedArchiveIfNeeded();
      renderRecords();
    } catch (error) { feedback(`历史读取失败：${error.message}`, true); }
  }
  async function exportRecordsWorkbook(roundId) {
    if (!roundId) return;
    const result = await mutate('exportReport', { kind:'round-workbook', roundId, confirmed:true,
      scope:{ template:'records-six' } }, '已导出轮次工作簿（六表）。');
    if (result?.fileName) feedback(`已导出：${result.fileName}`);
  }
  function recordsRow(roundId) {
    return (models.records?.rounds || []).find(item => String(item.roundId) === String(roundId)) || null;
  }
  function recordsMoneyCell(cents, amountState) {
    if (cents == null) return amountState && amountState !== 'known' ? '待补价' : '—';
    const suffix = amountState && amountState !== 'known' ? ' <small class="muted">含待补价项</small>' : '';
    return `${esc(money(cents))}${suffix}`;
  }
  function recordsLedgerPath(product, page) {
    return String(product.categoryPath || product.categoryName || page.ledgerItems?.[product.productId]?.sourceCategory || '未分类').split('/').map(x=>x.trim()).filter(Boolean).join('/') || '未分类';
  }
  function recordsLedgerTree(page) {
    const map=new Map();
    for(const product of page?.products || []){
      const [root,...rest]=recordsLedgerPath(product,page).split('/');
      map.set(root,{categoryId:root,name:root,parentId:null});
      if(rest.length){const id=root+'/'+rest.join('/');map.set(id,{categoryId:id,name:rest.join('/'),parentId:root});}
    }
    return [...map.values()];
  }
  function recordsLedgerTabHtml() {
    const archive = selectedArchiveRound?.archiveSnapshot;
    const page = archive?.pageSnapshots?.ledger;
    if (!page) return '<p class="callout" role="status">该归档缺少账面库存冻结快照。</p>';
    const profiles = new Map((archive.productSnapshots || []).map(item => [item.productId, item]));
    const allProducts = page.products || [];
    const tree = recordsLedgerTree(page);
    const selected = recordsLedgerMulti.length ? recordsLedgerMulti : [recordsLedgerL2 || recordsLedgerL1].filter(Boolean);
    const query=recordsLedgerQuery.toLocaleLowerCase();
    const products=allProducts.filter(product=>{
      const path=recordsLedgerPath(product,page);
      return (!selected.length||selected.some(id=>path===id||path.startsWith(id+'/'))) &&
        (!query||[product.productName, product.barcode, product.skuCode,path].some(v=>String(v||'').toLocaleLowerCase().includes(query)));
    });
    const chip=(id,label,level,active)=>`<button type="button" class="cat-btn" data-action="records-ledger-cat" data-id="${esc(id)}" data-level="${level}" aria-pressed="${active}">${esc(label)}</button>`;
    const filterHtml=`<div class="filter-bar workflow-query"><form id="records-ledger-filter-form" class="page-search" role="search"><input name="q" type="search" aria-label="搜索历史账面" placeholder="品名、款号或条码" value="${esc(recordsLedgerQuery)}"><button type="submit">搜索</button></form><button type="button" data-action="records-ledger-clear">清除筛选</button><span class="workflow-context">${int(products.length)} / ${int(allProducts.length)} 款</span></div><div class="cat-row cat-buttons" id="records-ledger-cats"><span class="cat-label">一级品类</span>${chip('','全部','l1',!recordsLedgerL1&&!recordsLedgerMulti.length)}${tree.filter(x=>!x.parentId).map(x=>chip(x.categoryId,x.name,'l1',recordsLedgerL1===x.categoryId)).join('')}</div>${recordsLedgerL1?`<div class="cat-row cat-buttons"><span class="cat-label">二级品类</span>${chip('','全部二级','l2',!recordsLedgerL2)}${tree.filter(x=>x.parentId===recordsLedgerL1).map(x=>chip(x.categoryId,x.name,'l2',recordsLedgerL2===x.categoryId)).join('')}</div>`:''}`;
    const rows = products.map((product, index) => {
      const ledger = page.ledgerItems?.[product.productId] || {};
      const profile = product.productAttributes || profiles.get(product.productId) || {};
      const meta = profile.metadata || {};
      const kind = product.productKind;
      const goodsType = product.goodsType || meta.goodsType || (kind === 'service' ? '服务' : '—');
      const attribute = product.attribute || meta.attribute || (kind === 'service' ? '服务' : kind === 'unknown' ? '其他' : '实物');
      const memberCents = meta.memberPriceDecimal != null
        ? Math.round(Number(meta.memberPriceDecimal) * 100) : null;
      return `<tr data-product-id="${esc(product.productId)}"><td class="stock-check">${int(index + 1)}</td><td class="code">${esc(product.barcode || '—')}</td><td class="code">${esc(product.skuCode || ledger.skuCode || '—')}</td><td class="stock-name">${esc(product.productName || '未命名商品')}</td><td title="${esc(product.categoryPath || '')}">${esc(product.categoryPath || product.categoryName || ledger.sourceCategory || '未填品类')}</td><td>${esc(goodsType || '—')}</td><td>${esc(attribute || '—')}</td><td class="num">${milli(product.ledgerQtyMilli)}</td><td class="num">${product.retailPriceCents == null ? '—' : esc(money(product.retailPriceCents))}</td><td class="num">${memberCents == null ? '—' : esc(money(memberCents))}</td><td class="num">${product.costPriceCents == null ? '—' : esc(money(product.costPriceCents))}</td><td>${esc(meta.note || '')}</td></tr>`;
    }).join('');
    const columns = ['序号','条码','款号','品名','品类','商品类型','属性','账面数量','零售价','会员价','进货价','备注'];
    return `<section class="ledger-review"><h2>账面库存 · 冻结快照（只读）</h2>${filterHtml}<div class="table-wrap stock-table ledger-table"><table><thead><tr>${columns.map(col => `<th${['账面数量','零售价','会员价','进货价'].includes(col) ? ' class="num"' : ''}>${col}</th>`).join('')}</tr></thead><tbody>${rows || '<tr><td colspan="12" class="empty">冻结账面库存为空。</td></tr>'}</tbody></table></div></section>`;
  }
  function recordsScanTabHtml() {
    const archive = selectedArchiveRound?.archiveSnapshot;
    const page = archive?.pageSnapshots?.scan;
    if (!page) return '<p class="callout" role="status">该归档缺少扫码记录冻结快照。</p>';
    let entries = Array.isArray(page.scanFlow) ? page.scanFlow.slice() : null;
    let summary = page.scanSummary || null;
    if (!entries) {
      const names = new Map((archive.productSnapshots || []).map(item => [item.productId, item]));
      const events = (archive.events?.countEvents || []).slice().sort((a, b) => String(a.recordedAt || a.occurredAt || '').localeCompare(String(b.recordedAt || b.occurredAt || '')));
      entries = events.map((event, index) => {
        const product = names.get(event.productId) || {};
        return {
          seq: index + 1, barcodeRaw: event.barcodeRaw || event.barcode_raw || '', skuCode: product.skuCode || '—',
          productName: product.productName || '—', categoryPath: product.metadata?.categoryPath || '',
          bookQtyMilli: null, quantity: event.physicalQtyUnits ?? event.quantityUnits ?? 0, cumulativeQty: '',
          differenceQtyMilli: null, retailPriceCents: null, costPriceCents: null,
          status: event.eventType || event.event_type || '', note: '', occurredAt: event.occurredAt || event.occurred_at || ''
        };
      }).reverse();
      summary = { scanCount: entries.filter(entry => entry.status !== 'reverse').length, physicalUnits: entries.reduce((sum, entry) => sum + (entry.status !== 'reverse' ? Number(entry.quantity || 0) : 0), 0) };
    }
    const columns = ['序号','条码','款号','品名','品类','账面数量','本次数量','同码累计','当前差异','零售价','进货价','状态','备注','时间','操作'];
    const allCats = [...new Set(entries.map(e => String(e.categoryPath || '').split('/')[0]).filter(Boolean))];
    const qText = recordsScanQuery.trim().toLowerCase();
    const shown = entries.filter(entry => {
      if (recordsScanCat && String(entry.categoryPath || '').split('/')[0] !== recordsScanCat) return false;
      if (!qText) return true;
      return [entry.barcodeRaw, entry.skuCode, entry.productName, entry.categoryPath, entry.status, entry.note].some(v => String(v || '').toLowerCase().includes(qText));
    });
    const scanFilterHtml = `<div class="filter-bar records-scan-filter"><form id="records-scan-filter-form" class="page-search" role="search"><input id="records-scan-q" name="q" type="search" aria-label="搜索扫码记录" placeholder="条码、款号、品名、品类" value="${esc(recordsScanQuery)}"><button type="submit">搜索</button>${recordsScanQuery ? '<button type="button" data-action="records-scan-filter-reset">清除</button>' : ''}</form><div class="cat-row cat-buttons" role="group" aria-label="品类筛选"><span class="cat-label">品类</span><button type="button" class="cat-btn${recordsScanCat ? '' : ' active'}" data-action="records-scan-cat" data-id="" aria-pressed="${!recordsScanCat}">全部 <b>${int(entries.length)}</b></button>${allCats.map(c => `<button type="button" class="cat-btn${recordsScanCat === c ? ' active' : ''}" data-action="records-scan-cat" data-id="${esc(c)}" aria-pressed="${recordsScanCat === c}">${esc(c)}</button>`).join('')}</div><span class="muted">显示 ${int(shown.length)} / ${int(entries.length)} 条</span></div>`;
    const rows = shown.map(entry => {
      const deleted = Boolean(entry.deletedAt);
      return `<tr><td>${int(entry.seq)}</td><td class="code">${esc(entry.barcodeRaw || '—')}</td><td class="code">${esc(entry.skuCode || '—')}</td><td class="stock-name">${esc(entry.productName || '—')}</td><td>${esc(entry.categoryPath || '未分类')}</td><td class="num">${milli(entry.bookQtyMilli)}</td><td class="num">${int(entry.quantity)}</td><td class="num">${entry.cumulativeQty === '' ? '—' : int(entry.cumulativeQty)}</td><td class="num">${entry.differenceQtyMilli == null ? '—' : milli(entry.differenceQtyMilli)}</td><td class="num">${entry.retailPriceCents == null ? '—' : esc(money(entry.retailPriceCents))}</td><td class="num">${entry.costPriceCents == null ? '—' : esc(money(entry.costPriceCents))}</td><td>${esc(entry.status || (deleted ? '已删除' : ''))}${deleted ? ' <small class="muted">已删除</small>' : ''}</td><td>${esc(entry.note || '')}</td><td>${esc(time(entry.occurredAt))}</td><td><span class="muted">只读</span></td></tr>`;
    }).join('');
    const summaryText = summary ? `扫码次数 ${int(summary.scanCount)} · 扫码件数 ${int(summary.physicalUnits)}${summary.deletedCount ? ` · 已删除 ${int(summary.deletedCount)} 条` : ''}` : '冻结摘要未提供';
    return `<section class="ledger-review"><h2>扫码记录 · 冻结快照（只读）</h2><p class="muted">复用 03 扫码录入的 15 列流水表呈现（操作列只读）；共 ${int(entries.length)} 条，${esc(summaryText)}。不从当前扫码表重算。</p>${scanFilterHtml}<div class="table-wrap"><table class="scan-table scan-flow-table"><thead><tr>${columns.map(col => `<th${['账面数量','本次数量','同码累计','当前差异','零售价','进货价'].includes(col) ? ' class="num"' : ['序号','状态','商品类型','属性'].includes(col) ? ' class="col-center"' : ''}>${col}</th>`).join('')}</tr></thead><tbody>${rows || '<tr><td colspan="15" class="empty">冻结扫码记录为空。</td></tr>'}</tbody></table></div></section>`;
  }
  function reconcileRowsFromArchive() {
    const source = selectedArchiveReconcile || selectedArchiveRound?.archiveSnapshot?.pageSnapshots?.reconcile || {};
    return { source, rows: Array.isArray(source.products) ? source.products : [] };
  }
  function reconcileRowCells(row) {
    const qty = (value, empty = '—') => value == null ? empty : milli(value);
    const moneyCell = cents => cents == null ? '—' : esc(money(cents));
    const mark = [row.mark, ...(Array.isArray(row.tags) ? row.tags : [])].filter(Boolean).join('、');
    const checked = row.isReviewed ? '已核对' : row.requiresReview ? '待核对' : '无需核对';
    return `<tr><td>${int(row.rowNumber)}</td><td class="code">${esc(row.barcode || '—')}</td><td class="code">${esc(row.skuCode || '—')}</td><td class="stock-name">${esc(row.productName || '—')}</td><td title="${esc(row.categoryPath || '')}">${esc(row.categoryPath || [row.categoryLevel1, row.categoryLevel2].filter(Boolean).join(' / ') || '未分类')}</td><td class="num">${qty(row.displayBookQtyMilli ?? row.bookQtyMilli)}</td><td class="num">${row.physicalQtyUnits == null ? '未核实' : int(row.physicalQtyUnits)}</td><td class="num">${qty(row.differenceQtyMilli, '未核实')}</td><td class="num">${moneyCell(row.retailPriceCents)}</td><td class="num">${moneyCell(row.retailDifferenceCents)}</td><td class="num">${moneyCell(row.costPriceCents)}</td><td class="num">${moneyCell(row.costDifferenceCents)}</td><td>${esc(row.status || '—')}</td><td>${esc(row.processingHint || '—')}</td><td>${esc(mark || '—')}</td><td>${esc(row.note || '')}</td><td>${esc(checked)}</td></tr>`;
  }
  function recordsReconcileTabHtml() {
    const { source, rows } = reconcileRowsFromArchive();
    const columns = source.columns || ['序号','条码','款号','品名','品类','账面数量','实盘数量','差异','零售价','差异金额','进货价','差异成本','状态','处理提示','异常标注','备注','核对'];
    const body = rows.map(reconcileRowCells).join('');
    return `<section class="ledger-review"><h2>差异明细 · 冻结快照（只读）</h2><p class="muted">复用 05 差异对账的 17 列明细只读呈现；数据来自结轮冻结的 reconcileSnapshot，不读取当前审核/备注/实盘变化。共 ${int(rows.length)} 行。</p><div class="table-wrap"><table class="records-reconcile-table"><thead><tr>${columns.map(col => `<th${['账面数量','实盘数量','差异','零售价','差异金额','进货价','差异成本'].includes(col) ? ' class="num"' : ''}>${esc(col)}</th>`).join('')}</tr></thead><tbody>${body || '<tr><td colspan="17" class="empty">冻结差异明细为空。</td></tr>'}</tbody></table></div></section>`;
  }
  function recordsSummaryTabHtml() {
    const { source } = reconcileRowsFromArchive();
    const summary = source.reconcileSummary || selectedArchiveReconcile?.reconcileSummary || null;
    if (!summary) return '<p class="callout" role="status">该归档未包含冻结的差异汇总数据（reconcileSummary），无法展示分类汇总；请查看差异明细冻结快照。</p>';
    const units = value => value == null ? '—' : Number(value).toLocaleString('zh-CN', { maximumFractionDigits:3 });
    const amountText = (cents, pending) => cents == null ? '—' : `${esc(money(cents))}${pending ? ` <small class="muted">待补价 ${int(pending)} 项</small>` : ''}`;
    const summaryRow = (label, row) => `<tr><td><strong>${esc(label)}</strong></td><td class="num">${int(row.skuCount)}</td><td class="num">${units(row.bookUnits)}</td><td class="num">${units(row.physicalUnits)}</td><td class="num">${units(row.differenceUnits)}</td><td class="num">${amountText(row.retailDifferenceCents, row.retailPendingCount)}</td><td class="num">${amountText(row.costDifferenceCents, row.costPendingCount)}</td></tr>`;
    const totals = summary.totals || summary.totalRow || {};
    const categoryRows = (summary.rows || []).map(row => `<tr><td>${esc(row.categoryLabel)}</td><td class="num">${int(row.skuCount)}</td><td class="num">${units(row.bookUnits)}</td><td class="num">${units(row.physicalUnits)}</td><td class="num">${units(row.differenceUnits)}</td><td class="num">${amountText(row.retailDifferenceCents, row.retailPendingCount)}</td><td class="num">${amountText(row.costDifferenceCents, row.costPendingCount)}</td></tr>`).join('');
    const gain = summary.gainLoss?.gain, loss = summary.gainLoss?.loss;
    return `<section class="ledger-review"><h2>差异汇总 · 冻结快照（只读）</h2><p class="muted">口径：${esc(summary.scopeLabel || '整轮实物')}；服务/未知属性项单独列示，不混入普通盘盈盘亏。</p><div class="table-wrap"><table class="records-summary-table"><thead><tr><th>汇总</th><th class="num">SKU 数</th><th class="num">账面件数</th><th class="num">实盘件数</th><th class="num">差异件数</th><th class="num">零售差异金额</th><th class="num">进货差异成本</th></tr></thead><tbody>${summaryRow('合计', totals)}${gain ? summaryRow('盘盈合计', gain) : ''}${loss ? summaryRow('盘亏合计', loss) : ''}</tbody></table></div><h3>分类汇总</h3><div class="table-wrap"><table class="records-summary-table"><thead><tr><th>分类</th><th class="num">SKU 数</th><th class="num">账面件数</th><th class="num">实盘件数</th><th class="num">差异件数</th><th class="num">零售差异金额</th><th class="num">进货差异成本</th></tr></thead><tbody>${categoryRows || '<tr><td colspan="7" class="empty">无分类汇总行。</td></tr>'}</tbody></table></div><h3>待处理 / 排除项</h3><div class="table-wrap"><table class="records-summary-pending"><thead><tr><th>项目</th><th class="num">SKU 数</th><th>说明</th></tr></thead><tbody><tr><td>漏扫未核实</td><td class="num">${int(summary.unconfirmedMissing?.skuCount)}</td><td>账面 ${units(summary.unconfirmedMissing?.bookUnits)} 件，实盘未核实前不伪造为 0</td></tr><tr><td>陌生商品</td><td class="num">${int(summary.strangers?.skuCount)}</td><td>实盘 ${units(summary.strangers?.physicalUnits)} 件，不混入普通盘盈</td></tr><tr><td>服务 / 排除项</td><td class="num">${int(summary.serviceExcluded?.skuCount)}</td><td>账面 ${units(summary.serviceExcluded?.bookUnits)} 件，不计入实物合计</td></tr><tr><td>属性待确认</td><td class="num">${int(summary.pendingAttribute?.skuCount)}</td><td>需先在商品类型/属性确认后再参与实物差异</td></tr></tbody></table></div></section>`;
  }
  function recordsDetailHtml() {
    const row = recordsRow(selectedArchiveId);
    const archive = selectedArchiveRound?.archiveSnapshot;
    if (!row) return '';
    const tabs = [['summary','差异汇总'],['ledger','账面库存'],['scan','扫码记录'],['reconcile','差异明细']];
    const content = !archive ? '<p class="callout" role="status">正在读取冻结快照或快照不可用。</p>'
      : recordsDetailTab === 'ledger' ? recordsLedgerTabHtml()
        : recordsDetailTab === 'scan' ? recordsScanTabHtml()
          : recordsDetailTab === 'reconcile' ? recordsReconcileTabHtml()
            : recordsSummaryTabHtml();
    return `<div class="records-toolbar"><button type="button" data-action="records-list">← 返回盘点记录列表</button><strong>${esc(row.name)} · ${esc(row.date || '')}</strong><span class="muted">已结束 · 历史冻结快照只读</span><span class="records-toolbar-actions"><button type="button" class="primary" data-action="records-export" data-round-id="${esc(row.roundId)}">导出 Excel（六表）</button>${workflowMore('records-archive-more','更多操作',`${row.canReopen ? `<button type="button" data-action="records-reopen" data-round-id="${esc(row.roundId)}">重开盘点</button>` : ''}<button type="button" class="quiet" data-action="delete-archive" data-archive-id="${esc(row.roundId)}" ${archive?.archiveId ? '' : 'disabled'}>移除此条历史</button>`)}</span></div><div class="tab-row" role="tablist" aria-label="盘点记录详情标签">${tabs.map(([key,label]) => `<button type="button" role="tab" aria-selected="${recordsDetailTab === key}" aria-pressed="${recordsDetailTab === key}" data-action="records-tab" data-tab="${key}">${label}</button>`).join('')}</div>${content}`;
  }
  function recordsReopenDialogHtml() {
    const row = recordsRow(recordsReopenTarget);
    if (!row) return '';
    return `<dialog id="records-reopen-dialog"><form id="records-reopen-form" class="ledger-edit-form"><div class="dialog-head"><h2>重开最近一次已结束盘点</h2><button type="button" data-action="records-reopen-close">取消</button></div><p class="muted">即将重开：<strong>${esc(row.name)}</strong>。仅无活动轮时可重开最近一次已结束盘点；旧版本及其冻结快照保留在记录列表；02 实际库存维持当前值，直到新版本再次结束前不变。</p><input type="hidden" name="roundId" value="${esc(row.roundId)}"><div class="actions"><button type="submit" class="primary">确认重开</button><button type="button" data-action="records-reopen-close">取消</button></div></form></dialog>`;
  }
  async function submitRecordsReopen(event) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.target);
    const roundId = String(data.get('roundId') || '');
    const row = recordsRow(roundId);
    if (!row) { feedback('所选盘点记录不存在或已刷新。', true); return; }
    recordsReopenTarget = '';
    ledgerCloseDialog('records-reopen-dialog');
    const result = await mutate('reopenRound', { roundId }, `已重开「${row.name}」为新版本（扫码中）；旧版本保留，02 实际库存再次结束前不变。`);
    if (result) {
      selectedArchiveId = '';
      selectedArchiveModel = null;
      selectedArchiveRound = null;
      selectedArchiveReconcile = null;
      renderRecords();
      feedback(`已重开为「${result.roundName || result.name}」（${result.roundId}），旧版本保留；02 实际库存再次结束前不变。`);
    }
  }
  function renderRecords() {
    const model = models.records;
    const rounds = model?.rounds || [];
    if (selectedArchiveId && !recordsRow(selectedArchiveId)) {
      selectedArchiveId = '';
      selectedArchiveModel = null;
      selectedArchiveRound = null;
      selectedArchiveReconcile = null;
    }
    if (!selectedArchiveId) {
      const query = recordsQuery.trim().toLowerCase();
      const status = recordsStatusFilter;
      const visible = rounds.filter(row => {
        if (status && row.state !== status) return false;
        const date = String(row.date || '').slice(0, 10);
        if (recordsDateFrom && (!date || date < recordsDateFrom)) return false;
        if (recordsDateTo && (!date || date > recordsDateTo)) return false;
        if (query && ![row.name, row.roundId, row.statusLabel, row.date].some(value => String(value || '').toLowerCase().includes(query))) return false;
        return true;
      });
      const listRows = visible.map((row, rowIdx) => {
        const statusText = row.state === 'open' ? '扫码中' : row.state === 'paused' ? '已扫完' : '已结束';
        const activeActions = `<button type="button" class="primary" data-action="records-continue">继续盘点</button><button type="button" data-action="records-go-reconcile">去对账</button>`;
        const doneActions = `<button type="button" class="primary" data-action="open-archive" data-archive-id="${esc(row.roundId)}">查看详情</button><button type="button" data-action="records-export" data-round-id="${esc(row.roundId)}">导出盘点数据</button>${row.canReopen ? `<button type="button" data-action="records-reopen" data-round-id="${esc(row.roundId)}">重开盘点</button>` : ''}`;
        return `<tr class="record-row record-${esc(row.state)}"><td class="stock-name">${esc(row.name)}</td><td>${esc(row.date || '—')}</td><td title="${esc(row.roundId)}">第 ${int(visible.length - rowIdx)} 轮</td><td>${esc(statusText)}</td><td class="num">${int(row.scanCount)}</td><td class="num">${milli(row.bookQtyMilli)}</td><td class="num">${int(row.actualUnits)}</td><td class="num">${int(row.differenceItemCount)}</td><td class="num">${recordsMoneyCell(row.retailDifferenceCents, row.amountState)}</td><td class="num">${recordsMoneyCell(row.costDifferenceCents, row.amountState)}</td><td class="record-actions"><div class="record-action-group">${row.active ? activeActions : doneActions}</div></td></tr>`;
      }).join('');
      const emptyRows = `<tr><td colspan="11" class="empty">${rounds.length ? '没有符合当前搜索 / 状态 / 日期筛选的盘点记录。' : '暂无盘点记录；导入账簿并创建轮次后会显示在这里。'}</td></tr>`;
      const columns = ['盘点名称','盘点日期','轮次','状态','扫描次数','账面件数','实盘件数','差异项','差异金额（零售）','差异成本（进货）','操作'];
      byId('records').innerHTML = `${workflowHeading('records-title','盘点记录',`共 ${int(rounds.length)} 轮`)}
        <div class="filter-bar records-filters workflow-query"><form id="records-search-form" class="page-search" role="search"><input id="records-search-text" name="query" type="search" aria-label="搜索盘点记录" value="${esc(recordsQuery)}" placeholder="搜索盘点名称、轮次或状态"><button type="submit">搜索</button></form>
        ${workflowMore('records-more-filters','筛选记录',`<label>状态<select id="records-status" aria-label="按状态筛选盘点记录"><option value="">全部状态</option><option value="open" ${recordsStatusFilter === 'open' ? 'selected' : ''}>扫码中</option><option value="paused" ${recordsStatusFilter === 'paused' ? 'selected' : ''}>已扫完</option><option value="completed" ${recordsStatusFilter === 'completed' ? 'selected' : ''}>已结束</option></select></label><label>开始日期<input id="records-date-from" type="date" value="${esc(recordsDateFrom)}"></label><label>结束日期<input id="records-date-to" type="date" value="${esc(recordsDateTo)}"></label><button type="button" class="quiet" data-action="records-filter-reset">重置筛选</button>`,Boolean(recordsStatusFilter || recordsDateFrom || recordsDateTo))}</div><div class="table-wrap round-list-table records-11col"><table><thead><tr>${columns.map(col => `<th${col.includes('件数') || col === '扫描次数' || col === '差异项' || col.includes('金额') || col.includes('成本') ? ' class="num"' : ''}>${col}</th>`).join('')}</tr></thead><tbody>${listRows || emptyRows}</tbody></table></div>${recordsReopenDialogHtml()}`;
      if (recordsReopenTarget) ledgerOpenDialog('records-reopen-dialog');
      return;
    }
    byId('records').innerHTML = recordsDetailHtml() + recordsReopenDialogHtml();
    if(recordsDetailTab==='ledger'){
      const table=byId('records').querySelector('.ledger-table table');
      const tree=recordsLedgerTree(selectedArchiveRound?.archiveSnapshot?.pageSnapshots?.ledger);
      if(table){
        reorderProductColumns(table);
        window.ShishuCategoryFilter?.mount(table,tree,recordsLedgerMulti.length?recordsLedgerMulti:[recordsLedgerL2||recordsLedgerL1].filter(Boolean),ids=>{
          const id=ids.length===1?ids[0]:'', item=tree.find(x=>x.categoryId===id);
          recordsLedgerMulti=ids.length>1?ids:[];recordsLedgerL1=item?.parentId||id;recordsLedgerL2=item?.parentId?id:'';renderRecords();
        },byId('records-ledger-cats'));
      }
    }
    if (recordsReopenTarget) ledgerOpenDialog('records-reopen-dialog');
  }
  function renderReconciliation() {
    loadReconciliationFrame();
    byId('reconciliation-gap')?.remove();
    const frame = byId('reconcile-frame');
    if (frame && reconciliationFrameReady && Date.now() >= reconcileSuppressRefreshUntil) {
      setTimeout(() => frame.contentWindow?.postMessage({channel:'shishu-ui-bridge', kind:'refresh-request'}, '*'), 0);
    }
  }
  function renderCurrent() {
    const model = models[currentPage];
    if (currentPage === 'floor') renderFloor();
    else if (currentPage === 'scan') renderScan();
    else if (currentPage === 'inventory') renderInventory();
    else if (currentPage === 'ledger') renderLedger();
    else if (currentPage === 'records') renderRecords();
    else if (currentPage === 'reconciliation') renderReconciliation();
    else if (currentPage === 'assistant') { try { window.Assistant?.renderAssistant(); } catch {} }
    else if (currentPage === 'settings') { try { window.Assistant?.renderSettings(); } catch {} }
    for (const button of document.querySelectorAll('header.bar nav.nav button[data-action]')) {
      if (button.dataset.action === currentPage) button.setAttribute('aria-current','page');
      else button.removeAttribute('aria-current');
    }
    const round = model?.round;
    const archiveLabel = byId('archive-label');
    if (archiveLabel) archiveLabel.textContent = round ? `${round.name} · ${({open:'扫码中',paused:'已扫完',completed:'已结束'})[round.state] || round.state}` : '无活动轮次';
    const progress = byId('roundProgress');
    if (progress) progress.textContent = round ? `${esc(round.name || '当前盘点')} · ${esc(({open:'扫码中',paused:'已扫完',completed:'已结束'})[round.state] || round.state)}` : '';
  }
  async function navigateAndRefresh(page) {
    if (!viewForPage[page]) return;
    if (page !== currentPage) { ledgerQuery = ''; filterQuery = ''; scanQuery = ''; scanStatus = ''; }
    if (currentPage === 'scan' && page !== 'scan') {
      if (scanQueue.length || scanFailures.length) return feedback('请先处理待保存和未保存的扫码记录。', true);
      const unsent = byId('barcode')?.value.trim();
      if (unsent && !window.confirm('条码尚未提交。离开扫码页并放弃这段输入吗？')) return;
    }
    currentPage = page;
    if (location.hash !== `#${page}`) history.pushState(null, '', `#${page}`);
    for (const name of ALL_PAGES) { const sec = byId(name); if (sec) sec.hidden = name !== page; }
    if (page === 'reconciliation') loadReconciliationFrame();
    try { models[page] = await read(viewForPage[page]); }
    catch (error) { feedback(`数据读取失败：${error.message}`, true); }
    renderCurrent();
    pushReconcileModel();
  }
  function isKnownPhysicalProduct(product) {
    return product?.productKind === 'physical' && Array.isArray(product.pendingReasons) &&
      !product.pendingReasons.includes('IDENTITY_UNVERIFIED');
  }
  function fillProductForHold(raw, products) {
    const input = String(raw || '').trim();
    const known = products.filter(item => isKnownPhysicalProduct(item));
    const exact = known.filter(item => [item.productId,item.barcode,item.skuCode].some(value => value === input));
    if (exact.length) return exact.length === 1 ? exact[0] : null;
    const byName = known.filter(item => item.productName === input);
    if (byName.length) return byName.length === 1 ? byName[0] : null;
    const hits = known.filter(item => [item.productName,item.productId,item.barcode,item.skuCode]
      .some(value => String(value || '').toLocaleLowerCase().includes(input.toLocaleLowerCase())));
    return hits.length === 1 ? hits[0] : null;
  }
  // 03 页语音 / 图片补信息：按 PRD §5 逐字段转写与确认入库；不自动修改数量，不伪造识别结果。
  const VOICE_FIELDS = [
    { key: 'skuCode', label: '款号', placeholder: '例如 LN-001' },
    { key: 'productName', label: '品名', placeholder: '商品名称' },
    { key: 'categoryText', label: '品类', placeholder: '例如 男裤 或 服装/男裤' },
    { key: 'retailPrice', label: '零售价', placeholder: '元，例如 199.00' },
    { key: 'costPrice', label: '进货价', placeholder: '元，例如 120.00' },
    { key: 'note', label: '备注', placeholder: '补充说明' }
  ];
  let voiceRecognizer = null;
  const emptyVoiceDraft = () => ({ skuCode: '', productName: '', categoryText: '', retailPrice: '', costPrice: '', note: '' });
  let voiceState = { open: false, confirming: false, fieldIndex: 0, listening: false, status: '', targetEntryId: '', draft: emptyVoiceDraft() };
  const emptyImageDraft = () => ({ barcode: '', productName: '', skuCode: '', categoryId: '', retailPrice: '', costPrice: '', note: '' });
  let imageState = { open: false, dataUrl: '', fileName: '', status: '', targetEntryId: '', draft: emptyImageDraft() };

  function activeScanEntries() {
    return (models.scan?.scanFlow || []).filter(entry => !entry.deletedAt).slice().sort((a, b) => b.seq - a.seq);
  }
  function resolveToolTargetEntry(preferredId) {
    const list = activeScanEntries();
    return list.find(item => item.entryId === preferredId) || list[0] || null;
  }
  function toolTargetOptions(selectedId) {
    const list = activeScanEntries();
    if (!list.length) return '<option value="">暂无有效扫码流水（请先扫码一条再补信息）</option>';
    return list.map(entry => `<option value="${esc(entry.entryId)}" ${entry.entryId === selectedId ? 'selected' : ''}>#${int(entry.seq)} · ${esc(entry.barcodeRaw)} · ${esc(entry.productName || '未命名')}</option>`).join('');
  }
  function draftToEntryIdFallback(entry) {
    return entry ? entry.entryId : '';
  }
  function guessCategoryId(text, fallbackId) {
    const clean = String(text || '').trim();
    if (!clean) return fallbackId || '';
    const cats = ledgerCategoryTree();
    const exact = cats.find(item => item.name === clean || item.path === clean);
    if (exact) return exact.categoryId;
    const leaf = clean.split('/').pop().trim();
    const byLeaf = cats.find(item => item.name === leaf);
    return byLeaf ? byLeaf.categoryId : (fallbackId || '');
  }

  function scanVoiceDialogHtml() {
    if (!voiceState.open) return '';
    const target = resolveToolTargetEntry(voiceState.targetEntryId);
    voiceState.targetEntryId = draftToEntryIdFallback(target);
    const field = VOICE_FIELDS[voiceState.fieldIndex] || VOICE_FIELDS[0];
    const currentValue = voiceState.draft[field.key] || '';
    const statusText = voiceState.status || (voiceState.listening ? '正在监听当前字段…' : '未在监听；可点「开始监听」或直接手动输入');
    const catOptions = `<option value="">不修改品类</option>${ledgerCategoryTree().map(item => `<option value="${esc(item.categoryId)}" ${guessCategoryId(voiceState.draft.categoryText, target?.categoryId) === item.categoryId ? 'selected' : ''}>${esc(item.path || item.name)}</option>`).join('')}`;
    const progress = VOICE_FIELDS.map((item, index) => `<button type="button" class="quiet voice-step-chip ${index === voiceState.fieldIndex && !voiceState.confirming ? 'active' : ''}" data-action="scan-voice-jump" data-index="${index}">${esc(item.label)}：${esc(voiceState.draft[item.key] || '—')}</button>`).join('');
    const body = voiceState.confirming
      ? `<p class="muted">已退出监听并进入商品信息确认；核对或手动修改后点击「确认保存」才写入数据库，不会增加扫码次数或件数。</p><form id="scan-voice-confirm-form" class="ledger-edit-form"><input type="hidden" name="entryId" value="${esc(voiceState.targetEntryId)}"><div class="ledger-edit-grid"><label>款号<input name="skuCode" maxlength="200" value="${esc(voiceState.draft.skuCode)}"></label><label>品名<input name="productName" maxlength="300" value="${esc(voiceState.draft.productName)}"></label><label>品类<select name="categoryId">${catOptions}</select></label><label>零售价（元）<input name="retailPrice" type="number" min="0" step="0.01" value="${esc(voiceState.draft.retailPrice)}"></label><label>进货价（元）<input name="costPrice" type="number" min="0" step="0.01" value="${esc(voiceState.draft.costPrice)}"></label><label>备注<input name="note" maxlength="2000" value="${esc(voiceState.draft.note)}"></label></div><p class="muted">备注可直接保存；修改款号/品名/品类/价格需右上角已解锁「可修改」。价格留空表示不修改。</p><div class="actions"><button type="submit" class="primary">确认保存到所选流水商品</button><button type="button" data-action="scan-voice-back" class="quiet">返回逐字段修改</button></div></form>`
      : `<div class="voice-current-box"><label><strong>当前字段 ${voiceState.fieldIndex + 1} / ${VOICE_FIELDS.length}：${esc(field.label)}</strong><input id="voice-current-input" data-field="${esc(field.key)}" value="${esc(currentValue)}" placeholder="${esc(field.placeholder)}" maxlength="1000"></label></div><div class="voice-progress-chips">${progress}</div><div class="actions voice-actions"><button type="button" data-action="scan-voice-toggle" class="primary">${voiceState.listening ? '暂停监听' : '开始监听'}</button><button type="button" data-action="scan-voice-clear" class="quiet">清空重录本字段</button><button type="button" data-action="scan-voice-next" class="primary">添加并进入下一项</button><button type="button" data-action="scan-voice-finish" class="quiet">说完了 · 去商品信息确认</button></div>`;
    return `<dialog id="scan-voice-dialog" class="scan-tool-dialog"><div class="dialog-head"><h2>语音补信息 · 逐字段录入</h2><button type="button" data-action="scan-voice-close" class="quiet">关闭</button></div><p class="muted">按 PRD 逐字段处理款号、品名、品类、零售价、进货价、备注（不语音改数量）。支持实时转写、自动连续监听、逐字段跳转重录与手动编辑；识别不可用时请直接输入，保存前统一确认。</p><label class="scan-tool-target">应用到扫码流水<select id="voice-target-entry" ${voiceState.confirming ? 'disabled' : ''}>${toolTargetOptions(voiceState.targetEntryId)}</select></label><p class="voice-status" role="status">${esc(statusText)}</p>${body}</dialog>`;
  }

  function scanImageDialogHtml() {
    if (!imageState.open) return '';
    const target = resolveToolTargetEntry(imageState.targetEntryId);
    imageState.targetEntryId = draftToEntryIdFallback(target);
    const d = imageState.draft;
    const catOptions = `<option value="">选择品类（可不选）</option>${ledgerCategoryTree().map(item => `<option value="${esc(item.categoryId)}" ${d.categoryId === item.categoryId ? 'selected' : ''}>${esc(item.path || item.name)}</option>`).join('')}`;
    return `<dialog id="scan-image-dialog" class="scan-tool-dialog"><div class="dialog-head"><h2>图片补信息 · 标签 / 鞋盒</h2><button type="button" data-action="scan-image-close" class="quiet">关闭</button></div><p class="muted">支持电脑微信图片拖入、Ctrl+V 粘贴、文件选择。条码优先本机检测并校验目标条码；文字 OCR 若本机不可用则明确提示手动核对录入。确认后才保存，不自动改数量。</p><label class="scan-tool-target">应用到扫码流水<select id="image-target-entry">${toolTargetOptions(imageState.targetEntryId)}</select></label><div id="image-dropzone" class="scan-image-drop" tabindex="0"><div>将图片文件拖到这里，或在此聚焦后 Ctrl+V 粘贴</div><label class="file-label"><button type="button" class="quiet" data-action="scan-image-pick">选择图片文件</button><input id="scan-image-file" type="file" accept="image/*" style="display:none"></label>${imageState.dataUrl ? `<img src="${imageState.dataUrl}" alt="待识别商品标签预览" class="scan-image-preview">` : ''}<small class="muted">${esc(imageState.fileName || '')}</small></div><p class="voice-status" role="status">${esc(imageState.status || '尚未选择图片；可手动填写下方字段后直接保存。')}</p><div class="actions"><button type="button" data-action="scan-image-detect" ${imageState.dataUrl ? '' : 'disabled'}>识别图片条码</button></div><form id="scan-image-form" class="ledger-edit-form"><input type="hidden" name="entryId" value="${esc(imageState.targetEntryId)}"><div class="ledger-edit-grid"><label>识别/目标条码（核对）<input name="barcode" id="scan-image-barcode" maxlength="500" value="${esc(d.barcode)}" placeholder="条码须与流水一致才保存"></label><label>品名<input name="productName" maxlength="300" value="${esc(d.productName || target?.productName || '')}"></label><label>款号<input name="skuCode" maxlength="200" value="${esc(d.skuCode || target?.skuCode || '')}"></label><label>品类<select name="categoryId">${catOptions}</select></label><label>零售价（元）<input name="retailPrice" type="number" min="0" step="0.01" value="${esc(d.retailPrice || (target?.retailPriceCents != null ? (target.retailPriceCents / 100).toFixed(2) : ''))}"></label><label>进货价（元）<input name="costPrice" type="number" min="0" step="0.01" value="${esc(d.costPrice || (target?.costPriceCents != null ? (target.costPriceCents / 100).toFixed(2) : ''))}"></label><label>备注<input name="note" maxlength="2000" value="${esc(d.note || target?.note || '')}"></label></div><p class="muted">条码非空时必须与所选流水条码一致，防止把 A 商品标签误贴到 B 商品。价格留空表示不修改。</p><div class="actions"><button type="submit" class="primary">确认保存到所选流水商品</button></div></form></dialog>`;
  }

  function stopVoiceRecognition() {
    voiceState.listening = false;
    const rec = voiceRecognizer;
    voiceRecognizer = null;
    if (rec) { try { rec.onend = null; rec.stop(); } catch { /* ignore */ } }
  }
  function closeScanVoiceTool() {
    stopVoiceRecognition();
    voiceState.open = false;
    voiceState.confirming = false;
    ledgerCloseDialog('scan-voice-dialog');
    renderScan();
  }
  function voiceCurrentInputValue() {
    const input = byId('voice-current-input');
    const field = VOICE_FIELDS[voiceState.fieldIndex] || VOICE_FIELDS[0];
    return input ? input.value.trim() : (voiceState.draft[field.key] || '');
  }
  function startVoiceRecognition() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      voiceState.listening = false;
      voiceState.status = '本机环境未提供 Web Speech 识别接口：可直接在下方输入框手动录入，逐字段流转与确认保存均可用。';
      renderScan(); ledgerOpenDialog('scan-voice-dialog');
      return;
    }
    stopVoiceRecognition();
    try {
      const rec = new SR();
      voiceRecognizer = rec;
      voiceState.listening = true;
      voiceState.status = `正在监听「${VOICE_FIELDS[voiceState.fieldIndex].label}」，说完可点「添加并进入下一项」…`;
      const baseText = voiceState.draft[VOICE_FIELDS[voiceState.fieldIndex].key] || '';
      rec.lang = 'zh-CN'; rec.continuous = true; rec.interimResults = true;
      let committed = baseText ? baseText + ' ' : '';
      rec.onresult = event => {
        let finalChunk = '', interim = '';
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const text = event.results[i][0]?.transcript || '';
          if (event.results[i].isFinal) finalChunk += text; else interim += text;
        }
        committed += finalChunk;
        const value = (committed + interim).trim();
        const fieldKey = VOICE_FIELDS[voiceState.fieldIndex]?.key;
        if (fieldKey) voiceState.draft[fieldKey] = value;
        const input = byId('voice-current-input');
        if (input && document.activeElement !== input) input.value = value;
      };
      rec.onerror = event => {
        voiceState.status = `语音识别服务返回错误（${event.error || '未知'}）：本机在线识别可能不可用，已切换手动输入；可直接在输入框打字。`;
        voiceState.listening = false;
        voiceRecognizer = null;
        try { rec.stop(); } catch { /* ignore */ }
        renderScan(); ledgerOpenDialog('scan-voice-dialog');
      };
      rec.onend = () => {
        if (voiceState.listening && voiceRecognizer === rec) {
          try { rec.start(); } catch { voiceState.listening = false; voiceState.status = '监听已结束，可点击「开始监听」继续。'; renderScan(); ledgerOpenDialog('scan-voice-dialog'); }
        }
      };
      rec.start();
      renderScan(); ledgerOpenDialog('scan-voice-dialog');
      byId('voice-current-input')?.focus();
    } catch (error) {
      voiceState.listening = false;
      voiceState.status = `语音识别启动失败（${error.message || error}），请使用手动输入。`;
      renderScan(); ledgerOpenDialog('scan-voice-dialog');
    }
  }

  function openScanVoiceTool() {
    const target = resolveToolTargetEntry('');
    voiceState = { open: true, confirming: false, fieldIndex: 0, listening: false, status: '', targetEntryId: draftToEntryIdFallback(target), draft: emptyVoiceDraft() };
    renderScan();
    ledgerOpenDialog('scan-voice-dialog');
  }

  function collectImageDraftFromForm() {
    const form = byId('scan-image-form');
    if (!form) return;
    const data = new FormData(form);
    for (const key of ['barcode', 'productName', 'skuCode', 'categoryId', 'retailPrice', 'costPrice', 'note']) {
      imageState.draft[key] = String(data.get(key) ?? '').trim();
    }
    imageState.targetEntryId = String(data.get('entryId') || imageState.targetEntryId);
  }

  async function detectImageBarcode() {
    if (!imageState.dataUrl) return;
    if (!('BarcodeDetector' in window)) {
      imageState.status = '本机环境未提供 BarcodeDetector 条码检测接口，文字 OCR 引擎亦未内置；请核对图片后手动填写条码与品名等字段。';
      renderScan(); ledgerOpenDialog('scan-image-dialog');
      return;
    }
    try {
      const img = new Image();
      img.src = imageState.dataUrl;
      await img.decode();
      let detector;
      try { detector = new BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf', 'qr_code'] }); }
      catch { detector = new BarcodeDetector(); }
      const codes = await detector.detect(img);
      if (!codes.length) {
        imageState.status = '未在图片中识别到条码（模糊、反光或码制不支持）；文字 OCR 未内置，请对照图片手动填写字段。';
      } else {
        const value = String(codes[0].rawValue || '').trim();
        if (imageState.draft.barcode && imageState.draft.barcode !== value) {
          imageState.status = `检测到条码 ${value}，与已填条码 ${imageState.draft.barcode} 不一致；请核对图片后手动确认，未自动覆盖。`;
        } else {
          imageState.draft.barcode = value;
          imageState.status = `本机条码检测成功：${value}（共检出 ${codes.length} 个码）。文字 OCR 未内置，其余字段请对照图片核对后保存。`;
        }
      }
    } catch (error) {
      imageState.status = `本机条码检测不可用（${error.message || error}），请对照图片手动录入条码。`;
    }
    renderScan(); ledgerOpenDialog('scan-image-dialog');
  }

  function readImageFile(file) {
    if (!file || !String(file.type || '').startsWith('image/')) {
      imageState.status = '请选择图片文件（PNG/JPG 等）。';
      renderScan(); ledgerOpenDialog('scan-image-dialog');
      return;
    }
    collectImageDraftFromForm();
    imageState.fileName = file.name || '粘贴图片';
    imageState.status = '图片已载入，正在检测条码…';
    const reader = new FileReader();
    reader.onload = async () => {
      imageState.dataUrl = String(reader.result || '');
      renderScan(); ledgerOpenDialog('scan-image-dialog');
      await detectImageBarcode();
    };
    reader.onerror = () => { imageState.status = '图片读取失败，请换一张重试。'; renderScan(); ledgerOpenDialog('scan-image-dialog'); };
    reader.readAsDataURL(file);
  }

  function openScanImageTool() {
    const target = resolveToolTargetEntry('');
    imageState = { open: true, dataUrl: '', fileName: '', status: '', targetEntryId: draftToEntryIdFallback(target), draft: emptyImageDraft() };
    renderScan();
    ledgerOpenDialog('scan-image-dialog');
  }
  function closeScanImageTool() {
    imageState.open = false;
    ledgerCloseDialog('scan-image-dialog');
    renderScan();
  }

  async function saveScanToolPatch(entryId, patch, okMessage) {
    const clean = {};
    for (const [key, value] of Object.entries(patch)) if (value !== undefined) clean[key] = value;
    if (!entryId) { feedback('请先选择要补信息的有效扫码流水。', true); return false; }
    if (!Object.keys(clean).length) { feedback('没有需要保存的字段变化；如只需核对可关闭弹窗。', true); return false; }
    const result = await mutate('editScanEntry', { entryId, patch: clean, reason: '03页语音/图片补信息' }, okMessage);
    return Boolean(result);
  }

  function paintScanQueue() {
    const node = byId('scan-queue-status');
    if (!node) return;
    node.hidden = !scanQueue.length && !scanFailures.length;
    const pending = scanQueue.length ? `待保存 ${scanQueue.length} 笔` : '';
    const retry = scanQueueBlocked
      ? ' · 上一笔回执待确认 <button type="button" data-action="retry-scan-queue">确认原提交</button>'
      : '';
    const failed = scanFailures.map(({ barcodeRaw, quantity, message }, index) =>
      `<li>${esc(barcodeRaw)} · ${quantity} 件未保存：${esc(message)} <button type="button" data-action="recover-scan" data-index="${index}">重新载入</button></li>`).join('');
    node.innerHTML = `<span>${pending}</span>${retry}${failed ? `<ul>${failed}</ul>` : ''}`;
  }

  function submitScan(event) {
    event.preventDefault();
    const input = byId('barcode');
    const quantityInput = byId('scan-quantity');
    const round = models.scan?.round;
    const barcodeRaw = String(input?.value || '').trim();
    const quantity = Number(quantityInput?.value);
    if (!barcodeRaw) return feedback('条码不能为空。', true);
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 99999) {
      return feedback('数量须为 1 到 99999 的整数，本笔未保存。', true);
    }
    if (!round || !['open', 'paused'].includes(round.state)) return feedback('当前没有可扫码的轮次，本笔未保存。', true);
    if ((busy && !drainingScans) || unresolvedCountRequest) return feedback('上一项操作尚未完成，本笔未保存。', true);
    scanQueue.push({ roundId: round.roundId, barcodeRaw, quantity, occurredAt: new Date().toISOString() });
    input.value = '';
    quantityInput.value = '1';
    input.focus({ preventScroll: true });
    paintScanQueue();
    if (!scanQueueBlocked) void drainScanQueue();
  }

  async function drainScanQueue() {
    if (busy || drainingScans || !scanQueue.length) return;
    drainingScans = true;
    scanQueueBlocked = false;
    busy = true;
    let saved = 0;
    const beforeMaxSeq = Math.max(0, ...((models.scan?.scanFlow || []).map(e => e.seq || 0)));
    try {
      while (scanQueue.length) {
        const item = scanQueue[0];
        if (models.scan?.round?.state === 'paused') {
          item.resumePayload ??= request({ roundId: item.roundId });
          const resumed = await window.shishu.resumeRound(item.resumePayload);
          if (Number.isSafeInteger(resumed?.revision)) revision = Math.max(revision, resumed.revision);
          if (resumed?.ok === false) {
            scanQueue.shift();
            scanFailures.push({ ...item, message: resumed.error?.message || '轮次未恢复' });
            continue;
          }
          if (!resumed?.ok) throw new Error('未收到恢复轮次的明确回执。');
          models.scan.round = { ...models.scan.round, state: 'open' };
        }
        item.payload ??= request({
          roundId: item.roundId, barcodeRaw: item.barcodeRaw, quantity: item.quantity, occurredAt: item.occurredAt
        });
        const response = await window.shishu.scanEntry(item.payload);
        if (Number.isSafeInteger(response?.revision)) revision = Math.max(revision, response.revision);
        if (response?.ok !== true && response?.ok !== false) throw new Error('未收到扫码保存的明确回执。');
        scanQueue.shift();
        if (response.ok) saved += 1;
        else scanFailures.push({ ...item, message: response.error?.message || '数据库拒绝了本笔' });
        paintScanQueue();
      }
      if (saved) { scanQuery = ''; scanStatus = ''; }
      models.scan = await read('scan');
      if (saved) {
        const fresh = (models.scan?.scanFlow || []).filter(e => (e.seq || 0) > beforeMaxSeq).sort((a, b) => (a.seq || 0) - (b.seq || 0));
        fresh.forEach(e => {
          if (e.identityStatus === 'verified') { scanSound.beep('ok'); }
          else { scanSound.beep('stranger'); scanSound.speak('陌生商品'); }
        });
        feedback(`本批已保存 ${saved} 笔。`);
        const last=fresh[fresh.length-1];
        savedScanToast(last ? `扫码成功 · ${last.productName || last.barcodeRaw} × ${last.quantity}${saved>1?`（本批 ${saved} 笔）`:''}` : `扫码成功 · ${saved} 笔`);
      }
    } catch (error) {
      scanQueueBlocked = scanQueue.length > 0;
      feedback(scanQueueBlocked ? '扫码回执待确认，请点击「确认原提交」。' : `保存已确认，刷新失败：${error.message}`, true);
    } finally {
      busy = false;
      drainingScans = false;
      if (currentPage === 'scan') renderScan();
      paintScanQueue();
    }
  }
  function scanOpenEdit(entryId) {
    scanEditEntryId = entryId;
    renderScan();
    ledgerOpenDialog('scan-edit-dialog');
  }
  async function submitScanEdit(event) {
    event.preventDefault();
    const data = new FormData(event.target);
    const entry = (models.scan?.scanFlow || []).find(item => item.entryId === String(data.get('entryId') || ''));
    if (!entry) return feedback('扫码流水不存在，请刷新后重试。', true);
    const patch = {};
    const qty = Number(data.get('quantity'));
    if (!Number.isSafeInteger(qty) || qty < 1 || qty > 99999) return feedback('本次数量须为 1 到 99999 的整数。', true);
    if (qty !== entry.quantity) patch.quantity = qty;
    const note = String(data.get('note') || '').trim();
    if (note !== String(entry.note || '')) patch.note = note;
    if (ledgerCanEdit()) {
      const text = (key, current, max = 300) => {
        const value = String(data.get(key) ?? '').trim();
        if (value !== String(current ?? '')) patch[key] = value.slice(0, max);
      };
      text('productName', entry.productName, 300);
      text('skuCode', entry.skuCode, 200);
      const catId = String(data.get('categoryId') || '');
      if (catId !== String(entry.categoryId || '')) patch.categoryId = catId || null;
      for (const [field, current] of [['retailPrice', entry.retailPriceCents], ['costPrice', entry.costPriceCents]]) {
        const cents = ledgerYuanToCents(data.get(field));
        if (!Number.isSafeInteger(cents) && cents !== null) return feedback('价格须为非负金额（最多两位小数），留空表示待补。', true);
        const target = field === 'retailPrice' ? 'retailPriceCents' : 'costPriceCents';
        if (cents !== current) patch[target] = cents;
      }
      const milli = ledgerQtyToMilli(data.get('bookQty'));
      if (!Number.isSafeInteger(milli)) return feedback('账面数量须为非负数字（最多三位小数）。', true);
      if (milli !== entry.bookQtyMilli) patch.bookQtyMilli = milli;
    }
    const reason = String(data.get('reason') || '').trim();
    const protectedFields = ['productName','skuCode','categoryId','retailPriceCents','costPriceCents','bookQtyMilli'];
    if (protectedFields.some(field => Object.hasOwn(patch, field)) && !reason) return feedback('修改商品信息、价格或账面数量时请填写修改原因。', true);
    if (!Object.keys(patch).length) { scanEditEntryId = ''; renderScan(); return feedback('没有需要保存的改动。'); }
    const result = await mutate('editScanEntry', { entryId: entry.entryId, patch, ...(reason ? { reason } : {}) }, '扫码流水已保存。');
    if (result) { scanEditEntryId = ''; renderScan(); }
  }
  async function scanToggleStage() {
    if (scanQueue.length) return feedback('还有扫码待确认，保存完成后再切换盘点阶段。', true);
    if (scanFailures.length) return feedback('有未保存的扫码，请确认提示并补录后再结束扫码。', true);
    const round = models.scan?.round;
    if (!round) return;
    const action = round.state === 'paused' ? 'resumeRound' : 'pauseRound';
    const result = await mutate(action, { roundId: round.roundId }, action === 'pauseRound' ? '已标记扫完了，可进入差异对账核对。' : '已返回还没扫完，可继续扫码。');
    if (result && action === 'pauseRound') void navigateAndRefresh('reconciliation');
  }
  async function scanFinishRound() {
    const round = models.scan?.round;
    if (!round || round.state !== 'paused') return;
    if (scanQueue.length || scanFailures.length) return feedback('请先处理待保存或未保存的扫码。', true);
    await navigateAndRefresh('reconciliation');
    feedback('请在差异对账核对后结束盘点。');
  }
  async function submitKnownCount(event) {
    event.preventDefault();
    if (blockNewCountOperation()) return;
    const form = event.target, data = new FormData(form);
    const productId = String(data.get('productId') || '');
    const quantity = Number(data.get('quantity'));
    let scopeId = byId('scan-scope')?.value || '';
    let locationValue = byId('scan-location')?.value;
    if (!scopeId) { const sc = (models.scan?.availableScopes || []).find(item => ['open','queued','paused'].includes(item.status)); if (sc) { scopeId = sc.scopeId; locationValue = sc.scopeType === 'location' && sc.locationId != null ? sc.locationId : '__unassigned__'; } }
    if (!productId) return feedback('请选择已知实物商品。', true);
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 99999) return feedback('追加件数须为 1 到 99999 的整数。', true);
    if (!scopeId) return feedback('请明确选择盘点范围。', true);
    if (locationValue === '') return feedback('该范围要求明确选择对应货位。', true);
    let pending = null;
    try {
      const model = await read('scan', {filters:{}});
      models.scan = model;
      const round = model?.round;
      if (!round || round.state !== 'open' || !(model.availableActions || []).includes('adjustCount')) return feedback('当前没有允许数量记录的进行中轮次。', true);
      const scope = (model.availableScopes || []).find(item => item.scopeId === scopeId && ['open','queued','paused'].includes(item.status));
      if (!scope) return feedback('所选盘点范围已不可用；请重新选择。', true);
      const locationId = locationValue === '__unassigned__' ? null : locationValue || null;
      if (scope.scopeType === 'location' && scope.locationId != null && scope.locationId !== locationId) return feedback('所选范围绑定具体货位，请明确选择对应货位。', true);
      const matches = (model.products || []).filter(item => item.productId === productId);
      const product = matches.length === 1 ? matches[0] : null;
      if (!isKnownPhysicalProduct(product) || !(product.allowedActions || []).includes('adjustCount')) return feedback('商品不在 readModel 已知且可调整的实物列表中；未提交计数。', true);
      pending = createCountRequest('adjustCount', {roundId:round.roundId, scopeId, locationId, productId, action:'append', quantity}, '已知商品追加计数已提交；页面数据已刷新。');
      if (!pending) { blockNewCountOperation(); return; }
      await sendCountRequest(pending);
    } catch (error) { reportCountRequestError('商品计数', error, pending); }
  }
  async function submitHold(event) {
    event.preventDefault();
    if (blockNewHoldOperation()) return;
    let pending = null;
    try {
      const form = event.target;
      const model = models.scan, round = model?.round;
      const data = new FormData(form);
      const product = fillProductForHold(data.get('product'), model?.products || []);
      const quantity = Number(data.get('amount'));
      if (!round || round.state !== 'open') return feedback('当前没有进行中的可编辑轮次。', true);
      if (!product) { byId('hold-create-error').textContent = '必须选择 readModel 中身份已核实的实物商品；陌生名称不能代替商品身份。'; return; }
      if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 99999) { byId('hold-create-error').textContent = '数量须为 1 到 99999 的整数。'; return; }
      const scope = (model.availableScopes || []).find(item => item.scopeId === data.get('scopeId'));
      if (!scope) { byId('hold-create-error').textContent = 'readModel 没有可用任务范围，无法创建挂单。'; return; }
      const locationValue = String(data.get('locationId') || '');
      const locationId = locationValue || null;
      if (scope.scopeType === 'location' && scope.locationId != null && locationId !== scope.locationId) {
        byId('hold-create-error').textContent = '该范围绑定具体货位；请选择对应货位，或改选允许位置未知的范围。'; return;
      }
      const payload = { roundId:round.roundId, scopeId:scope.scopeId, productId:product.productId, quantity, locationId, ...(String(data.get('note') || '').trim() ? {note:String(data.get('note')).trim()} : {}) };
      pending = createHoldRequest('createHold', payload, '挂单已保存；未改变实际库存。', '新建挂单');
      if (!pending) { blockNewHoldOperation(); return; }
      await sendHoldRequest(pending);
    } catch (error) { reportHoldRequestError(error, pending); }
  }
  async function stableSaleId(holdEventId) {
    if (!globalThis.crypto?.subtle) throw new Error('当前环境无法生成稳定 SHA-256 成交 ID。');
    const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(holdEventId)));
    const hex = [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2,'0')).join('');
    return `SALE-${hex}`;
  }
  async function resolveHold(holdEventId, resolution, countedInRound) {
    if (blockNewHoldOperation()) return;
    const model = models.scan, round = model?.round;
    if (!round || round.state !== 'open') return feedback('当前轮次不可处理挂单。', true);
    if (resolution === 'confirm-sale' && !window.confirm('确认该挂单已经实际售出？确认后会写入正式销售事件并更新本轮投影。')) return;
    let pending = null;
    try {
      const payload = { holdEventId, resolution };
      if (resolution === 'confirm-sale') {
        payload.saleEventId = await stableSaleId(holdEventId);
        payload.countedInRound = countedInRound;
      }
      const operationLabel = resolution === 'confirm-sale' ? '成交确认' : '取消挂单';
      const successText = resolution === 'confirm-sale'
        ? '成交已提交；挂单关联与库存投影已刷新。'
        : '挂单已取消；页面数据已刷新。';
      pending = createHoldRequest('resolveHold', payload, successText, operationLabel);
      if (!pending) { blockNewHoldOperation(); return; }
      await sendHoldRequest(pending);
    } catch (error) { reportHoldRequestError(error, pending); }
  }
  async function submitLedger(event) {
    event.preventDefault();
    if (blockNewLedgerImport()) return;
    const data = new FormData(event.target);
    let file = data.get('file');
    let roundName = String(data.get('roundName') || '').trim();
    if ((!file || !file.size) && lastLedgerFile?.size) {
      file = lastLedgerFile;
      roundName = roundName || lastLedgerRoundName;
    }
    if (!file || !file.size) return feedback('请选择账簿文件。', true);
    await startLedgerPreview(file, roundName);
  }
  async function startLedgerPreview(file, roundName = '') {
    if (blockNewLedgerImport()) return;
    if (!file || !file.size) return feedback('请选择账簿文件。', true);
    if (currentPage !== 'ledger') await navigateAndRefresh('ledger');
    const serial = ++ledgerPreviewSerial;
    preview = null;
    if (!/\.xlsx$/i.test(file.name || '')) {
      lastLedgerFile = null;
      lastLedgerRoundName = '';
      renderLedger();
      return feedback('canonical 账簿解析目前仅支持 Excel 工作簿（.xlsx）；CSV/TSV 尚无解析契约。', true);
    }
    lastLedgerFile = file;
    lastLedgerRoundName = String(roundName || '').trim();
    renderLedger();
    feedback('正在读取 SaaS 账簿并生成预览…');
    try {
      const response = await window.shishu.previewLedger({ fileName:file.name, fileData:new Uint8Array(await file.arrayBuffer()) });
      if (serial !== ledgerPreviewSerial) return;
      if (Number.isSafeInteger(response?.revision)) revision = Math.max(revision, response.revision);
      if (!response?.ok) { renderLedger(); return feedback(`账簿预览失败：${response?.error?.message || '未通过校验。'}`, true); }
      const summaryFields = ['totalRows','acceptedRows','pendingRows','duplicateRows','invalidRows','unknownProducts'];
      if (!Number.isSafeInteger(response.revision) || !response.data?.previewToken || !Array.isArray(response.data.rowIssues) || summaryFields.some(key => !Number.isSafeInteger(response.data[key]))) {
        renderLedger();
        return feedback('canonical 预览响应缺少 revision、previewToken、summary 或 rowIssues；为避免不完整预览被提交，已停止。', true);
      }
      preview = { data:response.data, revision:response.revision, roundName:String(roundName || '').trim() };
      renderLedger();
      feedback('账簿预览已生成；请检查服务端摘要和核对项后再确认提交。');
    } catch (error) { if (serial === ledgerPreviewSerial) feedback(`账簿预览失败：${error.message}`, true); }
  }
  async function commitLedger() {
    if (blockNewLedgerImport()) return;
    if (!preview || busy) return;
    const pending = {
      payload: { requestId:requestId(), expectedRevision:preview.revision, previewToken:preview.data.previewToken, ...(preview.roundName ? {roundName:preview.roundName} : {}) },
      status: 'submitting', retrying: false, message: '账簿提交正在等待命令回执；新的预览或提交暂不可开始。'
    };
    unresolvedLedgerCommit = pending;
    busy = true;
    showPendingLedgerCommitStatus(pending, pending.message, false);
    try {
      await sendLedgerCommit(pending);
    } catch (error) { reportLedgerCommitError(error, pending); }
    finally {
      busy = false;
      if (currentPage === 'ledger' || currentPage === 'scan') renderCurrent();
    }
  }
  async function sendLedgerCommit(pending) {
    const response = await window.shishu.commitLedger(pending.payload);
    if (response?.ok === false) {
      if (unresolvedLedgerCommit === pending) unresolvedLedgerCommit = null;
      await refreshAfterWrite('', response);
      return false;
    }
    if (response?.ok !== true) {
      pending.status = 'unresolved';
      showPendingLedgerCommitStatus(pending, '未收到账簿提交的明确命令回执；新导入暂不可开始，请重放原请求以复用原 requestId。');
      return false;
    }
    const acceptedRows = response.data?.acceptedRows;
    const pendingRows = response.data?.pendingRows;
    const statusText = Number.isSafeInteger(acceptedRows) && Number.isSafeInteger(pendingRows)
      ? `账簿已提交并创建轮次：${acceptedRows} 行已接受，${pendingRows} 行已提交待核（未标记为已接受或身份已核实）。页面数据已刷新。`
      : '账簿已提交并创建轮次；canonical 响应未提供接受/待核摘要，未推断行状态。页面数据已刷新。';
    const refreshed = await refreshAfterWrite(statusText, response);
    if (!refreshed) {
      pending.status = 'refresh-pending';
      const refreshMessage = byId('feedback')?.textContent || '数据刷新未完成。';
      showPendingLedgerCommitStatus(pending, `${refreshMessage} 此提交仍待确认；新导入暂不可开始，请重放原请求以复用原 requestId 并重试刷新。`);
      return false;
    }
    if (unresolvedLedgerCommit === pending) unresolvedLedgerCommit = null;
    preview = null;
    lastLedgerFile = null;
    lastLedgerRoundName = '';
    const importMore = byId('ledger-import-more');
    if (importMore) importMore.open = false;
    if (currentPage === 'ledger') renderLedger();
    try { await navigateAndRefresh('scan'); }
    catch (error) { feedback(`账簿已提交且数据已刷新，但切换扫码页失败：${error.message || error}`, true); }
    return true;
  }
  async function exportStock(event) {
    event.preventDefault();
    const value = new FormData(event.target).get('locationId');
    const payload = { kind:'stock', confirmed:true };
    if (value === '__unassigned__') payload.locationId = null;
    else if (value !== '__all__') payload.locationId = value;
    const result = await mutate('exportReport', payload, '按所选货位导出请求已完成。');
    if (result?.fileName) feedback(`已导出：${result.fileName}`);
  }
  async function restoreSelectedBackup(file) {
    if (!file) return;
    if (file.size > 128 * 1024 * 1024) return feedback('备份大于 128 MB，超出本版本支持的范围。', true);
    if (!window.confirm(`恢复「${file.name}」会替换当前盘点数据。软件会先保留一份用于撤回的备份。确认恢复？`)) return;
    try {
      const result = await mutate('restoreBackup', {
        confirmed: true, fileName: file.name, fileData: await file.arrayBuffer()
      }, '备份已恢复。');
      if (result) {
        window.alert(`恢复成功。如需撤回，请选择备份目录中的「${result.preRestoreBackupFileName}」。`);
        window.location.reload();
      }
    } catch (error) { feedback(`无法读取备份：${error.message}`, true); }
  }
  async function resetOperationalData() {
    if (!window.confirm('将按专用测试清理范围清除归档及操作事件，并清空商品货位分配；实际库存、账簿/冻结账面、商品与货位身份和 2.5D 场景结构保留。此操作不可撤销，确定继续？')) return;
    await mutate('resetOperationalData', {confirmed:true}, '测试清理已完成；当前页面数据已刷新。');
  }
  async function transferInventory(event) {
    event.preventDefault();
    const data = new FormData(event.target);
    const productId = String(data.get('productId') || '').trim();
    const fromValue = String(data.get('fromLocationId') || '');
    const toValue = String(data.get('toLocationId') || '');
    const fromLocationId = fromValue === '__unassigned__' ? null : fromValue;
    const toLocationId = toValue === '__unassigned__' ? null : toValue;
    const physicalQtyUnits = Number(data.get('physicalQtyUnits'));
    if (!productId || !fromValue || !toValue) return feedback('请选择商品、来源货位和目标货位。', true);
    if (fromLocationId === toLocationId) return feedback('来源与目标货位必须不同。', true);
    if (!Number.isSafeInteger(physicalQtyUnits) || physicalQtyUnits < 1) return feedback('转移件数须为正整数。', true);
    await mutate('transferLocation', {productId, fromLocationId, toLocationId, physicalQtyUnits}, '货位转移已提交；商品总实物数量保持不变。');
  }
  async function adjustInventory(event) {
    event.preventDefault();
    if (inventoryBatchId) return feedback('历史批次只读，不能手工调整实际库存。', true);
    const data = new FormData(event.target), location = data.get('locationId');
    const productId = String(data.get('productId') || '').trim();
    const deltaUnits = Number(data.get('deltaUnits'));
    const reason = String(data.get('reason') || '').trim();
    if (!productId) return feedback('请选择要调整的商品。', true);
    if (!Number.isSafeInteger(deltaUnits) || deltaUnits === 0) return feedback('增减件数须为非零整数。', true);
    if (!reason) return feedback('请填写调整原因（必填），以便写入库存变动流水。', true);
    await mutate('adjustInventoryBalance', { productId, locationId:location === '__unassigned__' ? null : location, deltaUnits, reason }, '库存调整已保存并写入变动流水；当前库存已刷新。');
  }
  async function deleteArchive() {
    if (!selectedArchiveId) return;
    if (!window.confirm('只从历史列表移除所选归档；不会回滚实际库存或更改账面。确认删除此条历史？')) return;
    try {
      const round = await roundData(selectedArchiveId);
      const archiveId = round?.archiveSnapshot?.archiveId;
      if (!archiveId) return feedback('readRound 未提供冻结 archiveId，不能安全删除此条历史。', true);
      const response = await window.shishu.deleteArchive(request({archiveId, confirmed:true}));
      if (await refreshAfterWrite('所选历史已按 deleteArchive 移除；实际库存和账面未回滚。', response)) {
        selectedArchiveId = ''; selectedArchiveModel = null; selectedArchiveRound = null;
      }
    } catch (error) { feedback(`删除历史失败：${error.message}`, true); }
  }
  function showBarcodeZoom(svg, codeText) {
    let z = document.getElementById('barcode-zoom');
    if (!z) {
      z = document.createElement('div');
      z.id = 'barcode-zoom';
      z.innerHTML = '<button type="button" class="zoom-close" aria-label="关闭放大条码" title="关闭（Esc）">×</button><div class="zoom-card"></div><div class="zoom-hint">点外面或按 Esc 关闭</div>';
      document.body.appendChild(z);
      z.addEventListener('click', ev => { if (ev.target === z || ev.target.closest('.zoom-close')) z.hidden = true; });
    }
    const card = z.querySelector('.zoom-card');
    const number = document.createElement('div');
    number.className = 'zoom-code';
    number.textContent = codeText;
    card.replaceChildren(svg.cloneNode(true), number);
    z.hidden = false;
    z.querySelector('.zoom-close').focus();
  }
  async function bridgeMessage(event) {
    const frame = byId('reconcile-frame');
    if (event.source !== frame?.contentWindow) return;
    const frameUrl = frame?.src ? new URL(frame.src, location.href) : null;
    const localReconciliationFrame = location.protocol === 'file:' && frameUrl?.protocol === 'file:' && frameUrl.pathname.endsWith('/reconciliation.html');
    const opaqueFileFrameOrigin = localReconciliationFrame && event.origin === 'null';
    if (event.origin !== location.origin && !opaqueFileFrameOrigin) return;
    const message = event.data;
    if (message?.channel !== 'shishu-ui-bridge') return;
    const send = payload => frame.contentWindow.postMessage({channel:'shishu-ui-bridge', ...payload}, '*');
    if (message.kind === 'barcode-zoom') {
      const holder = document.createElement('div');
      holder.innerHTML = barcodeFigure(message.barcode);
      const svg = holder.querySelector('svg');
      if (svg) showBarcodeZoom(svg, String(message.barcode || ''));
      return;
    }
    if (message.kind === 'barcode-svg') {
      const fig = barcodeFigure(message.barcode);
      const m = fig.match(/<svg[\s\S]*?<\/svg>/);
      send({ kind: 'barcode-svg-result', requestId: message.requestId, barcode: message.barcode, svg: m ? m[0] : '' });
      return;
    }
    if (message.kind === 'ready') {
      reconciliationFrameReady = true;
      reconcileSuppressRefreshUntil = Date.now() + 1000;
      const fresh = await window.shishu.readModel({view:'reconcile'}).catch(() => null);
      if (Number.isSafeInteger(fresh?.revision)) revision = Math.max(revision, fresh.revision);
      const model = fresh?.ok ? fresh.data : (models.reconciliation || null);
      send({kind:'model', model, revision});
      return;
    }
    if (message.kind === 'open-category') { openCategoryManager(); return; }
    if (message.kind === 'navigate') {
      const page = message.page === 'workbench' ? 'floor' : message.page === 'reconcile' ? 'reconciliation' : message.page;
      if (viewForPage[page]) await navigateAndRefresh(page);
      return;
    }
    if (message.kind === 'refresh') {
      try { const result = await window.shishu.readModel({view:'reconcile', ...(message.roundId ? {roundId:message.roundId} : {})}); if (Number.isSafeInteger(result?.revision)) revision = Math.max(revision,result.revision); send({kind:'response', requestId:message.requestId, result}); }
      catch (error) { send({kind:'response', requestId:message.requestId, result:{ok:false,error:{message:error.message}}}); }
      return;
    }
    if (message.kind === 'read-round') {
      try { const result = await window.shishu.readRound({roundId:message.roundId}); if (Number.isSafeInteger(result?.revision)) revision = Math.max(revision,result.revision); send({kind:'response', requestId:message.requestId, result}); }
      catch (error) { send({kind:'response', requestId:message.requestId, result:{ok:false,error:{message:error.message}}}); }
      return;
    }
    if (message.kind === 'mutate') {
      reconcileSuppressRefreshUntil = Date.now() + 1500;
      const allow = new Set(['reviewItem','adjustCount','finishRound','voidRound','pauseRound','resumeRound','editLedger','editPermission','updateProduct','resolveUnmatched','deleteStrangerScans']);
      if (!allow.has(message.command) || !message.args || typeof message.args !== 'object' || Array.isArray(message.args)) {
        send({kind:'response', requestId:message.requestId, result:{response:{ok:false,error:{message:'该差异页操作不在受限主页面桥接允许列表中。'}}}});
        return;
      }
      if (typeof window.shishu[message.command] !== 'function') {
        send({kind:'response',requestId:message.requestId,result:{response:{ok:false,error:{message:'软件后台仍是旧版，请退出软件再重新打开。'}}}});
        return;
      }
      let commandResponse = null;
      let refreshedModel = null;
      let commandDispatched = false;
      try {
        const fresh = await window.shishu.readModel({view:'reconcile'});
        if (!fresh?.ok) throw new Error(fresh?.error?.message || '差异页刷新失败。');
        revision = Math.max(revision, fresh.revision);
        refreshedModel = fresh.data;
        commandDispatched = true;
        commandResponse = await window.shishu[message.command](request(message.args));
        if (Number.isSafeInteger(commandResponse?.revision)) revision = Math.max(revision,commandResponse.revision);
        if (commandResponse?.ok) {
          const next = await window.shishu.readModel({view:'reconcile'});
          if (!next?.ok) throw new Error(next?.error?.message || '命令已提交，但数据刷新失败。');
          refreshedModel = next.data; revision = Math.max(revision,next.revision);
          try {
            // 05 命令已带回了最新的 reconcile 模型：直接用，不再额外重读
            if (currentPage === 'reconciliation') { models.reconciliation = refreshedModel; renderCurrent(); }
            else { const curView = viewForPage[currentPage]; if (curView) models[currentPage] = await read(curView); renderCurrent(); }
          } catch (error) { feedback(`命令已提交且差异页已刷新；当前页数据刷新失败：${error.message}`, true); }
        }
        send({kind:'response', requestId:message.requestId, result:{response:commandResponse, model:refreshedModel}});
      } catch (error) {
        const messageText = commandResponse?.ok === true
          ? `操作已提交，但差异页数据刷新失败：${error.message}。请重新进入差异页核对当前状态后再操作。`
          : commandDispatched && commandResponse == null
            ? `操作回执未确认：${error.message}。请重新进入差异页核对当前状态，暂勿提交新操作。`
            : error.message;
        send({kind:'response', requestId:message.requestId, result:{response:{ok:false,error:{message:messageText}}, model:refreshedModel}});
      }
    }
  }
  // ===== 公共两级分类管理组件（02/03/04 共用；06 快照只读不受影响） =====
  function manualCategoryById(catId) {
    if (!catId) return null;
    const cat = (sharedCategoryTree() || []).find(c => c.categoryId === catId);
    return cat && cat.sourceName === 'manual' ? cat : null;
  }
  function categoryNameMatch(product, catName) {
    if (!catName) return false;
    const hay = `${product.productName || ''} ${product.skuCode || ''}`.toLowerCase();
    return hay.includes(String(catName).toLowerCase());
  }
  function categoryChainBuilder(list) {
    const byId = new Map((list || []).map(item => [item.categoryId, item]));
    return id => {
      const chain = [];
      const seen = new Set();
      let cursor = byId.get(id);
      while (cursor && !seen.has(cursor.categoryId)) {
        seen.add(cursor.categoryId);
        chain.unshift(cursor.categoryId);
        cursor = cursor.parentId ? byId.get(cursor.parentId) : null;
      }
      return chain;
    };
  }
  function sharedCategoryTree() {
    return models.ledger?.categoryTree || models.inventory?.categoryTree || models.scan?.categoryTree || [];
  }
  function categoryProductCounts(tree) {
    const chainOf = categoryChainBuilder(tree);
    const byProduct = new Map();
    for (const list of [models.inventory?.products || [], models.ledger?.products || [], models.scan?.products || []]) {
      for (const p of list) {
        if (!p?.productId) continue;
        const prev = byProduct.get(p.productId);
        if (!prev || (p.categoryId && !prev.categoryId)) byProduct.set(p.productId, p);
      }
    }
    const counts = new Map(tree.map(item => [item.categoryId, 0]));
    for (const product of byProduct.values()) {
      for (const id of chainOf(product.categoryId)) counts.set(id, (counts.get(id) || 0) + 1);
    }
    return { counts, productTotal: byProduct.size };
  }
  function catOptionList(items, selected, labelFn) {
    return items.map(item => `<option value="${esc(item.categoryId)}" ${item.categoryId === selected ? 'selected' : ''}>${esc(labelFn ? labelFn(item) : item.name)}</option>`).join('');
  }
  function ensureCategoryDialogRoot() {
    let dialog = byId('ledger-category-dialog');
    if (!dialog) {
      dialog = document.createElement('dialog');
      dialog.id = 'ledger-category-dialog';
      dialog.className = 'cat-dialog';
      document.body.append(dialog);
      dialog.addEventListener('close', () => { catUi.open = false; });
      dialog.addEventListener('cancel', () => { catUi.open = false; });
    }
    return dialog;
  }
  function captureCatDrafts() {
    const drafts = {};
    for (const formId of ['ledger-category-create-form', 'ledger-category-update-form', 'ledger-category-delete-form', 'ledger-category-merge-form']) {
      const form = byId(formId);
      if (!form) continue;
      const values = {};
      for (const field of form.elements) {
        if (!field.name) continue;
        values[field.name] = field.type === 'checkbox' ? field.checked : field.value;
      }
      drafts[formId] = values;
    }
    return drafts;
  }
  function restoreCatDrafts(drafts) {
    if (!drafts) return;
    for (const [formId, values] of Object.entries(drafts)) {
      const form = byId(formId);
      if (!form) continue;
      for (const field of form.elements) {
        if (!field.name || !(field.name in values)) continue;
        if (field.type === 'checkbox') field.checked = Boolean(values[field.name]);
        else {
          if (field.tagName === 'SELECT' && ![...field.options].some(o => o.value === values[field.name])) continue;
          field.value = values[field.name];
        }
      }
    }
  }
  function openCategoryManager(preselectId = '') {
    const dialog = ensureCategoryDialogRoot();
    catUi.open = true;
    const tree = sharedCategoryTree();
    if (preselectId) {
      const item = tree.find(c => c.categoryId === preselectId);
      if (item) {
        catUi.editId = item.categoryId;
        catUi.activeL1Id = item.parentId || item.categoryId;
        catUi.deleteId = item.categoryId;
      }
    } else if (!catUi.activeL1Id || !tree.some(c => c.categoryId === catUi.activeL1Id && !c.parentId)) {
      catUi.activeL1Id = tree.find(c => !c.parentId)?.categoryId || '';
    }
    renderCategoryManager();
    ledgerOpenDialog('ledger-category-dialog');
  }
  function closeCategoryManager() {
    catUi.open = false;
    catUi.dragId = null;
    ledgerCloseDialog('ledger-category-dialog');
  }
  function catStatusNote(text, isError = false) {
    const node = byId('cat-dialog-status');
    if (node) { node.textContent = text || ''; node.classList.toggle('warn', Boolean(isError)); }
  }
  function renderCategoryManager(preserveDrafts = false) {
    const dialog = byId('ledger-category-dialog');
    if (!dialog || !catUi.open) return;
    const tree = sharedCategoryTree();
    const l1 = tree.filter(c => !c.parentId);
    const canEdit = ledgerCanEdit();
    const drafts = preserveDrafts ? captureCatDrafts() : null;
    const prevStatus = byId('cat-dialog-status')?.textContent || '';
    const scrollBox = dialog.querySelector('.cat-dialog-scroll');
    const prevScroll = scrollBox ? scrollBox.scrollTop : 0;

    const activeL1 = l1.find(c => c.categoryId === catUi.activeL1Id) || l1[0] || null;
    catUi.activeL1Id = activeL1 ? activeL1.categoryId : '';
    const l2OfActive = activeL1 ? tree.filter(c => c.parentId === activeL1.categoryId) : [];
    const editItem = tree.find(c => c.categoryId === catUi.editId) || tree[0] || null;
    catUi.editId = editItem ? editItem.categoryId : '';
    const delItem = tree.find(c => c.categoryId === catUi.deleteId) || editItem || null;
    catUi.deleteId = delItem ? delItem.categoryId : '';
    const mergeItem = tree.find(c => c.categoryId === catUi.mergeSourceId) || editItem || null;
    catUi.mergeSourceId = mergeItem ? mergeItem.categoryId : '';

    const { counts, productTotal } = categoryProductCounts(tree);
    const l1Chips = l1.map((item, index) => `<div class="cat-sort-chip${catUi.activeL1Id === item.categoryId ? ' active' : ''}" draggable="true" data-cat-drag="1" data-cat-id="${esc(item.categoryId)}" data-cat-parent="" title="拖拽调整一级顺序；也可点右侧箭头">
      <span class="cat-grip" aria-hidden="true">⋮⋮</span><button type="button" class="cat-chip-label" data-action="cat-select-l1" data-id="${esc(item.categoryId)}">${esc(item.name)}<small>${int(counts.get(item.categoryId) || 0)}</small></button><span class="cat-step-btns"><button type="button" data-action="cat-reorder-step" data-id="${esc(item.categoryId)}" data-dir="-1" ${index === 0 ? 'disabled' : ''} title="上移一级">↑</button><button type="button" data-action="cat-reorder-step" data-id="${esc(item.categoryId)}" data-dir="1" ${index === l1.length - 1 ? 'disabled' : ''} title="下移一级">↓</button></span></div>`).join('');

    const l2Rows = l2OfActive.map((item, index) => {
      const conflict = String(item.autoMatchedTo || '').startsWith('CONFLICT:');
      return `<div class="cat-l2-item" draggable="true" data-cat-drag="1" data-cat-id="${esc(item.categoryId)}" data-cat-parent="${esc(activeL1?.categoryId || '')}" title="拖拽调整同级二级顺序">
      <span class="cat-grip" aria-hidden="true">⋮⋮</span><button type="button" class="cat-row-name" data-action="cat-edit-fill" data-id="${esc(item.categoryId)}" title="载入到下方改名/关键词表单">${esc(item.name)}</button><span class="cat-row-meta">${item.confirmed ? '已确认' : '推荐待确认'}${conflict ? ' · <b class="warn">关键词冲突待处理</b>' : ''} · 商品 ${int(counts.get(item.categoryId) || 0)} 件${item.keywords ? ` · 词：${esc(item.keywords)}` : ''}</span><span class="cat-step-btns"><button type="button" data-action="cat-reorder-step" data-id="${esc(item.categoryId)}" data-dir="-1" ${index === 0 ? 'disabled' : ''} title="上移二级">↑</button><button type="button" data-action="cat-reorder-step" data-id="${esc(item.categoryId)}" data-dir="1" ${index === l2OfActive.length - 1 ? 'disabled' : ''} title="下移二级">↓</button></span><span class="cat-move-inline"><select data-cat-move-select="${esc(item.categoryId)}" aria-label="将 ${esc(item.name)} 移动到其他一级"><option value="">移动到其它一级…</option>${catOptionList(l1.filter(p => p.categoryId !== item.parentId), '', p => p.name)}</select><button type="button" data-action="cat-move-apply" data-id="${esc(item.categoryId)}">移动</button></span></div>`;
    }).join('');

    const isEditL1 = editItem && !editItem.parentId;
    const editParentSelect = isEditL1
      ? `<input type="hidden" name="parentId" value=""><span class="cat-inline-note">一级分类（保持两级；如需并入其它一级请用下方「分类合并」）</span>`
      : `<select name="parentId" aria-label="所属一级">${catOptionList(l1, editItem?.parentId || '', p => p.name)}</select>`;

    const deleteIsL1 = Boolean(delItem && !delItem.parentId);
    const deleteTargets = delItem ? (deleteIsL1 ? l1.filter(p => p.categoryId !== delItem.categoryId) : tree.filter(p => p.parentId && p.categoryId !== delItem.categoryId)) : [];
    const deleteChildCount = delItem ? tree.filter(c => c.parentId === delItem.categoryId).length : 0;

    const mergeIsL1 = Boolean(mergeItem && !mergeItem.parentId);
    const mergeL2Targets = tree.filter(p => p.parentId && p.categoryId !== mergeItem?.categoryId);
    const mergeL1Targets = l1.filter(p => p.categoryId !== mergeItem?.categoryId);
    const mergeTargetOptions = mergeIsL1
      ? catOptionList(mergeL1Targets, '', p => `${p.name}（一级 → 一级）`)
      : `${mergeL2Targets.length ? `<optgroup label="合并到其它二级（并入名称与关键词）">${catOptionList(mergeL2Targets, '', p => p.path || `${p.parentId}/${p.name}`)}</optgroup>` : ''}${mergeL1Targets.length ? `<optgroup label="并入一级分类">${mergeL1Targets.map(p => `<option value="${esc(p.categoryId)}">${esc(p.name)}（并入一级）</option>`).join('')}</optgroup>` : ''}`;

    const logs = models.ledger?.categoryChangeLogs || [];
    const logRows = logs.map(log => `<tr><td>${esc(shortTime(log.createdAt))}</td><td>${esc(catActionLabel(log.action))}</td><td>${esc(log.summary || '')}</td></tr>`).join('');

    const miniL2 = l2OfActive.map((item, index) => `<div class="cat-l2-item" draggable="true" data-cat-drag="1" data-cat-id="${esc(item.categoryId)}" data-cat-parent="${esc(activeL1?.categoryId || '')}" title="拖拽排序">
      <span class="cat-grip" aria-hidden="true">⋮⋮</span><input class="cat-row-input" value="${esc(item.name)}" data-cat-rename="${esc(item.categoryId)}" aria-label="分类名称"><span class="cat-row-meta">${int(counts.get(item.categoryId) || 0)} 件</span>
      <span class="cat-step-btns"><button type="button" data-action="cat-reorder-step" data-id="${esc(item.categoryId)}" data-dir="-1" ${index === 0 ? 'disabled' : ''} title="上移">↑</button><button type="button" data-action="cat-reorder-step" data-id="${esc(item.categoryId)}" data-dir="1" ${index === l2OfActive.length - 1 ? 'disabled' : ''} title="下移">↓</button></span>
      <button type="button" class="cat-row-x" data-action="cat-quick-delete" data-id="${esc(item.categoryId)}" data-name="${esc(item.name)}" title="删除该二级分类">×</button></div>`).join('') || '<p class="muted">这个一级下面还没有二级分类。</p>';
    dialog.innerHTML = `<div class="cat-dialog-head"><div><h2>分类管理</h2></div><button type="button" class="quiet" data-action="cat-close">关闭</button></div>
      <p id="cat-dialog-status" class="cat-dialog-status" role="status">${esc(prevStatus)}</p>
      <div class="cat-dialog-scroll">
      <section class="cat-panel"><div class="cat-panel-title"><strong>一级分类</strong><span class="muted">点名称看它的二级；可拖动或 ↑↓ 排序</span></div><div class="cat-sort-list" id="cat-l1-drag-list">${l1Chips}</div></section>
      <section class="cat-panel"><div class="cat-panel-title"><strong>二级分类 · ${activeL1 ? esc(activeL1.name) : '—'}</strong><span class="muted">改名称直接在框里改；可拖动或 ↑↓ 排序；× 删除</span></div>
        <div class="cat-l2-list" id="cat-l2-drag-list">${miniL2}</div>
        <form id="cat-quick-add" class="cat-quick-add"><input name="name" placeholder="新增二级名称（加到当前一级）" maxlength="60" required><button type="submit" class="primary">＋ 新增</button></form>
      </section>
      </div>`;
    restoreCatDrafts(drafts);
    if (preserveDrafts) {
      // 表单未指定 create parentId 草稿时沿用用户当前选择
    }
    if (scrollBox) dialog.querySelector('.cat-dialog-scroll').scrollTop = prevScroll;
    if (!dialog.open) ledgerOpenDialog('ledger-category-dialog');
  }
  function catActionLabel(action) {
    return ({ create: '新增', update: '修改/移动', delete: '删除迁移', merge: '合并', reorder: '排序' })[action] || action || '—';
  }
  async function runCategoryAction(payload, successText) {
    if (!ledgerCanEdit()) {
      catStatusNote('当前为「仅查看」，请先点右上角「解锁编辑」。', true);
      return null;
    }
    if (busy) { catStatusNote('正在提交上一项操作，请稍候。', true); return null; }
    const result = await mutate('updateCategory', payload, successText);
    if (result) {
      renderCategoryManager(true);
      catStatusNote(successText || '分类已保存，已联动 02–05 页面。');
      if (payload.action === 'create') {
        const form = byId('ledger-category-create-form');
        if (form) { form.elements.name.value = ''; form.elements.keywords.value = ''; }
      }
    } else {
      renderCategoryManager(true);
      const feedbackText = byId('feedback')?.textContent || '';
      catStatusNote(feedbackText || '保存未成功：可能存在同名分类、未解锁或层级不符，请核对后重试。', true);
    }
    return result;
  }
  async function catReorderStep(categoryId, dir) {
    const tree = sharedCategoryTree();
    const item = tree.find(c => c.categoryId === categoryId);
    if (!item) return;
    const siblings = tree.filter(c => (c.parentId || null) === (item.parentId || null));
    const idx = siblings.findIndex(c => c.categoryId === categoryId);
    const next = idx + dir;
    if (idx < 0 || next < 0 || next >= siblings.length) return;
    const ids = siblings.map(c => c.categoryId);
    [ids[idx], ids[next]] = [ids[next], ids[idx]];
    await runCategoryAction({ action: 'reorder', parentId: item.parentId || null, orderedIds: ids }, '分类顺序已保存，重启后保持。');
  }
  async function submitCatDragReorder(targetId, clientX, clientY) {
    const sourceId = catUi.dragId;
    const sourceParent = catUi.dragParent || '';
    if (!sourceId || sourceId === targetId) return;
    const container = byId(sourceParent ? 'cat-l2-drag-list' : 'cat-l1-drag-list');
    if (!container) return;
    const nodes = [...container.querySelectorAll('[data-cat-drag]')];
    if (nodes.some(n => n.dataset.catParent !== sourceParent)) return;
    const ordered = nodes.map(n => n.dataset.catId).filter(id => id !== sourceId);
    const targetIndex = ordered.indexOf(targetId);
    if (targetIndex < 0) return;
    const targetEl = nodes.find(n => n.dataset.catId === targetId);
    const rect = targetEl?.getBoundingClientRect();
    const after = rect ? (sourceParent ? (clientY > rect.top + rect.height / 2) : (clientX > rect.left + rect.width / 2)) : false;
    ordered.splice(after ? targetIndex + 1 : targetIndex, 0, sourceId);
    await runCategoryAction({ action: 'reorder', parentId: sourceParent || null, orderedIds: ordered }, '拖拽排序已保存，重启后保持。');
  }

  function ledgerOpenDialog(id) { const dialog = byId(id); if (dialog && !dialog.open) dialog.showModal(); }
  function ledgerCloseDialog(id) { byId(id)?.close(); }
  function ledgerYuanToCents(value) {
    if (String(value ?? '').trim() === '') return null;
    const num = Number(value);
    if (!Number.isFinite(num) || num < 0) return NaN;
    return Math.round(num * 100);
  }
  function ledgerQtyToMilli(value) {
    const num = Number(value);
    if (!Number.isFinite(num) || num < 0) return NaN;
    return Math.round(num * 1000);
  }
  function ledgerOpenEdit(productId) {
    if (!ledgerCanEdit()) return feedback('当前批次为只读历史快照，不能修改。', true);
    ledgerEditProductId = productId;
    renderLedger();
    ledgerOpenDialog('ledger-edit-dialog');
  }
  async function submitLedgerPermission(event) {
    event.preventDefault();
    feedback('编辑已可直接使用，无需密码授权。', true);
  }
  async function submitLedgerEdit(event) {
    event.preventDefault();
    if (!ledgerCanEdit()) return feedback('当前批次为只读历史快照，不能修改。', true);
    const form = event.target;
    const data = new FormData(form);
    const productId = String(data.get('productId') || '');
    const product = (models.ledger?.products || []).find(item => item.productId === productId);
    if (!product) return feedback('商品不存在，请刷新后重试。', true);
    const patch = {};
    const text = (key, current, max = 300) => {
      const value = String(data.get(key) ?? '').trim();
      if (value !== String(current ?? '')) patch[key] = value.slice(0, max);
    };
    text('skuCode', product.skuCode, 200);
    text('productName', product.productName, 300);
    const goodsType = String(data.get('goodsType') || '');
    if (goodsType && goodsType !== (product.goodsType || '')) patch.goodsType = goodsType;
    const attribute = String(data.get('attribute') || '');
    if (attribute && attribute !== (product.attribute || '')) patch.attribute = attribute;
    const cat2 = String(data.get('categoryId') || '');
    const cat1 = String(data.get('categoryL1') || '');
    const catId = cat2 || cat1 || null;
    if (catId !== (product.categoryId || null)) patch.categoryId = catId;
    const milli = ledgerQtyToMilli(data.get('bookQty'));
    if (!Number.isSafeInteger(milli)) return feedback('账面数量须为非负数字（最多三位小数）。', true);
    if (milli !== product.ledgerQtyMilli) patch.bookQtyMilli = milli;
    for (const [field, current] of [['retailPrice', product.retailPriceCents], ['memberPrice', product.memberPriceCents], ['costPrice', product.costPriceCents]]) {
      const cents = ledgerYuanToCents(data.get(field));
      if (!Number.isSafeInteger(cents) && cents !== null) return feedback('价格须为非负金额（最多两位小数），留空表示待补。', true);
      const target = field === 'retailPrice' ? 'retailPriceCents' : field === 'memberPrice' ? 'memberPriceCents' : 'costPriceCents';
      if (cents !== current) patch[target] = cents;
    }
    const note = String(data.get('note') || '').trim();
    if (note !== String(product.note || '')) patch.note = note;
    const reason = String(data.get('reason') || '').trim();
    if (!Object.keys(patch).length) { ledgerCloseDialog('ledger-edit-dialog'); return feedback('没有需要保存的改动。'); }
    const result = await mutate('editLedger', { productId, patch, reason: reason || '无' }, '修改已保存并写入改动记录。');
    if (result) { ledgerEditProductId = ''; ledgerCloseDialog('ledger-edit-dialog'); renderLedger(); }
  }
  async function submitLedgerCategoryCreate(event) {
    event.preventDefault();
    const form = event.target;
    const data = new FormData(form);
    const name = String(data.get('name') || '').trim();
    if (!name) return catStatusNote('请填写分类名称。', true);
    catUi.createParentId = String(data.get('parentId') || '') || '';
    const result = await runCategoryAction({ action: 'create', name, parentId: catUi.createParentId || null, keywords: String(data.get('keywords') || '').trim() }, '分类已新增，排序插入对应位置。');
    if (result) { const form2 = byId('ledger-category-create-form'); if (form2) { form2.elements.name.value = ''; form2.elements.keywords.value = ''; form2.elements.parentId.value = catUi.createParentId; } }
  }
  async function submitLedgerCategoryUpdate(event) {
    event.preventDefault();
    const data = new FormData(event.target);
    const categoryId = String(data.get('categoryId') || '');
    const current = sharedCategoryTree().find(item => item.categoryId === categoryId);
    if (!current) return catStatusNote('所选分类已不存在，请刷新。', true);
    catUi.editId = categoryId;
    const patch = {};
    const newName = String(data.get('name') || '').trim();
    if (!newName) return catStatusNote('分类名称不能为空。', true);
    if (newName !== current.name) patch.name = newName;
    const newKeywords = String(data.get('keywords') || '').trim();
    if (newKeywords !== String(current.keywords || '').trim()) patch.keywords = newKeywords;
    if (current.parentId) {
      const newParentId = String(data.get('parentId') || '') || current.parentId;
      if (newParentId !== current.parentId) patch.parentId = newParentId;
    }
    const newConfirmed = data.get('confirmed') === '1';
    if (newConfirmed !== Boolean(current.confirmed)) patch.confirmed = newConfirmed;
    if (!Object.keys(patch).length) { catStatusNote('内容没有变化，未提交修改。'); return; }
    await runCategoryAction({ categoryId, patch }, '分类已更新，02–05 已同步联动。');
  }
  async function submitLedgerCategoryDelete(event) {
    event.preventDefault();
    const data = new FormData(event.target);
    const categoryId = String(data.get('categoryId') || '');
    const migrateToCategoryId = String(data.get('migrateToCategoryId') || '') || null;
    if (categoryId === migrateToCategoryId) return catStatusNote('迁移目标不能是待删除分类本身。', true);
    const item = sharedCategoryTree().find(c => c.categoryId === categoryId);
    if (!item) return catStatusNote('分类不存在，请刷新。', true);
    const targetName = migrateToCategoryId ? (sharedCategoryTree().find(c => c.categoryId === migrateToCategoryId)?.name || '') : '';
    if (!window.confirm(migrateToCategoryId
      ? `确认删除「${item.path || item.name}」并把商品/下级迁移到「${targetName}」？商品不会被删除，06 历史快照不变。`
      : `确认删除「${item.path || item.name}」且不做迁移？商品本身保留（解除品类引用）${!item.parentId ? '，其下级二级会一并停用、不会升为一级' : ''}。`)) return;
    await runCategoryAction({ action: 'delete', categoryId, migrateToCategoryId }, '分类已删除并妥善处理商品与子分类。');
  }
  async function submitLedgerCategoryMerge(event) {
    event.preventDefault();
    const data = new FormData(event.target);
    const categoryId = String(data.get('categoryId') || '');
    const migrateToCategoryId = String(data.get('migrateToCategoryId') || '');
    if (!migrateToCategoryId) return catStatusNote('请选择合并目标分类。', true);
    if (categoryId === migrateToCategoryId) return catStatusNote('源分类与合并目标不能相同。', true);
    const src = sharedCategoryTree().find(c => c.categoryId === categoryId);
    const dst = sharedCategoryTree().find(c => c.categoryId === migrateToCategoryId);
    if (!src || !dst) return catStatusNote('源分类或目标分类已不存在，请刷新。', true);
    if (!window.confirm(`确认将「${src.path || src.name}」合并到「${dst.path || dst.name}」？商品与关键词将并入目标，源分类停用，之后重导账簿不会复活源分类。`)) return;
    await runCategoryAction({ action: 'merge', categoryId, migrateToCategoryId }, '分类已合并，商品与关键词已并入目标。');
  }

  function ledgerOpenPermissionDialog(mode = 'auto') {
    feedback('编辑已可直接使用，无需密码授权。', true);
  }
  function onClick(event) {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const action = button.dataset.action;
    if (action === 'mobile-sync') { void openMobileSyncDialog().catch(error=>feedback(error.message,true)); return; }
    if (action === 'stock-transfer') {
      const form = byId('inventory-transfer-form');
      const productSelect = form?.querySelector('[name="productId"]');
      if (!form || !productSelect) return feedback('货位转移表单尚未加载。', true);
      const maintenance = form.closest('details');
      if (maintenance) maintenance.open = true;
      productSelect.value = button.dataset.productId || '';
      form.scrollIntoView({block:'nearest'});
      productSelect.focus({preventScroll:true});
      return;
    }
    if (action === 'stock-category-filter') { headerCategoryMulti.inventory = []; inventoryCategoryFilter = button.dataset.id || ''; inventoryPage = 1; renderInventory(); return; }
    if (action === 'cat-add-dialog') { openCatAddDialog(button.dataset.level || 'l1'); return; }
    if (action === 'cat-inline-open') {
      const row = button.closest('.cat-row');
      const form = row?.querySelector(`form.cat-inline-add[data-cat-inline-add="${button.dataset.level}"]`);
      if (!form) return;
      form.classList.add('show'); button.hidden = true; form.querySelector('input')?.focus();
      return;
    }
    if (action === 'cat-inline-cancel') {
      const form = button.closest('form.cat-inline-add');
      const row = form?.closest('.cat-row');
      const level = form?.dataset.catInlineAdd;
      form?.classList.remove('show'); form?.reset();
      const plus = row?.querySelector(`.cat-plus[data-level="${level}"]`);
      if (plus) plus.hidden = false;
      return;
    }
    if (action === 'cat-quick-delete') {
      const deleteId = button.dataset.id || '';
      const deleteName = button.dataset.name || '';
      if (!deleteId) return;
      const tree = models.inventory?.categoryTree || models.ledger?.categoryTree || [];
      const node = tree.find(c => c.categoryId === deleteId);
      if (!node || node.sourceName !== 'manual') return feedback('系统原有的分类不能删除（只能删自定义添加的）。', true);
      const children = tree.filter(c => c.parentId === deleteId).length;
      const seen = new Set(); let goods = 0;
      for (const p of [...(models.ledger?.products || []), ...(models.inventory?.products || [])]) { if (p.categoryId === deleteId && !seen.has(p.productId)) { seen.add(p.productId); goods++; } }
      if (children || goods) return feedback(`「${deleteName || '该分类'}」下还有 ${children} 个子分类、${goods} 个商品，请先把它下面的商品或子分类迁移走，再删除。`, true);
      if (!window.confirm(`删除空分类「${deleteName}」？`)) return;
      void mutate('updateCategory', { action: 'delete', categoryId: deleteId, migrateToCategoryId: null }, '分类已删除。');
      return;
    }
    if (action === 'stock-cat-filter') {
      headerCategoryMulti.inventory = [];
      const id = button.dataset.id || '';
      if (button.dataset.level === 'l1') { inventoryCatL1 = id; inventoryCategoryFilter = id; }
      else inventoryCategoryFilter = id;
      inventoryPage = 1; renderInventory(); return;
    }
    if (action === 'stock-toggle-money') { inventoryShowMoney = !inventoryShowMoney; renderInventory(); return; }
    if (action === 'stock-page') { const target = Number(button.dataset.id); if (Number.isSafeInteger(target) && target > 0) { inventoryPage = target; renderInventory(); } return; }
    if (action === 'inventory-view') { inventoryViewMode = button.dataset.view === 'movements' ? 'movements' : 'stock'; renderInventory(); return; }
        if (action === 'inventory-movement-page') { const target = Number(button.dataset.id); if (Number.isSafeInteger(target) && target > 0) { inventoryMovementPage = target; renderInventory(); } return; }
    if (action === 'inventory-movement-reset') { inventoryMovementType = ''; inventoryMovementRound = ''; inventoryMovementFrom = ''; inventoryMovementTo = ''; inventoryMovementQuery = ''; inventoryMovementPage = 1; renderInventory(); return; }
    if (['floor','inventory','scan','ledger','records','reconciliation'].includes(action)) { event.preventDefault(); void navigateAndRefresh(action); return; }
    if (action === 'assistant' || action === 'settings') { event.preventDefault(); navTo(action); return; }
    if (action === 'archive-new') { event.preventDefault(); void navigateAndRefresh('ledger'); feedback('新一轮由账簿预览并确认后创建。'); return; }
    if (action === 'ledger-open-edit') { event.preventDefault(); ledgerOpenEdit(button.dataset.productId); return; }
    if (action === 'sale-open') { event.preventDefault(); openSaleDialog(); return; }
    if (action === 'holds') { event.preventDefault(); void showHolds(); return; }
    if (action === 'zone') { event.preventDefault(); selectZone(button.dataset.id); return; }
    if (action === 'region-close') { selectedZone=''; scene?.reset(); renderFloor(); return; }
    if (action === 'close-detail') { byId('detail')?.close(); return; }
    if (action === 'hold-confirm-sale') {
      const counted = button.closest('li')?.querySelector('[data-hold-counted]')?.value;
      if (!counted) return feedback('请选择这笔成交商品是否已扫入本轮实盘。', true);
      void resolveHold(button.dataset.holdId, 'confirm-sale', counted === 'yes');
      return;
    }
    if (action === 'hold-cancel') { void resolveHold(button.dataset.holdId, 'cancel'); return; }
    if (action === 'retry-ledger-commit') { void retryPendingLedgerCommit(unresolvedLedgerCommit); return; }
    if (action === 'choose-ledger-file') { byId('ledger-file')?.click(); return; }
    if (action === 'commit-ledger') { void commitLedger(); return; }
    if (action === 'scan-toggle-stage') { void scanToggleStage(); return; }
    if (action === 'scan-volume-up' || action === 'scan-volume-down') {
      const step = action === 'scan-volume-up' ? 10 : -10;
      scanSound.volume = Math.max(0, Math.min(100, (Number(scanSound.volume) || 0) + step));
      localStorage.setItem('scanSoundVolume', String(scanSound.volume));
      document.querySelectorAll('.scan-sound-val').forEach(el => { el.textContent = `${scanSound.volume}%`; });
      document.querySelectorAll('.scan-sound>button[data-action="scan-sound-toggle"]').forEach(b => { b.textContent = scanSound.muted ? '🔇' : '🔊'; });
      scanSound.beep('ok');
      return;
    }
    if (action === 'scan-sound-toggle') {
      scanSound.muted = !scanSound.muted;
      localStorage.setItem('scanSoundMuted', scanSound.muted ? '1' : '0');
      button.textContent = scanSound.muted ? '🔇' : '🔊';
      if (!scanSound.muted) scanSound.beep('ok');
      return;
    }
    if (action === 'scan-finish') { void scanFinishRound(); return; }
    if (action === 'retry-scan-queue') { void drainScanQueue(); return; }
    if (action === 'recover-scan') {
      const index = Number(button.dataset.index);
      const item = scanFailures[index];
      const input = byId('barcode');
      if (!item || !input || input.value.trim()) return feedback('请先处理当前条码输入。', true);
      if (item.roundId !== models.scan?.round?.roundId) return feedback('该笔属于其他轮次，请核对后处理。', true);
      input.value = item.barcodeRaw;
      byId('scan-quantity').value = String(item.quantity);
      input.focus({ preventScroll: true });
      input.select();
      scanFailures.splice(index, 1);
      paintScanQueue();
      return;
    }
    if (action === 'scan-product-detail') {
      const pid = button.dataset.productId || '';
      const bc = button.dataset.barcode || '';
      if (!pid) return feedback('陌生商品：账面没有对应商品，无商品可看。', true);
      void navigateAndRefresh('ledger').then(async () => {
        if (bc) { ledgerQuery = bc; try { models.ledger = await read('ledger'); renderCurrent(); } catch (e) {} }
        if (typeof ledgerOpenEdit === 'function') ledgerOpenEdit(pid);
      });
      return;
    }
    if (action === 'scan-delete') { void mutate('deleteScanEntry', { entryId: button.dataset.entryId }, '流水已标记删除，保留原序号与恢复入口。'); return; }
    if (action === 'scan-restore') { void mutate('restoreScanEntry', { entryId: button.dataset.entryId }, '流水已恢复并重新计入累计。'); return; }
    if (action === 'scan-cat') {
      headerCategoryMulti.scan = [];
      if (button.dataset.level === 'l1') { scanCatL1 = button.dataset.id || ''; scanCatL2 = ''; }
      else scanCatL2 = button.dataset.id || '';
      renderScan(); return;
    }
    if (action === 'scan-clear') { scanQuery = ''; renderScan(); return; }
    if (action === 'scan-voice-open') { openScanVoiceTool(); return; }
    if (action === 'scan-voice-close') { closeScanVoiceTool(); return; }
    if (action === 'scan-voice-toggle') {
      if (voiceState.listening) { stopVoiceRecognition(); voiceState.status = '已暂停监听；可手动修改文本，或点击继续监听。'; renderScan(); ledgerOpenDialog('scan-voice-dialog'); }
      else startVoiceRecognition();
      return;
    }
    if (action === 'scan-voice-clear') { voiceState.draft[VOICE_FIELDS[voiceState.fieldIndex].key] = ''; renderScan(); ledgerOpenDialog('scan-voice-dialog'); byId('voice-current-input')?.focus(); return; }
    if (action === 'scan-voice-next') {
      const fieldKey = VOICE_FIELDS[voiceState.fieldIndex].key;
      voiceState.draft[fieldKey] = voiceCurrentInputValue();
      const wasListening = voiceState.listening;
      stopVoiceRecognition();
      if (voiceState.fieldIndex < VOICE_FIELDS.length - 1) voiceState.fieldIndex += 1;
      voiceState.status = voiceState.fieldIndex === VOICE_FIELDS.length - 1 && fieldKey === VOICE_FIELDS[VOICE_FIELDS.length - 1].key
        ? '已到最后一项备注；可修改后点「说完了 · 去商品信息确认」。' : '已记录上一字段，当前：' + VOICE_FIELDS[voiceState.fieldIndex].label + '。';
      renderScan(); ledgerOpenDialog('scan-voice-dialog');
      if (wasListening) startVoiceRecognition(); else byId('voice-current-input')?.focus();
      return;
    }
    if (action === 'scan-voice-finish') {
      voiceState.draft[VOICE_FIELDS[voiceState.fieldIndex].key] = voiceCurrentInputValue();
      stopVoiceRecognition();
      voiceState.confirming = true;
      voiceState.status = '已结束监听，进入商品信息确认（尚未写入数据库）。';
      renderScan(); ledgerOpenDialog('scan-voice-dialog');
      return;
    }
    if (action === 'scan-voice-back') { voiceState.confirming = false; renderScan(); ledgerOpenDialog('scan-voice-dialog'); return; }
    if (action === 'scan-voice-jump') {
      voiceState.draft[VOICE_FIELDS[voiceState.fieldIndex].key] = voiceCurrentInputValue();
      const nextIndex = Math.max(0, Math.min(VOICE_FIELDS.length - 1, Number(button.dataset.index) || 0));
      const wasListening = voiceState.listening;
      voiceState.fieldIndex = nextIndex;
      stopVoiceRecognition();
      renderScan(); ledgerOpenDialog('scan-voice-dialog');
      if (wasListening) startVoiceRecognition(); else byId('voice-current-input')?.focus();
      return;
    }
    if (action === 'scan-image-open') { openScanImageTool(); return; }
    if (action === 'scan-image-close') { closeScanImageTool(); return; }
    if (action === 'scan-image-pick') { event.preventDefault(); byId('scan-image-file')?.click(); return; }
    if (action === 'scan-image-detect') { collectImageDraftFromForm(); void detectImageBarcode(); return; }

    if (action === 'scan-edit-close') { scanEditEntryId = ''; renderScan(); return; }
    if (action === 'ledger-view') { ledgerView = button.dataset.id || 'book'; ledgerPage = 1; renderLedger(); return; }
    if (action === 'ledger-batch-compare') { ledgerCompareBatchId = button.dataset.id || ''; ledgerView = 'compare'; renderLedger(); return; }
    if (action === 'ledger-skip-issue') {
      void mutate('skipLedgerIssue', { batchId: button.dataset.batchId, rowNumber: Number(button.dataset.rowNumber), reason: '操作员确认跳过' }, '异常行已标记为明确跳过，原始行未改写。');
      return;
    }
    if (action === 'ledger-compare-clear') {
      ledgerCompareBatchId = '';
      void readCurrentPage().then(renderCurrent).catch(error => feedback(`批次对比清除失败：${error.message}`, true));
      return;
    }
    if (action === 'ledger-cat') {
      headerCategoryMulti.ledger = [];
      if (button.dataset.level === 'l1') { ledgerCatL1 = button.dataset.id || ''; ledgerCatL2 = ''; }
      else ledgerCatL2 = button.dataset.id || '';
      ledgerPage = 1; renderLedger(); return;
    }
    if (action === 'ledger-page') { const target = Number(button.dataset.id); if (Number.isSafeInteger(target) && target > 0) { ledgerPage = target; renderLedger(); } return; }
            if (action === 'ledger-category-manage') { openCategoryManager(); return; }
    if (action === 'cat-manage-open') { openCategoryManager(button.dataset.id || ''); return; }
    if (action === 'cat-close') { closeCategoryManager(); return; }
    if (action === 'cat-refresh') { void readCurrentPage().then(() => { renderCategoryManager(true); catStatusNote('已重新读取最新分类数据。'); }).catch(e => catStatusNote(e.message, true)); return; }
    if (action === 'cat-select-l1') { catUi.activeL1Id = button.dataset.id || ''; catUi.createParentId = catUi.activeL1Id; renderCategoryManager(true); return; }
    if (action === 'cat-edit-fill') { catUi.editId = button.dataset.id || ''; renderCategoryManager(false); return; }
    if (action === 'cat-reorder-step') { void catReorderStep(button.dataset.id || '', Number(button.dataset.dir || 1)); return; }
    if (action === 'cat-move-apply') {
      const id = button.dataset.id || '';
      const sel = document.querySelector(`[data-cat-move-select="${CSS.escape(id)}"]`);
      const newParent = sel?.value || '';
      if (!newParent) return catStatusNote('请先选择要移动到的目标一级分类。', true);
      void runCategoryAction({ categoryId: id, patch: { parentId: newParent } }, '二级分类已移动到其他一级下，02–05 已联动。');
      return;
    }
    if (action === 'cat-create-sub-preset') {
      const form = byId('ledger-category-create-form');
      if (form) { form.elements.parentId.value = catUi.activeL1Id || ''; catUi.createParentId = catUi.activeL1Id || ''; form.elements.name.focus(); }
      return;
    }
    if (action === 'ledger-dialog-close') {
      if (button.dataset.id === 'ledger-category-dialog') closeCategoryManager();
      else ledgerCloseDialog(button.dataset.id || '');
      return;
    }
    if (action === 'ledger-clear') { ledgerQuery=''; void readCurrentPage().then(renderCurrent).catch(error=>feedback(`搜索失败：${error.message}`,true)); return; }
    if (action === 'discard-ledger-preview') { if (blockNewLedgerImport()) return; ledgerPreviewSerial++; preview=null; lastLedgerFile=null; lastLedgerRoundName=''; renderLedger(); feedback('已放弃账簿预览；未写入。'); return; }
    if (action === 'db-backup') {
      void mutate('createBackup', { confirmed: true }, '备份已生成并通过校验。').then(result => {
        if (result) window.alert(`备份位置：${result.filePath}`);
      });
      return;
    }
    if (action === 'db-restore') { byId('restore-backup-file')?.click(); return; }
    if (action === 'reset-operational') { void resetOperationalData(); return; }
    if (action === 'open-archive') { void openArchive(button.dataset.archiveId); return; }
    if (action === 'records-list') { selectedArchiveId=''; selectedArchiveModel=null; selectedArchiveRound=null; selectedArchiveReconcile=null; renderRecords(); return; }
    if (action === 'records-tab') { recordsDetailTab = button.dataset.tab || 'ledger'; renderRecords(); return; }
    if (action === 'records-ledger-cat') { recordsLedgerMulti=[];if(button.dataset.level==='l1'){recordsLedgerL1=button.dataset.id||'';recordsLedgerL2='';}else recordsLedgerL2=button.dataset.id||'';renderRecords();return; }
    if (action === 'records-ledger-clear') { recordsLedgerQuery='';recordsLedgerL1='';recordsLedgerL2='';recordsLedgerMulti=[];renderRecords();return; }
    if (action === 'records-scan-cat') { recordsScanCat = button.dataset.id || ''; renderRecords(); return; }
    if (action === 'records-scan-filter-reset') { recordsScanQuery = ''; recordsScanCat = ''; renderRecords(); return; }
    if (action === 'records-export') { void exportRecordsWorkbook(button.dataset.roundId || ''); return; }
    if (action === 'records-reopen') { recordsReopenTarget = button.dataset.roundId || ''; renderRecords(); return; }
    if (action === 'records-reopen-close') { recordsReopenTarget = ''; ledgerCloseDialog('records-reopen-dialog'); renderRecords(); return; }
    if (action === 'records-continue') { void navigateAndRefresh('scan'); return; }
    if (action === 'records-go-reconcile') { void navigateAndRefresh('reconciliation'); return; }
    if (action === 'records-filter-reset') { recordsQuery=''; recordsStatusFilter=''; recordsDateFrom=''; recordsDateTo=''; renderRecords(); return; }
    if (action === 'delete-archive') { void deleteArchive(); return; }
  }
  function onSubmit(event) {
    const form = event.target;
    if (form.id === 'search') {
      event.preventDefault();
      filterQuery = String(byId('search-text')?.value || '').trim();
      inventoryPage = 1;
      void navigateAndRefresh('inventory');
      return;
    }
    if (form.id === 'ledger-compare-form') {
      event.preventDefault();
      ledgerCompareBatchId = String(new FormData(form).get('batchId') || '');
      void readCurrentPage().then(renderCurrent).catch(error => feedback(`批次对比失败：${error.message}`, true));
      return;
    }
    if (form.id === 'ledger-search-form') {
      event.preventDefault();
      ledgerQuery = String(new FormData(form).get('query') || '').trim();
      ledgerPage = 1;
      void readCurrentPage().then(renderCurrent).catch(error=>feedback(`搜索失败：${error.message}`,true));
      return;
    }
    if (form.id === 'scan-form') { void submitScan(event); return; }
    if (form.id === 'records-ledger-filter-form') { event.preventDefault();recordsLedgerQuery=String(new FormData(form).get('q')||'').trim();renderRecords();return; }
    if (form.id === 'records-scan-filter-form') {
      event.preventDefault();
      recordsScanQuery = String(new FormData(form).get('q') || '').trim();
      renderRecords(); return;
    }
    if (form.id === 'scan-search-form') {
      event.preventDefault();
      scanQuery = String(new FormData(form).get('query') || '').trim();
      renderScan(); return;
    }
    if (form.id === 'scan-edit-form') { void submitScanEdit(event); return; }
    if (form.id === 'scan-voice-confirm-form') {
      event.preventDefault();
      const data = new FormData(form);
      const patch = {};
      const sku = String(data.get('skuCode') || '').trim();
      const name = String(data.get('productName') || '').trim();
      const catId = String(data.get('categoryId') || '');
      const retailRaw = String(data.get('retailPrice') || '').trim();
      const costRaw = String(data.get('costPrice') || '').trim();
      if (sku) patch.skuCode = sku;
      if (name) patch.productName = name;
      if (catId) patch.categoryId = catId;
      for (const [raw, key] of [[retailRaw, 'retailPriceCents'], [costRaw, 'costPriceCents']]) {
        if (!raw) continue;
        const cents = ledgerYuanToCents(raw);
        if (!Number.isSafeInteger(cents) || cents < 0) { feedback('价格须为非负金额（最多两位小数）。', true); return; }
        patch[key] = cents;
      }
      const vnote = String(data.get('note') || '').trim();
      if (vnote) patch.note = vnote;
      void saveScanToolPatch(String(byId('voice-target-entry')?.value || data.get('entryId') || ''), patch, '语音补录信息已确认保存并同步各页。').then(ok => { if (ok) closeScanVoiceTool(); });
      return;
    }
    if (form.id === 'scan-image-form') {
      event.preventDefault();
      const data = new FormData(form);
      const entryId = String(byId('image-target-entry')?.value || data.get('entryId') || '');
      const entry = activeScanEntries().find(item => item.entryId === entryId);
      if (!entry) { feedback('所选扫码流水不存在或已删除。', true); return; }
      const barcode = String(data.get('barcode') || '').trim();
      if (barcode && barcode !== String(entry.barcodeRaw)) {
        feedback(`图片条码 ${barcode} 与所选流水条码 ${entry.barcodeRaw} 不一致，已阻止保存以防串商品。`, true);
        return;
      }
      const patch = {};
      const name = String(data.get('productName') || '').trim();
      const sku = String(data.get('skuCode') || '').trim();
      const catId = String(data.get('categoryId') || '');
      if (name && name !== String(entry.productName || '')) patch.productName = name;
      if (sku && sku !== String(entry.skuCode || '')) patch.skuCode = sku;
      if (catId && catId !== String(entry.categoryId || '')) patch.categoryId = catId;
      for (const [field, key] of [['retailPrice', 'retailPriceCents'], ['costPrice', 'costPriceCents']]) {
        const raw = String(data.get(field) || '').trim();
        if (!raw) continue;
        const cents = ledgerYuanToCents(raw);
        if (!Number.isSafeInteger(cents) || cents < 0) { feedback('价格须为非负金额（最多两位小数）。', true); return; }
        const current = key === 'retailPriceCents' ? entry.retailPriceCents : entry.costPriceCents;
        if (cents !== current) patch[key] = cents;
      }
      const note = String(data.get('note') || '').trim();
      if (note !== String(entry.note || '')) patch.note = note;
      void saveScanToolPatch(entryId, patch, '图片补录信息已确认保存并同步各页。').then(ok => { if (ok) closeScanImageTool(); });
      return;
    }

    if (form.id === 'sale-form') {
      event.preventDefault();
      const data = new FormData(form);
      const raw = String(data.get('productId') || '').trim();
      const quantity = Number(data.get('quantity') || 0);
      const note = String(data.get('note') || '').trim();
      const roundId = models.scan?.round?.roundId;
      if (!raw || !Number.isInteger(quantity) || quantity < 1) return feedback('请选择商品并填写数量。', true);
      if (!roundId) return feedback('当前没有活动轮次。', true);
      const hit = (models.scan?.products || []).find(p => p.productId === raw || p.barcode === raw);
      if (!hit) return feedback('请从下拉里选择商品（输入品名/条码选择一项）。', true);
      byId('detail')?.close();
      void mutate('recordMovement', { roundId, productId: hit.productId, movementType: 'sale', quantity, ...(note ? { note } : {}) }, `已登记销售：${hit.productName} × ${quantity}，实盘扣减 ${quantity} 件。`);
      return;
    }
    if (form.id === 'scan-count-form') { void submitKnownCount(event); return; }
    if (form.id === 'hold-create') { void submitHold(event); return; }
    if (form.id === 'ledger-form') { void submitLedger(event); return; }
    if (form.id === 'ledger-edit-form') { void submitLedgerEdit(event); return; }
    if (form.matches('form.cat-inline-add')) {
      event.preventDefault();
      const level = form.dataset.catInlineAdd;
      const data = new FormData(form);
      const name = String(data.get('name') || '').trim();
      const kw = String(data.get('keywords') || '').trim();
      if (!name) return;
      const hashPage = String(location.hash || '').replace('#', '');
      const parentId = level === 'l2' ? (hashPage === 'inventory' ? inventoryCatL1 : hashPage === 'scan' ? scanCatL1 : ledgerCatL1) : null;
      if (level === 'l2' && !parentId) return feedback('请先选一个一级分类，再给它加二级分类。', true);
      void mutate('updateCategory', { action: 'create', parentId, name, keywords: kw }, '分类已新增。').then(res => {
        if (!res || !kw) return;
        const created = res.categoryId || sharedCategoryTree().find(c => c.name === name && (c.parentId || null) === (parentId || null))?.categoryId;
        if (created) void applyKeywordsToExisting(created, name, kw);
      });
      return;
    }
    if (form.id === 'cat-quick-add') {
      event.preventDefault();
      const name = String(new FormData(form).get('name') || '').trim();
      if (!name) return;
      void runCategoryAction({ action: 'create', parentId: catUi.activeL1Id || null, name, keywords: '' }, '分类已新增。').then(() => { byId('cat-quick-add')?.reset(); });
      return;
    }
    if (form.id === 'ledger-category-create-form') { void submitLedgerCategoryCreate(event); return; }
    if (form.id === 'ledger-category-update-form') { void submitLedgerCategoryUpdate(event); return; }
    if (form.id === 'ledger-category-delete-form') { void submitLedgerCategoryDelete(event); return; }
    if (form.id === 'ledger-category-merge-form') { void submitLedgerCategoryMerge(event); return; }
    if (form.id === 'inventory-export-form') { void exportStock(event); return; }
    if (form.id === 'inventory-transfer-form') { void transferInventory(event); return; }
    if (form.id === 'inventory-adjust-form') { void adjustInventory(event); return; }
    if (form.id === 'records-reopen-form') { void submitRecordsReopen(event); return; }
    if (form.id === 'records-search-form') {
      event.preventDefault();
      recordsQuery = String(new FormData(form).get('query') || '').trim();
      renderRecords();
      return;
    }
    if (form.id === 'movement-search-form') {
      event.preventDefault();
      inventoryMovementQuery = String(new FormData(form).get('query') || '').trim();
      inventoryMovementPage = 1;
      renderInventory();
      return;
    }
    if (form.id === 'inventory-search') {
      event.preventDefault();
      filterQuery = String(new FormData(form).get('query') || '').trim();
      inventoryPage = 1;
      void readCurrentPage().then(async () => { await refreshInventoryBatchIfNeeded(); renderCurrent(); }).catch(error=>feedback(`搜索失败：${error.message}`,true));
    }
  }
  function onChange(event) {
    const target = event.target;
    if (target?.id === 'restore-backup-file') {
      const file = target.files?.[0];
      target.value = '';
      void restoreSelectedBackup(file);
      return;
    }
    if (target.matches('input[data-cat-rename]')) {
      const renameId = target.dataset.catRename || '';
      const nextName = String(target.value || '').trim();
      if (renameId && nextName) void runCategoryAction({ categoryId: renameId, patch: { name: nextName } }, '分类已改名。');
      return;
    }
    if (target.matches('input[data-import-file], #ledger-file')) {
      const file = target.files?.[0];
      target.value = '';
      if (file) void startLedgerPreview(file);
    }
    else if (target.id === 'scan-scope') {
      scanScopeSelection = target.value || '';
      const scope = (models.scan?.availableScopes || []).find(item => item.scopeId === scanScopeSelection);
      scanLocationSelection = scope?.scopeType === 'location' && scope.locationId != null ? '' : '__unassigned__';
      renderScan();
    }
    else if (target.id === 'scan-location') { scanLocationSelection = target.value; renderScan(); }
    else if (target.id === 'voice-target-entry') { voiceState.targetEntryId = target.value; }
    else if (target.id === 'image-target-entry') { collectImageDraftFromForm(); imageState.targetEntryId = target.value; }
    else if (target.id === 'scan-image-file') { const file = target.files?.[0]; target.value = ''; if (file) readImageFile(file); }
    else if (target.id === 'scan-status') { scanStatus = target.value || ''; renderScan(); }
    else if (target.id === 'scan-sound-volume') {
      scanSound.volume = Number(target.value) || 0;
      localStorage.setItem('scanSoundVolume', String(scanSound.volume));
      const label = target.parentElement && target.parentElement.querySelector('.scan-sound-val');
      if (label) label.textContent = `${scanSound.volume}%`;
      scanSound.beep('ok');
    }
    else if (target.id === 'ledger-stock-filter') { ledgerStockFilter = target.value || ''; ledgerPage = 1; renderLedger(); }
    else if (target.id === 'records-status') { recordsStatusFilter = target.value || ''; renderRecords(); }
    else if (target.id === 'records-date-from') { recordsDateFrom = target.value || ''; renderRecords(); }
    else if (target.id === 'records-date-to') { recordsDateTo = target.value || ''; renderRecords(); }
    else if (target.id === 'stock-location') { inventoryLocationFilter = target.value || '__all__'; inventoryPage = 1; renderInventory(); }
    else if (target.id === 'stock-page-size') { const size = Number(target.value); if ([20,50,100].includes(size)) { inventoryPageSize = size; inventoryPage = 1; renderInventory(); } }
    else if (target.id === 'stock-sort' && ['default','category'].includes(target.value)) { inventorySortMode = target.value; inventoryPage = 1; renderInventory(); }
    else if (target.id === 'inventory-batch') { void loadInventoryBatch(target.value || ''); }
    else if (target.id === 'movement-type') { inventoryMovementType = target.value || ''; inventoryMovementPage = 1; renderInventory(); }
    else if (target.id === 'movement-round') { inventoryMovementRound = target.value || ''; inventoryMovementPage = 1; renderInventory(); }
    else if (target.id === 'movement-from') { inventoryMovementFrom = target.value || ''; inventoryMovementPage = 1; renderInventory(); }
    else if (target.id === 'movement-to') { inventoryMovementTo = target.value || ''; inventoryMovementPage = 1; renderInventory(); }
    else if (target.id === 'movement-page-size') { const size = Number(target.value); if ([20,50,100].includes(size)) { inventoryMovementPageSize = size; inventoryMovementPage = 1; renderInventory(); } }
    else if (target.dataset?.catRole === 'edit-select') { catUi.editId = target.value || ''; renderCategoryManager(false); }
    else if (target.dataset?.catRole === 'delete-select') { catUi.deleteId = target.value || ''; renderCategoryManager(true); }
    else if (target.dataset?.catRole === 'merge-select') { catUi.mergeSourceId = target.value || ''; renderCategoryManager(true); }
    else if (target.id === 'ledger-edit-cat1') {
      const cat2 = byId('ledger-edit-cat2');
      if (cat2) cat2.innerHTML = `<option value="">不指定</option>${ledgerLevel2(target.value).map(item =>
        `<option value="${esc(item.categoryId)}">${esc(item.name)}</option>`).join('')}`;
    }
  }
  function onKeydown(event) {
    if (event.key === 'F2') { event.preventDefault(); void navigateAndRefresh('scan'); }
  }
  function setupLedgerDrop() {
    const ledger = byId('ledger');
    ledger.addEventListener('dragover', event => {
      if (![...(event.dataTransfer?.types || [])].includes('Files')) return;
      event.preventDefault();
      ledger.classList.add('receiving');
    });
    ledger.addEventListener('dragleave', event => {
      if (!ledger.contains(event.relatedTarget)) ledger.classList.remove('receiving');
    });
    ledger.addEventListener('drop', event => {
      event.preventDefault();
      ledger.classList.remove('receiving');
      const files = [...(event.dataTransfer?.files || [])];
      if (files.length !== 1) return feedback('一次请放入一个账簿文件。', true);
      void startLedgerPreview(files[0]);
    });
  }
  function start() {
    renderScene();
    setupLedgerDrop();
    document.addEventListener('click', onClick);
    document.addEventListener('click', event => {
      const span = event.target.closest && event.target.closest('[data-log-seq]');
      if (!span || span.querySelector('input')) return;
      event.preventDefault();
      const seq = Number(span.dataset.logSeq);
      const oldReason = span.dataset.reason || '';
      const input = document.createElement('input');
      input.type = 'text'; input.value = oldReason; input.maxLength = 2000;
      input.style.cssText = 'width:100%;font-size:12px;height:24px;padding:0 4px;box-sizing:border-box';
      span.textContent = ''; span.appendChild(input); input.focus(); input.select();
      let done = false;
      const finish = async (save) => {
        if (done) return; done = true;
        const val = String(input.value || '').trim();
        if (!save || val === oldReason) { renderCurrent(); return; }
        const res = await mutate('updateEditLogReason', { sequence: seq, reason: val || '无' }, '修改原因已更新。');
        renderCurrent();
      };
      input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); void finish(true); } else if (e.key === 'Escape') { e.preventDefault(); void finish(false); } });
      input.addEventListener('blur', () => { void finish(true); });
    });
    try { window.Assistant?.start?.(); } catch {}
    document.addEventListener('click', event => {
      if (event.target.closest('button,input,select')) return;
      const editSpan = event.target.closest('[data-scan-edit]');
      if (editSpan && currentPage === 'scan') {
        if (editSpan.closest('.scan-deleted')) return;
        if (editSpan.closest('[data-scan-source="manual-count"]')) return feedback('手动追加记录可在差异页修正实盘。', true);
        return scanInlineRename(editSpan);
      }
    });
    document.addEventListener('cancel', event => {
      if (event.target.id === 'scan-edit-dialog') scanEditEntryId = '';
    });
    document.addEventListener('submit', onSubmit);
    document.addEventListener('change', onChange);
    document.addEventListener('input', event => {
      if (event.target.id !== 'scan-count-filter') return;
      const sel = byId('scan-count-form')?.querySelector('select[name="productId"]');
      if (!sel) return;
      const q = String(event.target.value || '').trim().toLowerCase();
      let first = null;
      for (const o of sel.options) { const hit = !q || (o.textContent || '').toLowerCase().includes(q); o.hidden = !hit; if (hit && !first && o.value) first = o; }
      if (first) sel.value = first.value;
    });
    /* 条码点击放大：× / Esc / 点背景关闭 */
    document.addEventListener('click', e => {
      const svg = e.target.closest('.table-barcode svg,.scan-barcode-svg,.inline-barcode svg');
      if (svg) {
        const codeText = svg.getAttribute('aria-label')?.replace('条形码 ', '') || '';
        showBarcodeZoom(svg, codeText); return;
      }
    });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') { const z = document.getElementById('barcode-zoom'); if (z && !z.hidden) { z.hidden = true; e.stopPropagation(); } } }, true);
    /* 点击条码数字复制 */
    document.addEventListener('click', e => {
      const copyBtn = e.target.closest('[data-copy-code]');
      if (!copyBtn) return;
      const codeToCopy = copyBtn.dataset.copyCode || '';
      if (!codeToCopy) return;
      const done = () => { feedback(`已复制条码：${codeToCopy}`); try { let t = document.getElementById('copy-toast'); if (!t) { t = document.createElement('div'); t.id = 'copy-toast'; t.style.cssText = 'position:fixed;left:50%;top:18px;transform:translateX(-50%);background:#111;color:#fff;padding:6px 14px;border-radius:6px;font-size:13px;z-index:9999;pointer-events:none;box-shadow:0 2px 8px rgba(0,0,0,.2)'; document.body.appendChild(t); } t.textContent = `已复制：${codeToCopy}`; t.style.display = 'block'; clearTimeout(window.__copyToastTimer); window.__copyToastTimer = setTimeout(() => { t.style.display = 'none'; }, 1500); } catch (err) {} };
      const fallback = () => {
        const ta = document.createElement('textarea');
        ta.value = codeToCopy; ta.style.position = 'fixed'; ta.style.opacity = '0';
        document.body.appendChild(ta); ta.select();
        try { document.execCommand('copy'); done(); } catch (err) { feedback('复制失败，请手动选择条码数字复制。', true); }
        ta.remove();
      };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(codeToCopy).then(done, fallback);
      else fallback();
    });

    ensureCategoryDialogRoot();
    document.addEventListener('dragstart', event => {
      const item = event.target?.closest?.('[data-cat-drag]');
      if (!item) return;
      catUi.dragId = item.dataset.catId || '';
      catUi.dragParent = item.dataset.catParent || '';
      if (event.dataTransfer) { event.dataTransfer.effectAllowed = 'move'; try { event.dataTransfer.setData('text/plain', catUi.dragId); } catch {} }
      item.classList.add('cat-dragging');
    });
    document.addEventListener('dragover', event => {
      const item = event.target?.closest?.('[data-cat-drag]');
      if (!item || !catUi.dragId || (item.dataset.catParent || '') !== catUi.dragParent) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
      for (const el of document.querySelectorAll('[data-cat-drag].cat-drag-over')) if (el !== item) el.classList.remove('cat-drag-over');
      item.classList.add('cat-drag-over');
    });
    document.addEventListener('drop', event => {
      const item = event.target?.closest?.('[data-cat-drag]');
      if (!item || !catUi.dragId) return;
      event.preventDefault();
      if ((item.dataset.catParent || '') !== catUi.dragParent) return;
      const sx = event.clientX, sy = event.clientY, targetId = item.dataset.catId;
      item.classList.remove('cat-drag-over');
      void submitCatDragReorder(targetId, sx, sy);
    });
    document.addEventListener('dragend', () => {
      catUi.dragId = null;
      for (const el of document.querySelectorAll('[data-cat-drag].cat-dragging,[data-cat-drag].cat-drag-over')) el.classList.remove('cat-dragging', 'cat-drag-over');
    });

    document.addEventListener('dragover', event => {
      if (event.target?.closest?.('#image-dropzone')) { event.preventDefault(); if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'; }
    });
    document.addEventListener('drop', event => {
      if (!event.target?.closest?.('#image-dropzone')) return;
      event.preventDefault(); event.stopPropagation();
      const files = Array.from(event.dataTransfer?.files || []);
      const file = files.find(item => String(item.type || '').startsWith('image/')) || files[0];
      if (file) readImageFile(file);
    });
    document.addEventListener('paste', event => {
      if (!imageState.open) return;
      const items = Array.from(event.clipboardData?.items || []);
      const imageItem = items.find(item => item.kind === 'file' && String(item.type || '').startsWith('image/'));
      if (!imageItem) return;
      const file = imageItem.getAsFile();
      if (file) { event.preventDefault(); readImageFile(file); }
    });

    window.addEventListener('message', bridgeMessage);
    document.addEventListener('keydown', onKeydown);
    window.addEventListener('popstate', () => {
      const page = (location.hash.slice(1) || 'floor');
      if (viewForPage[page]) void navigateAndRefresh(page);
    });
    const initial = location.hash.slice(1);
    currentPage = viewForPage[initial] ? initial : 'ledger';
    document.body.classList.add('tidy-workflow');
    for (const page of Object.keys(viewForPage)) byId(page).hidden = page !== currentPage;
    if (currentPage === 'reconciliation') loadReconciliationFrame();
    void readAll().then(() => {
      if (!initial && !location.hash && currentPage === 'ledger') {
        const stage = models.scan?.round?.state;
        const page = stage === 'open' ? 'scan' : stage === 'paused' ? 'reconciliation'
          : (models.records?.rounds || []).some(row => row.state === 'completed') ? 'records' : 'ledger';
        navTo(page);
      } else {
        renderCurrent();
      }
      if (currentPage === 'reconciliation') loadReconciliationFrame();
    }).catch(error => feedback(`首次读取失败：${error.message}`, true));
    if (typeof window.shishu.onMobileFeedback === 'function') window.shishu.onMobileFeedback(event=>{
      const action=event.action==='delete'?'删除扫码':'修改数量';
      scanSound.beep('ok');
      savedScanToast(`手机${action}成功 · ${event.name || event.barcode} × ${event.quantity}`);
    });
    if (typeof window.shishu.onDataChanged === 'function') window.shishu.onDataChanged(event => {
      if (drainingScans) return;
      if (Number.isSafeInteger(event?.revision) && event.revision <= revision) return;
      void readCurrentPage().then(async () => { await refreshSelectedArchiveIfNeeded(); await refreshInventoryBatchIfNeeded(); renderCurrent(); })
        .catch(error => feedback(`数据已变化，但重读失败：${error.message}`, true));
    });
    renderCurrent();
  }
  window.startShishuOriginalCanonicalUI = start;
})();

/* ==== 扫码页：条码框始终保持可用（点按钮/切分类后自动回到条码框，扫码枪直接打）==== */
(function () {
  const isScan = () => String(location.hash || '').replace('#', '') === 'scan';
  const input = () => document.getElementById('barcode');
  const editable = (t) => {
    if (!t || !t.tagName) return false;
    const tag = t.tagName.toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || t.isContentEditable;
  };
  const grab = () => {
    if (!isScan() || editable(document.activeElement) || document.querySelector('dialog[open]')) return;
    const el = input();
    if (el && document.activeElement !== el) { try { el.focus({ preventScroll: true }); } catch (e) { el.focus(); } }
  };
  document.addEventListener('keydown', (e) => {
    if (!isScan() || e.ctrlKey || e.altKey || e.metaKey) return;
    if (!editable(e.target) && e.key && e.key.length === 1) grab();
  }, true);
  document.addEventListener('click', (e) => {
    if (!isScan() || editable(e.target)) return;
    setTimeout(grab, 80);
  }, true);
  setInterval(() => {
    if (isScan() && (!document.activeElement || document.activeElement === document.body)) grab();
  }, 700);
})();

/* ==== 04：把「状态」下拉从 details 外壳搬到搜索行，避免浮层错位 ==== */
(function () {
  function relocate() {
    const sel = document.getElementById('ledger-stock-filter');
    const bar = document.querySelector('#ledger .filter-bar');
    if (!sel || !bar || bar.contains(sel)) return;
    const wrap = document.createElement('label');
    wrap.className = 'scan-status-inline';
    wrap.appendChild(document.createTextNode('状态'));
    sel.parentNode && sel.parentNode.removeChild(sel);
    wrap.appendChild(sel);
    bar.appendChild(wrap);
  }
  setInterval(relocate, 600);
})();


/* ==== 04/06：强制展开 workflow-more 面板（取消浮层收纳，避免错位）==== */
(function () {
  setInterval(function () {
    var st = document.getElementById('ledger-status-more');
    if (st && !st.open) st.open = true;
  }, 500);
})();






// Only one desktop flyout owns focus at a time. Never close a dialog behind it.
(function () {
  const flyouts = '.shell details.workflow-more[open], #floor > details.more-settings[open]';
  document.addEventListener('pointerdown', event => {
    if (event.target.closest('dialog,.category-header-popover')) return;
    for (const menu of document.querySelectorAll(flyouts)) {
      if (!menu.contains(event.target)) menu.open = false;
    }
  }, true);
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.defaultPrevented ||
        document.querySelector('dialog[open],.category-header-popover,#barcode-zoom:not([hidden])')) return;
    const menu = [...document.querySelectorAll(flyouts)].find(item => item.getClientRects().length);
    if (menu) {
      menu.open = false;
      menu.querySelector('summary')?.focus({preventScroll:true});
    }
  });
})();

// The scan history now scrolls independently. Keep the jump action beside the
// filters so that it cannot cover the quantity, note or delete controls.
(function () {
  const scanner = document.getElementById('scanner');
  if (!scanner) return;
  const jump = document.createElement('button');
  jump.id = 'scroll-top-btn';
  jump.type = 'button';
  jump.textContent = '↑ 回顶部';
  jump.addEventListener('click', () => {
    scanner.querySelector('.scan-table-wrap')?.scrollTo({top:0, behavior:'smooth'});
    window.scrollTo({top:0, behavior:'smooth'});
  });
  function sync() {
    const bar = scanner.querySelector('.scan-compact-log .workflow-query');
    if (!bar) return;
    if (jump.parentElement !== bar) bar.append(jump);
    const offset = scanner.querySelector('.scan-table-wrap')?.scrollTop || 0;
    jump.style.display = Math.max(offset,window.scrollY) > 240 ? 'block' : 'none';
  }
  scanner.addEventListener('scroll', sync, {capture:true,passive:true});
  window.addEventListener('scroll', sync, {passive:true});
})();

/* Desktop navigation: drag existing tabs to choose a personal order. Routes and data stay unchanged. */
(function () {
  const nav=document.querySelector('header.bar nav.nav');
  if(!nav)return;
  const actions=['floor','inventory','scan','ledger','reconciliation','records'];
  const storageKey='shishu.desktop.nav-order.v1';
  const buttons=()=>Array.from(nav.querySelectorAll('button[data-action]')).filter(b=>actions.includes(b.dataset.action));
  const save=()=>{try{localStorage.setItem(storageKey,JSON.stringify(buttons().map(b=>b.dataset.action)));}catch{}};
  try{
    const order=JSON.parse(localStorage.getItem(storageKey)||'null');
    if(Array.isArray(order)&&order.length===actions.length&&new Set(order).size===actions.length&&order.every(x=>actions.includes(x))){
      const byAction=new Map(buttons().map(b=>[b.dataset.action,b]));
      for(const action of order){const button=byAction.get(action);if(button)nav.append(button);}
    }
  }catch{}
  let dragged=null, suppressClickUntil=0;
  for(const button of buttons()){button.draggable=true;button.title='点击进入，左右拖动调整顺序';}
  function clearMarker(){for(const b of buttons())b.classList.remove('nav-drop-before','nav-drop-after');}
  nav.addEventListener('dragstart',event=>{
    const target=event.target.closest('button[data-action]');
    if(!target||!actions.includes(target.dataset.action))return;
    dragged=target;target.classList.add('nav-is-dragging');
    event.dataTransfer.effectAllowed='move';event.dataTransfer.setData('text/plain',target.dataset.action);
  });
  nav.addEventListener('dragover',event=>{
    const target=event.target.closest('button[data-action]');
    if(!dragged||!target||target===dragged||!actions.includes(target.dataset.action))return;
    event.preventDefault();event.dataTransfer.dropEffect='move';clearMarker();
    const rect=target.getBoundingClientRect();
    target.classList.add(event.clientX<rect.left+rect.width/2?'nav-drop-before':'nav-drop-after');
  });
  nav.addEventListener('drop',event=>{
    const target=event.target.closest('button[data-action]');
    if(!dragged||!target||!actions.includes(target.dataset.action))return;
    event.preventDefault();clearMarker();
    if(target!==dragged){
      const rect=target.getBoundingClientRect();
      nav.insertBefore(dragged,event.clientX<rect.left+rect.width/2?target:target.nextSibling);
      save();
    }
    suppressClickUntil=Date.now()+200;
  });
  nav.addEventListener('dragend',()=>{dragged?.classList.remove('nav-is-dragging');dragged=null;clearMarker();});
  nav.addEventListener('click',event=>{
    if(Date.now()<suppressClickUntil){event.preventDefault();event.stopImmediatePropagation();}
  },true);
})();

'use strict';
window.CANONICAL_UI_MODE = true;
(() => {
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const milli = value => value == null ? '—' : (Number(value) / 1000).toLocaleString('zh-CN', { maximumFractionDigits:3 });
  const integer = value => value == null ? '—' : Number(value).toLocaleString('zh-CN');
  const id = () => globalThis.crypto?.randomUUID?.() || `reconcile-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const embedded = window.parent !== window;
  const api = !embedded ? window.shishu : null;
  let revision = 0, model = null, query = '', categoryId = '', catL1 = '', statusFilter = 'all', showAll = true;
  (function injectCatStyle(){ if (document.getElementById('re-cat-style')) return; const s=document.createElement('style'); s.id='re-cat-style'; s.textContent='html body .category-filters.cat-row{height:auto!important;min-height:0!important;max-height:none!important;flex-wrap:wrap!important;overflow:visible!important;gap:6px!important;padding:8px 12px!important}html body .re-cat-line{display:flex;align-items:center;flex-wrap:wrap;gap:6px;width:100%!important;flex:1 1 100%!important}html body .re-cat-line button{min-height:30px!important;padding:3px 10px!important;font-size:.8rem;border-radius:6px}'; document.head.append(s); })();
  const pending = new Map();
  const readOnly = () => !model?.round || model.round.state !== 'open';
  function feedback(message, error = false) {
    let node = $('#feedback');
    if (!node) { node = document.createElement('p'); node.id='feedback'; node.setAttribute('role','status'); document.body.append(node); }
    node.textContent=message; node.classList.toggle('warn',error); node.hidden=!message;
  }
  function parentRequest(kind, payload = {}) {
    return new Promise((resolve, reject) => {
      const requestId=id(); const timer=setTimeout(()=>{pending.delete(requestId);reject(new Error('主页面未返回 canonical IPC 结果。'));},15000);
      pending.set(requestId,{resolve,reject,timer});
      window.parent.postMessage({channel:'shishu-ui-bridge',kind,requestId,...payload},'*');
    });
  }
  function useModel(next, nextRevision) {
    model=next || null;
    if(Number.isSafeInteger(nextRevision))revision=nextRevision;
    render();
  }
  async function loadModel() {
    try {
      if (embedded) {
        const response=await parentRequest('refresh');
        if(!response?.ok)throw new Error(response?.error?.message || '读取差异页失败。');
        useModel(response.data,response.revision);
      } else {
        if(!api)throw new Error('当前环境没有 window.shishu SQLite IPC。');
        const response=await api.readModel({view:'reconcile'});
        if(Number.isSafeInteger(response?.revision))revision=response.revision;
        if(!response?.ok)throw new Error(response?.error?.message || '读取差异页失败。');
        useModel(response.data,response.revision);
      }
    } catch(error) { feedback(`SQLite 读取失败：${error.message}`,true); }
  }
  async function invoke(command,args) {
    const request={requestId:id(),expectedRevision:revision,...args};
    let response, nextModel;
    try {
      if (embedded) {
        const result=await parentRequest('mutate',{command,args});
        response=result.response; nextModel=result.model;
      } else {
        response=await api[command](request);
        if(Number.isSafeInteger(response?.revision))revision=response.revision;
        if(response?.ok) {
          const refreshed=await api.readModel({view:'reconcile'});
          if(!refreshed?.ok)throw new Error(refreshed?.error?.message || '操作成功，但 SQLite readModel 重读失败。');
          nextModel=refreshed.data; revision=refreshed.revision;
        }
      }
      if(!response?.ok) { feedback(response?.error?.message || '操作失败。',true); return response; }
      if(nextModel)useModel(nextModel,revision);
      feedback('操作已提交；页面已从 SQLite readModel 重读。');
      return response;
    } catch(error) { feedback(error.message || '操作失败。',true); return null; }
  }
  function roundStateLabel(value) { return ({open:'进行中',paused:'已暂停',completed:'已结束 · 已冻结',voided:'已作废 · 只读'})[value] || value || '—'; }
  function statusLabel(product) {
    const review=product.reviewState;
    if(review==='pending')return '待复核';
    if(review==='rejected')return '驳回';
    if(review==='approved')return '已审核';
    if(review==='invalidated')return '审核已失效';
    return ({unseen:'未盘',partial:'部分已盘',complete:'已完成',needs_review:'需复核'})[product.coverageState] || product.coverageState || '—';
  }
  function timeOf(event) { return event.occurredAt || event.physicalAt || event.recordedAt || event.createdAt || event.created_at || ''; }
  function eventId(event) { return event.eventId || event.reviewId || event.event_id || event.review_id || ''; }
  function eventText(event) {
    const values=[];
    if(event.productName)values.push(event.productName);
    if(event.productId)values.push(`商品 ${event.productId}`);
    if(event.barcodeRaw)values.push(`条码 ${event.barcodeRaw}`);
    if(event.quantityUnits!=null)values.push(`${event.quantityUnits} 件`);
    else if(event.physicalQtyUnits!=null)values.push(`${event.physicalQtyUnits} 件`);
    if(event.fromLocationId!=null||event.toLocationId!=null)values.push(`${event.fromLocationId??'未分配'} → ${event.toLocationId??'未分配'}`);
    if(event.previousQuantityUnits!=null||event.newQuantityUnits!=null)values.push(`库存 ${event.previousQuantityUnits??'—'} → ${event.newQuantityUnits??'—'}`);
    if(event.reviewStatus)values.push(`审核 ${event.reviewStatus}`);
    if(event.mark)values.push(`标注 ${event.mark}`);
    if(Array.isArray(event.tags)&&event.tags.length)values.push(`标签 ${event.tags.join('、')}`);
    if(event.reason||event.reviewNote||event.noteText||event.note)values.push(event.reason||event.reviewNote||event.noteText||event.note);
    if(event.pendingReason)values.push(`待核 ${event.pendingReason}`);
    if(event.resolutionState)values.push(`挂单 ${event.resolutionState}`);
    return values.join(' · ') || (event.details ? JSON.stringify(event.details) : '事件内容未提供');
  }
  function buildEventList(data) {
    const events=data?.archiveSnapshot?.events;
    if(!events||typeof events!=='object')return null;
    const items=[];
    const groups=[
      ['countEvents','盘点 / 扫码'],['businessEvents','营业 / 挂单'],['serviceEvents','服务项'],
      ['reviewEvents','审核'],['locationTransferEvents','货位转移'],['noteEvents','备注'],['inventoryBalanceEvents','库存 posting']
    ];
    for(const [key,label] of groups) for(const event of (Array.isArray(events[key])?events[key]:[])) items.push({event,label});
    const unknown=data?.archiveSnapshot?.pageSnapshots?.scan?.unknownScanEvents || [];
    for(const event of unknown)items.push({event,label:'陌生码'});
    return items.sort((a,b)=>String(timeOf(a.event)).localeCompare(String(timeOf(b.event))) || a.label.localeCompare(b.label));
  }
  function showEvents(data) {
    const items=buildEventList(data);
    const modal=$('#ask'); if(!modal)return;
    modal.innerHTML=`<div class="row"><h2>${esc(data?.roundId||'本轮')} · 操作流水</h2><button class="push" data-close-events aria-label="关闭">×</button></div><p class="muted">事件仅从 canonical <code>archiveSnapshot.events</code> 与冻结 scan snapshot 读取。</p>${items===null?'<p class="warn" role="alert">readRound 未提供 archiveSnapshot；流水不可用，已关闭，不回退到顶层 events。</p>':items.map(({event,label})=>`<div class="event"><small>${esc(timeOf(event)||'时间缺失')} · ${esc(event.eventType||event.movementType||event.reviewStatus||label)}</small><br>${esc(eventText(event))}${eventId(event)?`<small>事件 ID：${esc(eventId(event))}</small>`:''}</div>`).join('')||'<p>归档快照中没有可展示事件。</p>'}`;
    if(!modal.open)modal.showModal();
  }
  function reviewDialog(product) {
    const modal=$('#ask'); if(!modal)return;
    modal.innerHTML=`<form id="canonical-review-form" data-product-id="${esc(product.productId)}"><div class="row"><h2>审核 ${esc(product.productName)}</h2><button type="button" class="push" data-close-events aria-label="关闭">×</button></div><label>审核结果<select name="status"><option value="approved">通过</option><option value="rejected">驳回</option><option value="pending">保留待复核</option></select></label><label>标注（选填）<input name="mark" maxlength="200" placeholder="例如：特别标注；留空不改标注"></label><label>原因（选填）<textarea name="reason" maxlength="2000"></textarea></label><button class="primary" type="submit">提交审核</button></form>`;
    if(!modal.open)modal.showModal();
  }
  function countDialog(product) {
    const scopes=(model.availableScopes||[]).filter(scope=>['open','queued','paused'].includes(scope.status));
    const rows=(model.coverageByLocation||[]).filter(row=>row.productId===product.productId);
    const options=scopes.map(scope=>`<option value="${esc(scope.scopeId)}">${esc(scope.label)} · ${esc(scope.status)}</option>`).join('');
    const locationOptions=rows.map(row=>`<option value="${row.locationId==null?'__unassigned__':esc(row.locationId)}" data-scope="${esc(row.scopeId)}">${esc(row.locationName||'未分配')}</option>`).join('');
    const modal=$('#ask'); if(!modal)return;
    modal.innerHTML=`<form id="canonical-count-form" data-product-id="${esc(product.productId)}"><div class="row"><h2>修正实盘 · ${esc(product.productName)}</h2><button type="button" class="push" data-close-events>×</button></div><label>盘点范围<select name="scopeId">${options}</select></label><label>货位<select name="locationId">${locationOptions}</select></label><label>本范围实盘总数<input name="quantity" type="number" min="0" step="1" required></label><label>原因（选填）<input name="reason" maxlength="2000"></label><button class="primary" type="submit" ${options&&locationOptions?'':'disabled'}>提交修正</button>${options&&locationOptions?'':'<p class="warn">当前 readModel 没有该商品的可用范围/货位覆盖记录。</p>'}</form>`;
    if(!modal.open)modal.showModal();
    const scopeSelect=$('select[name="scopeId"]',modal),locationSelect=$('select[name="locationId"]',modal);
    const filterLocations=()=>{const current=scopeSelect.value; for(const option of locationSelect.options) option.hidden=option.dataset.scope!==current; const first=[...locationSelect.options].find(option=>!option.hidden); if(first)locationSelect.value=first.value;};
    scopeSelect?.addEventListener('change',filterLocations);filterLocations();
  }
  function render() {
    if(!model) {
      $('#sourceLabel').textContent='SQLite IPC 未连接';
      $('#body').innerHTML='<tr><td colspan="10" class="empty">正在等待 canonical readModel。</td></tr>';
      return;
    }
    const products=model.products||[], categories=model.categories||[], round=model.round;
    const total=model.summary?.totalSkus ?? 0;
    const catTree=model.categoryTree||categories||[];
    const catById=new Map(catTree.map(item=>[item.categoryId,item]));
    const chainOf=id=>{const chain=[];let cur=catById.get(id);const seen=new Set();while(cur&&!seen.has(cur.categoryId)){seen.add(cur.categoryId);chain.unshift(cur.categoryId);cur=cur.parentId?catById.get(cur.parentId):null;}return chain;};
    const rows=products.filter(product=>{
      const filterCatId=categoryId||catL1;
      if(filterCatId&&!(product.categoryId&&chainOf(product.categoryId).includes(filterCatId)))return false;
      if(statusFilter==='review'&&product.reviewState!=='pending')return false;
      if(statusFilter==='open'&&product.coverageState!=='unseen')return false;
      if(statusFilter==='reviewed'&&product.reviewState!=='approved')return false;
      if(!showAll&&product.coverageState==='complete'&&product.reviewState==='approved')return false;
      if(query&&!`${product.barcode||''} ${product.skuCode||''} ${product.productName||''} ${product.categoryPath||''}`.toLocaleLowerCase().includes(query.toLocaleLowerCase()))return false;
      return true;
    });
    const widths=[72,160,118,100,90,88,230,125,260];
    const names=['覆盖 / 审核','条码','品类','账面数量','本轮实盘','差异（千分）','商品','审核状态','审核操作'];
    $('#cols').innerHTML=widths.map(width=>`<col style="width:${width}px">`).join('');
    $('.wrap table').style.setProperty('width',`${widths.reduce((a,b)=>a+b,0)}px`,'important');
    $('#head').innerHTML=names.map(name=>`<th>${name}</th>`).join('');
    $('.wrap').classList.add('show-finance');
    $('#sourceLabel').textContent=`SQLite canonical · ${round?.roundId||'无活动轮次'}`;
    const statBoxes=$$('.stats b');
    if(statBoxes[0])statBoxes[0].textContent=integer(model.summary?.totalSkus);
    if(statBoxes[1])statBoxes[1].textContent=milli(model.summary?.ledgerQtyMilli);
    if(statBoxes[2])statBoxes[2].textContent=integer(model.summary?.completeCountPhysicalUnits);
    if($('#statDiff'))$('#statDiff').textContent=milli(model.summary?.differenceQtyMilli);
    if($('#statDiffItems'))$('#statDiffItems').textContent=integer(model.summary?.pendingSkuCount);
    $('#body').innerHTML=rows.map(product=>{
      const canReview=!readOnly()&&(product.allowedActions||[]).includes('reviewItem')&&typeof product.reviewFingerprint==='string'&&product.reviewFingerprint.length>0;
      return `<tr><td><span class="flag">${esc(statusLabel(product))}</span></td><td class="code">${esc(product.barcode||'—')}</td><td>${esc(product.categoryPath||product.categoryName||'未填品类')}</td><td class="num">${milli(product.ledgerQtyMilli)}</td><td class="num">${product.countedPhysicalUnits==null?'未盘':integer(product.countedPhysicalUnits)}</td><td class="num">${milli(product.differenceQtyMilli)}</td><td>${esc(product.productName)}<small>${esc(product.skuCode||product.productId)}</small></td><td>${esc(product.reviewState||'—')}${product.pendingReasons?.length?`<small>${esc(product.pendingReasons.join('；'))}</small>`:''}</td><td>${canReview?`<button type="button" data-act="review" data-id="${esc(product.productId)}">审核 / 标注</button><button type="button" data-act="count" data-id="${esc(product.productId)}">修正实盘</button>`:'<span class="muted">只读 / 当前不可审核</span>'}</td></tr>`;
    }).join('')||'<tr><td colspan="9" style="text-align:center;height:130px">没有符合条件的商品。</td></tr>';
    $('.filters').innerHTML=[['all','全部'],['review','待复核'],['open','未盘'],['reviewed','已审核']].map(([key,label])=>`<button type="button" data-status="${key}" class="${statusFilter===key?'active':''}" aria-pressed="${statusFilter===key}">${label}</button>`).join('');
    if (catL1 && !catById.has(catL1)) catL1='';
    if (categoryId && !catById.has(categoryId)) categoryId='';
    const activeL1=catL1||(categoryId?catById.get(categoryId)?.parentId:'')||'';
    const reL1=catTree.filter(c=>!c.parentId);
    const reL2=catTree.filter(c=>c.parentId&&(!catL1||c.parentId===catL1));
    const eBtn=(key,label,level,active)=>`<button type="button" class="cat-btn ${active?'active':''}" data-e-cat="${esc(key)}" data-level="${level}" aria-pressed="${active}">${esc(label)}</button>`;
    $('.category-filters').innerHTML=`<div class="re-cat-line"><span class="cat-label">一级</span>${eBtn('', '全部一级', '1', !catL1)}${reL1.map(c=>eBtn(c.categoryId,c.name,'1',activeL1===c.categoryId)).join('')}<button type="button" data-e-cat-manage="1" class="quiet">管理分类</button></div><div class="re-cat-line"><span class="cat-label">二级</span>${eBtn('', '全部二级', '2', !categoryId)}${reL2.map(c=>eBtn(c.categoryId,c.name,'2',categoryId===c.categoryId)).join('')}</div>`;
    const progress=$('.progress b'); if(progress)progress.textContent=`${integer(model.summary?.completeSkuCount)} / ${integer(model.summary?.physicalSkus)} 款`;
    const track=$('.track i'); if(track)track.style.width='0%';
    const end=$('.end');
    if(end){end.textContent=round?.state==='completed'?'已结束 · 已冻结':round?.state==='voided'?'已作废 · 只读':round?.state==='paused'?'已暂停':'结束本轮盘点';end.disabled=!round||round.state!=='open';}
    $('#void').textContent='作废当前轮';$('#void').disabled=!round||!['open','paused'].includes(round.state);
    const sync=$('#syncStock'); if(sync)sync.hidden=true;
    for(const selector of ['#nextRound','#archiveExit','#blankNew']) {const button=$(selector);if(button)button.hidden=true;}
    const scopes=model.availableScopes||[];
    if($('#scope'))$('#scope').textContent=`范围 ${scopes.length} 项`;
    const countButton=$('#events'); if(countButton)countButton.textContent='操作流水';
    const historyButton=$('#history'); if(historyButton)historyButton.textContent='本轮 / 历史';
    const label=$('.caption'); if(label)label.textContent=round?`${roundStateLabel(round.state)} · 表格数据均来自 SQLite readModel`:'当前没有盘点轮次';
  }
  function navigate(page) {
    if(embedded)window.parent.postMessage({channel:'shishu-ui-bridge',kind:'navigate',page},'*');
    else location.assign(`./index.html#${page}`);
  }
  async function openEvents() {
    if(!model?.round?.roundId)return showEvents({roundId:'',state:'none'});
    try {
      let round;
      if(embedded) {
        const response=await parentRequest('read-round',{roundId:model.round.roundId});
        if(!response?.ok)throw new Error(response?.error?.message||'读取本轮事件失败。');
        round=response.data;
      } else {
        const response=await api.readRound({roundId:model.round.roundId});
        if(!response?.ok)throw new Error(response?.error?.message||'读取本轮事件失败。');
        round=response.data;
      }
      showEvents(round);
    } catch(error) { feedback(`流水读取失败：${error.message}`,true); }
  }
  async function finishRound() {
    const round=model?.round,scopes=model?.availableScopes||[];
    if(!round||round.state!=='open')return;
    if(!window.confirm(`确认结束「${round.name||round.roundId}」？将使用当前 SQLite readModel 中 ${scopes.length} 个范围 ID 调用 finishRound；结束后冻结本轮。不会另行改写 2.5D 场景位置。`))return;
    await invoke('finishRound',{roundId:round.roundId,confirmedScopeIds:scopes.map(scope=>scope.scopeId),confirmed:true});
  }
  async function voidRound() {
    const round=model?.round; if(!round||!['open','paused'].includes(round.state))return;
    const reason=window.prompt('填写作废原因：');
    if(!reason?.trim())return;
    if(!window.confirm(`确认作废当前未完成轮次？原因：${reason.trim()}`))return;
    await invoke('voidRound',{roundId:round.roundId,reason:reason.trim()});
  }
  function roundWorkbook() {
    if(!model?.round?.roundId)return feedback('没有可导出的轮次。',true);
    if(!window.confirm('导出当前轮次工作簿？审核工作表将只使用冻结归档 snapshot.events.reviewEvents。'))return;
    void invoke('exportReport',{kind:'round-workbook',roundId:model.round.roundId,confirmed:true});
  }
  async function submitForm(event) {
    const form=event.target;
    if(form.id==='canonical-review-form') {
      event.preventDefault();const product=model.products.find(item=>item.productId===form.dataset.productId);if(!product)return;
      const data=new FormData(form),mark=String(data.get('mark')||'').trim(),reason=String(data.get('reason')||'').trim();
      const args={roundId:model.round.roundId,productId:product.productId,status:String(data.get('status')),reviewFingerprint:product.reviewFingerprint,...(mark?{mark}:{}),...(reason?{reason}:{})};
      $('#ask').close();await invoke('reviewItem',args);return;
    }
    if(form.id==='canonical-count-form') {
      event.preventDefault();const productId=form.dataset.productId,data=new FormData(form),quantity=Number(data.get('quantity'));
      if(!Number.isSafeInteger(quantity)||quantity<0)return feedback('实盘数量须为 0 或正整数。',true);
      const scopeId=String(data.get('scopeId')),loc=String(data.get('locationId'));
      const reason=String(data.get('reason')||'').trim();$('#ask').close();
      await invoke('adjustCount',{roundId:model.round.roundId,scopeId,locationId:loc==='__unassigned__'?null:loc,productId,action:'set-total',quantity,...(reason?{reason}:{})});return;
    }
    if(form.id==='recon-search-form') {event.preventDefault();query=String(new FormData(form).get('query')||'').trim();render();}
  }
  function click(event) {
    const button=event.target.closest('button');if(!button)return;
    if(button.dataset.closeEvents!==undefined){$('#ask').close();return;}
    if(button.matches('.filters [data-status]')){statusFilter=button.dataset.status;render();return;}
    if(button.dataset.eCatManage!==undefined){if(embedded)window.parent.postMessage({channel:'shishu-ui-bridge',kind:'open-category'},'*');return;}
    if(button.dataset.eCat!==undefined){
      const idVal=button.dataset.eCat;
      if(button.dataset.level==='1'){catL1=(catL1===idVal?'':idVal);categoryId='';}
      else{categoryId=idVal;}
      render();return;
    }
    if(button.id==='events'){void openEvents();return;}
    if(button.id==='history'){navigate('records');return;}
    if(button.id==='scan'){navigate('scan');return;}
    if(button.id==='importGo'){navigate('ledger');return;}
    if(button.id==='scope'){showAll=!showAll;render();return;}
    if(button.id==='void'){void voidRound();return;}
    if(button.classList.contains('end')){void finishRound();return;}
    if(button.dataset.act==='review'){const product=model?.products?.find(item=>item.productId===button.dataset.id);if(product)reviewDialog(product);return;}
    if(button.dataset.act==='count'){const product=model?.products?.find(item=>item.productId===button.dataset.id);if(product)countDialog(product);return;}
    if(button.id==='export-workbook'){roundWorkbook();return;}
  }
  function change(event) {
    if(event.target.id==='canonical-category'){categoryId=event.target.value;render();}
  }
  function receive(event) {
    if(embedded && event.source!==window.parent)return;
    if(event.data?.channel!=='shishu-ui-bridge')return;
    const message=event.data;
    if(message.kind==='model'){useModel(message.model,message.revision);return;}
    if(message.kind==='error'){feedback(message.message||'差异页读取失败。',true);return;}
    if(message.kind==='response'&&message.requestId&&pending.has(message.requestId)) {
      const item=pending.get(message.requestId);pending.delete(message.requestId);clearTimeout(item.timer);item.resolve(message.result ?? message.response ?? message);
      return;
    }
  }
  document.addEventListener('submit',event=>{void submitForm(event);});
  document.addEventListener('click',click);
  document.addEventListener('change',change);
  window.addEventListener('message',receive);
  document.querySelectorAll('#syncStock,#nextRound,#archiveExit,#blankNew').forEach(button=>button.hidden=true);
  if($('#more-settings')){}
  const panel=$('.more-settings-panel');
  if(panel&&!$('#export-workbook')){const button=document.createElement('button');button.type='button';button.id='export-workbook';button.textContent='导出轮次工作簿';panel.append(button);}
  $('#sourceLabel').textContent='等待 SQLite readModel';
  $('#recon-search-form')?.addEventListener('submit',event=>{event.preventDefault();query=String($('#recon-search')?.value||'').trim();render();});
  if(embedded)window.parent.postMessage({channel:'shishu-ui-bridge',kind:'ready'},'*');
  else void loadModel();
})();

'use strict';

function roundItem(p){
  const places=locations(stock,p).map(id=>({id,n:count(stock,p.id,id)}));
  const pending=unassigned(stock,p.id);
  if(pending)places.push({id:null,n:pending});
  const unverified=stock.holds.some(h=>h.id===p.id&&h.status==='pending');
  /* 这一栏是“扫码录入/账面”比对，不是实际库存管理比对：实盘只取本轮扫码数。 */
  const expected=Stock.roundExpected(stock,p),scan=Stock.roundCount(stock,p.id);
  const diff=unverified?null:(scan==null||expected==null?null:scan-expected);
  const status=scan==null?'未盘':diff===null?'差异待定':diff===0?'一致':'有差异';
  return {id:p.id,label:p.name,code:p.code,baseline:p.expected,expected,
    actual:scan,places,diff,status,unverified};
}

function differenceText(r){
  if(r.diff===null)return r.status;
  if(!r.diff)return '一致';
  return (r.diff<0?'少 ':'多 ')+Math.abs(r.diff)+' 件';
}

function amountText(r){
  if(r.actual===null)return '未盘';
  return (r.status==='差异待定'?'已录 ':'')+r.actual+' 件';
}

function differenceStyle(r){return r.diff<0?'shortage':r.diff>0?'surplus':'';}

function amountBar(r,actual,max){
  if(r.diff===null||!r.diff)return '';
  const percent=n=>100*n/max+'%';
  const line=actual?Math.min(r.expected,r.actual):r.expected;
  return `<span class="quantity-graph" aria-hidden="true"><i style="width:${percent(line)}"></i>
    ${actual?`<i class="variance ${differenceStyle(r)}" style="left:${percent(line)};width:${percent(Math.abs(r.diff))}"></i>
    <i class="baseline" style="left:${percent(r.expected)}"></i>`:''}</span>`;
}

function roundComparison(matches){
  const rows=matches.map(roundItem).filter(r=>!ledgerFilter||r.status===ledgerFilter);
  rows.sort((a,b)=>Math.abs(b.diff??0)-Math.abs(a.diff??0));
  const max=Math.max(1,...rows.filter(r=>r.diff!==null&&r.diff!==0).map(r=>Math.max(r.expected,r.actual)));
  return `<div class="review-tools"><span>本轮冻结 · ${safe(stock.ledger?.name||"模拟数据")}</span>${ledgerFilterRow()}</div>
    <div class="compare-head"><h2>账面库存</h2><h2>扫码录入</h2></div>
    <div class="review-grid">${rows.map(r=>`<button class="pair" data-action="ledger-product" data-id="${r.id}">
    <span class="half"><span class="pair-name">${safe(r.label)}<small class="digits">${safe(r.code)}</small>${priceTag(item(r.id),r.expected)}</span><strong>${r.expected} 件</strong>${amountBar(r,false,max)}</span>
    <span class="half"><span class="pair-name">${safe(r.label)}<small>${r.code}</small></span><strong>${amountText(r)}<small class="${differenceStyle(r)}">${differenceText(r)===amountText(r)?'':differenceText(r)}</small></strong>${amountBar(r,true,max)}</span>
    </button>`).join('')||'<p class="empty">没有符合条件的商品</p>'}</div>`;
}

function reviewDialog(titleText,html){
  openDialog(`<div class="dialog-head"><h1 tabindex="-1" id="detail-title">${safe(titleText)}</h1>${btn('关闭','close-detail')}</div><div class="dialog-body review-body">${html}</div>`);
}

function eventLine(log){
  return `<li><time>${date.format(new Date(log.time))}</time><span>${safe(operations[log.mode]??'库存变动')} · ${safe(operationText(log))}</span></li>`;
}
function showProductReview(id,tab='difference'){
  const p=item(id);if(!p)return;
  const r=roundItem(p);
  const logs=stock.logs.filter(log=>log.id===id);
  const done=r.places.filter(s=>s.id&&s.n!==null).length, assigned=r.places.filter(s=>s.id).length;
  const placeRows=r.places.map(s=>`<div class="detail-line"><span>${name(s.id)}</span><b>${number(s.n)}</b></div>`).join('');
  const reason=r.unverified?'还有未核实的挂单':r.actual==null?'本轮还没扫到':'';
  const max=Math.max(1,r.expected,r.actual??0)*1.04;
  const delta=differenceText(r);
  const movement=r.expected-r.baseline;
  const diffView=`<div class="detail-line">账面库存 <b>${r.expected} 件</b></div>${amountBar(r,false,max)}
     <div class="detail-line">扫码录入 <b>${amountText(r)}</b></div>${amountBar(r,true,max)}
     <strong class="${differenceStyle(r)}">${delta}</strong> ${safe(reason)}`;
  const placeView=r.places.map(s=>`<div class="detail-line"><span>${name(s.id)} · ${number(s.n)}</span>${s.id?btn('查看货位','ledger-zone',id+'|'+s.id):''}</div>`).join('');
  const historyView=logs.length?`<ul class="review-events">${logs.map(eventLine).join('')}</ul>`:'本轮尚无该商品的操作记录。';
  const fraction=r.diff!==null&&r.expected>0?'差异 '+(Math.abs(r.diff)*100/r.expected).toFixed(1).replace(/\.0$/,'')+'%':delta;
  const maxPlace=Math.max(1,...r.places.map(s=>s.n??0));
  const data=[
    ['difference','差异对比',`<b class="${differenceStyle(r)}">${delta}</b><small>账面 ${r.expected} · 扫码 ${amountText(r)}</small><small>${fraction}</small>${amountBar(r,true,max)}`],
    ['zones','实际库存货位',`<b>${done} / ${assigned} 已盘</b>${r.places.slice(0,3).map(s=>`<small class="mini-place">${name(s.id)} <i style="width:${Math.round(38*(s.n??0)/maxPlace)}%"></i><b>${number(s.n)}</b></small>`).join('')}`],
    ['events','变动记录',`<b>本轮 ${logs.length} 笔</b>${logs.slice(0,3).map(l=>`<small>${date.format(new Date(l.time))} · ${safe(operations[l.mode]??'变动')} · ${safe(operationText(l))}</small>`).join('')}`]
  ];
  reviewDialog('差异详情',`<h2>${safe(p.name)}</h2><small>${p.id} · ${safe(p.code)}</small>${priceTag(p,r.expected)}
    <div class="dual"><section><h3>账面库存</h3><strong>${r.expected} 件</strong><small>对比基准</small>
    <div class="detail-line">开盘导入（模拟）<b>${r.baseline} 件</b></div><div class="detail-line">本轮已核变动<b>${signed(movement)} 件</b></div></section>
    <section><h3>扫码录入</h3><strong>${amountText(r)}</strong><small>本轮扫码件数</small></section></div>
    <section class="review-content" aria-live="polite"><h3>${data.find(v=>v[0]===tab)[1]}</h3>${tab==='difference'?diffView:tab==='zones'?placeView:historyView}</section>
    ${logs.length?`<div class="recent-event">最近变动　${date.format(new Date(logs[0].time))} · ${safe(operationText(logs[0]))}</div>`:''}
    <div class="review-cards">${data.map(([k,label,body])=>`<button data-action="ledger-card" data-id="${id}|${k}" aria-pressed="${tab===k}"><strong>${label}</strong>${body}</button>`).join('')}</div>`);
}

function reviewSnapshot(){
  return {rows:products.map(roundItem),areas:shelves.map(id=>({label:name(id),status:Stock.coverage(stock,id)})),batch:'本轮开盘导入（模拟）',
    unresolved:stock.pending.map(row=>({code:row.code,qty:row.qty})),lastEvent:stock.logs[0]?.time??null};
}
const archiveList=()=>stock.reviewArchives??[];
function refreshArchiveLabel(){
  const last=archiveList()[0];$('last-review').textContent=last?'上次盘点 · '+date.format(new Date(last.time)).split(' ')[0]:'上次盘点';
}
function archivePeriod(iso){
  return new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit'}).format(new Date(iso));
}
function summaryRows(snap){
  const rows=snap.rows;
  const diff=rows.filter(r=>r.diff!==null&&r.diff!==0);
  const incomplete=rows.filter(r=>r.diff===null);
  const list=group=>group.length?group.map(r=>`<li><span>${safe(r.label)}</span><b class="${differenceStyle(r)}">${differenceText(r)}</b></li>`).join(''):'<li>无</li>';
  return `<p>${safe(snap.batch)} · 共 ${rows.length} 款</p>
    <p>${snap.areas.map(a=>safe(a.label)+' · '+safe(a.status)).join('　')}</p>
    <h3>已确认差异 · ${diff.length} 款</h3><ul class="review-events">${list(diff)}</ul>
    <h3>仍需跟进 · ${incomplete.length} 款</h3><ul class="review-events">${list(incomplete)}</ul>
    ${snap.unresolved?.length?`<p>陌生商品条码 · ${snap.unresolved.length} 条，未核对</p>`:''}`;
}
function monthlyReport(month){
  const snapshots=archiveList().filter(entry=>archivePeriod(entry.time)===month);
  if(!snapshots.length)return '<p>本月还没有归档记录。</p>';
  const affected=new Map();
  for(const snap of snapshots){
    for(const r of snap.rows)if(r.diff!==null&&r.diff!==0){
      const v=affected.get(r.id)??{label:r.label,times:0};v.times++;affected.set(r.id,v);
    }
  }
  const latest=snapshots[0];
  return `<p>${month} · 已归档 ${snapshots.length} 份 · ${affected.size} 款商品曾出现差异</p>
    <ul class="review-events">${[...affected.values()].map(v=>`<li>${safe(v.label)}<b>${v.times} 份记录</b></li>`).join('')||'<li>无已确认差异</li>'}</ul>
    <h3>最近一次归档的盘点结果</h3>${summaryRows(latest)}`;
}
function showSummary(mode='preview',id=''){
  const archives=archiveList(), entry=archives.find(r=>r.id===id)??archives[0];
  const month=archivePeriod(entry?.time??Date.now());
  const links=`<div class="actions">${btn('本次盘点记录','ledger-summary')}${btn('当月汇报','ledger-month',mode==='archive'?month:'')}${btn('归档记录','ledger-archives')}</div>`;
  if(mode==='list'){
    reviewDialog('归档记录',links+(archives.length?archives.map(s=>`<div class="detail-line">${safe(date.format(new Date(s.time)))} · ${s.rows.length} 款 ${btn('查看详情','ledger-archive',s.id)}</div>`).join(''):'<p>还没有归档。盘点后点「生成总结」保存本次记录。</p>'));return;
  }
  if(mode==='archive'&&!entry){showSummary('list');return;}
  const selectedMonth=id||archivePeriod(Date.now());
  const title=mode==='archive'?'已归档 · '+date.format(new Date(entry.time)):mode==='month'?'当月汇报':'生成总结';
  const content=mode==='month'?monthlyReport(selectedMonth):mode==='archive'?summaryRows(entry):summaryRows(reviewSnapshot());
  reviewDialog(title,links+content+(mode==='preview'?btn('确认归档','ledger-freeze','','primary'):''));
}
function freezeReview(){
  const snap=reviewSnapshot(), archives=archiveList(), now=new Date().toISOString();
  const fingerprint=JSON.stringify(snap);
  const day=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'});
  if(archives[0]?.signature===fingerprint&&day.format(new Date(archives[0].time))===day.format(new Date(now))){
    showSummary('archive',archives[0].id);return;
  }
  const record={...snap,id:crypto.randomUUID(),time:now,signature:fingerprint};
  const next={...stock,reviewArchives:[record,...archives]};
  try{localStorage.setItem(key,JSON.stringify(next));}
  catch{flash('本机空间不足，未能保存本次记录。',true);return;}
  stock.reviewArchives=next.reviewArchives;refreshArchiveLabel();showSummary('archive',record.id);
}
function reviewAction(action,id){
  switch(action){
    case 'ledger-product':showProductReview(id);break;
    case 'ledger-card':{const [sku,tab]=id.split('|');showProductReview(sku,tab);detail.querySelector('[aria-pressed="true"]')?.focus();break;}
    case 'ledger-zone':{const [sku,zoneId]=id.split('|');detail.close();openDetails(zoneId,sku);break;}
    case 'ledger-summary':showSummary();break;
    case 'ledger-month':showSummary('month',id);break;
    case 'ledger-last':case 'ledger-archive':showSummary('archive',id);break;
    case 'ledger-archives':showSummary('list');break;
    case 'ledger-freeze':freezeReview();break;
    default:return false;
  }
  return true;
}

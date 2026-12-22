'use strict';
const Store=(()=>{
 const key='shishu-workbench-demo-v1',now=()=>new Date().toLocaleString('sv-SE',{timeZone:'Asia/Shanghai'});
 const prices=[[69,31],[899,485],[138,88],[65,31.5],[329,165],[569,320],[159,79.5],[29.9,15]];
 const model=Stock.products.map((p,i)=>({...p,retail:prices[i][0],cost:prices[i][1],category:({'袜子':'服装','羽毛球':'配件','其他':''})[p.category]??p.category}));
 function bind(s){
   s.catalog??=structuredClone(model);
   Stock.products.splice(0,Stock.products.length,...s.catalog);
   /* 品类按实际存入生成：目录里有什么店内末级品类就生成什么，不预设固定类 */
   Stock.categories.splice(0,Stock.categories.length,...new Set(s.catalog.map(p=>p.category).filter(Boolean)));
 }
 function load(){
  const s=JSON.parse(localStorage.getItem(key)||'null')||Stock.initial();
  s.empty??=false;s.archives??=[];s.archive??={name:'',date:'',createdAt:''};s.lastSyncedArchive??=null;
  if(!s.ledger&&!s.empty){/* 旧示例数据迁移：品类只用真实账面那套，清掉旧存档的「其他/袜子/羽毛球」 */
    const fix=c=>({'袜子':'服装','羽毛球':'配件','其他':''})[c]??c;
    for(const p of s.catalog||[])p.category=fix(p.category);
    for(const id in s.productCategories||{}){const c=fix(s.productCategories[id]);if(c)s.productCategories[id]=c;else delete s.productCategories[id]}
    for(const u of s.pending||[])u.category=fix(u.category);
    s.customCategories=(s.customCategories||[]).filter(c=>['服务项','服装','配件','球拍','鞋','羽毛球线'].includes(c));
    for(const rd of s.rounds||[])for(const o of rd.items||[])o.r[2]=fix(o.r[2])||'未填品类';
    Stock.withInventoryExample(s);
  }
  bind(s);
  s.originalLedger??=s.ledgerHistory?.find(b=>b.catalog)?structuredClone({name:s.ledgerHistory.find(b=>b.catalog).name,time:s.ledgerHistory.find(b=>b.catalog).time,catalog:s.ledgerHistory.find(b=>b.catalog).catalog,values:s.ledgerHistory.find(b=>b.catalog).values}):undefined;
  s.scanRows??=[];s.rounds??=[];
  /* 示例数据隔离：真实导入后有 ledger，示例轮（模拟数据、无 source）不显示也不计入记录 */
  if(s.ledger)s.rounds=s.rounds.filter(rd=>rd.source);
  /* 旧数据修复：非当前轮次里已结束但没归档的补归档；编号重复的按时间重新编号，避免“两个第 2 轮” */
  const currentRound=s.rounds.at(-1);let migrated=false;
  for(const rd of s.rounds)if(rd!==currentRound&&rd.end&&!rd.archived){rd.archived=true;migrated=true;}
  const seenIds=new Set();let hasDup=false;
  for(const rd of s.rounds){if(seenIds.has(rd.id))hasDup=true;seenIds.add(rd.id);}
  if(hasDup){s.rounds.forEach((rd,i)=>{rd.id=i+1;});migrated=true;}
  for(const rd of s.rounds)for(const o of rd.items||[]){const e=o.r[3],a=o.r[4];o.r[0]=e==null?'陌生商品':a===null?(topCategory(o.r[2])==='服务项'?'未处理':e===0?'相符':'漏扫'):a>e?'盘盈':a<e?'盘亏':'相符';o.r[8]=(o.r[8]&&o.r[8]!=='未标记')?'特别标注':'';o.done=''}if(!s.rounds.length)start(s);const r=s.rounds.at(-1);if(!r.frozenPrices)r.frozenPrices=Object.fromEntries(s.catalog.map(p=>[p.code,{retail:p.retail,cost:p.cost}]));if(!r.frozenExpected)r.frozenExpected=Object.fromEntries(s.catalog.map(p=>[p.code,p.expected]));if(migrated)try{localStorage.setItem(key,JSON.stringify(s))}catch{};return s
 }
 function start(s){
  const nextId=s.rounds.reduce((m,r)=>Math.max(m,Number(r.id)||0),0)+1;
  s.rounds.push({id:nextId,source:s.archive?.name||s.ledger?.name,start:now(),items:[],end:'',scans:0,frozenPrices:Object.fromEntries((s.catalog||[]).map(p=>[p.code,{retail:p.retail,cost:p.cost}])),frozenExpected:Object.fromEntries((s.catalog||[]).map(p=>[p.code,p.expected])),events:[{time:now(),text:'冻结账面 · '+(s.archive?.name||s.ledger?.name||'未命名档案')}],offset:s.logs.length});
  /* 空档案不再预置模拟实盘；真实导入仍从 0 起扫 */
  if(!s.ledger&&!s.empty){
   const r=s.rounds.at(-1);r.scanCounts??={};
   for(const p of s.catalog||[]){
    const t=Stock.totals(s,p);
    if(t.amount!=null)r.scanCounts[p.id]=t.amount;
   }
  }
 }
 function nextRound(s){
  const r=s.rounds?.at(-1);
  if(!r||!r.end)return null;
  if(!r.archived){r.archived=true;r.events.push({time:now(),text:'开启下一轮，上一轮归档保留'});}
  s.scanRows=[];s.pending=[];s.holds=(s.holds||[]).filter(h=>h.status==='pending');
  start(s);sync(s);return s;
 }
 function blankArchive(name,date){
  return {schema:2,empty:true,catalog:[],ledger:null,originalLedger:undefined,ledgerHistory:[],counts:{},unassigned:{},rounds:[],scanRows:[],pending:[],holds:[],logs:[],productNotes:{},productCategories:{},customCategories:[],categoryRenames:{},deletedCategories:[],confirmedStock:{},confirmedAt:'',archive:{name:name||'',date:date||now().slice(0,10),createdAt:now()},lastSyncedArchive:null};
 }
 function snapshotArchive(s){
  return {id:s.archive?.id||('A'+Date.now().toString(36).toUpperCase()),name:s.archive?.name||'未命名档案',date:s.archive?.date||now().slice(0,10),createdAt:s.archive?.createdAt||now(),ledger:s.ledger?structuredClone(s.ledger):null,originalLedger:s.originalLedger?structuredClone(s.originalLedger):undefined,ledgerHistory:s.ledgerHistory?structuredClone(s.ledgerHistory):[],catalog:structuredClone(s.catalog||[]),counts:structuredClone(s.counts||{}),unassigned:structuredClone(s.unassigned||{}),rounds:structuredClone(s.rounds||[]),scanRows:structuredClone(s.scanRows||[]),pending:structuredClone(s.pending||[]),holds:structuredClone(s.holds||[]),logs:structuredClone(s.logs||[]),productNotes:structuredClone(s.productNotes||{}),productCategories:structuredClone(s.productCategories||{}),customCategories:[...(s.customCategories||[])],categoryRenames:{...(s.categoryRenames||{})},deletedCategories:[...(s.deletedCategories||[])],confirmedStock:structuredClone(s.confirmedStock||{}),confirmedAt:s.confirmedAt||''};
 }
 function archiveCurrent(s){
  s.archives??=[];
  s.archives.unshift(snapshotArchive(s));
  return s;
 }
 function applyBlank(s,meta){
  const b=blankArchive(meta?.name,meta?.date);
  b.archives=s.archives||[];
  s.catalog=b.catalog;s.ledger=b.ledger;s.originalLedger=b.originalLedger;s.ledgerHistory=b.ledgerHistory;s.counts=b.counts;s.unassigned=b.unassigned;s.rounds=b.rounds;s.scanRows=b.scanRows;s.pending=b.pending;s.holds=b.holds;s.logs=b.logs;s.productNotes=b.productNotes;s.productCategories=b.productCategories;s.customCategories=b.customCategories;s.categoryRenames=b.categoryRenames;s.deletedCategories=b.deletedCategories;s.confirmedStock=b.confirmedStock;s.confirmedAt=b.confirmedAt;s.archive=b.archive;s.lastSyncedArchive=null;s.empty=true;
  bind(s);start(s);return s;
 }
 function hasWork(s){
  return !!(s.ledger||(s.catalog||[]).length||(s.scanRows||[]).length||(s.pending||[]).length||(s.holds||[]).length||(s.rounds||[]).some(r=>r.end||(r.items&&r.items.length)||(r.scanCounts&&Object.keys(r.scanCounts).length)));
 }
 function newArchive(s,meta){
  if(hasWork(s))archiveCurrent(s);
  return applyBlank(s,meta);
 }
 function exitArchive(s){
  if(hasWork(s))archiveCurrent(s);
  return applyBlank(s,{name:'',date:now().slice(0,10)});
 }
 function restart(s,ledger){
  const hadLedger=!!s.ledger;
  const priorActual=s.ledger?s.counts:null, priorUnassigned=s.ledger?s.unassigned:null;
  const oldNotes=s.productNotes, oldCats=s.productCategories, oldHolds=s.holds, oldPending=s.pending, oldCustom=s.customCategories, oldRenames=s.categoryRenames, oldDeleted=s.deletedCategories;
  const r=s.rounds.at(-1);
  if(r&&!r.archived){if(!r.end){r.end=now();r.endedAt=r.endedAt||r.end;}r.archived=true;r.events.push({time:now(),text:'重新导入，保留原轮次快照'})}
  if(ledger){s.catalog=structuredClone(ledger.catalog);s.ledger={name:ledger.name,time:ledger.time,values:ledger.values};s.originalLedger=structuredClone({name:ledger.name,time:ledger.time,catalog:ledger.catalog,values:ledger.values});const prev=s.ledgerHistory||[];s.ledgerHistory=[ledger,...prev].map((b,i)=>({name:b.name,time:b.time,values:b.values,...(i<2&&b.catalog?{catalog:b.catalog}:{})}));bind(s)}
  s.scanRows=[];s.counts={};s.unassigned={};
  if(ledger)for(const p of s.catalog){
    if(priorActual&&Object.hasOwn(priorActual,p.id))s.counts[p.id]=structuredClone(priorActual[p.id]);
    else if(p.actual!=null){
      const locs=p.locations?.length?p.locations:['racket'];
      s.counts[p.id]=Object.fromEntries(locs.map((z,i)=>[z,i?0:p.actual]));
    }
    if(priorUnassigned&&Object.hasOwn(priorUnassigned,p.id))s.unassigned[p.id]=priorUnassigned[p.id];
  }
  else if(priorActual){s.counts=priorActual;s.unassigned=priorUnassigned??{}}
  /* 新批次只结束旧轮次，不吞掉人工备注、分类覆盖、自定义类目和未核实挂单；按稳定条码/ID承接 */
  if(ledger){
   const keepIds=new Set(s.catalog.map(p=>p.id)), keepCodes=new Set(s.catalog.map(p=>p.code));
   /* 第一次从示例导入真实表时，不把示例的待处理/挂单/自定义带进场 */
   s.productNotes=hadLedger?Object.fromEntries(Object.entries(oldNotes||{}).filter(([id])=>keepIds.has(id))):{};
   s.productCategories=hadLedger?Object.fromEntries(Object.entries(oldCats||{}).filter(([id])=>keepIds.has(id))):{};
   s.holds=hadLedger?(oldHolds||[]).filter(h=>h.status==='pending'&&keepIds.has(h.id)):[];
   s.pending=[];
   s.customCategories=[...(oldCustom||[])];
   s.categoryRenames={...(oldRenames||{})};
   s.deletedCategories=[...(oldDeleted||[])];
  }else{
   s.holds=[];s.pending=[];s.productNotes={};s.productCategories={};s.customCategories=[];s.categoryRenames={};s.deletedCategories=[];
  }
  s.previousHolds=[...(s.previousHolds||[])];start(s);sync(s)
 }
 function sync(s){
  const r=s.rounds.at(-1);if(r.archived||r.voided||r.end)return r;
  const old=new Map(r.items.map(o=>[o.code,o]));
  const list=s.catalog.map(p=>{
   const e=r.frozenExpected&&Object.hasOwn(r.frozenExpected,p.code)?r.frozenExpected[p.code]:p.expected,cat=s.productCategories?.[p.id]||p.category||'未填品类',topCat=topCategory(cat)||'未填品类',isService=topCat==='服务项';
   const serviceDone=isService&&(r.serviceDone?.[p.id]||Stock.roundCount(s,p.id)!=null);
   /* 实盘统一为本轮扫码数（round.scanCounts）；示例数据也不再拿实际库存冒充实盘 */
   const a=isService&&!serviceDone?null:Stock.roundCount(s,p.id);
   /* 差异类型只按账面 vs 实盘，和 Excel 一致：账面没有=陌生商品，没扫到=漏扫，多=盘盈，少=盘亏；服务项没处理=未处理，不算漏扫 */
   const kind=e==null?'陌生商品':a===null?(isService?'未处理':e===0?'相符':'漏扫'):a>e?'盘盈':a<e?'盘亏':'相符';
   const hint=({相符:'数量一致',盘亏:'扫到但少于账面，回架核对',盘盈:'实物多于账面，查是否漏录入',漏扫:'一次没扫到，需补扫',陌生商品:'账面无此商品，补信息后核对',未处理:'服务项未处理，点扫码页「服务项处理」填实盘数量'})[kind];
   const frozen=r.frozenPrices?.[p.code];return {code:p.code,id:p.id,style:p.style||'',source:p.source,ledgerNote:p.ledgerNote||'',r:[kind,p.name,cat,e,a,frozen?frozen.retail:p.retail,frozen?frozen.cost:p.cost,hint],memberPrice:p.memberPrice??null}
  });
  for(const u of s.pending)list.push({code:u.code,style:'',note:u.note||'',r:['陌生商品',u.name||'陌生商品·待补信息',u.category||'未填品类',null,u.qty,u.retail??null,u.cost??null,'账面无此商品，补信息后核对']});
  r.items=list.map((o,i)=>{
   const prev=old.get(o.code),same=prev&&prev.r[4]===o.r[4]&&prev.r[0]===o.r[0];
   o.r.push(prev?.r[8]==='特别标注'?'特别标注':'',o.note!==undefined?o.note:(prev?.r[9]||s.productNotes?.[o.id]||o.ledgerNote||''));
   return {...o,i,done:''}
  });
  const delta=s.logs.slice(0,s.logs.length-r.offset).reverse();
  for(const e of delta){
   if(['scan','append','recount','unmatched'].includes(e.mode))r.scans++;
   const action=({scan:'扫码',append:'追加',recount:'重录',edit:'改信息',unmatched:'陌生商品',service:'服务项处理',undo:'撤销',transfer:'移动',note:'备注',allocate:'分配',rename:'改品名'})[e.mode]||e.mode;
   r.events.push({time:now(),text:action+' '+(e.code||e.id||'')+' '+(e.qty??e.after??'')})
  }
  r.offset=s.logs.length;return r
 }
 let writeFailed=false;
 function write(s){
  const v=JSON.parse(localStorage.getItem(key)||'null');
  if((v?.revision||0)!==(s.revision||0)){location.reload();return false}
  s.revision=(s.revision||0)+1;
  try{localStorage.setItem(key,JSON.stringify(s));writeFailed=false;return true}catch{--s.revision;writeFailed=true;alert('浏览器存储已满，本次没有保存。');return false}
 }
 addEventListener('pageshow',e=>{if(e.persisted)location.reload()});
 addEventListener('storage',e=>{if(e.key===key&&document.visibilityState==='visible'&&document.body.dataset.reconcileOpen!=='1')location.reload()});
 const cash=n=>n==null||!Number.isFinite(n)?'—':n.toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2});
 function clearAll(){localStorage.removeItem(key);try{localStorage.removeItem('shishu.inventory.sideWidth');sessionStorage.removeItem('shishu.inventory.view.v1')}catch{}}
 return {key,load,sync,write,restart,nextRound,newArchive,archiveCurrent,exitArchive,clearAll,cash,model,writeFailed:()=>writeFailed}
})();
document.addEventListener('visibilitychange',()=>{
 if(document.visibilityState==='visible'){
 const actual=JSON.parse(localStorage.getItem(Store.key)||'null');
 const current=document.querySelector('#desktop')?work:stock;
 if(actual&&current.revision!==actual.revision&&document.body.dataset.reconcileOpen!=='1')location.reload()
 }
});

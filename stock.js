'use strict';

const Stock = (() => {
  const zones = {
    racket:{label:'球拍墙', x:17, y:32},
    checkout:{label:'收银台', x:27, y:61},
    shoes:{label:'鞋墙', x:36.5, y:15},
    bags:{label:'球包架', x:56, y:19},
    apparel:{label:'服装墙', x:69, y:16},
  };
  const products = [
    {id:'SOC-031', code:'06901234567901', name:'中筒防滑运动短袜三双装加厚毛圈训练款', category:'服装', expected:20, locations:['apparel']},
    {id:'RKT-4U-0824', code:'06901234567891', name:'全碳素轻量训练羽毛球拍进阶双拍礼盒午夜蓝款四号握柄', category:'球拍', expected:100, locations:['racket','bags']},
    {id:'SHU-012', code:'06901234567903', name:'比赛羽毛球 12 只筒装耐打鸭毛训练款', category:'配件', expected:10, locations:['racket']},
    {id:'STR-068-017', code:'06901234567892', name:'比赛级高弹耐打羽毛球线 0.68 毫米曜石灰组合装', category:'羽毛球线', expected:6, locations:['racket']},
    {id:'BAG-018-004', code:'06901234567893', name:'轻量分仓双肩羽毛球拍运动背包城市通勤款', category:'配件', expected:11, locations:['bags']},
    {id:'SHO-042-037', code:'06901234567894', name:'防滑缓震室内羽毛球训练鞋深灰款 42 码', category:'鞋', expected:8, locations:['shoes']},
    {id:'TSH-XL-011', code:'06901234567895', name:'比赛轻量排汗短袖训练上衣午夜蓝加大尺码', category:'服装', expected:9, locations:['apparel']},
    {id:'GRP-003-008', code:'06901234567896', name:'吸汗防滑羽毛球拍手胶三只装', category:'配件', expected:16, locations:['racket']},
  ];
  const categories=['服务项','服装','配件','球拍','鞋','羽毛球线'];
  const getItem = id => products.find(p => p.id === id);
  const locations = (state,item) => [...new Set([...item.locations,...Object.keys(state.counts[item.id]??{})])];
  const unassigned = (state,id) => state.unassigned?.[id]??0;
  function initial(){
    return {schema:2, empty:true, catalog:[], counts:{}, unassigned:{}, logs:[], pending:[], holds:[], rounds:[], scanRows:[], productNotes:{}, productCategories:{}, customCategories:[], categoryRenames:{}, deletedCategories:[], ledgerHistory:[], archives:[], archive:{name:'',date:'',createdAt:''}, lastSyncedArchive:null, revision:0};
  }
  function withInventoryExample(state){
    if(state.inventoryExample)return state;
    const time=new Date().toISOString();
    state.counts['SHU-012']={racket:7};
    state.unassigned??={};
    state.unassigned['SOC-031']=15;
    state.productNotes={...state.productNotes,'SOC-031':'待摆上货架','SHU-012':'球拍墙下层'};
    state.logs.push({id:'SHU-012',zone:'racket',before:null,after:7,mode:'scan',time},{id:'SOC-031',zone:null,before:null,after:15,mode:'scan',time});
    state.inventoryExample=true;
    return state;
  }
  function count(state, id, zone){ return state.counts[id]?.[zone] ?? null; }
  function quantity(value){
    if(!/^\d+$/.test(String(value).trim())) return null;
    const n=Number(value);
    return Number.isSafeInteger(n) && n>=0 && n<=99999 ? n : null;
  }
  function commit(state, {id, zone, value, mode}){
    const item=getItem(id);
    const n=quantity(value);
    if(!item||!locations(state,item).includes(zone)||n===null||!['scan','append','recount','edit'].includes(mode)) return null;
    const before=count(state,id,zone);
    if((mode==='scan' && before!==null) || (['append','recount'].includes(mode) && before===null)) return null;
    const after=mode==='append' ? before+n : n;
    if(after>99999) return null;
    state.counts[id]={...state.counts[id],[zone]:after};
    const row={id,zone,before,after,mode,time:new Date().toISOString()};
    state.logs.unshift(row);
    return row;
  }
  function recordUnassigned(state,id,value,mode){
    const n=quantity(value),before=unassigned(state,id);
    if(!getItem(id)||n===null||(!n&&mode!=='edit')||!['scan','append','recount','edit'].includes(mode)||(mode==='scan')!==(before===0))return null;
    const after=mode==='append'?before+n:n;
    if(after>99999)return null;
    state.unassigned??={};state.unassigned[id]=after;
    const row={id,zone:null,before:before||null,after,mode,time:new Date().toISOString()};
    state.logs.unshift(row);return row;
  }
  function roundCount(state,id){
    return state.rounds?.at(-1)?.scanCounts?.[id]??null;
  }
  function recordRoundScan(state,id,value){
    const round=state.rounds?.at(-1),n=quantity(value);
    if(!round||round.archived||round.voided||round.end||!getItem(id)||!n)return null;
    round.scanCounts??={};
    const before=roundCount(state,id),after=(before??0)+n;
    if(after>99999)return null;
    round.scanCounts[id]=after;
    const row={id,zone:null,before,after,qty:n,mode:before===null?'scan':'append',roundScan:true,time:new Date().toISOString()};
    state.logs.unshift(row);
    return row;
  }
  function allocate(state,id,target,value,source=null){
    const n=quantity(value),available=source?count(state,id,source):unassigned(state,id);
    const before=target===null?unassigned(state,id):count(state,id,target);
    const valid=zone=>zone===null||(Object.hasOwn(zones,zone)&&zone!=='checkout');
    if(!getItem(id)||!valid(source)||!valid(target)||target===source||!n||!available||n>available||(before??0)+n>99999)return null;
    const after=(before??0)+n;
    const counts={...state.counts[id]};
    state.unassigned??={};
    if(target)counts[target]=after;
    else state.unassigned[id]=after;
    if(source)counts[source]=available-n;
    else state.unassigned[id]=available-n;
    state.counts[id]=counts;
    const row={id,zone:target,source,sourceBefore:available,before,after,amount:n,mode:source?'transfer':'allocate',time:new Date().toISOString()};
    state.logs.unshift(row);return row;
  }
  function transferBatch(state,moves){
    if(!moves.length||new Set(moves.map(m=>m.id)).size!==moves.length)return null;
    // allocate replaces the per-item count object. Stage a whole batch before publishing it.
    const next={counts:{...state.counts},unassigned:{...state.unassigned},logs:[]};
    for(const {id,source,target,qty} of moves){
      if(!allocate(next,id,target,qty,source))return null;
    }
    state.counts=next.counts;
    state.unassigned=next.unassigned;
    state.logs.unshift(...next.logs);
    return next.logs;
  }
  function undoEntries(state,rows){
    if(!rows?.length||rows.some((row,i)=>row!==state.logs[i]))return false;
    const restore=(id,zone,qty)=>{
      if(zone===null)state.unassigned[id]=qty??0;
      else if(qty===null)delete state.counts[id][zone];
      else state.counts[id][zone]=qty;
    };
    const time=new Date().toISOString();
    for(const row of rows){
      if(row.roundScan){
        const counts=state.rounds.at(-1).scanCounts;
        if(row.before===null)delete counts[row.id];else counts[row.id]=row.before;
      }else restore(row.id,row.zone,row.before);
      if(row.amount)restore(row.id,row.source,row.sourceBefore);
      const log={id:row.id,mode:'undo',original:row.mode,time,zone:row.zone,before:row.after,after:row.before};
      if(row.amount)Object.assign(log,{zone:row.source,source:row.zone,amount:row.amount});
      state.logs.unshift(log);
    }
    return true;
  }
  function orderEffects(state,id,zone){
    return (state.holds??[]).filter(h=>h.id===id&&(!zone||h.zone===zone)&&['applied','billed'].includes(h.status)).reduce((sum,h)=>sum+h.qty,0);
  }
  function currentExpected(state,item){ return item.expected; }
  function roundExpected(state,item){
    const r=state.rounds?.at(-1),f=r?.frozenExpected;
    return f&&Object.hasOwn(f,item.code)?f[item.code]:item.expected;
  }
  function expectedAt(state,item,zone){
    const baseline=!state.ledger&&item.id==='RKT-4U-0824'&&zone==='racket'?12:item.locations.length===1&&item.locations[0]===zone?item.expected:null;
    if(baseline===null)return null;
    const adjusted=baseline;
    return adjusted>=0?adjusted:null;
  }
  function addHold(state,id,value,note){
    const qty=quantity(value);
    if(!getItem(id)||!qty)return null;
    state.holds??=[];
    const h={ref:`H-${(state.holds.length+1).toString().padStart(3,'0')}`,id,qty,note:String(note??'').trim().slice(0,80),status:'pending',time:new Date().toISOString()};
    state.holds.unshift(h);
    state.logs.unshift({id,zone:null,before:null,after:null,mode:'hold-create',ref:h.ref,qty,time:h.time});
    return h;
  }
  function applyHold(state,ref,zone,alreadyCounted,verified){
    const h=state.holds?.find(h=>h.ref===ref),p=h&&getItem(h.id);
    if(!verified||!p||h.status!=='pending')return false;
    if(p.expected!=null&&h.qty>p.expected)return false;
    const bucket=(!zone||zone==='pending')?null:zone;
    if(bucket&&!Object.hasOwn(zones,bucket))return false;
    /* 口径：已经扫过了就不重复加（本轮扫码数保持不变）；还没扫就补进本轮。账面模式动本轮扫码数，模拟模式动货位/未放置数，实际库存与差异同步。 */
    let before,after;
    if(state.ledger){
      const round=state.rounds?.at(-1);if(!round)return false;
      round.scanCounts??={};
      before=roundCount(state,h.id);
      if(alreadyCounted&&(before===null||before<h.qty))return false;
      after=alreadyCounted?before:(before??0)+h.qty;
      if(after>99999)return false;
      if(after)round.scanCounts[h.id]=after;else delete round.scanCounts[h.id];
    }else if(bucket){
      before=count(state,h.id,bucket);
      if(alreadyCounted&&(before===null||before<h.qty))return false;
      after=alreadyCounted?before:(before??0)+h.qty;
      if(after>99999)return false;
      state.counts[h.id]={...state.counts[h.id],[bucket]:after};
    }else{
      before=unassigned(state,h.id)||null;
      if(alreadyCounted&&(before===null||before<h.qty))return false;
      after=alreadyCounted?before:(before??0)+h.qty;
      if(after>99999)return false;
      state.unassigned??={};state.unassigned[h.id]=after;
    }
    h.status='applied';h.zone=bucket;h.alreadyCounted=alreadyCounted;
    state.logs.unshift({id:h.id,zone:bucket,before,after,mode:'hold-apply',ref,qty:h.qty,time:new Date().toISOString()});
    return true;
  }
  function closeHold(state,ref,mode){
    const h=state.holds?.find(h=>h.ref===ref);
    if(!h||(mode!=='billed'&&mode!=='cancelled')||h.status!==(mode==='billed'?'applied':'pending'))return false;
    h.status=mode;
    state.logs.unshift({id:h.id,zone:h.zone??null,before:null,after:null,mode:`hold-${mode}`,ref,qty:h.qty,time:new Date().toISOString()});
    return true;
  }
  function totals(state,item){
    const values=locations(state,item).map(zone=>count(state,item.id,zone));
    const known=values.filter(n=>n!==null);
    const pending=unassigned(state,item.id),amount=known.reduce((sum,n)=>sum+n,0)+pending;
    const coverage=!known.length&&!pending?'unseen':pending||known.length<values.length?'partial':'complete';
    return {coverage, amount:coverage==='unseen'?null:amount, diff:item.expected!=null&&coverage==='complete'&&!(state.holds??[]).some(h=>h.id===item.id&&h.status==='pending')?amount-currentExpected(state,item):null};
  }
  function coverage(state,zone){
    const items=products.filter(item=>locations(state,item).includes(zone));
    const n=items.filter(item=>count(state,item.id,zone)!==null).length;
    return n===0?'未盘':n<items.length?'部分已盘':'已盘';
  }
  function match(barcode){return products.find(item=>item.code===String(barcode).trim());}
  function deferCode(state,barcode,value){
    const code=String(barcode).trim().slice(0,40);
    if(!code||match(code)||state.pending.some(p=>p.code===code)) return false;
    const qty=quantity(value);if(!qty)return false;
    state.pending.unshift({code,qty,time:new Date().toISOString()});
    return true;
  }
  return {zones,products,categories,initial,withInventoryExample,count,quantity,commit,totals,coverage,match,deferCode,locations,unassigned,recordUnassigned,roundCount,recordRoundScan,allocate,transferBatch,undoEntries,expectedAt,currentExpected,roundExpected,addHold,applyHold,closeHold};
})();

/* ===== 统一分类树（六页共用一份）=====
   一级品类=账面品类（导入去重生成，如服务项/服装/配件/球拍/鞋/羽毛球线）；
   二级分类=导入细分（店内末级/系统末级品类）优先，没有时按品名关键词分到该一级下，分不出归「未细分」不乱猜。
   表格品类列显示「一级/二级」。 */
function categoryLevels(cat){
  const t=String(cat||'').trim();if(!t)return [];
  const parts=t.split(/\s*(?:>|／|\/|-)\s*/).filter(Boolean);if(parts.length>1)return parts;
  const known={'男装':['服装','男装'],'女装':['服装','女装'],'童装':['服装','童装'],'男裤':['服装','男装','男裤'],'女裤':['服装','女装','女裤'],'女裙':['服装','女装','女裙'],'女裤女裙':['服装','女装','女裤女裙'],'紧身衣':['服装','紧身衣'],'童鞋':['鞋','童鞋'],'男鞋':['鞋','男鞋'],'女鞋':['鞋','女鞋'],'尤尼克斯鞋':['鞋','尤尼克斯鞋'],'包类':['配件','包类'],'大盘线':['羽毛球线','大盘线'],'鞋类':['鞋','鞋类'],'男套装':['服装','男套装'],'女套装':['服装','女套装'],'儿童套装':['服装','儿童套装'],'羽绒':['服装','羽绒'],'球类':['配件','球类'],'帽子':['配件','帽子'],'A穿线':['服务项','A穿线'],'A护线管':['配件','A护线管'],'雷霆AXFORCE':['球拍','雷霆AXFORCE'],'力量型HYPERPOWER':['球拍','力量型HYPERPOWER'],'锋影BLADEX':['球拍','锋影BLADEX'],'战戟HALBERTEC':['球拍','战戟HALBERTEC'],'控制型HYPERCONTROL':['球拍','控制型HYPERCONTROL'],'风暴WINDSTORM':['球拍','风暴WINDSTORM'],'胜利羽毛球拍':['球拍','胜利羽毛球拍'],'网球拍':['球拍','网球拍'],'L10':['球拍','L10']};
  if(known[t])return known[t];
  if(/鞋$/.test(t)&&t!=='鞋')return ['鞋',t];
  return [t];
}
function topCategory(cat){return categoryLevels(cat)[0]||'未填品类';}
const subCategoryRules={
  '鞋':[[/羽毛球鞋|羽鞋/,'羽毛球鞋'],[/跑鞋|跑步鞋/,'跑鞋'],[/篮球鞋/,'篮球鞋'],[/训练鞋/,'训练鞋'],[/拖鞋/,'拖鞋'],[/凉鞋/,'凉鞋'],[/童鞋/,'童鞋'],[/男鞋/,'男鞋'],[/女鞋/,'女鞋']],
  '服装':[[/袜/,'袜'],[/裤/,'裤'],[/裙/,'裙'],[/外套|夹克|卫衣|羽绒/,'外套'],[/上衣|T恤|短袖|长袖|背心|球服|紧身衣/,'上衣'],[/男装/,'男装'],[/女装/,'女装'],[/童装/,'童装']],
  '配件':[[/手胶|握把/,'手胶'],[/球包|拍包|背包|手提包|包/,'球包'],[/护腕|护膝|护踝|护肘|头带|发带|腕带/,'护具'],[/毛巾/,'毛巾'],[/水壶|水杯/,'水壶'],[/鞋垫|鞋带/,'鞋垫鞋带'],[/减震器|护线管/,'减震器'],[/羽毛球|球筒|训练球/,'羽毛球']],
  '球拍':[[/羽毛球拍|羽拍/,'羽毛球拍'],[/网球拍/,'网球拍'],[/拍框|空拍/,'拍框']],
  '羽毛球线':[[/大盘线|大盘/,'大盘线'],[/线管|单线/,'单线']],
  '服务项':[[/穿线|拉线/,'穿线'],[/维修|修理/,'维修'],[/贴膜/,'贴膜']]
};
function subCategoryOf(cat,name){
  const levels=categoryLevels(cat);
  if(levels.length>1)return levels[levels.length-1];
  const top=levels[0];if(!top)return '未细分';
  const rules=subCategoryRules[top]||[];
  for(const [re,sub] of rules)if(re.test(String(name||'')))return sub;
  return '未细分';
}
function categoryPathText(cat,name){
  const top=topCategory(cat);
  if(top==='未填品类')return '未填品类';
  const sub=subCategoryOf(cat,name);
  return sub&&sub!=='未细分'?top+'/'+sub:top;/* 二级分不出不显示，不冒未细分/未分类 */
}
if(typeof module!=='undefined') module.exports=Stock;

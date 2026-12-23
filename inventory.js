'use strict';

let stockZone='', categoryFilter='', statusFilter='', sortMode='', activeStockRow='', renamingProduct='';
let stockShowMoney=false;
let inventoryPage=1, inventoryPageSize=20, inventorySelectableKeys=[];
const checkedStock = new Set();
const noteDrafts = new Map();
const statusStyles = {'未盘':'unseen','已盘':'done','超账面':'over','陌生商品':'unmatched','未处理':'partial','差异待定':'partial','未放置':'partial'};
const chip = text => `<span class="status-chip ${statusStyles[text]}">${text}</span>`;
const opt = (value,current,label=value) => `<option value="${safe(value)}" ${value===current?'selected':''}>${safe(label)}</option>`;
const num = n => n===null?'—':n.toLocaleString('zh-CN');
const categoryDisplayName = base => stock.categoryRenames?.[base]||base;
/* 品类跟着账面库存分：按钮只由账面目录里的品类去重生成，名字一字不改，不预设、不编「其他」；用户自己新建的品类附在后面 */
const stockCategories = () => [...new Set([...products.map(p=>stock.productCategories?.[p.id]??p.category),...(stock.customCategories??[])].filter(Boolean))].filter(c=>!(stock.deletedCategories??[]).includes(c));
const isServiceProduct = p => !!p&&topCategory(stock.productCategories?.[p.id]??p.category)==='服务项';
const serviceProcessed = p => {const r=stock.rounds?.at(-1);return !!(r?.serviceDone?.[p.id]||Stock.roundCount(stock,p.id)!=null);};
const serviceItems = () => products.filter(isServiceProduct);
const servicePendingCount = () => serviceItems().filter(p=>!serviceProcessed(p)).length;
/* 分类树 helpers 在 stock.js（categoryLevels/topCategory/subCategoryOf/categoryPathText），六页共用一份 */
const topCategories = () => [...new Set(stockCategories().map(c=>topCategory(c)))];
/* 某一级下实际有的二级（导入细分优先、品名关键词其次、未细分兜底），按出现顺序 */
function subCategoriesOf(top){
  const subs=[];
  for(const p of products){const c=productCategory(p);if(topCategory(c)===top){const s=subCategoryOf(c,p.name);if(!subs.includes(s))subs.push(s);}}
  for(const u of stock.pending??[]){if(topCategory(u.category)===top){const s=subCategoryOf(u.category,u.name);if(!subs.includes(s))subs.push(s);}}
  return subs.sort((a,b)=>(a==='未细分')-(b==='未细分'));
}
/* 按品名关键词自动归类：顺序从具体到宽泛，认不出返回空 */
function autoCategoryByName(name){
  const t=String(name||'');
  const rules=[
    [/羽毛球线|球线|拍线|线管/,'羽毛球线'],
    [/羽毛球拍|球拍|拍框|空拍/,'球拍'],
    [/鞋垫|鞋带|手胶|握把|护腕|护膝|护踝|护肘|头带|发带|毛巾|水壶|水杯|球包|拍包|背包|手提包|减震器|护线管|胶带|腕带/,'配件'],
    [/鞋|靴/,'鞋'],
    [/袜|上衣|T恤|短袖|长袖|外套|夹克|卫衣|背心|裤|裙|球服|运动服|羽绒|衣服|服装/,'服装'],
    [/羽毛球|球筒|训练球/,'配件'],
  ];
  const cats=topCategories();
  for(const [re,base] of rules)if(re.test(t)){const c=categoryDisplayName(base);return cats.includes(c)?c:'';}
  return '';
}
const productCategory = product => stock.productCategories?.[product.id]??product.category;
const countedLocations = product => locations(stock,product).filter(id=>count(stock,product.id,id)!==null);

function inventoryRowsAt(zone=''){
  const rows=products.filter(p=>!zone||locations(stock,p).includes(zone)).map(p=>{
    const total=zone?null:totals(stock,p);
    const expected=zone?expectedAt(stock,p,zone):currentExpected(stock,p);
    const at=zone?count(stock,p.id,zone):total.amount;
    const diff=zone?(expected===null||at===null?null:at-expected):total.diff;
    const pending=zone?0:unassigned(stock,p.id);
    const assigned=countedLocations(p);
    const places=zone?[zone]:assigned.length?assigned:locations(stock,p);
    const location=places.map(name).join('、');
    const place=pending?(assigned.length?`${location}、未放置区域`:'未放置区域'):location;
    const service=isServiceProduct(p),servicePending=service&&!serviceProcessed(p);
    const actual=servicePending?null:(service&&Stock.roundCount(stock,p.id)!=null?Stock.roundCount(stock,p.id):at);
    const status=p.expected==null?'陌生商品':servicePending?'未处理':actual===null?'未盘':pending?'未放置':diff===null?'差异待定':diff>0?'超账面':'已盘';
    return {key:p.id,p,name:p.name,code:p.code,category:productCategory(p)||'未填品类',expected,real:actual,at:actual,diff:servicePending?null:(service&&Stock.roundCount(stock,p.id)!=null&&expected!=null?Stock.roundCount(stock,p.id)-expected:diff),status,
      partial:!zone&&total.coverage==='partial',pending,assigned,place,note:stock.productNotes?.[p.id]??''};
  });
  if(!zone)rows.push(...stock.pending.map(r=>({key:`unknown:${r.code}`,p:null,name:r.name||'陌生商品·待补信息',code:r.code,category:r.category||'未填品类',
    expected:null,real:null,at:r.qty??null,diff:null,status:'陌生商品',partial:false,pending:0,assigned:[],place:'未放置区域',note:r.note||''})));
  for(const row of rows)row.bucket=zone||inventoryBucket(row);
  return rows;
}

function inventoryBucket(row){
  if(!row.p)return 'pending';
  const counted=shelves.find(id=>row.assigned.includes(id));
  if(counted)return counted;
  if(row.pending>0)return 'pending';
  return shelves.find(id=>locations(stock,row.p).includes(id))||'pending';
}
/* 状态只剩五类：正常/盘盈/盘亏/漏扫/陌生商品 */
function inventoryState(row){
  if(row.status==='陌生商品'||row.expected==null)return '陌生商品';
  if(row.at===null)return '漏扫';
  const diff=row.diff??(row.at-row.expected);
  return diff>0?'盘盈':diff<0?'盘亏':'正常';
}

function stockRows(rows=inventoryRowsAt()){
  const q=query.toLowerCase();
  const filtered=rows.filter(r=>{
    const hasLocation=stockZone?r.bucket===stockZone:inventoryTab==='pending'?(r.pending>0||!r.p):inventoryTab==='assigned'?r.assigned.length>0:true;
    const matchesStatus=!statusFilter||statusFilter===inventoryState(r);
    return hasLocation&&matchesStatus&&(!categoryFilter||categoryFilter===topCategory(r.category))&&
      (!q||[r.name,r.key,r.code,r.category,r.place,r.note].some(s=>String(s??'').toLowerCase().includes(q)));
  });
  if(sortMode==='category'){
    const order=stockCategories();
    filtered.sort((a,b)=>(a.category?order.indexOf(a.category):order.length)-(b.category?order.indexOf(b.category):order.length));
  }else if(sortMode==='large'||sortMode==='small'){
    filtered.sort((a,b)=>{
      if(a.diff===null||b.diff===null)return Number(a.diff===null)-Number(b.diff===null);
      return (Math.abs(a.diff)-Math.abs(b.diff))*(sortMode==='large'?-1:1);
    });
  }
  return filtered;
}

function comparisonBar(expected,actual,maximum){
  const scale=maximum??Math.max(1,expected*1.28,actual);
  const percent=value=>Math.min(100,Math.max(0,value/scale*100));
  const style=`--expected:${percent(expected)}%;--actual:${percent(actual)}%;--matched:${percent(Math.min(actual,expected))}%`;
  return `<span class="comparison-bar" style="${style}" role="img" aria-label="账面库存 ${expected} 件，实际库存 ${actual} 件">
    <i class="comparison-track"></i><i class="comparison-actual"></i><i class="comparison-matched"></i><i class="comparison-mark"></i>
  </span>`;
}

function renderCategoryTotals(rows){
  const groups=stockCategories().map(category=>{
    const items=rows.filter(r=>r.category===category);
    if(!items.length)return null;
    const expected=items.every(r=>r.expected!==null)?items.reduce((n,r)=>n+r.expected,0):null;
    const actual=items.some(r=>r.at!==null)?items.reduce((n,r)=>n+(r.at??0),0):null;
    const complete=items.every(r=>r.diff!==null);
    return {category,expected,actual,complete};
  }).filter(Boolean);
  const scale=Math.max(1,...groups.filter(group=>group.complete).flatMap(group=>[group.expected,group.actual]))*1.08;
  const summary=groups.map(({category,expected,actual,complete})=>{
    const difference=complete?signed(actual-expected):actual===null?'未盘':'待定';
    return `<div class="category-total"><strong>${safe(category)}</strong><span>账面库存 ${num(expected)} · ${complete?'实际库存':'已录'} ${num(actual)}</span>
      <div class="category-compare">${complete?comparisonBar(expected,actual,scale):''}<b>${difference}</b></div></div>`;
  }).join('');
  return `<section class="category-totals" aria-labelledby="summary-title"><div class="section-cap"><h2 id="summary-title">按品类汇总</h2><span class="muted">当前筛选 · 件数</span></div>
    ${summary?`<div class="category-grid">${summary}</div>`:'<p class="muted">当前没有可汇总的商品。</p>'}</section>`;
}

function inventoryActionBar(){
  if(!checkedStock.size)return '';
  const movable=[...checkedStock].every(id=>sourceChoices(id,'inventory').length);
  return `<div class="selection-tools"><strong>已选 ${checkedStock.size} 款</strong>
    ${movable?btn('移动到货位','move-checked','','primary'):'<span class="muted">请取消勾选没有已录数量的商品后再移动</span>'}
    ${btn('批量改品类','stock-batch-category')}${btn('清空选中','stock-clear-checked','','quiet')}</div>`;
}

function inventoryNote(r){
  if(!r.p)return '';
  if(noteDrafts.has(r.key)){
    return `<form class="stock-note-form" data-note-product="${safe(r.key)}">
      <input id="note-input-${safe(r.key)}" name="note" aria-label="商品备注" maxlength="80" value="${safe(noteDrafts.get(r.key))}">
      <button type="submit">保存</button>${btn('取消','stock-note-cancel',r.key,'quiet')}
    </form>`;
  }
  const description=r.note?'编辑商品备注':'添加商品备注';
  return `<button type="button" class="stock-note-button" id="note-button-${safe(r.key)}" data-action="stock-note" data-id="${safe(r.key)}" aria-label="${description}${r.note?`：${safe(r.note)}`:''}">${r.note?`<span>备注</span> ${safe(r.note)}`:'＋ 备注'}</button>`;
}

function toggleInventoryNote(id,editing){
  if(editing)noteDrafts.set(id,stock.productNotes?.[id]??'');
  else noteDrafts.delete(id);
  renderInventory();
  focus(`${editing?'note-input':'note-button'}-${id}`);
}

function saveInventoryNote(form){
  const id=form.dataset.noteProduct;
  const value=String(new FormData(form).get('note')??'').trim();
  const notes=stock.productNotes??={};
  const before=notes[id]??'';
  if(value!==before){
    notes[id]=value;
    stock.logs.unshift({id,zone:null,mode:'note',from:before,to:value,time:new Date().toISOString()});
    save();
    flash('备注已保存');
  }
  toggleInventoryNote(id,false);
}

/* 点品名改名：账面/实际库存两页共用，行内输入保存；原库存记录只看不改，不用这个 */
function productNameEditor(p){
  if(renamingProduct!==p.id)return `<button type="button" class="product-link rename-name" data-action="rename-product" data-id="${safe(p.id)}" title="${safe(p.name)}（点品名改名）" aria-label="改品名：${safe(p.name)}">${safe(p.name)}<span class="rename-hint" aria-hidden="true">✎</span></button>`;
  return `<form class="rename-form" data-rename-product="${safe(p.id)}"><input id="rename-input-${safe(p.id)}" name="name" maxlength="80" value="${safe(p.name)}" aria-label="新品名" required><button type="submit" class="primary">保存</button>${btn('取消','rename-cancel',p.id,'quiet')}</form>`;
}
function rerenderRenamePage(){if(page==='ledger')renderLedger();else renderInventory();}
function focusRenameName(id){
  const el=[...document.querySelectorAll('[data-action="rename-product"]')].find(b=>b.dataset.id===id);
  el?.focus({preventScroll:true});
}
function startRenameProduct(id){
  if(page==='ledger')ensureEditableForEdit();
  if(!item(id))return;
  renamingProduct=id;
  rerenderRenamePage();
  focus('rename-input-'+id,true);
}
function cancelRenameProduct(id){
  renamingProduct='';
  rerenderRenamePage();
  focusRenameName(id);
}
function saveRenameProduct(form){
  const id=form.dataset.renameProduct,p=item(id);
  if(!p)return;
  const value=String(new FormData(form).get('name')??'').trim();
  if(!value){flash('品名不能为空。',true);focus('rename-input-'+id,true);return;}
  if(value===p.name){cancelRenameProduct(id);flash('品名没变');return;}
  const before=p.name;
  p.name=value;p.scanName=value;
  const cat=stock.catalog?.find(o=>o.id===id);
  if(cat&&cat!==p){cat.name=value;cat.scanName=value;}
  stock.logs.unshift({id,zone:null,mode:'rename',from:before,to:value,time:new Date().toISOString()});
  renamingProduct='';
  save();rerenderRenamePage();focusRenameName(id);
  flash('品名已保存：'+value);
}

function inventoryRow(r,index,first){
  const open=false;
  const state=inventoryState(r);
  const diff=r.diff!==null?signed(r.diff):r.partial||r.status==='差异待定'?'待定':'—';
  const actual=r.at===null?'未盘':`${r.partial?'已录 ':''}${num(r.at)}`;
  const chart=r.diff!==null?comparisonBar(r.expected,r.at):`<span class="muted">${r.at===null?'未盘':r.p?'待定':'—'}</span>`;
  return `<tr data-stock-row="${safe(r.key)}" ${r.p?`data-sku="${safe(r.key)}" data-category-drag`:''} aria-expanded="${open}" tabindex="${open||first?0:-1}" class="${open?'selected-row':''}">
    <td class="stock-check"><span class="stock-row-number">${index}</span></td>
    <td class="code barcode-cell"><figure class="table-barcode">${barcodeFigure(r.code)}</figure></td>
    <td class="code stock-desktop" title="${safe(r.p?.style||'')}">${cellEdit(r.p?r.key:r.code,'style',safe(r.p?.style||'—'),r.p?.style||'')}</td>
    <td class="stock-name" title="${safe(r.name)}">${cellEdit(r.p?r.key:r.code,'name',safe(r.name),r.name)}<div class="stock-mobile-data"><span>${r.p?.style?safe(r.p.style)+' · ':''}${safe(r.code)}</span>
      <span>${safe(r.place)} · 账面数量 ${num(r.expected)} · 实际数量 ${r.real==null?'—':num(r.real)}</span>
      </div><small class="stock-row-note">${cellEdit(r.p?r.key:r.code,'note',r.note?safe('备注：'+r.note):'＋备注',r.note||'')}</small></td>
    <td class="stock-desktop" title="${safe(categoryPathText(r.category,r.name))}">${cellEdit(r.p?r.key:r.code,'category',safe(categoryPathText(r.category,r.name)),topCategory(r.category))}</td><td class="stock-desktop" title="${safe(r.place)}">${r.p?cellEdit(r.key,'location',safe(r.place),r.bucket):safe(r.place)}</td>
    <td class="num stock-desktop">${r.p?cellEdit(r.key,'expected',num(r.expected),r.expected??''):num(r.expected)}</td><td class="num stock-desktop"><strong>${r.real==null?'—':num(r.real)}</strong></td>
    <td class="stock-row-actions">${btn('改信息','product-edit',r.p?r.key:r.code,'stock-text-action')}</td>
    <td class="num stock-extra">${cellEdit(r.p?r.key:r.code,'retail',Store.cash(r.p?frozenPrice(r.p).retail:null),r.p?frozenPrice(r.p).retail??'':'')}</td><td class="num stock-extra">${r.p?cellEdit(r.key,'memberPrice',Store.cash(r.p.memberPrice??null),r.p.memberPrice??''):Store.cash(null)}</td><td class="num stock-extra">${cellEdit(r.p?r.key:r.code,'cost',Store.cash(r.p?frozenPrice(r.p).cost:null),r.p?frozenPrice(r.p).cost??'':'')}</td><td class="num stock-extra">${r.p&&r.real!=null?Store.cash((frozenPrice(r.p).retail||0)*r.real):'—'}</td>
    </tr>`;
}

function inventoryCounts(rows){
  const counts={total:rows.length,done:0,pending:0,review:0};
  for(const row of rows){
    const state=inventoryState(row);
    counts[state==='正常'?'done':state==='漏扫'?'pending':'review']++;
  }
  return counts;
}

function inventoryPager(total,first,last,pageCount){
  const pages=[...new Set([1,inventoryPage-1,inventoryPage,inventoryPage+1,pageCount])]
    .filter(page=>page>=1&&page<=pageCount).sort((a,b)=>a-b);
  if(pageCount<=5)pages.splice(0,pages.length,...Array.from({length:pageCount},(_,i)=>i+1));
  const pageButton=(label,target,disabled=false,current=false)=>`<button type="button" data-action="stock-page" data-id="${target}" ${disabled?'disabled':''} ${current?'aria-current="page"':''}>${label}</button>`;
  return `<div class="stock-pager"><span role="status">${total?`共 ${num(total)} 款，显示第 ${num(first+1)}–${num(last)} 款`:'共 0 款'}</span>
    <div class="stock-pagination" aria-label="库存分页">
      <label for="stock-page-size">每页</label><select id="stock-page-size">${[20,50,100].map(size=>opt(String(size),String(inventoryPageSize),size+' 条')).join('')}</select>
      ${pageButton('上一页',inventoryPage-1,inventoryPage===1)}
      ${pages.map((page,i)=>(i&&page>pages[i-1]+1?'<span aria-hidden="true">…</span>':'')+pageButton(page,page,false,page===inventoryPage)).join('')}
      ${pageButton('下一页',inventoryPage+1,inventoryPage===pageCount)}
    </div></div>`;
}

function updateInventoryLocation(value){
  stockZone=[...shelves,'island','pending'].includes(value)?value:'';
  inventoryTab=value==='assigned'?'assigned':'all';
  inventoryPage=1;
  checkedStock.clear();
  renderInventory();
  focus('stock-location');
}

let lastInventoryRenderKey='';
function renderInventory(){
  /* 数据和筛选都没变就不重建 DOM：切页回来不闪烁、不丢滚动和筛选 */
  const renderKey=[stock.revision,query,stockZone,inventoryTab,categoryFilter,statusFilter,sortMode,inventoryPage,inventoryPageSize,stockShowMoney,activeStockRow,renamingProduct,[...checkedStock].join(','),[...noteDrafts.keys()].join(',')].join('|');
  if(renderKey===lastInventoryRenderKey&&$('inventory').childElementCount)return;
  lastInventoryRenderKey=renderKey;
  const allRows=inventoryRowsAt();
  const rows=stockRows(allRows);
  const cats=[...topCategories(),...[...new Set(allRows.map(r=>topCategory(r.category)))].filter(cat=>!topCategories().includes(cat))].sort((x,y)=>(x==='未填品类')-(y==='未填品类'));/* 账面出现顺序，未填品类最后 */
  inventorySelectableKeys=rows.filter(row=>row.p).map(row=>row.key);
  const visibleKeys=new Set(inventorySelectableKeys);
  for(const id of checkedStock)if(!visibleKeys.has(id))checkedStock.delete(id);
  const pageCount=Math.max(1,Math.ceil(rows.length/inventoryPageSize));
  inventoryPage=Math.min(inventoryPage,pageCount);
  const start=(inventoryPage-1)*inventoryPageSize;
  const visible=rows.slice(start,start+inventoryPageSize);
  if(!visible.some(r=>r.key===activeStockRow))activeStockRow='';
  const currentPlace=stockZone||(inventoryTab==='all'?'':inventoryTab);
  const catCounts=new Map();for(const r of allRows)catCounts.set(topCategory(r.category),(catCounts.get(topCategory(r.category))||0)+1);
  const catBtn=(cat,label,n)=>`<button type="button" class="cat-btn${categoryFilter===cat?' active':''}" data-action="stock-category-filter" data-id="${safe(cat)}" aria-pressed="${categoryFilter===cat}">${safe(label)} <b>${n}</b></button>`;
  const exportLocationOptions=[...new Set([...shelves,'island'])].map(id=>`<option value="${safe(id)}">${safe(name(id))}</option>`).join('');
  $('inventory').innerHTML=`<div class="stock-screen-head"><h1 id="inventory-title" tabindex="-1">实际库存</h1>${inventorySettings(`
    <button type="button" id="places">管理货位</button>${btn('新增品类','stock-add-category')}
    <button type="button" data-action="stock-toggle-money" aria-pressed="${stockShowMoney}">${stockShowMoney?'隐藏金额列':'显示金额列'}</button>
    <label class="filter-select" for="stock-sort">排序<select id="stock-sort">${opt('',sortMode,'默认顺序')}${opt('large',sortMode,'差异最大优先')}${opt('small',sortMode,'差异最小优先')}${opt('category',sortMode,'按品类')}</select></label>
    <label class="filter-select" for="stock-export-location">导出货位<select id="stock-export-location"><option value="__all__">全部货位</option><option value="__unassigned__">未分配货位</option>${exportLocationOptions}</select></label>
    <button type="button" disabled title="主进程的实际库存导出处理器尚未接入">按货位导出 Excel</button>
    <small>按货位导出尚未接入实际库存数据库，本按钮当前不可用。</small>
    <button type="button" disabled title="当前页面仍使用本地原型数据，不能安全触发 SQLite 清理">手动测试清理</button>
    <small>清理命令已注册；页面数据尚未迁移到数据库，暂不可从此处执行。</small>
    <div class="more-category-totals">${renderCategoryTotals(rows)}</div>` )}</div><div class="inventory-dashboard"><div class="inventory-main">
    <div class="filter-bar stock-filter-bar">
      <form id="inventory-search" class="page-search" role="search"><input id="inventory-search-text" type="search" aria-label="搜索实际库存" value="${safe(query)}" placeholder="品名、款号或条码"><button type="submit">搜索</button></form>
      <span class="row-stats">共 <b>${allRows.length}</b> 款 · 实际库存 <b>${allRows.reduce((n,r)=>n+(r.real??0),0)}</b> 件 · 账面 <b>${allRows.reduce((n,r)=>n+(r.expected??0),0)}</b> 件${stock.confirmedAt?` · 确认于 ${safe(String(stock.confirmedAt).slice(0,10))}`:' · 首次导入按账面数'}</span>
      <label class="filter-select" for="stock-location">货位<select id="stock-location">${opt('',currentPlace,'全部货位')}${[...shelves,'island'].map(zone=>opt(zone,currentPlace,name(zone))).join('')}${opt('pending',currentPlace,'未放置区域')}${opt('assigned',currentPlace,'已放置')}</select></label>
    </div>
    <div class="tab-row" role="group" aria-label="实际库存说明"><span class="cat-label">实际库存</span><span class="muted">上次确认的真实库存，盘点中不随扫码变；结束本轮对账后更新。实盘数在扫码录入和差异对账里看。</span></div>
    <div class="cat-row cat-buttons" role="group" aria-label="按品类筛选"><span class="cat-label">品类</span>${catBtn('','全部品类',allRows.length)}${cats.map(cat=>catBtn(cat,cat,catCounts.get(cat)||0)).join('')}</div>
    <div class="table-wrap stock-table ${stockShowMoney?'show-money':''}" role="region" aria-label="实际库存列表" tabindex="0"><table id="stock-grid"><thead><tr>
      <th class="stock-check">序号</th><th>条码</th><th class="stock-desktop">款号</th><th>品名</th>
      ${['品类','货位','账面数量','实际数量'].map((t,i)=>`<th class="stock-desktop ${i>=2?'num':''}">${t}</th>`).join('')}<th>操作</th>
      <th class="num stock-extra">零售价</th><th class="num stock-extra">门店会员价</th><th class="num stock-extra">进货价</th><th class="num stock-extra">实际金额</th></tr></thead>
      <tbody>${visible.map((row,i)=>inventoryRow(row,start+i+1,i===0&&!activeStockRow)).join('')||`<tr><td colspan="${stockShowMoney?13:9}" class="empty">当前筛选下没有商品</td></tr>`}</tbody></table></div>
    ${inventoryPager(rows.length,start,start+visible.length,pageCount)}
    </div></div>`;
}

function selectStockRow(row,toggle){
  activeStockRow=toggle&&activeStockRow===row.dataset.stockRow?'':row.dataset.stockRow;
  const id=row.dataset.stockRow;
  renderInventory();
  focusStockRow(id);
}

function focusStockRow(id){
  const row=[...$('stock-grid').querySelectorAll('[data-stock-row]')].find(el=>el.dataset.stockRow===id);
  if(!row)return;
  row.focus({preventScroll:true});
  row.scrollIntoView({block:'nearest',inline:'nearest'});
}

function inventoryDialog(action,id){
  const product=item(id);
  let titleText;
  let inputs;
  if(action==='stock-add-category'){
    titleText='新增品类';
    inputs='<label>品类名称<input id="stock-form-value" name="value" maxlength="16" required></label>';
  }else if(action==='stock-edit'){
    titleText='改实盘数量';
    const visible=locations(stock,product);
    const pending=!shelves.includes(stockZone)&&unassigned(stock,id)>0;
    const first=(shelves.includes(stockZone)?stockZone:'')||((pending||visible.length!==1)?'':visible[0]);
    const selectedId=pending&&countedLocations(product).length===0?'pending':first;
    const qty=selectedId==='pending'?unassigned(stock,id):selectedId?count(stock,id,selectedId):null;
    inputs=`<label>货位<select id="stock-form-zone" name="zone" required>${opt('',selectedId,'选择货位')}
      ${pending?opt('pending',selectedId,'未放置区域'):''}${visible.map(z=>opt(z,selectedId,`${name(z)} · ${number(count(stock,id,z))}`)).join('')}</select></label>
      <label>确认实盘数量<input id="stock-form-value" class="quantity" name="value" inputmode="numeric" maxlength="5" value="${qty??''}" required></label>`;
  }else{
    titleText=action==='stock-batch-category'?'批量改品类':'改品类';
    inputs=`<label>品类<select id="stock-form-value" name="value" required>${opt('','','选择品类')}${stockCategories().map(c=>opt(c,product?productCategory(product):'')).join('')}</select></label>`;
  }
  openDialog(`<div class="dialog-head"><h1 id="detail-title" tabindex="-1">${titleText}</h1>${btn('关闭','close-detail')}</div>
    <div class="dialog-body">${product?`<p class="muted">${safe(product.name)}</p>`:''}
    <form id="stock-edit-form" class="entry stock-edit-form" data-mode="${action}" data-product="${safe(id)}">${inputs}
      <button type="submit" class="primary">确认</button></form>
    <p id="stock-edit-error" class="warn" role="alert"></p></div>`);
  const chooseLocation=$('stock-form-zone')&&!$('stock-form-zone').value;
  focus(chooseLocation?'stock-form-zone':'stock-form-value',action==='stock-edit'&&!chooseLocation);
}

function saveInventoryDialog(form){
  const {mode,product:id}=form.dataset;
  const fields=new FormData(form);
  const value=String(fields.get('value')??'').trim();
  const target=fields.get('zone');
  const error=message=>{$('stock-edit-error').textContent=message;};
  const log=(product,from,to)=>stock.logs.unshift({id:product,zone:null,mode:'category',from,to,time:new Date().toISOString()});
  if(mode==='stock-add-category'){
    if(!value||stockCategories().includes(value))return error('请输入一个新的品类名称。');
    stock.deletedCategories=(stock.deletedCategories??[]).filter(c=>c!==value);
    if(stock.categoryRenames)delete stock.categoryRenames[value];
    if(!categories.includes(value))(stock.customCategories??=[]).push(value);
  }else if(mode==='stock-category'||mode==='stock-batch-category'){
    if(!stockCategories().includes(value))return error('请选择品类。');
    const overrides=stock.productCategories??={};
    for(const sku of mode==='stock-category'?[id]:checkedStock){
      const before=productCategory(item(sku));
      if(before!==value)log(sku,before,value);
      overrides[sku]=value;
    }
    if(mode==='stock-batch-category')checkedStock.clear();
  }else if(mode==='stock-edit'){
    const changed=target==='pending'?Stock.recordUnassigned(stock,id,value,'edit'):Stock.commit(stock,{id,zone:target,value,mode:'edit'});
    if(!changed)return error('请选择货位，输入 0 到 99999 的整数。');
    rememberUndo([changed]);
  }
  if(mode!=='stock-edit')save();
  detail.close();
  renderInventory();
  if(id)focusStockRow(id);else focus('inventory-title');
  flash('已保存',false,mode==='stock-edit');
}

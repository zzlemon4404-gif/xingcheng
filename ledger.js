'use strict';

let ledgerCat='';let ledgerView='stock';/* 默认先看导入的账面库存，不一上来对比 */
let ledgerMode='round';
let ledgerQuery='';
let ledgerFilter='';
let ledgerReview=null;
let ledgerNotice='';
let importSequence=0;
let firstImport=1,secondImport=0;
let ledgerPermission=(()=>{try{return sessionStorage.getItem('shishu-ledger-permission')==='edit'?'edit':'view'}catch{return 'view'}})();/* 账面库存权限：view=仅查看，edit=可更改；记忆上次选择，刷新不阻断导入 */
let ledgerOriginalCat='';
const ledgerEditable=()=>ledgerPermission==='edit';
/* 账面页顶部统计与明细的“实盘/差异”统一用本轮扫码数（导入/示例都为 0 起步）。比对标签继续用 counts，不动。 */
const ledgerRoundActual=p=>Stock.roundCount(stock,p.id);
function requireLedgerEdit(){
  if(ledgerEditable())return true;
  flash('当前是仅查看，切到「可更改」后再改。',true);
  return false;
}
function ledgerCategoryOptions(list,getCategory,includeAll=true){
  /* 品类按钮只来自账面：list 里实际有的品类，按账面出现顺序；空品类归未填品类排最后 */
  const present=[...new Set(list.map(getCategory).filter(Boolean))];
  const order=stockCategories();
  return present.sort((a,b)=>(a==='__none__'?1e9:order.indexOf(a)<0?1e8:order.indexOf(a))-(b==='__none__'?1e9:order.indexOf(b)<0?1e8:order.indexOf(b)));
}
function categoryTop(p){return topCategory(productCategory(p))||'未填品类';}
function ledgerCategoryButtons(list,current,action,getCategory=p=>topCategory(productCategory(p))==='未填品类'?'__none__':topCategory(productCategory(p)),includeAll=true){
  const options=ledgerCategoryOptions(list,getCategory,includeAll);
  const buttons=['',...options].map(c=>{
    const count=c?list.filter(p=>getCategory(p)===c).length:list.length;
    const label=c==='__none__'?'未填品类':c||'全部品类';
    return `<button type="button" data-action="${action}" data-id="${safe(c)}" aria-pressed="${current===c}">${safe(label)}<em>${count}</em></button>`;
  }).join('');
  return `<div class="ledger-categories cat-row cat-buttons" aria-label="按品类筛选"><span class="cat-label">品类</span>${buttons}</div>`;
}
function ledgerOriginal(){
  if(stock.originalLedger?.catalog)return stock.originalLedger;
  const batch=(stock.ledgerHistory||[]).find(b=>b.catalog);
  if(batch)return {name:batch.name,time:batch.time,catalog:batch.catalog};
  return {name:'模拟原库存',time:'',catalog:Store.model.map(p=>({...p,actual:p.expected}))};
}
function showLedgerOriginal(){
  const original=ledgerOriginal();
  const all=original.catalog||[];
  const getCategory=p=>topCategory(p.category)==='未填品类'?'__none__':topCategory(p.category);
  const rows=all.filter(p=>!ledgerOriginalCat||getCategory(p)===ledgerOriginalCat);
  const qty=rows.reduce((n,p)=>n+(p.actual??p.expected??0),0);
  const amount=rows.reduce((n,p)=>n+(p.actual??p.expected??0)*(p.retail||0),0);
  openDialog(`<div class="dialog-head"><div><h1 id="detail-title" tabindex="-1">原库存记录</h1>
    <small class="muted">${safe(original.name||'导入原库存')}${original.time?' · '+safe(date.format(new Date(original.time))):''} · 刚导入未更改</small></div>${btn('关闭','close-detail')}</div>
    <div class="dialog-body original-record">
    <p class="muted">这里是刚导入时的原信息，只看不改；当前账面库存页显示更改后的信息。</p>
    ${ledgerCategoryButtons(all,ledgerOriginalCat,'ledger-original-cat',getCategory,false)}
    <p class="muted">共 ${rows.length} 款 · 账面 ${qty} 件</p>
    <div class="table-wrap stock-table ledger-table ledger-original-table"><table><thead><tr>
      <th>序号</th><th>条码</th><th>款号</th><th>品名</th><th>品类</th><th class="num">账面数量</th><th class="num">零售价</th><th class="num">进货价</th><th>备注</th>
    </tr></thead><tbody>${rows.map((p,rowIdx)=>{const actual=p.actual??p.expected;return `<tr>
      <td>${rowIdx+1}</td><td class="barcode-cell"><figure class="table-barcode">${barcodeFigure(p.code)}</figure></td>
      <td class="code">${safe(p.style||'—')}</td>
      <td class="product-name-cell" title="${safe(p.name)}"><strong>${safe(p.name)}</strong></td>
      <td>${safe(categoryPathText(p.category,p.name))}</td>
      <td class="num">${actual==null?'—':num(actual)}</td>
      <td class="num">${Store.cash(p.retail)}</td><td class="num">${Store.cash(p.cost)}</td>
      <td>${safe(p.ledgerNote||'—')}</td></tr>`}).join('')||
      '<tr><td colspan="9" class="empty">当前品类下没有商品</td></tr>'}</tbody></table></div></div>`);
}
function ledgerCategoryError(value,except=''){
  if(!value)return '请输入品类名称。';
  if(value.length>16)return '品类名称最多 16 个字。';
  const exists=[...new Set([...topCategories(),...stockCategories(),...(stock.customCategories??[])])];
  if(exists.some(c=>c!==except&&c===value))return '这个品类已经有了。';
  return '';
}
function showLedgerCategoryManager(){
  if(!requireLedgerEdit())return;
  const custom=stock.customCategories??[];
  const present=[...new Set(products.map(categoryTop))];
  const all=[...new Set([...topCategories(),...present])].filter(Boolean);
  openDialog(`<div class="dialog-head"><h1 id="detail-title" tabindex="-1">管理一级品类</h1>${btn('关闭','close-detail')}</div>
    <div class="dialog-body ledger-category-manager">
    <p class="muted">这里只管理一级品类；二级分类在每条商品的「改信息」里选。改名后该一级下的商品一起改，二级保留。只有空品类能删除；非空品类请先把商品改到其他品类。服务项、未填品类是系统保留，不能改名或删除。</p>
    <div class="custom-cat-add"><label>新品类<input id="ledger-new-cat" maxlength="16" placeholder="比如：训练用品"></label>${btn('添加品类','ledger-cat-add-submit','','primary')}</div>
    ${stock.lastDeletedCategory?`<div class="custom-cat-add">${btn('恢复上次删除的品类：'+stock.lastDeletedCategory.name+'（'+stock.lastDeletedCategory.products.length+' 款）','ledger-cat-restore','','primary')}</div>`:''}
    ${all.length?all.map(c=>{const n=products.filter(p=>categoryTop(p)===c).length;const fixed=c==='服务项'||c==='未填品类';return `<div class="custom-cat-row" data-cat="${safe(c)}">
      <input value="${safe(c)}" maxlength="16" aria-label="一级品类名称">${fixed?'<span class="muted">系统保留</span>':btn('改名','ledger-cat-rename',c)}
      <span class="muted">${n} 款物品</span>
      ${fixed?'':btn('删除品类及物品','ledger-cat-delete',c,'danger-outline')}</div>`}).join('')
      :'<p class="muted">没有品类了。</p>'}
    <p id="ledger-cat-error" class="warn" role="alert"></p></div>`);
  focus('ledger-new-cat');
}
function addLedgerCategory(){
  if(!requireLedgerEdit())return;
  const value=$('ledger-new-cat')?.value.trim()||'';
  const error=ledgerCategoryError(value);
  if(error){$('ledger-cat-error').textContent=error;return;}
  stock.deletedCategories=(stock.deletedCategories??[]).filter(c=>c!==value);
  if(stock.categoryRenames)delete stock.categoryRenames[value];
  if(!categories.includes(value))(stock.customCategories??=[]).push(value);
  ledgerCat=value;
  save();renderLedger();showLedgerCategoryManager();flash('品类已添加：'+value);
}
function renameLedgerCategory(oldName){
  if(!requireLedgerEdit())return;
  if(oldName==='服务项'||oldName==='未填品类'){flash(oldName+'是系统保留的一级品类，不能改名。',true);return;}
  const row=[...document.querySelectorAll('.custom-cat-row')].find(el=>el.dataset.cat===oldName);
  const value=row?.querySelector('input')?.value.trim()||'';
  if(value===oldName){flash('品类名称没变');return;}
  const error=ledgerCategoryError(value,oldName);
  if(error){$('ledger-cat-error').textContent=error;return;}
  stock.deletedCategories=(stock.deletedCategories??[]).filter(c=>c!==value);
  const renames=stock.categoryRenames??={};
  for(const k of Object.keys(renames))if(k===oldName||renames[k]===oldName)delete renames[k];
  stock.customCategories=(stock.customCategories??[]).map(c=>c===oldName?value:c);
  for(const p of products){
    if(categoryTop(p)!==oldName)continue;
    const raw=productCategory(p),sub=subCategoryOf(raw,p.name);
    const next=value+(sub&&sub!=='未细分'?'/'+sub:'');
    p.category=next;
    if(stock.productCategories&&Object.hasOwn(stock.productCategories,p.id))stock.productCategories[p.id]=next;
  }
  if(ledgerCat===oldName)ledgerCat=value;
  if(typeof categoryFilter!=='undefined'&&categoryFilter===oldName)categoryFilter=value;
  stock.logs.unshift({id:'',zone:null,mode:'category',from:oldName,to:value,time:new Date().toISOString()});
  save();renderLedger();showLedgerCategoryManager();flash('一级品类已改名：'+oldName+' → '+value+'，二级保留');
}
function restoreDeletedCategory(){
  if(!requireLedgerEdit())return;
  const b=stock.lastDeletedCategory;if(!b)return;
  if(!window.confirm('恢复上次删除的品类「'+b.name+'」和里面 '+b.products.length+' 款物品？'))return;
  for(const p of b.products){if(products.some(x=>x.id===p.id)){/* 已有就跳过 */}else{const c=structuredClone(p);stock.catalog.push(c);products.push(c)}}
  Object.assign(stock.counts??={},b.counts||{});
  Object.assign(stock.unassigned??={},b.unassigned||{});
  Object.assign(stock.productCategories??={},b.productCategories||{});
  Object.assign(stock.productNotes??={},b.productNotes||{});
  if(stock.ledger?.values)Object.assign(stock.ledger.values,b.ledgerValues||{});
  stock.holds=[...(stock.holds||[]),...((b.holds||[]).filter(h=>!(stock.holds||[]).some(x=>x.ref===h.ref)))];
  const frozen=stock.rounds?.at(-1)?.frozenPrices;
  if(frozen)Object.assign(frozen,b.frozenPrices||{});
  stock.customCategories=[...new Set([...(stock.customCategories||[]),...(b.custom||[])])];
  stock.deletedCategories=(stock.deletedCategories||[]).filter(c=>c!==b.name);
  stock.lastDeletedCategory=null;ledgerCat='';if(typeof categoryFilter!=='undefined')categoryFilter='';
  stock.logs.unshift({id:'',zone:null,mode:'category',from:'恢复已删除品类',to:'恢复 '+b.name+' · '+b.products.length+' 款',time:new Date().toISOString()});
  save();renderLedger();showLedgerCategoryManager();flash('已恢复品类「'+b.name+'」和 '+b.products.length+' 款物品');
}
function autoClassifyAllProducts(){
  if(!requireLedgerEdit())return;
  if(!window.confirm('按品名关键词重新归类全部 '+products.length+' 款商品？只归到账面已有的品类，手动改过的也会被覆盖，认不出的留未填品类。'))return;
  let changed=0;
  for(const p of products){
    const cat=autoCategoryByName(p.name)||'';
    if(productCategory(p)!==cat)changed++;
    p.category=cat;(stock.productCategories??={})[p.id]=cat;
  }
  stock.logs.unshift({id:'',zone:null,mode:'category',from:'按品名自动归类',to:'共 '+products.length+' 款，改了 '+changed+' 款',time:new Date().toISOString()});
  save();renderLedger();showLedgerCategoryManager();flash('已按品名自动归类：共 '+products.length+' 款，改了 '+changed+' 款');
}
function deleteLedgerCategory(nameToDelete){
  if(!requireLedgerEdit())return;
  if(nameToDelete==='服务项'||nameToDelete==='未填品类'){flash(nameToDelete+'是系统保留的一级品类，不能删除。',true);return;}
  const victims=products.filter(p=>categoryTop(p)===nameToDelete);
  if(victims.length){flash('「'+nameToDelete+'」下面还有 '+victims.length+' 款商品，不能删除；请先把商品改到其他品类。',true);return;}
  if(!window.confirm('删除品类「'+nameToDelete+'」？里面 '+victims.length+' 款物品会全部消失。'))return;
  if(!window.confirm('再确认一次：真的删除「'+nameToDelete+'」和里面 '+victims.length+' 款物品吗？删了不能撤销。'))return;
  const ids=new Set(victims.map(p=>p.id)),codes=new Set(victims.map(p=>p.code));
  const keepBy=(obj,list)=>Object.fromEntries([...list].filter(id=>obj&&Object.hasOwn(obj,id)).map(id=>[id,structuredClone(obj[id])]));
  const frozenNow=stock.rounds?.at(-1)?.frozenPrices;
  stock.lastDeletedCategory={name:nameToDelete,time:new Date().toISOString(),products:structuredClone(victims),counts:keepBy(stock.counts,ids),unassigned:keepBy(stock.unassigned,ids),productCategories:keepBy(stock.productCategories,ids),productNotes:keepBy(stock.productNotes,ids),ledgerValues:keepBy(stock.ledger?.values,ids),holds:structuredClone((stock.holds||[]).filter(h=>ids.has(h.id))),frozenPrices:frozenNow?Object.fromEntries([...codes].filter(c=>Object.hasOwn(frozenNow,c)).map(c=>[c,structuredClone(frozenNow[c])])):{},custom:(stock.customCategories||[]).filter(c=>c===nameToDelete)};
  for(let i=products.length-1;i>=0;i--)if(ids.has(products[i].id))products.splice(i,1);
  if(stock.catalog)stock.catalog=stock.catalog.filter(p=>!ids.has(p.id));
  for(const id of ids){
    delete stock.counts?.[id];delete stock.unassigned?.[id];
    delete stock.productCategories?.[id];delete stock.productNotes?.[id];
    if(stock.ledger?.values)delete stock.ledger.values[id];
  }
  stock.holds=(stock.holds??[]).filter(h=>!ids.has(h.id));
  const frozen=stock.rounds?.at(-1)?.frozenPrices;
  if(frozen)for(const code of codes)delete frozen[code];
  stock.customCategories=(stock.customCategories??[]).filter(c=>c!==nameToDelete);
  const renames=stock.categoryRenames??={};
  const base=Object.keys(renames).find(k=>renames[k]===nameToDelete)||(categories.includes(nameToDelete)?nameToDelete:null);
  if(base)delete renames[base];
  stock.deletedCategories=[...new Set([...(stock.deletedCategories??[]),nameToDelete,...(base?[base]:[])])];
  if(ledgerCat===nameToDelete)ledgerCat='';
  if(typeof categoryFilter!=='undefined'&&categoryFilter===nameToDelete)categoryFilter='';
  stock.logs.unshift({id:'',zone:null,mode:'category',from:nameToDelete,to:'已删除品类及 '+victims.length+' 款物品',time:new Date().toISOString()});
  save();renderLedger();showLedgerCategoryManager();flash('品类「'+nameToDelete+'」和里面 '+victims.length+' 款物品已删除');
}
/* 实盘数量属于本轮扫码结果：一律写本轮 scanCounts（差异/六页同步），不写实际库存 */
function writeRoundActual(p,n){
  const r=stock.rounds?.at(-1);if(!r||r.end)return;
  r.scanCounts??={};
  if(n===null)delete r.scanCounts[p.id];else r.scanCounts[p.id]=n;
}
function setLedgerActual(p,target){
  const before=totals(stock,p).amount,current=before??0;
  let delta=target-current;
  if(!delta&&before!==null)return;
  stock.counts[p.id]??={};stock.unassigned??={};
  if(before===null&&target===0){
    stock.counts[p.id][p.locations?.[0]||'racket']=0;
  }else if(delta>0){
    const counted=locations(stock,p).filter(z=>count(stock,p.id,z)!==null);
    if(counted.length)stock.counts[p.id][counted[0]]+=delta;
    else if(unassigned(stock,p.id)>0)stock.unassigned[p.id]+=delta;
    else stock.counts[p.id][p.locations?.[0]||'racket']=target;
  }else{
    let remove=-delta;
    const fromUnassigned=Math.min(remove,unassigned(stock,p.id));
    if(fromUnassigned){stock.unassigned[p.id]-=fromUnassigned;remove-=fromUnassigned;}
    for(const z of locations(stock,p)){
      if(!remove)break;
      const n=count(stock,p.id,z);
      if(n===null)continue;
      const take=Math.min(remove,n);
      stock.counts[p.id][z]=n-take;remove-=take;
    }
  }
  stock.logs.unshift({id:p.id,zone:null,before,after:target,mode:'edit',time:new Date().toISOString()});
}
/* 六页统一改信息：账面已有商品也能改，保存后六页同步、刷新不丢。
   仅查看时点改信息自动切到可更改并直接打开，不许点了没反应。 */
function ensureEditableForEdit(){
  if(ledgerEditable())return;
  ledgerPermission='edit';
  /* 不重渲染整页：点格子时重渲染会把编辑框插进已脱离的节点，看起来点了没反应。只更新权限按钮状态。 */
  document.querySelectorAll('[data-action="ledger-permission"]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.id==='edit')));
  flash('已自动切到可更改');
}
function productEditSubOptions(top,current){
  const subs=top?[...new Set([...subCategoriesOf(top),current].filter(Boolean))]:['未细分'];
  if(!subs.includes('未细分'))subs.push('未细分');
  return subs.map(x=>opt(x,current)).join('');
}
function showProductEdit(id){
  ensureEditableForEdit();
  const p=item(id)||products.find(x=>x.code===id);
  if(!p){ /* 陌生商品：改 pending 信息 */
    const u=(stock.pending??[]).find(x=>x.code===id);
    if(u)return showPendingEdit(u);
    flash('没找到这个商品，刷新后再试',true);return;
  }
  /* 实盘是本轮扫码结果，未盘显示空；改信息不动本轮实盘 */
  const actual=Stock.roundCount(stock,p.id);
  const cat=productCategory(p)||'';
  const top=topCategory(cat)==='未填品类'?'':topCategory(cat);
  const sub=subCategoryOf(cat,p.name);
  const tops=[...new Set([...topCategories(),top].filter(Boolean))];
  openDialog(`<div class="dialog-head"><h1 id="detail-title" tabindex="-1">改信息</h1>${btn('关闭','close-detail')}</div>
    <div class="dialog-body"><p class="muted">条码 ${safe(p.code)}（条码是身份，不改）</p>
    <form id="ledger-edit-form" class="ledger-edit-form">
      <label>款号<input name="style" maxlength="40" value="${safe(p.style||'')}" placeholder="可不填"></label>
      <label class="wide">品名<input name="name" maxlength="80" value="${safe(p.name)}" required></label>
      <label>品类（一级）<select name="category" id="edit-cat-top"><option value="" ${top?'':'selected'}>未填品类</option>${tops.map(c=>opt(c,top)).join('')}</select></label>
      <label>二级分类<select name="subcategory" id="edit-cat-sub">${productEditSubOptions(top,sub)}</select></label>
      <label>账面数量（件）<input name="expected" inputmode="numeric" maxlength="6" value="${p.expected??''}" placeholder="账面没有就空着"></label>
      <label>实盘数量（件）<input name="actual" inputmode="numeric" maxlength="6" value="${actual??''}" placeholder="还没盘就空着"></label>
      <input type="hidden" name="initialActual" value="${actual??''}">
      <label>零售价<input name="retail" inputmode="decimal" value="${p.retail??''}"></label>
      <label>进货价<input name="cost" inputmode="decimal" value="${p.cost??''}"></label>
      <label class="wide">备注<input name="note" maxlength="120" value="${safe(p.ledgerNote||stock.productNotes?.[p.id]||'')}"></label>
      <div class="actions wide"><button type="submit" class="primary">保存</button>${btn('取消','close-detail')}</div>
    </form>
    <p id="ledger-edit-error" class="warn" role="alert"></p></div>`);
  $('edit-cat-top').addEventListener('change',e=>{
    const t=e.target.value;
    $('edit-cat-sub').innerHTML=productEditSubOptions(t,subCategoryOf(t,$('ledger-edit-form').elements.name.value));
  });
  $('ledger-edit-form').addEventListener('submit',e=>{e.preventDefault();saveProductEdit(e.target,p.id);});
  focus('detail-title');
}
function showPendingEdit(u){
  openDialog(`<div class="dialog-head"><h1 id="detail-title" tabindex="-1">改信息 · 陌生商品</h1>${btn('关闭','close-detail')}</div>
    <div class="dialog-body"><p class="muted">条码 ${safe(u.code)}（条码是身份，不改）</p>
    <form id="ledger-edit-form" class="ledger-edit-form">
      <label>款号<input name="style" maxlength="40" value="${safe(u.style||'')}" placeholder="可不填"></label>
      <label class="wide">品名<input name="name" maxlength="80" value="${safe(u.name||'')}" required></label>
      <label>品类（一级）<select name="category" id="edit-cat-top"><option value="">未填品类</option>${topCategories().map(c=>opt(c,topCategory(u.category)==='未填品类'?'':topCategory(u.category))).join('')}</select></label>
      <label>二级分类<select name="subcategory" id="edit-cat-sub">${productEditSubOptions(topCategory(u.category)==='未填品类'?'':topCategory(u.category),subCategoryOf(u.category,u.name))}</select></label>
      <label>实盘数量（件）<input name="actual" inputmode="numeric" maxlength="6" value="${u.qty??''}"></label>
      <label>零售价<input name="retail" inputmode="decimal" value="${u.retail??''}"></label>
      <label>进货价<input name="cost" inputmode="decimal" value="${u.cost??''}"></label>
      <label class="wide">备注<input name="note" maxlength="120" value="${safe(u.note||'')}"></label>
      <div class="actions wide"><button type="submit" class="primary">保存</button>${btn('取消','close-detail')}</div>
    </form>
    <p id="ledger-edit-error" class="warn" role="alert"></p></div>`);
  $('edit-cat-top').addEventListener('change',e=>{
    $('edit-cat-sub').innerHTML=productEditSubOptions(e.target.value,subCategoryOf(e.target.value,$('ledger-edit-form').elements.name.value));
  });
  $('ledger-edit-form').addEventListener('submit',e=>{
    e.preventDefault();
    const f=new FormData(e.target);
    const nameValue=String(f.get('name')??'').trim();
    if(!nameValue){$('ledger-edit-error').textContent='品名不能为空。';return;}
    const top=String(f.get('category')??'').trim(),sub=String(f.get('subcategory')??'').trim();
    u.style=String(f.get('style')??'').trim();u.name=nameValue;
    u.category=top?(sub&&sub!=='未细分'?top+'/'+sub:top):'';
    const qty=Stock.quantity(String(f.get('actual')??''));
    if(qty!==null)u.qty=qty;
    const rRaw=String(f.get('retail')).trim(),cRaw=String(f.get('cost')).trim();
    const retail=rRaw===''?null:Number(rRaw),cost=cRaw===''?null:Number(cRaw);
    if((retail!==null&&(!Number.isFinite(retail)||retail<0))||(cost!==null&&(!Number.isFinite(cost)||cost<0))){$('ledger-edit-error').textContent='请核对零售价和进货价。';return;}
    u.retail=retail;u.cost=cost;
    u.note=String(f.get('note')??'').trim();
    for(const row of stock.scanRows??[])if(row.code===u.code){row.name=nameValue;row.category=u.category;}
    save();detail.close();refreshAfterProductEdit();flash('已保存，六页同步');
  });
  focus('detail-title');
}
function refreshAfterProductEdit(){
  lastInventoryRenderKey='';
  if(page==='ledger')renderLedger();
  else if(page==='inventory')renderInventory();
  else if(page==='scan')renderScanner();
  else if(page==='records')renderRecords();
  else if(page==='reconciliation'){const fr=$('reconcile-frame');fr.src=fr.src;}
  else if(page==='floor'&&detailZone)renderDetails();
  renderFloor();
}
function saveProductEdit(form,id){
  const p=item(id);if(!p)return;
  if(stock.rounds?.at(-1)?.end){const e=$('ledger-edit-error');if(e)e.textContent='本轮已结束并冻结，不能修改商品资料；请归档退出或开启下一轮。';return;}
  const fields=new FormData(form);
  const nameValue=String(fields.get('name')??'').trim();
  const top=String(fields.get('category')??'').trim();
  const sub=String(fields.get('subcategory')??'').trim();
  const category=top?(sub&&sub!=='未细分'?top+'/'+sub:top):'';
  const expectedRaw=String(fields.get('expected')??'').trim();
  const expected=expectedRaw===''?null:Stock.quantity(expectedRaw);
  const actualRaw=String(fields.get('actual')??'').trim();
  const actual=actualRaw===''?null:Stock.quantity(actualRaw);
  /* 打开表单时的初始实盘：只有用户真的改了这一格才写回本轮，改其他字段绝不动实盘 */
  const initialActualRaw=String(fields.get('initialActual')??'').trim();
  const initialActual=initialActualRaw===''?null:Stock.quantity(initialActualRaw);
  const actualChanged=actual!==initialActual;
  const retailRaw=String(fields.get('retail')??'').trim();
  const retail=retailRaw===''?null:Number(retailRaw);
  const costRaw=String(fields.get('cost')??'').trim();
  const cost=costRaw===''?null:Number(costRaw);
  const note=String(fields.get('note')??'').trim();
  const error=message=>{$('ledger-edit-error').textContent=message;};
  if(!nameValue)return error('品名不能为空。');
  if(actualChanged&&stock.rounds?.at(-1)?.end)return error('本轮已结束并冻结，实盘数不能改。');
  if(expectedRaw!==''&&expected===null)return error('账面数量请输入 0 到 99999 的整数，账面没有就空着。');
  if(actualRaw!==''&&actual===null)return error('实盘数量请输入 0 到 99999 的整数，还没盘就空着。');
  if(retail!==null&&(!Number.isFinite(retail)||retail<0))return error('请核对零售价。');
  if(cost!==null&&(!Number.isFinite(cost)||cost<0))return error('请核对进货价。');
  const before={name:p.name,category:productCategory(p),expected:p.expected,actual:initialActual,retail:p.retail};
  p.style=String(fields.get('style')??'').trim();
  p.name=nameValue;p.scanName=nameValue;p.retail=retail;p.cost=cost;
  p.expected=expected;p.ledgerNote=note;
  p.categoryPath=categoryLevels(category);
  (stock.productCategories??={})[p.id]=category;
  (stock.productNotes??={})[p.id]=note;
  if(stock.ledger?.values)stock.ledger.values[p.id]=expected;
  const catRow=stock.catalog?.find(o=>o.id===p.id);
  if(catRow&&catRow!==p)Object.assign(catRow,{style:p.style,name:nameValue,scanName:nameValue,retail,cost,expected,ledgerNote:note,category});
  if(actualChanged){writeRoundActual(p,actual);normalizeScanRowsToTotal(p.code,actual??0);}/* 清空=未盘：writeRoundActual 内部删本轮项，不再写 0 */
  for(const row of stock.scanRows??[])if(row.code===p.code){row.name=nameValue;row.category=category;row.book=expected;}
  stock.logs.unshift({id:p.id,zone:null,mode:'note',from:'改信息前：'+before.name+' · '+(before.category||'未填品类')+' · 账面 '+(before.expected??'无')+' · 实盘 '+(before.actual??'未盘')+' · 零售 '+before.retail,
    to:'改后：'+nameValue+' · '+(category||'未填品类')+' · 账面 '+(expected??'无')+' · 实盘 '+(actual??'未盘')+' · 零售 '+retail,time:new Date().toISOString()});
  save();detail.close();refreshAfterProductEdit();flash('已保存，六页同步');
}

/* ===== 单元格点改：每条记录每个位置点一下都能改，六页同一套 =====
   Enter/失焦保存，Esc 取消；保存六页同步、刷新不丢。条码不套这个（点击放大/复制不冲突）。 */
function cellEdit(id,field,display,value){
  return `<span class="cell-editable" tabindex="0" role="button" title="点一下改" data-cell-edit data-id="${safe(id)}" data-field="${field}" data-value="${safe(value??'')}">${display}</span>`;
}
function applyCellEdit(id,field,raw){
  if(stock.rounds?.at(-1)?.end)return '本轮已结束并冻结，不能修改。';
  const value=String(raw??'').trim();
  if(field==='rowqty'){
    if(stock.rounds?.at(-1)?.end)return '本轮已结束并冻结，不能改扫码行。';
    const rows=stock.scanRows??[],idx=rows.findIndex(r=>r.time===id);if(idx<0)return '这行不能改数量';
    const row=rows[idx];
    const n=Stock.quantity(value);if(n===null)return '本次数量请输入整数';
    const delta=n-(row.qty||1);
    if(!adjustScanRow(row,delta))return '数量超出范围。';
    if(n===0)rows.splice(idx,1);else row.qty=n;
    recalibrateScanRows(row.code);
    return '';
  }
  const p=item(id)||products.find(x=>x.code===id);
  const u=p?null:(stock.pending??[]).find(x=>x.code===id);
  if(!p&&!u)return '没找到这个商品，刷新后再试';
  const t=p||u;
  if(field==='name'){if(!value)return '品名不能为空';t.name=value;if(p)t.scanName=value;}
  else if(field==='style'){t.style=value;}
  else if(field==='category'){
    const top=value,sub=top?subCategoryOf(top,t.name):'未细分';
    t.category=top?(sub&&sub!=='未细分'?top+'/'+sub:top):'';
    if(p){p.categoryPath=categoryLevels(t.category);(stock.productCategories??={})[p.id]=t.category;}
  }
  else if(field==='expected'||field==='actual'){
    const n=value===''?null:Stock.quantity(value);
    if(value!==''&&n===null)return '数量请输入整数，空着表示没有';
    if(field==='expected'){if(!p)return '陌生商品没有账面数量';p.expected=n;if(stock.ledger?.values)stock.ledger.values[p.id]=n;}
    else if(p){if(stock.rounds?.at(-1)?.end)return '本轮已结束并冻结，实盘不能改。';writeRoundActual(p,n);normalizeScanRowsToTotal(p.code,n??0);}
    else if(n!==null)u.qty=n;
  }
  else if(field==='retail'||field==='cost'||field==='memberPrice'){
    const n=value===''?null:Number(value);
    if(n!==null&&(!Number.isFinite(n)||n<0))return '价格请输入不小于 0 的数字';
    t[field]=n;
  }
  else if(field==='note'){
    t.ledgerNote=value;if(u)u.note=value;
    if(p)(stock.productNotes??={})[p.id]=value;
  }
  else if(field==='location'){
    if(!p)return '陌生商品先补信息再放货位';
    const total=totals(stock,p).amount;
    if(value==='pending'){p.locations=[];stock.counts[p.id]={};(stock.unassigned??={})[p.id]=total??0;}
    else{p.locations=[value];stock.counts[p.id]=total===null?{}:{[value]:total};if(stock.unassigned)stock.unassigned[p.id]=0;}
  }
  else return '这个位置不能改';
  const catRow=p&&stock.catalog?.find(o=>o.id===p.id);
  if(catRow&&catRow!==p)Object.assign(catRow,{style:p.style,name:p.name,scanName:p.scanName,retail:p.retail,cost:p.cost,memberPrice:p.memberPrice,expected:p.expected,ledgerNote:p.ledgerNote,category:p.category,locations:p.locations});
  for(const row of stock.scanRows??[])if(row.code===t.code){row.name=t.name;row.category=t.category||'';if(p)row.book=Stock.roundExpected(stock,p);}
  stock.logs.unshift({id:p?p.id:t.code,zone:null,mode:'edit',time:new Date().toISOString()});
  return '';
}
function startCellEdit(el){
  if(el.dataset.editing)return;
  ensureEditableForEdit();
  const {id,field,value}=el.dataset;
  el.dataset.editing='1';
  const old=el.innerHTML;
  let editor;
  if(field==='category'){
    const p=item(id)||products.find(x=>x.code===id),u=(stock.pending??[]).find(x=>x.code===id);
    const top=topCategory((p?productCategory(p):u?.category)||'');
    editor=`<select class="cell-editor" aria-label="品类"><option value="" ${top==='未填品类'?'selected':''}>未填品类</option>${topCategories().map(c=>opt(c,top)).join('')}</select>`;
  }else if(field==='location'){
    editor=`<select class="cell-editor" aria-label="货位">${[...shelves,'island'].map(z=>opt(z,value,name(z))).join('')}${opt('pending',value,'未放置区域')}</select>`;
  }else{
    const numeric=['expected','actual','rowqty'].includes(field),decimal=['retail','cost','memberPrice'].includes(field);
    editor=`<input class="cell-editor" value="${safe(value)}" ${numeric?'inputmode="numeric"':decimal?'inputmode="decimal"':''} aria-label="点改保存，Esc 取消">`;
  }
  el.innerHTML=editor;
  const input=el.querySelector('.cell-editor');
  input.focus();if(input.select)input.select();
  let done=false;
  const finish=saveIt=>{
    if(done)return;done=true;
    if(!saveIt){el.innerHTML=old;delete el.dataset.editing;el.focus();return;}
    const err=applyCellEdit(id,field,input.value);
    if(err){flash(err,true);el.innerHTML=old;delete el.dataset.editing;return;}
    save();refreshAfterProductEdit();flash('已保存，六页同步');
  };
  input.addEventListener('keydown',e=>{
    if(e.key==='Enter'){e.preventDefault();finish(true);}
    else if(e.key==='Escape'){e.preventDefault();e.stopPropagation();finish(false);}
  });
  input.addEventListener('blur',()=>finish(true));
  if(input.tagName==='SELECT')input.addEventListener('change',()=>finish(true));
}
document.addEventListener('click',e=>{
  const el=e.target.closest?.('[data-cell-edit]');
  if(!el||el.dataset.editing||e.target.closest('input,select,button,a'))return;
  e.preventDefault();e.stopPropagation();startCellEdit(el);
},true);
document.addEventListener('keydown',e=>{
  const el=e.target.closest?.('[data-cell-edit]');
  if(el&&!el.dataset.editing&&(e.key==='Enter'||e.key==='F2')){e.preventDefault();startCellEdit(el);}
});

const showLedgerEditProduct=showProductEdit;

function ledgerBatches(){
  const values=Object.fromEntries(products.map(p=>[p.id,p.expected]));
  const samples=[
    {name:'开盘基准 · 模拟',values},
    {name:'上次导入 · 模拟',values:{...values,'SHU-012':12,'STR-068-017':5}}
  ];
  return [...(stock.ledgerHistory??(stock.ledger?[stock.ledger]:[])),...samples];
}

function batchName(batch){
  return batch.time?`${date.format(new Date(batch.time))} · ${batch.name}`:batch.name;
}

function changeLedgerView(id,value){
  if(id==='ledger-filter')ledgerFilter=value;
  if(id==='ledger-first')firstImport=Number(value);
  if(id==='ledger-second')secondImport=Number(value);
  renderLedger();
  focus(id);
}

function ledgerFilterRow(){
  const round=ledgerMode==='round';
  const choices=round?['有差异','未盘','差异待定','一致']:['有变化','未提供','一致'];
  return `<select id="ledger-filter" aria-label="比对状态">${opt('',ledgerFilter,'全部状态')}${choices.map(c=>opt(c,ledgerFilter)).join('')}</select>`;
}

function ledgerTable(headers,rows){
  return `<div class="table-wrap stock-table ledger-table ledger-compare-table"><table><thead><tr><th>序号</th><th>条码</th><th>款号</th><th>品名</th>
    ${headers.map(h=>`<th class="num">${h}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(({p,cells},rowIdx)=>`<tr data-ledger-sku="${p.id}" data-sku="${p.id}" data-category-drag title="拖到上方品类按钮归类">
      <td>${rowIdx+1}</td><td class="barcode-cell"><figure class="table-barcode">${barcodeFigure(p.code)}</figure></td>
      <td class="code">${cellEdit(p.id,'style',safe(p.style||'—'),p.style||'')}</td>
      <td>${cellEdit(p.id,'name',safe(p.name),p.name)}</td>
      ${cells.map((cell,i)=>`<td class="num" data-label="${headers[i]}">${cell}</td>`).join('')}</tr>`).join('')||
    `<tr><td colspan="${headers.length+4}" class="empty">当前筛选下没有商品</td></tr>`}</tbody></table></div>`;
}

function batchSelector(id,value,batches){
  return `<select id="ledger-${id}" aria-label="${id==='first'?'对比起点':'对比终点'}">
    ${batches.map((batch,i)=>opt(i,value,batchName(batch))).join('')}</select>`;
}

function ledgerComparison(matches,batches){
  const round=ledgerMode==='round';
  if(round)return roundComparison(matches);
  const controls=`<div class="filters ledger-controls">
    ${btn('返回导入记录','ledger-view','history')}
    <label>从 ${batchSelector('first',firstImport,batches)}</label>
    <label>到 ${batchSelector('second',secondImport,batches)}</label>
    ${ledgerFilterRow()}</div>`;
  if(!round&&firstImport===secondImport)return controls+'<p class="muted">请选择两个不同批次。</p>';
  const rows=matches.map(p=>{
    const before=batches[firstImport].values[p.id]??null;
    const after=batches[secondImport].values[p.id]??null;
    const diff=before===null||after===null?null:after-before;
    const status=diff===null?'未提供':diff===0?'一致':'有变化';
    return {p,status,diff,cells:[num(before),num(after),diff===null?'—':signed(diff),status]};
  }).filter(r=>!ledgerFilter||ledgerFilter===r.status);
  rows.sort((a,b)=>Math.abs(b.diff??0)-Math.abs(a.diff??0));
  const headers=['原数量','新数量','变化','状态'];
  return controls+ledgerTable(headers,rows);
}


function ledgerImportedStock(matches){
  /* 导入的账面库存按软件格式直接展现：不带实际库存、不带差异，对比在后面标签 */
  const rows=matches.map(p=>{
    /* 这里显示导入的账面量，不读可编辑的实际库存。 */
    return {p,actual:p.expected,retail:p.retail,cost:p.cost,memberPrice:p.memberPrice??null};
  });
  return `  <div class="table-wrap stock-table ledger-table"><table><thead><tr>
    <th>序号</th><th>条码</th><th>款号</th><th>品名</th><th>品类</th><th class="num">账面数量</th><th class="num">零售价</th><th class="num">进货价</th><th>备注</th><th>操作</th>
  </tr></thead><tbody>${rows.map(({p,actual,retail,cost},rowIdx)=>`<tr data-ledger-sku="${p.id}" data-sku="${p.id}" data-category-drag title="拖到上方品类按钮归类">
    <td>${rowIdx+1}</td><td class="barcode-cell"><figure class="table-barcode">${barcodeFigure(p.code)}</figure></td>
    <td class="code">${cellEdit(p.id,'style',safe(p.style||'—'),p.style||'')}</td>
    <td class="product-name-cell" title="${safe(p.name)}">${cellEdit(p.id,'name',safe(p.name),p.name)}</td>
    <td>${cellEdit(p.id,'category',safe(categoryPathText(productCategory(p),p.name)),topCategory(productCategory(p)))}</td>
    <td class="num">${cellEdit(p.id,'expected',actual===null?'—':num(actual),p.expected??'')}</td>
    <td class="num">${cellEdit(p.id,'retail',Store.cash(retail),retail??'')}</td><td class="num">${cellEdit(p.id,'cost',Store.cash(cost),cost??'')}</td>
    <td>${cellEdit(p.id,'note',safe(p.ledgerNote||stock.productNotes?.[p.id]||'—'),p.ledgerNote||stock.productNotes?.[p.id]||'')}</td>
    <td>${btn('改信息','ledger-edit-product',p.id,'quiet small-btn')}</td></tr>`).join('')||
    `<tr><td colspan="10" class="empty">当前筛选下没有商品</td></tr>`}</tbody></table></div>`;
}

function renderLedger(){
  const batches=ledgerBatches();
  const latest=batches[0];
  const editable=ledgerEditable();
  let heading=`<div class="filter-bar ledger-toolbar" id="ledger-title" tabindex="-1"><form id="ledger-search-form" class="page-search" role="search"><input id="ledger-search-text" type="search" aria-label="搜索账面库存" value="${safe(ledgerQuery)}" placeholder="品名、款号或条码"><button type="submit">搜索</button></form>
    <span class="row-stats" id="ledger-row-stats"></span>
    <div class="ledger-permission" role="group" aria-label="账面库存权限"><span>权限</span>
      <button type="button" data-action="ledger-permission" data-id="view" aria-pressed="${!editable}">仅查看</button>
      <button type="button" data-action="ledger-permission" data-id="edit" aria-pressed="${editable}">可更改</button></div></div>`;
  const q=ledgerQuery.toLowerCase();
  const searchMatches=products.filter(p=>[p.name,p.code,p.id,productCategory(p)].some(v=>String(v||'').toLowerCase().includes(q)));
  const tabs=`<div class="ledger-tabs tab-row">
    ${[['stock','账面库存'],['compare','账面库存 / 扫码录入比对'],['detail','明细'],['history','导入记录']].map(([id,label])=>{
      return `<button data-action="ledger-view" data-id="${id}" aria-pressed="${id===ledgerView}">${label}</button>`;
    }).join('')}
    ${ledgerQuery&&ledgerView!=='history'?btn(`搜索 ${ledgerQuery} · 清除`,'ledger-clear','','quiet'):''}</div>
    ${ledgerCategoryButtons(searchMatches,ledgerCat,'ledger-cat')}`;
  const matches=searchMatches.filter(p=>(!ledgerCat||(topCategory(productCategory(p))==='未填品类'?'__none__':topCategory(productCategory(p)))===ledgerCat));
  let body='';
  if(ledgerView==='stock')body=ledgerImportedStock(matches);
  if(ledgerView==='compare')body=ledgerComparison(matches,batches);
  if(ledgerView==='detail'){
    const rows=matches.map(p=>{const f=stock.rounds.at(-1).frozenPrices?.[p.code],retail=f?f.retail:p.retail,cost=f?f.cost:p.cost;const be=Stock.roundExpected(stock,p),a=ledgerRoundActual(p),d=be==null||a==null?null:a-be;return {p,cells:[safe(categoryPathText(productCategory(p),p.name)),num(be),num(a),d==null?"待定":signed(d),Store.cash(retail),Store.cash(p.memberPrice??null),Store.cash(cost),be==null?"—":Store.cash(retail*be)]}});
    body=ledgerTable(['品类','账面数量','实盘','差异','零售价','门店会员价','进货价','零售金额'],rows);
  }
  if(ledgerView==='history'&&ledgerMode==='batches')body=ledgerComparison(products,batches);
  if(ledgerView==='history'&&ledgerMode!=='batches'){
    body=`<ul class="log">${batches.map((batch,i)=>`<li><div><strong>${safe(batchName(batch))}</strong>
      <small class="meta">${Object.keys(batch.values).length} 款</small></div>
      ${i>0&&batch.catalog?'<button data-restore="'+i+'" '+(editable?'':'disabled title="仅查看不能载入，切到可更改"')+'>载入此版本</button>':''}${i<batches.length-1?'<button type="button" data-action="ledger-history" data-id="'+i+'" '+(editable?'':'disabled title="仅查看不能比对，切到可更改"')+'>与上次比对</button>':''}</li>`).join('')}</ul>`;
  }
  let preview='';
  if(ledgerReview){
    const a=ledgerReview.catalog;
    const skipped=(ledgerReview.errors||[]).length;
    const bookQty=a.reduce((n,p)=>n+p.expected,0),bookRetail=a.reduce((n,p)=>n+p.expected*p.retail,0),bookCost=a.reduce((n,p)=>n+p.expected*(p.cost||0),0);
    preview='<section class="ledger-review"><h2>导入预览 · '+safe(ledgerReview.name)+'</h2><p>'+a.length+' 款　账面数量 '+bookQty+' 件　零售金额 '+Store.cash(bookRetail)+'　进货金额 '+Store.cash(bookCost)+'　导入数量记为账面数量，差异页与本轮实盘对比；已有商品实际库存保留，新商品实际库存按导入数。'+(skipped?'异常 '+skipped+' 行跳过，其余照常导入。':'')+'</p>'+
    (skipped?'<details class="import-errors"><summary>异常 '+skipped+' 行，已跳过（点开看明细）</summary>'+ledgerReview.errors.map(e=>'<p>跳过 · '+safe(e)+'</p>').join('')+'</details>':'')+
    '<div class="actions">'+(a.length?'<button type="button" class="primary" data-action="ledger-confirm" '+(editable?'':'disabled title="仅查看不能导入，切到可更改"')+'>'+(skipped?'跳过异常行，确认导入其余':'确认导入')+'</button>':'')+btn('取消','ledger-cancel')+'</div>'+
    '<div class="table-wrap"><table><thead><tr><th>序号</th><th>条码</th><th>款号</th><th>品名</th><th>品类</th><th>账面数量</th><th>零售价</th><th>进货价</th><th>备注</th></tr></thead><tbody>'+a.map((p,i)=>'<tr><td>'+(i+1)+'</td><td><figure class="table-barcode">'+barcodeFigure(p.code)+'</figure></td><td>'+safe(p.style||'—')+'</td><td>'+safe(p.name)+'</td><td>'+safe(categoryPathText(p.category,p.name))+'</td><td>'+p.expected+'</td><td>'+Store.cash(p.retail)+'</td><td>'+Store.cash(p.cost)+'</td><td>'+safe(p.ledgerNote||'—')+'</td></tr>').join('')+'</tbody></table></div></section>';
  }
  heading=heading.replace('<span class="row-stats" id="ledger-row-stats"></span>',ledgerReview?'<span class="row-stats">导入预览中</span>':`<span class="row-stats">共 <b>${matches.length}</b> 款 · 账面 <b>${matches.reduce((n,p)=>n+(p.expected??0),0)}</b> 件 · 实盘 <b>${matches.reduce((n,p)=>n+(ledgerRoundActual(p)??0),0)}</b> 件</span>`);
  $('ledger').innerHTML=heading+
    (ledgerNotice?`<p role="status" class="callout ledger-notice">${safe(ledgerNotice)}</p>`:'')+
    (preview||tabs+body)+moreSettings(`${editable?btn('＋ 自定义品类','ledger-cat-add')+btn('管理品类','ledger-cat-manage'):''}${btn('导出账面库存(8列)','ledger-export-book8')}${btn('原库存记录','ledger-original')}<button id="link-import" class="quiet" ${editable?'':'disabled title="仅查看不能导入，切到可更改"'}>粘贴链接导入</button><button type="button" data-action="ledger-summary" ${editable?'':'disabled title="仅查看不能生成总结，切到可更改"'}>生成总结</button>`);
}

function cancelLedgerAction(){
  if(ledgerReview||ledgerNotice){ledgerReview=null;ledgerNotice='';importSequence++;}
  else if(ledgerQuery)ledgerQuery='';
  else if(ledgerFilter)ledgerFilter='';
  else return false;
  renderLedger();
  return true;
}

function ledgerAction(action,id){
  if(action==='ledger-permission'){
    ledgerPermission=id==='edit'?'edit':'view';try{sessionStorage.setItem('shishu-ledger-permission',ledgerPermission)}catch{}
    if(!ledgerEditable())renamingProduct='';
    renderLedger();
    flash(ledgerEditable()?'已切到可更改：能改信息、增删改品类':'已切到仅查看：比对和明细能看，不能改信息和品类');
    return;
  }
  if(action==='ledger-export-book8'){window.exportBook8?.();return;}
  if(action==='ledger-original'){showLedgerOriginal();return;}
  if(action==='ledger-original-cat'){ledgerOriginalCat=ledgerOriginalCat===id?'':id;showLedgerOriginal();return;}
  if(action==='ledger-cat'){ledgerCat=ledgerCat===id?'':id;renderLedger();return;}
  if(action==='ledger-cat-add'||action==='ledger-cat-manage'){showLedgerCategoryManager();return;}
  if(action==='ledger-cat-add-submit'){addLedgerCategory();return;}
  if(action==='ledger-cat-rename'){renameLedgerCategory(id);return;}
  if(action==='ledger-cat-restore'){restoreDeletedCategory();return;}
  if(action==='ledger-cat-delete'){deleteLedgerCategory(id);return;}
  if(action==='ledger-cat-auto'){autoClassifyAllProducts();return;}
  if(action==='ledger-edit-product'){showLedgerEditProduct(id);return;}
  if(action==='ledger-cancel'){cancelLedgerAction();return;}
  if(action==='ledger-confirm'&&ledgerReview){
    if(!requireLedgerEdit())return;
    const latest={...ledgerReview,time:new Date().toISOString()};
    if(!latest.catalog.length)return;/* 异常行已在预览跳过，其余导入 */
    const next=structuredClone(stock), active=next.rounds?.at(-1);
    const activeScans=active?Object.values(active.scanCounts||{}).reduce((n,v)=>n+(Number(v)||0),0):0;
    if(active&&!active.archived&&(activeScans||(next.scanRows||[]).length||active.end)){
      const msg='重新导入会结束并归档当前第 '+active.id+' 轮，清空本轮 '+activeScans+' 件扫码；人工备注、分类覆盖和未核实挂单会按条码保留。确定继续吗？';
      if(!window.confirm(msg))return;
    }
    Store.restart(next,latest);
    if(!Store.write(next)){location.reload();return}
    location.replace('./#ledger');location.reload();return;
  }
  if(['ledger-summary','ledger-freeze'].includes(action)&&!requireLedgerEdit())return;
  if(reviewAction(action,id))return;
  if(action==='ledger-view'){ledgerView=id;ledgerMode='round';ledgerFilter='';}
  if(action==='ledger-clear')ledgerQuery='';
  if(action==='ledger-mode'){ledgerMode=id;ledgerFilter='';}
  if(action==='ledger-history'){
    if(!requireLedgerEdit())return;
    firstImport=Number(id)+1;secondImport=Number(id);
    ledgerMode='batches';ledgerView='history';ledgerFilter='';ledgerQuery='';
  }
  renderLedger();
}

function setupLedger(){
  refreshArchiveLabel();
  const ledger=$('ledger');
  ledger.addEventListener('dragover',e=>{
    if(!e.dataTransfer.types.includes('Files'))return;
    e.preventDefault();
    ledger.classList.add('receiving');
  });
  ledger.addEventListener('dragleave',e=>{
    if(!ledger.contains(e.relatedTarget))ledger.classList.remove('receiving');
  });
  ledger.addEventListener('drop',e=>{
    e.preventDefault();ledger.classList.remove('receiving');
    if(!requireLedgerEdit())return;
    if(e.dataTransfer.files.length===1)loadLedger(e.dataTransfer.files[0]);
    else flash('一次请放入一个文件',true);
  });
}

async function loadLedger(file){
  if(!file)return;
  if(!requireLedgerEdit())return;
  if(page!=='ledger')show('ledger');
  const request=++importSequence;
  ledgerReview=null;ledgerNotice='正在读取…';
  if(!/\.(xlsx|csv|tsv)$/i.test(file.name)){ledgerNotice='请选择 Excel 工作簿（.xlsx）或文本表格。';renderLedger();return;}
  if(file.size>10_000_000){ledgerNotice='文件超过本地样板的 10 MB 上限。';renderLedger();return;}
  renderLedger();
  try{
    const matrix=await readInventorySheet(file);
    if(request!==importSequence)return;
    const {header,codeCol,qtyCol}=inventoryHeader(matrix);
    ledgerReview=parseImport(matrix,header,codeCol,qtyCol,file.name);
    ledgerNotice='';
  }catch(error){if(request!==importSequence)return;ledgerNotice=error.message;}
  if(page==='ledger')renderLedger();
}

'use strict';

// The counter is the logical unplaced list, never an extra physical shelf.
const moveName = id => id === 'checkout' ? '未放置区域' : name(id);
const moveZone = id => id === 'checkout' ? null : id;
const availableAt = (id, zone) => zone === 'checkout' ? unassigned(stock,id) : count(stock,id,zone);
const areaSelection = new Set();
let movePlan = null;
let moveCamera;
let gesture = null;
let rangeAnchor = '';
let undoRows = [];

function rememberUndo(rows) {
  undoRows = rows;
  save();
}

function undoLast() {
  const undone=[...undoRows];
  if (!Stock.undoEntries(stock,undoRows)) {
    flash('当前没有可撤销的改动');
    return;
  }
  undoRows = [];
  for(const row of undone)stock.scanRows=(stock.scanRows??[]).filter(r=>!(r.logTime===row.time&&r.code===item(row.id)?.code));
  draft=null;missing='';
  save();
  show(page);
  if (detail.open && detailZone) renderDetails();
  if (page==='scan' && scannerOpen) {
    scanNotice=null;
    renderScanner();
    focusScanner();
  }
  flash('已撤销，操作记录已保留');
}

function sourceChoices(id,scope,forced) {
  if(forced) return [forced].filter(z=>availableAt(id,z)>0);
  if(scope==='area')return count(stock,id,detailZone)>0?[detailZone]:[];
  if(stockZone)return count(stock,id,stockZone)>0?[stockZone]:[];
  if(inventoryTab==='pending')return unassigned(stock,id)>0?['checkout']:[];
  const places=locations(stock,item(id)).filter(z=>count(stock,id,z)>0);
  if(inventoryTab!=='assigned'&&unassigned(stock,id)>0)places.push('checkout');
  return places;
}

function validDestination(zoneId) {
  return movePlan && Object.hasOwn(zones,zoneId) &&
    movePlan.items.every(row=>row.choices.some(z=>z!==zoneId));
}

function startMove(ids,scope,forced='',dragging=false) {
  if(!ids.length || movePlan)return false;
  const entries=ids.map(id=>({id,choices:sourceChoices(id,scope,forced)}));
  const invalid=entries.find(row=>!row.choices.length);
  if(invalid){
    flash(`${invalid.id} 没有可移动的已录数量`,true);
    return false;
  }
  movePlan={scope,items:entries,target:''};
  const dialog=$('move-dialog');
  if(!Object.keys(zones).some(validDestination)){
    movePlan=null;
    flash('所选商品没有共同的可用目标，请分批移动',true);
    return false;
  }
  $('move-zones').innerHTML=Object.keys(zones).map(z=>
    `<button class="hotspot" type="button" data-move-target="${z}" ${validDestination(z)?'':'disabled'}>${moveName(z)}</button>`
  ).join('');
  if(!moveCamera){
    moveCamera=createScene($('move-scene'),positions=>{
      for(const el of $('move-zones').children){
        const [x,y]=positions[el.dataset.moveTarget];
        el.style.left=x+'px';
        el.style.top=Math.max(26,y)+'px';
      }
    });
  }
  dialog.showModal();
  showMoveMap(dragging);
  return true;
}

function showMoveMap(dragging=false){
  movePlan.target='';
  const n=movePlan.items.length;
  $('move-map').hidden=false;
  $('move-title').textContent=`移动 ${n} 款商品`;
  $('move-content').innerHTML=dragging?
    '<span>拖到货架后松开，再确认数量</span><span>Esc 取消</span>':
    '<span>选择目标货架，或移回「未放置区域」</span>';
  $('move-ghost').hidden=!dragging;
  $('move-dialog').classList.toggle('dragging-stock',dragging);
  moveCamera.refresh();
  if(!dragging)$('move-zones').querySelector('button:enabled')?.focus({preventScroll:true});
}

function closeMove(){
  if(!movePlan)return;
  movePlan=null;
  $('move-dialog').close();
  $('move-ghost').hidden=true;
}

function updateMovePreview(form){
  let ready=true;
  for(const line of form.querySelectorAll('[data-move-line]')){
    const id=line.dataset.moveLine;
    const source=line.querySelector('select').value;
    const qty=Stock.quantity(line.querySelector('input').value);
    const max=availableAt(id,source);
    let preview='';
    if(!source)preview='请选择来源货位';
    else if(!qty||qty>max)preview=`可移动 1 至 ${max} 件`;
    else if((availableAt(id,movePlan.target)??0)+qty>99999)preview='目标货位数量超出上限';
    const invalid=!!preview;
    if(invalid)ready=false;
    else preview=`原处剩 ${max-qty} 件 · 目标合计 ${(availableAt(id,movePlan.target)??0)+qty} 件`;
    line.querySelector('output').textContent=preview;
    line.querySelector('output').classList.toggle('warn',invalid);
  }
  form.querySelector('[type="submit"]').disabled=!ready;
}

function chooseDestination(target){
  if(!validDestination(target))return;
  movePlan.target=target;
  $('move-dialog').classList.remove('dragging-stock');
  $('move-map').hidden=true;
  $('move-title').textContent=`移至${moveName(target)}`;
  const lines=movePlan.items.map(({id,choices})=>{
    const selected=choices.length===1?choices[0]:'';
    const options=choices.map(z=>`<option value="${z}" ${z===target?'disabled':''}>${moveName(z)} · ${availableAt(id,z)} 件</option>`).join('');
    return `<div class="move-line" data-move-line="${id}">
      <div>${title(item(id))}</div>
      <label>从哪里移出<select required>${selected?'':'<option value="">选择来源货位</option>'}${options}</select></label>
      <label>移动数量<input inputmode="numeric" maxlength="5" required value="${selected?availableAt(id,selected):''}"></label>
      <output aria-live="polite"></output>
    </div>`;
  }).join('');
  $('move-content').innerHTML=`<form id="confirm-move"><div class="move-lines">${lines}</div>
    <div class="dialog-actions"><button type="button" data-move-back>重选目标</button><button type="submit" class="primary">确认移动</button></div>
    </form>`;
  updateMovePreview($('confirm-move'));
  const first=$('confirm-move').querySelector('select');
  if(first.value){
    const qty=$('confirm-move').querySelector('input');
    qty.focus();qty.select();
  }else first.focus();
}

function commitMove(form){
  if(!movePlan?.target)return;
  const moves=[...form.querySelectorAll('[data-move-line]')].map(line=>({
    id:line.dataset.moveLine,
    source:moveZone(line.querySelector('select').value),
    target:moveZone(movePlan.target),
    qty:line.querySelector('input').value
  }));
  const rows=Stock.transferBatch(stock,moves);
  if(!rows){flash('核对来源、目标及数量后再试',true);return;}
  const target=movePlan.target;
  const scope=movePlan.scope;
  rememberUndo(rows);
  closeMove();
  if(scope==='area'){
    areaSelection.clear();
    renderDetails();
    renderFloor();
  }else{
    checkedStock.clear();
    renderInventory();
    focusStockRow(moves[0].id);
  }
  const units=rows.reduce((sum,r)=>sum+r.amount,0);
  flash(`${rows.length} 款共 ${units} 件已移至${moveName(target)}`,false,true);
}

function tableFor(scope){
  return scope==='area'?$('area-grid'):$('stock-grid');
}

function selectionFor(scope){
  return scope==='area'?areaSelection:checkedStock;
}

function refreshSelection(scope,toolbar=true){
  const table=tableFor(scope);
  const selected=selectionFor(scope);
  const checks=[...table.querySelectorAll('[data-pick]')];
  for(const checkbox of checks){
    checkbox.checked=selected.has(checkbox.dataset.pick);
    checkbox.closest('tr').classList.toggle('picked',checkbox.checked);
  }
  const all=table.querySelector('[data-pick-all]');if(!all)return;
  const eligible=scope==='inventory'?inventorySelectableKeys:checks.map(el=>el.dataset.pick);
  all.checked=eligible.length>0&&eligible.every(id=>selected.has(id));
  all.indeterminate=selected.size>0&&!all.checked;
  all.disabled=!eligible.length;
  if(toolbar){
    if(scope==='area')$('area-actions').innerHTML=areaActions();
    else if($('selection-tools'))$('selection-tools').innerHTML=inventoryActionBar();
  }
}

function selectRange(scope,first,last,base=new Set(),remove=false){
  const ids=[...tableFor(scope).querySelectorAll('[data-pick]')].map(el=>el.dataset.pick);
  const end=ids.indexOf(last);
  if(end<0)return;
  const start=ids.includes(first)?ids.indexOf(first):end;
  const selected=selectionFor(scope);
  selected.clear();
  for(const id of base)selected.add(id);
  for(const id of ids.slice(Math.min(start,end),Math.max(start,end)+1)){
    if(remove)selected.delete(id);else selected.add(id);
  }
}

function togglePick(scope,id,e) {
  const selected=selectionFor(scope);
  if(e.shiftKey && rangeAnchor){
    selectRange(scope,rangeAnchor,id,e.ctrlKey||e.metaKey?new Set(selected):new Set());
  }else{
    if(selected.has(id))selected.delete(id);else selected.add(id);
    rangeAnchor=id;
  }
  refreshSelection(scope);
}

function moveUnderPointer(e){
  const under=document.elementFromPoint(e.clientX,e.clientY);
  const direct=under?.closest('[data-move-target]')?.dataset.moveTarget;
  if(direct)return direct;
  if(under!==$('move-scene'))return null;
  const rect=under.getBoundingClientRect();
  return moveCamera.hit(e.clientX-rect.left,e.clientY-rect.top);
}

function trackMove(e){
  const target=moveUnderPointer(e);
  const valid=validDestination(target);
  for(const el of $('move-zones').children){
    el.classList.toggle('drop-ready',valid&&el.dataset.moveTarget===target);
  }
  const ghost=$('move-ghost');
  ghost.textContent=valid?`移至${moveName(target)}`:target?'请选择其他货位':`已选 ${movePlan.items.length} 款`;
  ghost.classList.toggle('invalid',!!target&&!valid);
  const rect=$('move-map').getBoundingClientRect();
  ghost.style.left=Math.max(4,Math.min(rect.width-ghost.offsetWidth-4,e.clientX-rect.left+12))+'px';
  ghost.style.top=Math.max(4,Math.min(rect.height-ghost.offsetHeight-4,e.clientY-rect.top+18))+'px';
}

function trackMarquee(e,g) {
  const area=tableFor(g.scope).parentElement;
  const rect=area.getBoundingClientRect();
  const top=Math.max(0,rect.top);
  const bottom=Math.min(innerHeight,rect.bottom);
  const y=Math.max(top,Math.min(bottom,e.clientY));
  const rows=[...tableFor(g.scope).querySelectorAll('tr[data-sku]')];
  let nearest=rows[0];
  for(const row of rows){
    if(row.getBoundingClientRect().top>y)break;
    nearest=row;
  }
  selectRange(g.scope,g.id,nearest.dataset.sku,g.base,g.remove);
  refreshSelection(g.scope,false);
  const x=Math.max(rect.left,Math.min(rect.right,e.clientX));
  const x0=rect.left+g.startLeft-area.scrollLeft;
  const y0=rect.top+g.startTop-area.scrollTop;
  const fromY=Math.max(top,Math.min(bottom,y0));
  Object.assign(g.box.style,{
    left:Math.min(x0,x)+'px',top:Math.min(fromY,y)+'px',
    width:Math.max(3,Math.abs(x-x0))+'px',height:Math.max(3,Math.abs(y-fromY))+'px'
  });
  g.lastId=nearest.dataset.sku;
  const dy=e.clientY<top+25?-12:e.clientY>bottom-25?12:0;
  cancelAnimationFrame(g.frame);
  if(dy)g.frame=requestAnimationFrame(()=>{
    const before=area.scrollTop;
    area.scrollTop+=dy;
    if(before!==area.scrollTop)trackMarquee(e,g);
  });
}

/* 商品拖拽挪品类：账面/实际库存页拖商品行到上方品类按钮松手归类 */
function categoryDropTarget(e){
  const under=document.elementFromPoint(e.clientX,e.clientY);
  const btn=under?.closest('button[data-action="stock-category-filter"],button[data-action="ledger-cat"]');
  if(!btn||!btn.dataset.id)return null; /* 「全部品类」不是归类目标 */
  return {el:btn,category:btn.dataset.id==='__none__'?'':btn.dataset.id,label:btn.dataset.id==='__none__'?'未填品类':btn.dataset.id};
}
function clearCategoryDropMarks(){
  for(const el of document.querySelectorAll('.category-drop-ready'))el.classList.remove('category-drop-ready');
  document.body.classList.remove('dragging-category');
}
function assignCategoryByDrag(ids,category,label){
  if(page==='ledger'&&!ledgerEditable()){flash('当前是仅查看，切到「可更改」后再拖拽归类。',true);return;}
  if(category&&!stockCategories().includes(category)&&!products.some(p=>productCategory(p)===category)){
    flash('这个品类不存在了，刷新后再拖。',true);return;
  }
  let changed=0;
  for(const id of ids){
    const product=item(id);if(!product)continue;
    const before=productCategory(product)||'';
    if(before===category)continue;
    (stock.productCategories??={})[id]=category;
    product.category=category;
    const cat=stock.catalog?.find(o=>o.id===id);if(cat&&cat!==product)cat.category=category;
    stock.logs.unshift({id,zone:null,mode:'category',from:before||'未填品类',to:label,time:new Date().toISOString()});
    changed++;
  }
  if(!changed){flash(ids.length>1?'选中的商品已经都在「'+label+'」了':'已经在「'+label+'」了，不用挪');return;}
  save();
  if(page==='ledger')renderLedger();else renderInventory();
  flash('已归到「'+label+'」：'+changed+' 款');
}
function trackCategoryDrag(e,g){
  if(e.clientY<72)window.scrollBy(0,-16);else if(e.clientY>innerHeight-40)window.scrollBy(0,16);
  const target=categoryDropTarget(e);
  for(const el of document.querySelectorAll('button[data-action="stock-category-filter"],button[data-action="ledger-cat"]'))
    el.classList.toggle('category-drop-ready',!!target&&el===target.el);
  const ghost=g.ghost;
  ghost.textContent=target?('松手归到「'+target.label+'」'):('拖到上方品类按钮归类 · '+g.ids.length+' 款');
  ghost.classList.toggle('ready',!!target);
  ghost.style.left=Math.max(4,Math.min(innerWidth-ghost.offsetWidth-4,e.clientX+14))+'px';
  ghost.style.top=Math.max(4,Math.min(innerHeight-ghost.offsetHeight-4,e.clientY+18))+'px';
}

function beginGesture(e){
  if(!e.isPrimary||e.button!==0||movePlan||edit)return;
  const row=e.target.closest('tr[data-sku]');
  if(!row||e.target.closest('form, .stock-note-button, input:not([type="checkbox"]), select, textarea'))return;
  const id=row.dataset.sku;
  const scope=row.closest('#area-grid')?'area':'inventory';
  const range=!!e.target.closest('.stock-check')||e.shiftKey;
  const categoryDrag=!range&&row.hasAttribute('data-category-drag')&&(page==='inventory'||page==='ledger');
  if(e.pointerType==='touch' && range)return;
  const selected=selectionFor(scope);
  const area=row.closest('.table-wrap');
  const rect=area.getBoundingClientRect();
  gesture={
    id,scope,mode:range?'range':categoryDrag?'category':'move',startX:e.clientX,startY:e.clientY,
    startLeft:e.clientX-rect.left+area.scrollLeft,startTop:e.clientY-rect.top+area.scrollTop,
    initial:new Set(selected),base:e.ctrlKey||e.metaKey||range?new Set(selected):new Set(),
    remove:selected.has(id),pointer:e.pointerId,active:false
  };
  if(e.pointerType==='touch'&&gesture.mode!=='category'){
    gesture.timer=setTimeout(()=>{
      const g=gesture;
      if(!g)return;
      const ids=selected.has(id)?[...selected]:[id];
      gesture=null;
      suppressRowClick();
      startMove(ids,scope);
    },460);
  }
}

function updateGesture(e){
  const g=gesture;
  if(!g||e.pointerId!==g.pointer)return;
  if(!g.active){
    if(Math.hypot(e.clientX-g.startX,e.clientY-g.startY)<6)return;
    if(e.pointerType==='touch'){clearTimeout(g.timer);gesture=null;return;}
    if(g.mode==='category'){
      if(page==='ledger'&&!ledgerEditable()){
        gesture=null;suppressRowClick();
        flash('当前是仅查看，切到「可更改」后再拖拽归类。',true);return;
      }
      g.ids=(page==='inventory'&&g.initial.has(g.id))?[...g.initial]:[g.id];
      g.ghost=document.createElement('div');
      g.ghost.className='category-drag-ghost';
      document.body.appendChild(g.ghost);
      document.body.classList.add('dragging-category');
      for(const el of document.querySelectorAll('button[data-action="stock-category-filter"],button[data-action="ledger-cat"]'))
        if(el.dataset.id)el.classList.add('category-drop-zone');
    }else if(g.mode==='move'){
      const ids=g.initial.has(g.id)?[...g.initial]:[g.id];
      if(!startMove(ids,g.scope,'',true)){gesture=null;suppressRowClick();return;}
    }else{
      g.box=document.createElement('div');
      g.box.className='selection-rect';
      (g.scope==='area'?detail:document.body).appendChild(g.box);
    }
    g.active=true;
    g.capture=g.mode==='move'?$('move-dialog'):g.mode==='category'?document.body:tableFor(g.scope);
    try{g.capture.setPointerCapture(e.pointerId);}catch(_){}
  }
  e.preventDefault();
  if(g.mode==='category')trackCategoryDrag(e,g);
  else if(g.mode==='move')trackMove(e);
  else trackMarquee(e,g);
}

let ignoreClick=false;
function suppressRowClick(){
  ignoreClick=true;
  setTimeout(()=>{ignoreClick=false;},450);
}

function endGesture(e,cancel=false){
  const g=gesture;
  if(!g||(e?.pointerId!==undefined&&g.pointer!==e.pointerId))return;
  gesture=null;
  clearTimeout(g.timer);
  if(!g.active)return;
  cancelAnimationFrame(g.frame);
  if(g.capture?.hasPointerCapture?.(g.pointer))g.capture.releasePointerCapture(g.pointer);
  suppressRowClick();
  if(g.mode==='category'){
    const target=cancel||!e?null:categoryDropTarget(e);
    g.ghost?.remove();
    clearCategoryDropMarks();
    for(const el of document.querySelectorAll('.category-drop-zone'))el.classList.remove('category-drop-zone');
    if(target)assignCategoryByDrag(g.ids,target.category,target.label);
    return;
  }
  if(g.mode==='range'){
    g.box.remove();
    if(cancel){
      const selection=selectionFor(g.scope);
      selection.clear();
      for(const id of g.initial)selection.add(id);
    }else rangeAnchor=g.id;
    refreshSelection(g.scope);
    return;
  }
  const target=cancel?null:moveUnderPointer(e);
  if(validDestination(target))chooseDestination(target);
  else closeMove();
}

function setupTransfers(){
  const dialog=$('move-dialog');
  dialog.addEventListener('click',e=>{
    const destination=e.target.closest('[data-move-target]')?.dataset.moveTarget;
    if(destination)chooseDestination(destination);
    else if(e.target.closest('[data-move-cancel]')||e.target===dialog)closeMove();
    else if(e.target.closest('[data-move-back]'))showMoveMap();
  });
  dialog.addEventListener('input',e=>{
    if(!e.target.closest('#confirm-move'))return;
    if(e.target.tagName==='SELECT'){
      const line=e.target.closest('[data-move-line]');
      const qty=line.querySelector('input');
      qty.value=availableAt(line.dataset.moveLine,e.target.value)??'';
      qty.focus();qty.select();
    }
    updateMovePreview($('confirm-move'));
  });
  $('move-scene').addEventListener('click',e=>chooseDestination(moveUnderPointer(e)));
  dialog.addEventListener('submit',e=>{e.preventDefault();commitMove(e.target);});
  dialog.addEventListener('cancel',e=>{
    e.preventDefault();
    if(gesture)endGesture(null,true);else closeMove();
  });
  document.addEventListener('pointerdown',e=>{ignoreClick=false;beginGesture(e);},true);
  document.addEventListener('pointermove',updateGesture,true);
  document.addEventListener('pointerup',e=>endGesture(e),true);
  document.addEventListener('pointercancel',e=>endGesture(e,true),true);
  window.addEventListener('blur',()=>endGesture(null,true));
  document.addEventListener('click',e=>{
    if(ignoreClick && e.detail>0){
      ignoreClick=false;
      e.preventDefault();e.stopImmediatePropagation();
      return;
    }
    const table=e.target.closest('#stock-grid,#area-grid');
    if(!table)return;
    const scope=table.id==='area-grid'?'area':'inventory';
    if(e.target.matches('[data-pick-all]')){
      const selected=selectionFor(scope);
      selected.clear();
      if(e.target.checked){
        const ids=scope==='inventory'?inventorySelectableKeys:[...table.querySelectorAll('[data-pick]')].map(checkbox=>checkbox.dataset.pick);
        for(const id of ids)selected.add(id);
      }
      rangeAnchor='';
      refreshSelection(scope);
    }else{
      const row=e.target.closest('tr[data-sku]');
      if(!row||e.target.closest('form,.stock-note-button'))return;
      if(e.target.closest('.stock-check')||e.ctrlKey||e.metaKey||e.shiftKey){
        togglePick(scope,row.dataset.sku,e);
        e.stopPropagation();
      }
    }
  },true);
}

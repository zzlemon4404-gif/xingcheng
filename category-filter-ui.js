/* Shared Excel-style category chooser. It changes only the renderer's view filter. */
(() => {
  'use strict';
  let active = null;
  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  };
  function choose(anchor, tree, current, apply) {
    active?.close();
    const categories = (tree || []).filter(x => x.categoryId && x.name);
    const roots = categories.filter(x => !x.parentId);
    const children = id => categories.filter(x => x.parentId === id);
    const picked = new Set(current.filter(id => categories.some(x => x.categoryId === id)));
    const expanded = new Set();
    const panel = el('section','category-header-popover');
    panel.setAttribute('role','dialog');
    panel.setAttribute('aria-label','品类筛选');
    const title=el('strong','category-popup-title','品类筛选');
    const search=el('input','category-popup-search');
    search.type='search'; search.placeholder='搜索一级或二级品类'; search.setAttribute('aria-label','搜索品类');
    const list=el('div','category-popup-list');
    const footer=el('div','category-popup-footer');
    const clear=el('button','category-popup-clear','清除筛选');
    const cancel=el('button','', '取消');
    const confirm=el('button','category-popup-confirm','确定');
    [clear,cancel,confirm].forEach(b=>b.type='button');
    footer.append(clear,cancel,confirm); panel.append(title,search,list,footer); document.body.append(panel);
    const controller=new AbortController();
    const signal=controller.signal;
    function close() { controller.abort(); panel.remove(); anchor.setAttribute('aria-expanded','false'); if(active?.anchor===anchor) active=null; }
    active={anchor,close}; anchor.setAttribute('aria-expanded','true');
    function position(){
      if(!anchor.isConnected){close();return;}
      const box=anchor.getBoundingClientRect();
      panel.style.left=Math.max(8,Math.min(box.right-panel.offsetWidth,innerWidth-panel.offsetWidth-8))+'px';
      panel.style.top=Math.max(8,Math.min(box.bottom+5,innerHeight-panel.offsetHeight-8))+'px';
    }
    function row(label,id,depth,checked,mixed,onChange){
      const line=el('label','category-option'+(depth?' category-child':''));
      const box=el('input'); box.type='checkbox'; box.checked=checked; box.indeterminate=mixed;
      box.dataset.categoryChoice=id; box.addEventListener('change',()=>{onChange(box.checked);draw();});
      line.append(box,el('span','',label)); return line;
    }
    function draw(){
      const q=search.value.trim().toLocaleLowerCase();
      list.replaceChildren(row('全部（不限品类）','',0,picked.size===0,false,()=>picked.clear()));
      for(const root of roots){
        const kids=children(root.categoryId);
        const rootMatches=String(root.name).toLocaleLowerCase().includes(q);
        const visible=kids.filter(k=>!q||rootMatches||String(k.name).toLocaleLowerCase().includes(q));
        if(q&&!rootMatches&&!visible.length)continue;
        const all=picked.has(root.categoryId);
        const partial=kids.some(k=>picked.has(k.categoryId));
        const group=el('div','category-option-group');
        const rootLine=el('div','category-root-line');
        const isOpen=Boolean(q)||expanded.has(root.categoryId);
        const arrow=el('button','category-tree-toggle',kids.length?(isOpen?'▾':'▸'):'');
        arrow.type='button'; arrow.setAttribute('aria-label',(isOpen?'收起':'展开')+root.name);
        arrow.setAttribute('aria-expanded',String(isOpen)); arrow.disabled=!kids.length||Boolean(q);
        const toggleRoot=()=>{if(!kids.length||q)return;if(isOpen)expanded.delete(root.categoryId);else expanded.add(root.categoryId);draw();};
        arrow.addEventListener('click',toggleRoot);
        rootLine.append(arrow);
        const rootLabel=row(root.name,root.categoryId,0,all,!all&&partial,on=>{
          kids.forEach(k=>picked.delete(k.categoryId));
          if(on)picked.add(root.categoryId);else picked.delete(root.categoryId);
        });
        if(kids.length){
          const name=rootLabel.querySelector('span');
          name.classList.add('category-root-name');
          name.setAttribute('role','button');name.setAttribute('tabindex','0');name.setAttribute('aria-expanded',String(isOpen));
          rootLabel.addEventListener('click',event=>{
            if(event.target.closest('input[type=checkbox]'))return;
            event.preventDefault();toggleRoot();
          });
          name.addEventListener('keydown',event=>{
            if(event.key==='Enter'||event.key===' '){event.preventDefault();event.stopPropagation();toggleRoot();}
          });
        }
        rootLine.append(rootLabel);
        group.append(rootLine);
        const nested=el('div','category-tree-children');
        nested.hidden=!isOpen;
        for(const kid of visible)nested.append(row(kid.name,kid.categoryId,1,all||picked.has(kid.categoryId),false,on=>{
          if(picked.has(root.categoryId)){picked.delete(root.categoryId);kids.forEach(k=>picked.add(k.categoryId));}
          if(on)picked.add(kid.categoryId);else picked.delete(kid.categoryId);
        }));
        group.append(nested);list.append(group);
      }
      position();
    }
    // Keep keyboard and click events in this popup from triggering scanner focus rules.
    panel.addEventListener('click',e=>e.stopPropagation());
    panel.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();close();anchor.focus();}e.stopPropagation();});
    search.addEventListener('input',draw);
    clear.addEventListener('click',()=>{picked.clear();draw();});
    cancel.addEventListener('click',close);
    confirm.addEventListener('click',()=>{const values=[...picked];close();apply(values);});
    document.addEventListener('pointerdown',e=>{if(!panel.contains(e.target)&&!anchor.contains(e.target))close();},{signal,capture:true});
    window.addEventListener('resize',position,{signal});
    window.addEventListener('scroll',e=>{if(!panel.contains(e.target))position();},{signal,capture:true});
    draw(); search.focus();
  }
  function mount(table, tree, selected, apply, topBar){
    if(active&&!active.anchor.isConnected)active.close();
    const head=Array.from(table?.tHead?.rows[0]?.cells||[]).find(h=>h.textContent.trim()==='品类');
    if(!head)return;
    if(!topBar||topBar.querySelector('.category-header-filter'))return;
    const button=el('button','category-header-filter'+(selected.length?' is-active':''));
    button.type='button'; button.title='品类筛选（可多选）'; button.setAttribute('aria-label','打开品类筛选');
    button.setAttribute('aria-expanded','false');
    const icon=el('span','category-funnel-icon'); icon.setAttribute('aria-hidden','true'); button.append(icon);
    button.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();if(active?.anchor===button)active.close();else choose(button,tree,selected,apply);});
    const label=topBar.querySelector('.cat-label'); (label||topBar).append(button);
    if(selected.length>1&&topBar){
      for(const btn of topBar.querySelectorAll('button[data-id],button[data-l1]')){
        const id=btn.dataset.id??btn.dataset.l1;
        const isActive=selected.includes(id)||selected.some(key=>tree.find(x=>x.categoryId===key)?.parentId===id);
        if(btn.hasAttribute('aria-pressed'))btn.setAttribute('aria-pressed',String(isActive));
        btn.classList.toggle('active',isActive);
      }
      const info=el('span','category-multi-info','多选 '+selected.length+' 类');
      topBar.append(info);
    }
  }
  window.ShishuCategoryFilter={mount};
})();

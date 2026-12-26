'use strict';
(() => {
 const $=id=>document.getElementById(id), node=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n;};
 let token=location.hash.slice(1)||sessionStorage.getItem('shishu-mobile')||'';
 if(token){sessionStorage.setItem('shishu-mobile',token);history.replaceState(null,'',location.pathname);}
 let snapshot=null, signal=false, editing=null, deleting=null, count=100, stopped=false, highlighted=new Set(), highlightTimer;
 function savedFeedback(text,ids=[]){
   const status=$('saved-feedback');status.hidden=false;status.textContent='✓ '+text;
   highlighted=new Set(ids);clearTimeout(highlightTimer);
   render();highlightTimer=setTimeout(()=>{highlighted.clear();document.querySelectorAll('.fresh-scan').forEach(el=>el.classList.remove('fresh-scan'));},2500);
   try{navigator.vibrate?.(70);}catch{}
 }
 function acceptSnapshot(data){
   const previous=snapshot;
   snapshot=data;
   if(previous?.round?.id && previous.round.id===data.round?.id){
     const maxSeq=previous.rows.reduce((max,row)=>Math.max(max,row.seq||0),0);
     const fresh=data.rows.filter(row=>row.seq>maxSeq&&row.status!=='已删除'&&row.source!=='manual-count');
     if(fresh.length){
       const newest=fresh.reduce((a,b)=>a.seq>b.seq?a:b);
       const title=newest.name||newest.barcode;
       savedFeedback(fresh.length===1?'扫码成功 · '+title+' × '+newest.quantity:'已同步 '+fresh.length+' 笔扫码 · 最近 '+title+' × '+newest.quantity,fresh.map(row=>row.id));
       return;
     }
   }
   render();
 }
 function connection(text,on){$('connection').textContent=text;$('connection').className=on?'connected':'error';}
 async function call(url,options={}){
   const res=await fetch(url,{...options,cache:'no-store',headers:{Authorization:'Bearer '+token,...options.headers}});
   if(res.status===204)return null;
   let data;try{data=await res.json()}catch{throw new Error('电脑响应异常');}
   if(!res.ok){const error=new Error(data.error||'操作未完成');error.status=res.status;throw error;}
   return data;
 }
 function metric(label,value){const d=node('div');d.append(node('small','',label),node('strong','',String(value??'—')));return d;}
 function timeText(value){
   if(!value)return '—';const date=new Date(value);if(!Number.isFinite(date.getTime()))return String(value);
   return date.toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false});
 }
 function money(value){return value==null?'—':'¥'+(value/100).toFixed(2);}
 function openDetail(row){
   $('detail-title').textContent=row.name||row.barcode;
   const fields=[['序号','#'+row.seq],['扫码时间',timeText(row.time)],['条码',row.barcode],['款号',row.sku],
     ['品类',row.category],['零售价',money(row.retailPriceCents)],['进货价',money(row.costPriceCents)],
     ['账面',row.book],['本次',row.quantity],['同码累计',row.cumulative],['当前差异',row.difference],['状态',row.status],['备注',row.note]];
   const content=$('detail-content');content.replaceChildren();
   for(const [label,value] of fields){const el=node('div','detail-field');el.append(node('small','',label),node('strong','',String(value??'—')||'—'));content.append(el);}
   $('detail-dialog').showModal();
 }
 function openDelete(row){
   if(!row.editable||!snapshot?.round)return;
   deleting={id:row.id,roundId:snapshot.round.id,revision:snapshot.revision};
   $('delete-description').textContent='确认删除第 '+row.seq+' 笔「'+(row.name||row.barcode)+'」× '+row.quantity+' 件？只删除本次流水，可在电脑端恢复。';
   $('delete-feedback').textContent='';$('confirm-delete').disabled=false;$('delete-dialog').showModal();
 }
 function newRequestId(){return Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('');}
 function openEdit(row){
   if(!row.editable||!snapshot?.round)return;
   editing={id:row.id,roundId:snapshot.round.id,revision:snapshot.revision};
   $('edit-name').textContent=row.name || row.barcode;$('edit-current').textContent='当前 '+row.quantity+' 件';
   $('quantity').value=row.quantity;$('feedback').textContent='';$('save').disabled=false;$('editor').showModal();$('quantity').focus();$('quantity').select();
 }
 function render(){
   if(!snapshot)return;
   const {round,summary,rows}=snapshot;
   $('round').textContent=round?(round.name+' · '+({open:'扫码中',paused:'已扫完',completed:'已结束'}[round.state]||round.state)):'当前没有活动盘点';
   $('summary').replaceChildren(node('span','','已扫 '+summary.scannedSkus+'/'+summary.ledgerSkus+' 款'),node('span','','实盘 '+summary.physicalUnits+' 件'),node('span','','扫码 '+summary.scanCount+' 次'));
   const q=$('search').value.trim().toLowerCase();
   const filtered=rows.filter(r=>!q||[r.name,r.sku,r.barcode,r.category].some(v=>String(v||'').toLowerCase().includes(q)));
   $('rows').replaceChildren();$('empty').hidden=filtered.length>0;$('empty').textContent='没有符合条件的扫码记录';
   for(const row of filtered.slice(0,count)){
     const article=node('article',highlighted.has(row.id)?'fresh-scan':'');article.dataset.entryId=row.id;
     const top=node('div','rowhead');top.append(node('small','','#'+row.seq),node('span','name',row.name||'未命名商品'));
     if(row.status){const badge=node('span','badge',row.status);badge.dataset.status=row.status;top.append(badge);}
     const sub=node('small','sub',[row.barcode,row.sku,row.category].filter(Boolean).join(' · '));
     const counts=node('div','counts');
     const qty=node('button','qty',String(row.quantity));qty.disabled=!row.editable;qty.dataset.editQuantity=row.id;qty.setAttribute('aria-label','修改本次数量');qty.addEventListener('click',()=>openEdit(row));
     const qtyWrap=node('div');qtyWrap.append(node('small','','本次（可改）'),qty);
     counts.append(metric('账面',row.book),qtyWrap,metric('同码累计',row.cumulative),metric('当前差异',row.difference));
     const foot=node('div','rowfoot'), actionGroup=node('div','rowactions');
     const details=node('button','detail-action','详情');details.addEventListener('click',()=>openDetail(row));
     const del=node('button','delete-action','删除');del.disabled=!row.editable;del.addEventListener('click',()=>openDelete(row));
     actionGroup.append(details,del);foot.append(node('small','rowtime',timeText(row.time)),actionGroup);
     article.append(top,sub,counts,foot);$('rows').append(article);
   }
   $('more').hidden=filtered.length<=count;
 }
 async function refresh(force=false){
   if(signal||stopped||!token)return;
   signal=true;
   try{
     const suffix=!force&&snapshot?'?since='+snapshot.revision:'';
     const data=await call('/api/state'+suffix);
     if(data)acceptSnapshot(data);
     connection('已连接 · 实时同步',true);
   }catch(e){
     connection(e.status===401?'配对已失效':'连接中断，正在重试',false);
     if(e.status===401){stopped=true;token='';sessionStorage.removeItem('shishu-mobile');$('empty').hidden=false;$('empty').textContent=e.message;$('rows').replaceChildren();}
   }finally{signal=false;}
 }
 $('search').addEventListener('input',()=>{count=100;render();});
 $('more').addEventListener('click',()=>{count+=100;render();});
 $('cancel').addEventListener('click',()=>{$('editor').close();editing=null;});
 $('editor').addEventListener('close',()=>editing=null);
 $('detail-close').addEventListener('click',()=>$('detail-dialog').close());
 $('delete-cancel').addEventListener('click',()=>$('delete-dialog').close());
 $('delete-dialog').addEventListener('close',()=>deleting=null);
 $('confirm-delete').addEventListener('click',async()=>{
   if(!deleting)return;const entry=deleting;$('confirm-delete').disabled=true;
   try{
     await call('/api/delete',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({entryId:entry.id,roundId:entry.roundId,revision:entry.revision,confirmed:true,requestId:newRequestId()})});
     $('delete-dialog').close();savedFeedback('该笔扫码已删除');await refresh(true);
   }catch(e){$('delete-feedback').textContent=e.message+'；关闭后重新确认。';await refresh(true);}
 });
 $('save').addEventListener('click',async()=>{
   const quantity=Number($('quantity').value);
   if(!editing||!Number.isSafeInteger(quantity)||quantity<1||quantity>99999){$('feedback').textContent='请输入1～99999的整数';return;}
   $('save').disabled=true;
   const requestId=Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('');
   const edit=editing;
   try{
     await call('/api/quantity',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({entryId:edit.id,roundId:edit.roundId,revision:edit.revision,quantity,requestId})});
     $('editor').close();savedFeedback('数量已保存 · '+quantity+' 件',[edit.id]);await refresh(true);
   }catch(e){
     $('feedback').textContent=e.message;await refresh(true);
     const latest=snapshot?.rows.find(r=>r.id===edit.id);
     if(latest?.editable&&snapshot?.round?.id===edit.roundId&&editing){editing.revision=snapshot.revision;$('edit-current').textContent='最新数量 '+latest.quantity+' 件，请核对后再次保存。';}
     else{$('save').disabled=true;return;}
   }finally{if(editing)$('save').disabled=false;}
 });
 if(!token){connection('尚未配对',false);$('empty').textContent='请从电脑扫码页开启手机同步并打开配对链接。';}
 else {void refresh(true);setInterval(()=>void refresh(),1000);}
})();

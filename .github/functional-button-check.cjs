'use strict';
// Synthetic JD workbook only. Exercise the actual default Electron UI, using an isolated temporary SQLite profile.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { _electron: electron } = require('playwright');
const root = path.resolve(__dirname,'../..');
const out = path.resolve(process.env.FORMAT_EVIDENCE || 'format-evidence');
fs.mkdirSync(out,{recursive:true});
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'shishu-ui-format-'));
const evidence={steps:[],screenshots:{},errors:[],measurements:{},buttons:{},checks:[]};
const report=(name,result)=>{evidence.steps.push({name,result});console.log(name,JSON.stringify(result));};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function checkButton(name, fn){try{const result=await fn(); evidence.checks.push({name,status:'pass',result:result??true});console.log('BUTTON_PASS',name,JSON.stringify(result??true));}catch(e){evidence.checks.push({name,status:'fail',error:String(e.message)});console.log('BUTTON_FAIL',name,String(e.message));}}
async function buttons(id){evidence.buttons[id]=await page.evaluate(id=>{const d=id==='reconciliation'?document.querySelector('#reconcile-frame')?.contentDocument:document;const root=id==='reconciliation'?d?.querySelector('#desktop'):d?.querySelector('#'+id);if(!root)return [];return [...root.querySelectorAll('button,input[type="file"],summary')].filter(e=>{let r=e.getBoundingClientRect();return r.width>0&&r.height>0}).map(e=>({text:(e.innerText||e.getAttribute('aria-label')||e.getAttribute('title')||e.id||e.type||'').trim().slice(0,100),action:e.dataset.action||e.dataset.act||e.id||e.type,disabled:!!e.disabled}));},id);}
let app,page,failed=false;
async function model(view){const r=await page.evaluate(v=>window.shishu.readModel({view:v}),view);assert.equal(r.ok,true,JSON.stringify(r.error));return r.data;}
async function waitModel(view,pred,label){let latest;for(let n=0;n<65;n++){latest=await model(view);if(pred(latest))return latest;await sleep(180);}throw Error('超时：'+label+'；最后状态='+JSON.stringify({round:latest?.round?.state,summary:latest?.summary,feedback:await page.locator('#feedback').textContent().catch(()=>null)}));}
const navIds={floor:'01',inventory:'02',scan:'03',ledger:'04',reconciliation:'05',records:'06'};
async function nav(id){await page.locator('header.bar nav.nav button[data-action="'+id+'"]').click();await page.locator('#'+id).waitFor({state:'visible'});if(id==='reconciliation') await page.frameLocator('#reconcile-frame').locator('#head th').first().waitFor({state:'visible',timeout:15000});await sleep(450);}
async function shot(id){
 const file=navIds[id]+'-'+id+'.png';
 await page.screenshot({path:path.join(out,file),animations:'disabled'});
 evidence.screenshots[id]=file;
 const metrics=await page.evaluate(id=>{
  const doc=id==='reconciliation'?document.querySelector('#reconcile-frame')?.contentDocument:document;
  const root= id==='reconciliation'?doc?.querySelector('#desktop'):doc?.querySelector('#'+id);
  if(!root)return {};
  const visible=e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0;};
  const st=e=>{if(!e)return null;const cs=doc.defaultView.getComputedStyle(e),r=e.getBoundingClientRect();return {w:Math.round(r.width),h:Math.round(r.height),font:cs.fontSize,color:cs.color,background:cs.backgroundColor,padding:cs.padding,nowrap:cs.whiteSpace};};
  const table=[...root.querySelectorAll('table')].find(visible);
  const barcode=[...root.querySelectorAll('.table-barcode svg')].find(visible);
  return {tableHeader:st(table?.querySelector('th')),firstCell:st(table?.querySelector('tbody td')),barcode:st(barcode),barcodeColumn:st(barcode?.closest('td')),barcodeNumber:st(barcode?.closest('figure')?.querySelector('.barcode-num')),search:st([...root.querySelectorAll('.page-search input')].find(visible)),passwordInputs:[...root.querySelectorAll('input[type=password]')].filter(visible).length,title:doc.title};
 },id);
 evidence.measurements[id]=metrics;
}
(async()=>{
 try{
  const f=path.join(dir,'synthetic-jd.xlsx');
  const wb=new ExcelJS.Workbook(),ws=wb.addWorksheet('京东账面');
  ws.addRow(['条码/简码','商品名称','库存','门店零售价(元)','平均进货价','货号','商品类型','店内末级品类']);
  ws.addRows([
   ['6901234567890','测试羽毛球拍甲',10,100,60,'DEMO-A','标品','雷霆AXFORCE'],
   ['6901234567891','测试羽毛球拍乙',5,200,120,'DEMO-B','标品','战戟HALBERTEC'],
   ['6901234567892','测试运动上衣丙',2,80,40,'DEMO-C','标品','男装']]);
  await wb.xlsx.writeFile(f);
  const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
  app=await electron.launch({args:[root,'--user-data-dir='+dir],cwd:root,env,timeout:30000});
  page=await app.firstWindow();page.setDefaultTimeout(18000);await page.setViewportSize({width:1440,height:900});
  page.on('pageerror',e=>evidence.errors.push('pageerror: '+e.message));
  page.on('console',m=>{if(m.type()==='error'&&!/favicon\.ico/.test(m.text()))evidence.errors.push('console: '+m.text());});
  page.on('dialog',d=>{evidence.steps.push({name:'confirmation dialog',result:d.message()});void d.accept();});
  await page.waitForFunction(()=>document.readyState==='complete'&&!!window.shishu?.readModel);
  await nav('floor');await buttons('floor');await shot('floor');
  await checkButton('01 镜头放大/缩小及回全景', async()=>{const output=page.locator('#view-angle');const before=await output.textContent();await page.locator('#floor [data-action=zoom-in]').click();await sleep(150);const zoomed=await output.textContent();assert.notEqual(zoomed,before);await page.locator('#floor [data-action=zoom-out]').click();await sleep(150);return {before,zoomed,after:await output.textContent()};});
  await checkButton('01 货架定位及返回', async()=>{const zone=page.locator('#map button[data-action=zone]:visible').first();await zone.click();assert.equal(await zone.getAttribute('aria-pressed'),'true');await page.locator('#reset-camera').click();return '定位选中后回全景';});
  await nav('ledger');await page.locator('#ledger-file').setInputFiles(f);
  await page.locator('[data-action="commit-ledger"]').waitFor({state:'visible'});
  await page.locator('[data-action="commit-ledger"]').click();
  const imported=await waitModel('ledger',m=>m.round?.state==='open'&&m.products.length===3,'JD workbook import');
  report('04 导入', {rows:imported.products.length,roundState:imported.round.state,book:imported.products.map(p=>({sku:p.skuCode,qty:p.bookQtyMilli}))});
  await nav('ledger');
  const originalCats=Object.fromEntries(imported.products.map(p=>[p.productId,p.categoryId]));
  await page.locator('#ledger .cat-plus[data-level=l1]').click();
  await page.locator('#cat-add-form input[name=name]').fill('测试羽毛球拍');
  await page.locator('#cat-add-form button[type=submit]').click();
  const manual=await waitModel('ledger',m=>m.categoryTree.some(c=>c.name==='测试羽毛球拍'&&c.sourceName==='manual'),'自定义分类');
  const mc=manual.categoryTree.find(c=>c.name==='测试羽毛球拍');
  assert.deepEqual(Object.fromEntries(manual.products.map(p=>[p.productId,p.categoryId])),originalCats,'新增显示分类不得移动商品');
  await page.locator('#ledger [data-action=ledger-cat][data-id="'+mc.categoryId+'"]').click();
  assert.equal(await page.locator('#ledger tr[data-ledger-product]').count(),2,'自定义分类显示匹配两款');
  await page.locator('#ledger [data-action=cat-quick-delete][data-id="'+mc.categoryId+'"]').click();
  await waitModel('ledger',m=>!m.categoryTree.some(c=>c.categoryId===mc.categoryId),'删除自定义视图');
  await page.locator('#ledger [data-action=ledger-cat][data-level=l1][data-id=""]').click();
  report('分类视图', {matched:2,originalCategoryUnchanged:true,deleted:true});
  await buttons('ledger');await shot('ledger');
  await checkButton('04 搜索、清除与视图切换',async()=>{
    await page.locator('#ledger-search-text').fill('DEMO-A');
    await page.locator('#ledger-search-form button[type=submit]').click();
    await page.waitForFunction(()=>document.querySelectorAll('#ledger tr[data-ledger-product]').length===1);
    await page.locator('[data-action=ledger-clear]').click();
    await page.waitForFunction(()=>document.querySelectorAll('#ledger tr[data-ledger-product]').length===3);
    for(const id of ['compare','imports','book']){const b=page.locator('#ledger [data-action=ledger-view][data-id="'+id+'"]');await b.click();assert.equal(await b.getAttribute('aria-pressed'),'true');}
    return '搜索命中1款，清除恢复3款；比对、导入记录和账面可切换';
  });
  await nav('scan');
  const scan=async(code,qty,expected)=>{
    await page.locator('#barcode').fill(code);await page.locator('#scan-quantity').fill(String(qty));
    await page.locator('#scan-form button[type=submit]').click();
    await waitModel('scan', m=>(m.scanFlow||[]).filter(e=>!e.deletedAt&&e.barcodeRaw===code).reduce((n,e)=>n+Number(e.quantity||0),0)===expected,'扫码 '+code);
  };
  await scan('6901234567890',8,8);await scan('6901234567891',5,5);await scan('6901234567892',2,2);
  await buttons('scan');await shot('scan');report('03 数量输入', {A:8,B:5,C:2});
  await checkButton('03 删除/恢复流水与有效数量',async()=>{
    const before=await model('scan'), entry=before.scanFlow.find(e=>e.barcodeRaw==='6901234567890');
    const row=page.locator('tr[data-scan-entry="'+entry.entryId+'"]');
    await row.locator('[data-action=scan-delete]').click();
    await waitModel('scan',m=>m.scanFlow.some(e=>e.entryId===entry.entryId&&e.deletedAt),'删除流水');
    await row.locator('[data-action=scan-restore]').click();
    await waitModel('scan',m=>m.scanFlow.some(e=>e.entryId===entry.entryId&&!e.deletedAt),'恢复流水');
    const reread=await model('reconcile');assert.equal(reread.products.find(p=>p.skuCode==='DEMO-A').physicalQtyUnits,8);
    return '删除保留痕迹、恢复后A实盘仍为8';
  });
  await checkButton('03 搜索、清除与详情',async()=>{
    await page.locator('#scan-search-text').fill('DEMO-A');await page.locator('#scan-search-form button[type=submit]').click();
    await page.waitForFunction(()=>document.querySelectorAll('#scanner tr[data-scan-entry]').length===1);
    await page.locator('#scanner [data-action=scan-clear]').click();
    await page.waitForFunction(()=>document.querySelectorAll('#scanner tr[data-scan-entry]').length===3);
    const detail=page.locator('#scanner [data-action=scan-product-detail]').first();await detail.click();
    await page.locator('#ledger-edit-dialog[open]').waitFor({timeout:12000});
    await page.locator('#ledger-edit-dialog [data-action=ledger-dialog-close]').first().click();await nav('scan');
    return '详情进入商品编辑，取消后返回扫码';
  });
  await checkButton('03 挂单新增、取消、数量不变',async()=>{
    await page.locator('#scanner [data-action=holds]').click();
    const form=page.locator('#hold-create');await form.waitFor({state:'visible'});
    await form.locator('[name=product]').fill('6901234567890');
    await form.locator('[name=amount]').fill('1');
    await form.getByRole('button',{name:'保存挂单'}).click();
    const cancel=page.locator('#detail [data-action=hold-cancel]').first();await cancel.waitFor({state:'visible'});await cancel.click();
    await sleep(250);await page.locator('#detail [data-action=close-detail]').click();
    assert.equal((await model('reconcile')).products.find(p=>p.skuCode==='DEMO-A').physicalQtyUnits,8);
    return '挂单取消后实盘保持8';
  });
  await checkButton('03 已扫商品挂单确认成交：账面与有效实盘各扣1',async()=>{
    await page.locator('#scanner [data-action=holds]').click();
    const form=page.locator('#hold-create');await form.locator('[name=product]').fill('6901234567891');await form.locator('[name=amount]').fill('1');await form.getByRole('button',{name:'保存挂单'}).click();
    await page.locator('#detail [data-action=hold-confirm-sale]:enabled').first().click();
    const next=await waitModel('reconcile',m=>m.products.some(p=>p.skuCode==='DEMO-B'&&p.bookQtyMilli===4000&&p.physicalQtyUnits===4),'挂单成交扣减B');
    await page.locator('#detail [data-action=close-detail]').click();
    return {book:next.products.find(p=>p.skuCode==='DEMO-B').bookQtyMilli,physical:next.products.find(p=>p.skuCode==='DEMO-B').physicalQtyUnits};
  });
  // Ensure no modal from a failed operator step blocks the next independent check.
  if(await page.locator('#detail[open]').count())await page.locator('#detail [data-action=close-detail]').click();
  await nav('reconciliation');
  let frame=page.frameLocator('#reconcile-frame');
  await frame.locator('[data-scope-view="all"]').click();await buttons('reconciliation');
  await checkButton('05 搜索、状态筛选、明细与汇总',async()=>{
    await frame.locator('#recon-search').fill('DEMO-A');await sleep(100);assert.equal(await frame.locator('#body tr[data-pid]').count(),1);
    await frame.locator('#recon-search').fill('');
    await frame.locator('[data-scope-view=abnormal]').click();assert.equal(await frame.locator('#body tr[data-pid]').count(),1);
    await frame.locator('[data-scope-view=all]').click();
    await frame.locator('[data-tab=summary]').click();await frame.locator('#r05-summary-panel table').first().waitFor({state:'visible'});
    await frame.locator('[data-tab=detail]').click();assert.equal(await frame.locator('#body tr[data-pid]').count(),3);
    return '异常1款；全部3款；汇总与明细均显示';
  });
  const recon=await waitModel('reconcile',m=>m.products.some(x=>x.skuCode==='DEMO-A'&&x.physicalQtyUnits===8&&x.differenceQtyMilli===-2000),'05 账10实8差-2');
  report('05 对账',recon.products.map(p=>({sku:p.skuCode,book:p.bookQtyMilli,actual:p.physicalQtyUnits,diff:p.differenceQtyMilli})));
  assert.equal(await frame.locator('button.end').isVisible(),false,'扫码中不得显示结束按钮');
  await frame.locator('#r05-stage-toggle').click();
  await waitModel('reconcile',m=>m.round?.state==='paused','扫完了');
  await frame.locator('button.end').waitFor({state:'visible'});await shot('reconciliation');
  await checkButton('05 修正数量、保留原扫码流水、差异同步',async()=>{
    const pid=recon.products.find(p=>p.skuCode==='DEMO-A').productId;
    for(const qty of [9,8]){
      await frame.locator('tr[data-pid="'+pid+'"] button[data-act=edit-row]').click();
      await frame.locator('#r05-adjust-form input[name=physicalQty]').fill(String(qty));
      await frame.locator('#r05-adjust-form input[name=reason]').fill('模拟核实数量');
      await frame.locator('#r05-adjust-form button[type=submit]').click();
      await waitModel('reconcile',m=>m.products.some(p=>p.productId===pid&&p.physicalQtyUnits===qty&&p.differenceQtyMilli===(qty-10)*1000),'修正实盘'+qty);
    }
    const raw=(await model('scan')).scanFlow.filter(e=>e.barcodeRaw==='6901234567890'&&!e.deletedAt).reduce((n,e)=>n+Number(e.quantity||0),0);
    assert.equal(raw,8,'修正不增加原扫码流水');return '账10，实8→9→8，差-2→-1→-2，原扫码仍8';
  });
  await checkButton('05 备注与异常标注保存',async()=>{
    const pid=recon.products.find(p=>p.skuCode==='DEMO-A').productId;
    const note=frame.locator('input[data-note-id="'+pid+'"]');await note.fill('测试核对备注');await note.blur();
    await waitModel('reconcile',m=>m.products.some(p=>p.productId===pid&&p.note==='测试核对备注'),'备注写入');
    await frame.locator('select[data-mark-id="'+pid+'"]').selectOption('疑似卖出');
    await waitModel('reconcile',m=>m.products.some(p=>p.productId===pid&&p.mark==='疑似卖出'),'标注写入');
    return '备注、标注均读回';
  });
  await frame.locator('#r05-stage-toggle').click();
  await waitModel('scan',m=>m.round?.state==='open','还没扫完');
  await nav('reconciliation'); frame=page.frameLocator('#reconcile-frame');
  assert.equal(await frame.locator('button.end').isVisible(),false,'重新进入05后不能保留结束按钮');
  await frame.locator('#r05-stage-toggle').click();await waitModel('reconcile',m=>m.round?.state==='paused','再次扫完');
  await frame.locator('button.end').waitFor({state:'visible'});
  const a=recon.products.find(p=>p.skuCode==='DEMO-A');
  const check=frame.locator('tr[data-pid="'+a.productId+'"] button[data-act="review-one"]');
  if(await check.count()) await check.click();
  await frame.locator('button.end').click();
  const direct=frame.locator('#r05-confirm-finish'),combined=frame.locator('#r05-review-all-finish');
  await Promise.race([direct.waitFor({state:'visible'}),combined.waitFor({state:'visible'})]);
  if(await direct.isVisible())await direct.click();else await combined.click();
  await waitModel('records',m=>((m.availableArchives||[]).length>0||m.round?.state==='completed'),'结束归档');
  await nav('records');await buttons('records');await shot('records');report('06 归档',{archives:(await model('records')).availableArchives?.length??null});
  await checkButton('06 筛选、详情及四标签、导出',async()=>{
    await page.locator('#records-search-text').fill('不存在的记录');await page.locator('#records-search-form button[type=submit]').click();
    assert.equal(await page.locator('#records tr.record-row').count(),0);
    await page.locator('[data-action=records-filter-reset]').click();
    const row=page.locator('#records tr.record-row').first();await row.locator('[data-action=open-archive]').click();
    await page.locator('#records [data-action=records-tab]').first().waitFor({state:'visible'});
    for(const tab of ['ledger','scan','reconcile','summary']){const b=page.locator('#records [data-action=records-tab][data-tab="'+tab+'"]');await b.click();assert.ok(await b.isVisible());}
    await page.locator('#records .records-toolbar [data-action=records-export]').click();
    await page.waitForFunction(()=>/已导出/.test(document.querySelector('#feedback')?.textContent||''),null,{timeout:15000});
    await page.locator('#records [data-action=records-list]').click();
    return '四标签可切换、导出有完成回执；另由06独立测试检查六表内容';
  });
  await nav('inventory');await buttons('inventory');await shot('inventory');const actual=await model('inventory');
  assert.equal(actual.products.length,3);report('02 实际库存', {rows:actual.products?.length,products:(actual.products||[]).map(p=>({sku:p.skuCode,quantity:p.actualPhysicalUnits??p.physicalQtyUnits??p.actualQtyUnits??null,pending:p.pendingReasons||[]}))});
  await checkButton('02 搜索、库存变动、手工调整与持久化',async()=>{
    await page.locator('#inventory-search-text').fill('DEMO-A');await page.locator('#inventory-search button[type=submit]').click();
    await page.waitForFunction(()=>document.querySelectorAll('#stock-grid tbody tr[data-stock-row]').length===1);
    await page.locator('#inventory-search-text').fill('');await page.locator('#inventory-search button[type=submit]').click();
    await page.waitForFunction(()=>document.querySelectorAll('#stock-grid tbody tr[data-stock-row]').length===3);
    await page.locator('[data-action=inventory-view][data-view=movements]').click();await page.locator('#inventory-movement-grid').waitFor({state:'visible'});
    await page.locator('[data-action=inventory-view][data-view=stock]').click();
    const p=actual.products.find(p=>p.skuCode==='DEMO-A');const form=page.locator('#inventory-adjust-form');
    await form.locator('select[name=productId]').selectOption(p.productId);await form.locator('input[name=deltaUnits]').fill('1');await form.locator('input[name=reason]').fill('测试手工调整');
    await form.locator('button[type=submit]').click();
    const qty=x=>x.actualPhysicalUnits??x.physicalQtyUnits??x.actualQtyUnits;
    await waitModel('inventory',m=>qty(m.products.find(x=>x.productId===p.productId)||{})===9,'库存+1');
    return '实盘8到实际库存9；变动记录可打开';
  });
  await checkButton('02 未分配库存转入真实货位后手工调整',async()=>{
    const p=(await model('inventory')).products.find(p=>p.skuCode==='DEMO-A');
    const form=page.locator('#inventory-transfer-form');
    const options=await form.locator('select[name=toLocationId] option').evaluateAll(o=>o.map(x=>({id:x.value,label:x.textContent})));
    const loc=options.find(x=>x.id&&x.id!=='__unassigned__');
    if(!loc)throw Error('界面没有任何可选的实体货位；无法从未分配进行转移。选项：'+JSON.stringify(options));
    const qty=x=>x.actualPhysicalUnits??x.physicalQtyUnits??x.actualQtyUnits;
    const before=qty(p);
    await form.locator('select[name=productId]').selectOption(p.productId);await form.locator('select[name=fromLocationId]').selectOption('__unassigned__');await form.locator('select[name=toLocationId]').selectOption(loc.id);await form.locator('input[name=physicalQtyUnits]').fill(String(before));await form.locator('button[type=submit]').click();
    await waitModel('inventory',m=>m.products.some(x=>x.productId===p.productId&&(x.locationBreakdown||[]).some(b=>b.locationId===loc.id&&b.physicalUnits===before)),'货位转移');
    const adjust=page.locator('#inventory-adjust-form');await adjust.locator('select[name=productId]').selectOption(p.productId);await adjust.locator('select[name=locationId]').selectOption(loc.id);await adjust.locator('input[name=deltaUnits]').fill('1');await adjust.locator('input[name=reason]').fill('测试已分配调整');await adjust.locator('button[type=submit]').click();
    await waitModel('inventory',m=>qty(m.products.find(x=>x.productId===p.productId)||{})===before+1,'已分配货位调整');
    return {location:loc.label,before,after:before+1};
  });
  await checkButton('02 设置中禁用的未接通入口', async()=>{await page.locator('#inventory details.stock-tools summary').click();await buttons('inventory-settings');return evidence.buttons['inventory-settings'].filter(x=>x.disabled).map(x=>x.text);});
 }catch(e){failed=true;evidence.failure=e.stack||e.message;console.error(evidence.failure);}
 finally{
   if(page)for(const id of Object.keys(navIds)){if(evidence.screenshots[id])continue;try{await nav(id);await shot(id);report('补抓截图（非流程通过）',id);}catch(e){report('截图未能取得 '+id,e.message);}}
   if(app)await app.close().catch(()=>{});
   fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(evidence,null,2));
   console.log('EVIDENCE',JSON.stringify(evidence));
   for(const key of ['ledger','scan','inventory','reconciliation']){const m=evidence.measurements[key];if(!m?.barcodeColumn||Math.abs(m.barcodeColumn.w-136)>1||m.barcode?.w!==112||m.barcode?.h!==26||m.barcodeNumber?.font!=='11px'){console.error('FORMAT MISMATCH',key,JSON.stringify(m));failed=true;}}
   if(failed||evidence.checks.some(x=>x.status==='fail'))process.exitCode=1;
 }
})()

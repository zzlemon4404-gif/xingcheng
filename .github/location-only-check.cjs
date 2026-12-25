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
const evidence={steps:[],screenshots:{},errors:[],measurements:{}};
const report=(name,result)=>{evidence.steps.push({name,result});console.log(name,JSON.stringify(result));};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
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
  await nav('floor');await shot('floor');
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
  await shot('ledger');
  await nav('scan');
  const scan=async(code,qty,expected)=>{
    await page.locator('#barcode').fill(code);await page.locator('#scan-quantity').fill(String(qty));
    await page.locator('#scan-form button[type=submit]').click();
    await waitModel('scan', m=>(m.scanFlow||[]).filter(e=>!e.deletedAt&&e.barcodeRaw===code).reduce((n,e)=>n+Number(e.quantity||0),0)===expected,'扫码 '+code);
  };
  await scan('6901234567890',8,8);await scan('6901234567891',5,5);await scan('6901234567892',2,2);
  await shot('scan');report('03 数量输入', {A:8,B:5,C:2});
  await nav('reconciliation');
  let frame=page.frameLocator('#reconcile-frame');
  await frame.locator('[data-scope-view="all"]').click();
  const recon=await waitModel('reconcile',m=>m.products.some(x=>x.skuCode==='DEMO-A'&&x.physicalQtyUnits===8&&x.differenceQtyMilli===-2000),'05 账10实8差-2');
  report('05 对账',recon.products.map(p=>({sku:p.skuCode,book:p.bookQtyMilli,actual:p.physicalQtyUnits,diff:p.differenceQtyMilli})));
  assert.equal(await frame.locator('button.end').isVisible(),false,'扫码中不得显示结束按钮');
  await frame.locator('#r05-stage-toggle').click();
  await waitModel('reconcile',m=>m.round?.state==='paused','扫完了');
  await frame.locator('button.end').waitFor({state:'visible'});await shot('reconciliation');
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
  await nav('records');await shot('records');report('06 归档',{archives:(await model('records')).availableArchives?.length??null});
  await nav('inventory');await shot('inventory');const actual=await model('inventory');
  assert.equal(actual.products.length,3);report('02 实际库存', {rows:actual.products?.length,products:(actual.products||[]).map(p=>({sku:p.skuCode,quantity:p.actualPhysicalUnits??p.physicalQtyUnits??p.actualQtyUnits??null,pending:p.pendingReasons||[]}))});
  const p=actual.products.find(p=>p.skuCode==='DEMO-A');
  const form=page.locator('#inventory-transfer-form');
  const options=await form.locator('select[name=toLocationId] option').evaluateAll(o=>o.map(x=>({id:x.value,label:x.textContent})));
  report('02 实际可选目标货位',options);
  const loc=options.find(x=>x.id&&x.id!=='__unassigned__');
  if(!loc)throw Error('实际 UI 没有可选实体货位，不能从未分配转移；不能完成后续手工调整。');
  const qty=x=>x.actualPhysicalUnits??x.physicalQtyUnits??x.actualQtyUnits;
  const before=qty(p);
  await form.locator('select[name=productId]').selectOption(p.productId);
  await form.locator('select[name=fromLocationId]').selectOption('__unassigned__');
  await form.locator('select[name=toLocationId]').selectOption(loc.id);
  await form.locator('input[name=physicalQtyUnits]').fill(String(before));await form.locator('button[type=submit]').click();
  const transferred=await waitModel('inventory',m=>m.products.some(x=>x.productId===p.productId&&(x.locationBreakdown||[]).some(b=>b.locationId===loc.id&&b.physicalUnits===before)),'货位转移');
  assert.equal(qty(transferred.products.find(x=>x.productId===p.productId)),before);
  report('02 货位转移', {location:loc.label,totalBefore:before,totalAfter:before});
  const adjust=page.locator('#inventory-adjust-form');
  await adjust.locator('select[name=productId]').selectOption(p.productId);await adjust.locator('select[name=locationId]').selectOption(loc.id);
  await adjust.locator('input[name=deltaUnits]').fill('1');await adjust.locator('input[name=reason]').fill('测试已分配调整');await adjust.locator('button[type=submit]').click();
  await waitModel('inventory',m=>qty(m.products.find(x=>x.productId===p.productId)||{})===before+1,'已分配货位调整');
  report('02 已分配库存调整',{location:loc.label,before,after:before+1});
 }catch(e){failed=true;evidence.failure=e.stack||e.message;console.error(evidence.failure);}
 finally{
   if(page)for(const id of Object.keys(navIds)){if(evidence.screenshots[id])continue;try{await nav(id);await shot(id);report('补抓截图（非流程通过）',id);}catch(e){report('截图未能取得 '+id,e.message);}}
   if(app)await app.close().catch(()=>{});
   fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(evidence,null,2));
   console.log('EVIDENCE',JSON.stringify(evidence));
   for(const key of ['ledger','scan','inventory','reconciliation']){const m=evidence.measurements[key];if(!m?.barcodeColumn||Math.abs(m.barcodeColumn.w-136)>1||m.barcode?.w!==112||m.barcode?.h!==26||m.barcodeNumber?.font!=='11px'){console.error('FORMAT MISMATCH',key,JSON.stringify(m));failed=true;}}
   if(failed)process.exitCode=1;
 }
})()

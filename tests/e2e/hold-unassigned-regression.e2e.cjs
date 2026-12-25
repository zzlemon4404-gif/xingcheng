'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const ExcelJS=require('exceljs');const {_electron:electron}=require('playwright');
const root=path.resolve(__dirname,'../..'),dir=fs.mkdtempSync(path.join(os.tmpdir(),'shishu-hold-regression-'));
const baseline=process.env.SHISHU_BASELINE==='1';
const out=path.resolve('format-evidence');fs.mkdirSync(out,{recursive:true});
const evidence={baseline,steps:[],errors:[]};
const report=(step,observed)=>{evidence.steps.push({step,observed});console.log(step,JSON.stringify(observed));};
let app,page;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function model(view){const r=await page.evaluate(v=>window.shishu.readModel({view:v}),view);assert.equal(r.ok,true,JSON.stringify(r.error));return r.data;}
async function wait(view,pred){for(let i=0;i<75;i++){const m=await model(view);if(pred(m))return m;await sleep(150);}throw Error('timeout '+view+' '+await page.locator('#feedback').textContent());}
async function nav(id){await page.locator('header.bar nav.nav button[data-action="'+id+'"]').click();await page.locator('#'+id).waitFor({state:'visible'});if(id==='reconciliation')await page.frameLocator('#reconcile-frame').locator('#head th').first().waitFor({state:'visible'});await sleep(250);}
const item=(m,sku)=>m.products.find(p=>p.skuCode===sku);
const quantities=p=>({book:p.bookQtyMilli,original:p.originalBookQtyMilli,expected:p.expectedQtyMilli,actual:p.physicalQtyUnits,difference:p.differenceQtyMilli,hint:p.processingHint});
async function scan(barcode,qty){await page.locator('#barcode').fill(barcode);await page.locator('#scan-quantity').fill(String(qty));await page.locator('#scan-form button[type=submit]').click();await wait('scan',m=>m.scanFlow.some(e=>e.barcodeRaw===barcode&&e.quantity===qty));}
async function hold(barcode,quantity,sku,action){
 await page.locator('#scanner [data-action=holds]').click();const f=page.locator('#hold-create');await f.locator('[name=product]').fill(barcode);await f.locator('[name=amount]').fill(String(quantity));await f.getByRole('button',{name:'保存挂单'}).click();
 const event=(await wait('scan',m=>m.events.businessEvents.some(e=>e.movementType==='hold'&&e.barcodeRaw===barcode&&e.resolutionState==='open'))).events.businessEvents.find(e=>e.movementType==='hold'&&e.barcodeRaw===barcode&&e.resolutionState==='open');
 const before=quantities(item(await model('reconcile'),sku));report('待核挂单 '+sku,before);
 if(!baseline)assert.match(before.hint,/待核实挂单 1 件（未扣减）/);
 await page.locator('#detail [data-action='+action+'][data-hold-id="'+event.eventId+'"]').click();
 const resolved=(await wait('scan',m=>m.events.businessEvents.some(e=>e.eventId===event.eventId&&e.resolutionState===(action==='hold-cancel'?'cancelled':'sold')))).events.businessEvents.find(e=>e.eventId===event.eventId);
 await page.locator('#detail [data-action=close-detail]').click();return{before,resolved};
}
(async()=>{try{
 const wb=new ExcelJS.Workbook(),ws=wb.addWorksheet('京东账面');ws.addRow(['条码/简码','商品名称','库存','门店零售价(元)','平均进货价','货号','商品类型','店内末级品类']);ws.addRows([['6901234567890','测试羽毛球拍甲',10,100,60,'DEMO-A','标品','羽毛球拍'],['6901234567891','测试羽毛球拍乙',5,200,120,'DEMO-B','标品','羽毛球拍'],['6901234567892','测试上衣丙',2,80,40,'DEMO-C','标品','男装']]);
 const file=path.join(dir,'synthetic.xlsx');await wb.xlsx.writeFile(file);
 const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;app=await electron.launch({args:[root,'--user-data-dir='+dir,'--no-sandbox'],cwd:root,env,timeout:30000});page=await app.firstWindow();page.setDefaultTimeout(18000);await page.setViewportSize({width:1440,height:900});page.on('pageerror',e=>evidence.errors.push(e.message));page.on('dialog',d=>void d.accept());
 await page.waitForFunction(()=>document.readyState==='complete'&&!!window.shishu?.readModel);
 await nav('ledger');await page.locator('#ledger-file').setInputFiles(file);await page.locator('[data-action=commit-ledger]').click();await wait('ledger',m=>m.round?.state==='open'&&m.products.length===3);
 await nav('scan');await scan('6901234567890',10);await scan('6901234567891',5);
 const cancelled=await hold('6901234567890',1,'DEMO-A','hold-cancel');
 const a=quantities(item(await model('reconcile'),'DEMO-A'));assert.equal(a.book,10000);assert.equal(a.actual,10);
 const bHold=await hold('6901234567891',1,'DEMO-B','hold-confirm-sale');assert.equal(bHold.before.book,5000);assert.equal(bHold.before.actual,5);
 const b=quantities(item(await model('reconcile'),'DEMO-B'));report('已盘商品成交',b);assert.equal(b.expected,4000);
 if(baseline){assert.equal(b.book,5000);assert.equal(b.actual,5);}else{assert.equal(b.book,4000);assert.equal(b.actual,4);assert.equal(b.difference,0);assert.equal(b.original,5000);}
 const m=await model('scan');const raw=m.scanFlow.filter(e=>e.barcodeRaw==='6901234567891'&&!e.deletedAt).reduce((n,e)=>n+e.quantity,0);assert.equal(raw,5);assert.equal(m.events.businessEvents.filter(e=>e.originalEventId===bHold.resolved.eventId&&e.movementType==='sale').length,1);report('原扫码保留及单笔成交',{raw,sales:1});
 if(!baseline){
  const cHold=await hold('6901234567892',1,'DEMO-C','hold-confirm-sale');assert.equal(cHold.before.actual,null);
  const c=quantities(item(await model('reconcile'),'DEMO-C'));report('未盘先成交',c);assert.equal(c.book,1000);assert.equal(c.actual,null);
  await scan('6901234567892',1);const cAfter=quantities(item(await model('reconcile'),'DEMO-C'));assert.equal(cAfter.actual,1);assert.equal(cAfter.difference,0);
 }else await scan('6901234567892',2);
 await nav('reconciliation');let frame=page.frameLocator('#reconcile-frame');await frame.locator('[data-scope-view=all]').click();
 const bRow=frame.locator('tr[data-pid="'+item(await model('reconcile'),'DEMO-B').productId+'"]');report('05实际表格文字',await bRow.innerText());if(!baseline)assert.match(await bRow.innerText(),/已确认销售 1 件/);
 await page.screenshot({path:path.join(out,'05-sale.png')});
 await frame.locator('#r05-stage-toggle').click();await wait('reconcile',m=>m.round?.state==='paused');await frame.locator('button.end').click();
 const direct=frame.locator('#r05-confirm-finish'),combined=frame.locator('#r05-review-all-finish');
 await Promise.race([direct.waitFor({state:'visible'}),combined.waitFor({state:'visible'})]);if(await direct.isVisible())await direct.click();else await combined.click();
 await wait('records',m=>m.availableArchives?.length||m.round?.state==='completed');
 await nav('records');const records=await model('records');report('06 归档',records.rounds?.map(x=>({book:x.bookQtyMilli,physical:x.actualUnits,difference:x.differenceItemCount})));if(!baseline&&records.rounds?.length){assert.equal(records.rounds[0].bookQtyMilli,15000);assert.equal(records.rounds[0].actualUnits,15);assert.equal(records.rounds[0].differenceItemCount,0);}
 await nav('inventory');const inv=await model('inventory');const ia=item(inv,'DEMO-A'),ib=item(inv,'DEMO-B');report('02结轮库存',inv.products.map(p=>({sku:p.skuCode,qty:p.actualPhysicalUnits,locations:p.locationBreakdown})));assert.equal(ia.actualPhysicalUnits,10);if(!baseline){assert.equal(ib.actualPhysicalUnits,4);assert.equal(item(inv,'DEMO-C').actualPhysicalUnits,1);}
 const adjust=async(delta)=>{const f=page.locator('#inventory-adjust-form');await f.locator('select[name=productId]').selectOption(ia.productId);await f.locator('input[name=deltaUnits]').fill(String(delta));await f.locator('input[name=reason]').fill('合成验收：修正未分配库存');await f.locator('button[type=submit]').click();await sleep(600);};
 await adjust(1);let after=item(await model('inventory'),'DEMO-A');report('未分配库存 +1',{qty:after.actualPhysicalUnits,locations:after.locationBreakdown,feedback:await page.locator('#feedback').textContent()});assert.equal(after.actualPhysicalUnits,baseline?10:11);
 if(!baseline){await adjust(-1);after=item(await model('inventory'),'DEMO-A');assert.equal(after.actualPhysicalUnits,10);report('未分配库存 -1',{qty:after.actualPhysicalUnits,locations:after.locationBreakdown});}
 await page.screenshot({path:path.join(out,'02-adjust.png')});await app.close();app=null;
 if(!baseline){app=await electron.launch({args:[root,'--user-data-dir='+dir,'--no-sandbox'],cwd:root,env,timeout:30000});page=await app.firstWindow();await page.waitForFunction(()=>!!window.shishu?.readModel);const reopened=await model('inventory');assert.equal(item(reopened,'DEMO-A').actualPhysicalUnits,10);assert.equal(item(reopened,'DEMO-B').actualPhysicalUnits,4);report('重启读取',{A:10,B:4});}
 assert.deepEqual(evidence.errors,[]);report('结果',baseline?'原版问题已复现':'修复验证通过');
}catch(e){evidence.failure=e.stack;console.error(e.stack);process.exitCode=1;}finally{if(app)await app.close().catch(()=>{});fs.writeFileSync(path.join(out,'hold-regression.json'),JSON.stringify(evidence,null,2));}})();

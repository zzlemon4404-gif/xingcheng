'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {_electron}=require('playwright'),Excel=require('exceljs');
test('手机详情、单笔删除反馈与05陌生商品整行删除、最新差异置顶',{timeout:120000},async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'shishu-late-'));
  let app,phone;
  try {
    app=await _electron.launch({args:[process.cwd(),'--user-data-dir='+dir],executablePath:require('electron'),timeout:30000});
    assert.equal(fs.realpathSync(await app.evaluate(({app})=>app.getPath('userData'))),fs.realpathSync(dir));
    const page=await app.firstWindow();page.setDefaultTimeout(15000);
    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].hide());
    const w=new Excel.Workbook(),s=w.addWorksheet('商品详情');
    s.addRow(['商品类型','条码/简码','商品名称','库存','门店零售价(元)','平均进货价','售卖方式','店内末级品类']);
    s.addRow(['标品','A001','测试鞋',1,100,50,'按件','鞋']);
    const file=path.join(dir,'test.xlsx');await w.xlsx.writeFile(file);
    await page.locator('#ledger-file').setInputFiles(file);
    await page.locator('[data-action=commit-ledger]').click();
    await page.locator('#barcode').waitFor();
    const enter=async(code,qty)=>{
      await page.locator('#barcode').fill(code);await page.locator('#scan-quantity').fill(String(qty));
      await page.locator('#barcode').press('Enter');
      await page.waitForFunction(()=>!document.querySelector('#scan-queue-status')||document.querySelector('#scan-queue-status').hidden);
    };
    await enter('X999',2);await enter('A001',2);
    await page.waitForFunction(()=>document.querySelector('#scan-saved-toast')?.textContent.includes('扫码成功'));
    const read=async view=>page.evaluate(async v=>(await window.shishu.readModel({view:v})).data,view);
    const known=(await read('scan')).scanFlow.find(e=>e.barcodeRaw==='A001');
    const unknown=(await read('scan')).scanFlow.find(e=>e.barcodeRaw==='X999');
    assert.ok(known&&unknown);
    const conn=await page.evaluate(()=>window.shishu.mobileSync({action:'start',address:'127.0.0.1'}));assert.ok(conn.ok);
    const [pw]=await Promise.all([app.waitForEvent('window'),app.evaluate(({BrowserWindow},url)=>{
      const w=new BrowserWindow({show:false,width:390,height:844,webPreferences:{contextIsolation:true,sandbox:true}});void w.loadURL(url);
    },conn.url)]);
    phone=pw;phone.setDefaultTimeout(15000);
    const card=phone.locator('[data-entry-id="'+known.entryId+'"]');await card.waitFor();
    assert.match(await card.locator('.rowtime').innerText(),/\d{2}:\d{2}/);
    await card.locator('.detail-action').click();assert.match(await phone.locator('#detail-content').innerText(),/¥100.00/);
    await phone.locator('#detail-close').click();
    await card.locator('.qty').click();await phone.locator('#quantity').fill('3');await phone.locator('#save').click();
    await phone.waitForFunction(()=>document.querySelector('#saved-feedback')?.textContent.includes('数量已保存'));
    await page.waitForFunction(()=>document.querySelector('#scan-saved-toast')?.textContent.includes('手机修改数量成功'));
    await card.locator('.delete-action').click();await phone.locator('#delete-cancel').click();
    assert.equal((await read('scan')).scanFlow.find(e=>e.entryId===known.entryId).deletedAt,null);
    await card.locator('.delete-action').click();await phone.locator('#confirm-delete').click();
    await phone.waitForFunction(()=>document.querySelector('#saved-feedback')?.textContent.includes('已删除'));
    await page.waitForFunction(()=>document.querySelector('#scan-saved-toast')?.textContent.includes('手机删除扫码成功'));
    assert.ok((await read('scan')).scanFlow.find(e=>e.entryId===known.entryId).deletedAt);
    await enter('A001',2);
    await page.locator('header nav [data-action=reconciliation]').click();
    const frame=page.frameLocator('#reconcile-frame');
    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().find(w=>w.getBounds().width>400)?.setSize(1800,950));
    await frame.locator('#r05-bottom-status .progress').waitFor();
    assert.equal(await frame.locator('footer .progress').count(),0);
    const scopeBox=await frame.locator('#r05-scope-switch button').first().boundingBox();
    const filterBox=await frame.locator('.tab-row .filters button').first().boundingBox();
    assert.ok(Math.abs(scopeBox.y-filterBox.y)<8,'同一行筛选');
    await frame.locator('#body tr[data-pid]').first().waitFor();
    assert.equal(await frame.locator('#body tr[data-pid]').first().getAttribute('data-pid'),known.productId);
    const row=frame.locator('#body tr[data-pid="'+unknown.productId+'"]');
    await row.locator('[data-act=delete-stranger]').click();await frame.locator('#ask [data-close-modal]').last().click();assert.equal(await row.count(),1);
    await row.locator('[data-act=delete-stranger]').click();await frame.locator('#r05-confirm-delete-stranger').click();await row.waitFor({state:'detached'});
    assert.ok((await read('scan')).scanFlow.find(e=>e.entryId===unknown.entryId).deletedAt);
    console.log('已验证真实界面：手机详情、时间、删除取消/确认、双端提示、05最新排序及整行删除');
  } finally {
    if(phone)await phone.close().catch(()=>{});
    if(app)await app.close().catch(()=>{});
    fs.rmSync(dir,{recursive:true,force:true});
  }
});

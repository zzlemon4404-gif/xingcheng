'use strict';
// 独立 UI 检查，必须在使用 Electron 匹配的原生依赖的干净工程中执行。
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const load=require('node:module').createRequire(path.resolve('package.json'));
const { _electron }=load('playwright');
const Excel=load('exceljs');

test('桌面正常入口，每条均用合成数据', {timeout:90000},async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'yuluo-ui-'));
  const args=[process.cwd(),'--user-data-dir='+dir];
  if(process.platform==='linux'&&!process.env.DISPLAY)args.unshift('--ozone-platform=headless','--disable-gpu');
  let app;
  try{
    app=await _electron.launch({args,executablePath:load('electron'),timeout:20000});
    const actual=await app.evaluate(({app})=>app.getPath('userData'));
    assert.equal(fs.realpathSync(actual),fs.realpathSync(dir),'未进入隔离目录，终止测试');
    const page=await app.firstWindow();
    page.setDefaultTimeout(5000);
    await page.waitForSelector('header nav');
    await t.test('同一隔离数据库重复启动只保留一个主窗口',async()=>{
      const {spawn}=require('node:child_process');
      const child=spawn(load('electron'),[process.cwd(),'--user-data-dir='+dir],{stdio:'ignore',windowsHide:true});
      let timer;
      const exited=await new Promise((resolve,reject)=>{
        child.once('error',reject); child.once('exit',code=>{clearTimeout(timer);resolve(code);});
        timer=setTimeout(()=>{child.kill();reject(new Error('第二实例未正常退出'));},8000);
      });
      assert.equal(exited,0);
      assert.equal(app.windows().length,1);
    });
    const w=new Excel.Workbook();
    const sheet=w.addWorksheet('导出商品详情');
    sheet.addRow(['商品类型','条码/简码','商品名称','库存','门店零售价(元)','平均进货价','售卖方式','店内末级品类']);
    for(const code of ['6900000000017','ABC123','123','00400']) {
      sheet.addRow(['标品',code,'测试'+code,code==='00400'?12:5,100,60,'按件',code==='00400'?'球类':code==='ABC123'?'服装':'配件']);
    }
    const ledgerFile=path.join(dir,'回归账面.xlsx');
    await w.xlsx.writeFile(ledgerFile);
    await t.test('无活动轮次时从账面导入开始，确认后进入扫码',async()=>{
      await page.locator('#ledger [data-action=choose-ledger-file]').waitFor();
      assert.equal(await page.locator('header nav [aria-current=page]').getAttribute('data-action'),'ledger');
      assert.equal(await page.locator('#ledger .ledger-table').count(),0);
      await page.locator('#ledger-file').setInputFiles(ledgerFile);
      await page.locator('[data-action=commit-ledger]').click();
      await page.locator('#barcode').waitFor();
      assert.equal(await page.locator('header nav [aria-current=page]').getAttribute('data-action'),'scan');
    });
    const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
    const nav=async name=>{
      await page.click('header nav [data-action="'+name+'"]');
      await wait(300);
    };

    const checkCommonColumns=async(ctx,selector)=>{
      const widths=await ctx.locator(selector+' thead th').evaluateAll(heads=>heads.slice(0,5).map(el=>Math.round(el.getBoundingClientRect().width)));
      for(let i=0;i<5;i++)assert.ok(widths[i]>=[46,176,78,136,96][i]-2,'common column '+i+' width '+widths[i]);
    };
    const categoryMatches=(row,ids,tree)=>{
      const map=new Map(tree.map(c=>[c.categoryId,c]));
      let id=row.categoryId;
      const seen=new Set();
      while(id&&!seen.has(id)){
        if(ids.includes(id))return true;
        seen.add(id);id=map.get(id)?.parentId;
      }
      return false;
    };
    const exerciseHeaderCategory=async(ctx,table,topAll,ids,expected)=>{
      const button=ctx.locator(topAll).locator('xpath=..').locator('.category-header-filter');
      assert.equal(await button.locator('.category-funnel-icon').evaluate(el=>{const s=getComputedStyle(el),r=el.getBoundingClientRect();return r.width>=12&&r.height>=12&&s.visibility==='visible'&&s.opacity==='1'&&s.clipPath.startsWith('polygon')&&s.backgroundColor!=='rgba(0, 0, 0, 0)'}),true);
      await button.click();
      const picker=ctx.locator('.category-header-popover');
      await picker.waitFor();
      for(const id of ids){
        const box=picker.locator('[data-category-choice="'+id+'"]');
        if(!await box.isVisible()){
          const group=box.locator('xpath=ancestor::div[contains(@class,"category-option-group")]');
          const toggle=group.locator('.category-tree-toggle');
          const name=group.locator('.category-root-name');
          const rootCheck=group.locator('.category-root-line input[type=checkbox]');
          const checkedBefore=await rootCheck.isChecked();
          assert.equal(await toggle.getAttribute('aria-expanded'),'false');
          await name.click();
          assert.equal(await box.isVisible(),true);
          assert.equal(await rootCheck.isChecked(),checkedBefore);
          await name.click();
          assert.equal(await box.isVisible(),false);
          await name.click();
          assert.equal(await box.isVisible(),true);
        }
        await box.check();
      }
      await picker.locator('.category-popup-confirm').click();
      assert.equal(await picker.count(),0);
      assert.equal(await ctx.locator(table+' tbody tr[data-ledger-product],'+table+' tbody tr[data-scan-entry],'+table+' tbody tr[data-stock-row],'+table+' tbody tr[data-pid]').count(),expected);
      if(ids.length>1)assert.equal(await ctx.locator('.category-multi-info').filter({hasText:'多选'}).first().isVisible(),true);
      await ctx.locator(topAll).click();
      assert.equal(await button.evaluate(el=>el.classList.contains('is-active')),false);
    };
    const read=()=>page.evaluate(async()=>{
      const r=await window.shishu.readModel({view:'scan'});
      return [r.data.round.state,r.data.scanSummary.physicalUnits,r.data.scanFlow[0]?.barcodeRaw];
    });
    const enter=async(code,q)=>{
      await page.fill('#barcode',code);
      await page.fill('#scan-quantity',String(q));
      await page.press('#barcode','Enter');
      await wait(500);
    };
    await t.test('扫码相关的次要操作折叠后仍可打开',async()=>{
      assert.equal(await page.locator('#scan [data-action=holds]').isVisible(),false);
      const more=page.locator('#scan-other-actions > summary');
      await more.click();
      assert.equal(await page.locator('#scan [data-action=holds]').isVisible(),true);
      await page.locator('#scan [data-action=holds]').click({trial:true});
      await page.locator('#scan-other-actions .more-settings > summary').click({trial:true});
      await more.click();
    });
    await t.test('04 状态框支持商品类型和属性，筛选后页数与实际数据一致',async()=>{
      await nav('ledger');
      const filter=page.locator('#ledger-stock-filter');
      await filter.waitFor();
      const products=await page.evaluate(async()=> (await window.shishu.readModel({view:'ledger'})).data.products);
      assert.equal(products.length,4);
      for(const [prefix,field,values] of [['type:','goodsType',['标品','非标品']],['attr:','attribute',['实物','服务','课程','其他']]]){
        for(const value of values){
          await filter.selectOption(prefix+value);
          assert.equal(await filter.inputValue(),prefix+value);
          assert.equal(await page.locator('#ledger tr[data-ledger-product]').count(),products.filter(p=>p[field]===value).length);
        }
      }
      await filter.selectOption('');
      assert.equal(await page.locator('#ledger tr[data-ledger-product]').count(),products.length);
      await nav('scan');
    });
    await t.test('04 表头品类可多选，顶部全部一键恢复',async()=>{
      await nav('ledger');
      try{
        await checkCommonColumns(page,'#ledger .ledger-table table'); const data=await page.evaluate(async()=> (await window.shishu.readModel({view:'ledger'})).data);
        const ids=[...new Set(data.products.map(p=>p.categoryId).filter(Boolean))];
        const single=ids.find(id=>data.products.filter(p=>categoryMatches(p,[id],data.categoryTree)).length<data.products.length);
        assert.ok(single);
        const pair=[single,ids.find(id=>id!==single&&!categoryMatches({categoryId:id},[single],data.categoryTree)&&!categoryMatches({categoryId:single},[id],data.categoryTree))];
        assert.ok(pair[1]);
        await exerciseHeaderCategory(page,'#ledger .ledger-table table','#ledger [data-action=ledger-cat][data-level=l1][data-id=""]',[single],data.products.filter(p=>categoryMatches(p,[single],data.categoryTree)).length);
        await exerciseHeaderCategory(page,'#ledger .ledger-table table','#ledger [data-action=ledger-cat][data-level=l1][data-id=""]',pair,data.products.filter(p=>categoryMatches(p,pair,data.categoryTree)).length);
      }finally{await nav('scan');}
    });
    await t.test('顶部导航可拖动交换顺序并保留正常页面跳转',async()=>{
      const tabs=page.locator('header nav button[draggable=true]');
      const original=await tabs.evaluateAll(nodes=>nodes.map(n=>n.dataset.action));
      assert.equal(original.length,6);
      const floor=page.locator('header nav [data-action=floor]');
      const records=page.locator('header nav [data-action=records]');
      const rect=await records.boundingBox();
      await floor.dragTo(records,{targetPosition:{x:rect.width-5,y:rect.height/2}});
      const order=await tabs.evaluateAll(nodes=>nodes.map(n=>n.dataset.action));
      assert.equal(order.at(-1),'floor');
      assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('shishu.desktop.nav-order.v1'))),order);
      await wait(250);
      await nav('scan');
      assert.equal(await page.locator('header nav [aria-current=page]').getAttribute('data-action'),'scan');
    });
    await t.test('03 非法数量不可计入',async()=>{
      const before=await read();
      for(const invalid of [0,2.9,-3,100000]){
        await enter('6900000000017',invalid);
        assert.equal((await read())[1],before[1]);
      }
      assert.equal(await page.inputValue('#barcode'),'6900000000017');
      await page.fill('#barcode','');
      await page.fill('#scan-quantity','1');
    });
    await t.test('04 扫完后返回补扫，首个有效条码应记录一次',async()=>{
      await page.click('[data-action=scan-toggle-stage]');
      await wait(600);
      await nav('scan');
      const before=await read();
      assert.equal(before[0],'paused');
      await enter('6900000000017',4);
      assert.equal((await read())[1],before[1]+4);
    });
    await t.test('05 20 笔重叠提交按顺序排队并保存',async t=>{
      const before=await read();
      await page.evaluate(()=>{
        for(let i=0;i<20;i++){
          const field=document.getElementById('barcode');
          field.value=i%2 ? '123' : '6900000000017';
          document.getElementById('scan-quantity').value='1';
          field.form.requestSubmit();
        }
      });
      await page.waitForSelector('#scan-queue-status',{state:'hidden',timeout:10000});
      assert.equal((await read())[1]-before[1],20);
      const barcodes=await page.evaluate(async()=> (await window.shishu.readModel({view:'scan'})).data.scanFlow.slice(0,20).reverse().map(row=>row.barcodeRaw));
      assert.deepEqual(barcodes,Array.from({length:20},(_,i)=>i%2?'123':'6900000000017'));
      await page.waitForSelector('#scan-queue-status',{state:'hidden'});
    });
    await t.test('10 混合条码不可被改成另一种商品',async()=>{
      const before=await read();
      await enter('ABC123',1);
      const after=await read();
      assert.deepEqual([after[1]-before[1],after[2]],[1,'ABC123']);
    });
    await t.test('手机局域网：配对认证、手机改数、电脑改数反向实时更新',async()=>{
      const entry=await page.evaluate(async()=> (await window.shishu.readModel({view:'scan'})).data.scanFlow.find(r=>r.barcodeRaw==='ABC123'));
      await page.locator('[data-action=mobile-sync]').click();
      await page.locator('#mobile-sync-dialog[open]').waitFor();
      await page.locator('#mobile-sync-dialog [data-mobile=close]').click();
      const opened=await page.evaluate(()=>window.shishu.mobileSync({action:'start',address:'127.0.0.1'}));
      assert.equal(opened.ok,true,opened.error); assert.ok(opened.qr?.startsWith('data:image/png;base64,'));
      const link=new URL(opened.url), secret=link.hash.slice(1);
      let phone;
      try{
        assert.equal((await fetch(link.origin+'/api/state')).status,401);
        const authenticated=await fetch(link.origin+'/api/state',{headers:{Authorization:'Bearer '+secret}});
        assert.equal(authenticated.status,200);
        const before=await authenticated.json();
        const [windowPage]=await Promise.all([
          app.waitForEvent('window'),
          app.evaluate(({BrowserWindow},url)=>{
            const w=new BrowserWindow({width:390,height:844,show:false,webPreferences:{nodeIntegration:false,contextIsolation:true,sandbox:true}});
            void w.loadURL(url);
          },opened.url)
        ]);
        phone=windowPage;phone.setDefaultTimeout(5000);
        const qty=phone.locator('[data-edit-quantity="'+entry.entryId+'"]');
        await qty.waitFor();
        assert.equal(await qty.innerText(),String(entry.quantity));
        await qty.click();await phone.locator('#quantity').fill('2');await phone.locator('#save').click();
        await phone.waitForFunction(id=>document.querySelector('[data-edit-quantity="'+id+'"]')?.textContent==='2',entry.entryId);
        assert.match(await phone.locator('#saved-feedback').innerText(),/数量已保存.*2 件/);
        await page.waitForFunction(id=>document.querySelector('[data-scan-entry="'+id+'"] [data-field=quantity]')?.textContent.trim()==='2',entry.entryId);
        const stale=await fetch(link.origin+'/api/quantity',{method:'POST',headers:{Authorization:'Bearer '+secret,Origin:link.origin,'Content-Type':'application/json'},body:JSON.stringify({entryId:entry.entryId,roundId:before.round.id,revision:before.revision,quantity:9,requestId:'00112233445566778899aabbccddeeff'})});
        assert.equal(stale.status,409);
        await nav('scan');
        const desktopQty=page.locator('[data-scan-entry="'+entry.entryId+'"] [data-field=quantity]');
        await desktopQty.click();await desktopQty.locator('input').fill(String(entry.quantity));await desktopQty.locator('input').press('Enter');
        await phone.waitForFunction(([id,n])=>document.querySelector('[data-edit-quantity="'+id+'"]')?.textContent===String(n),[entry.entryId,entry.quantity]);
        await enter('6900000000017',1);
        await phone.waitForFunction(()=>document.querySelector('#saved-feedback')?.textContent.includes('扫码成功'));
        const newEntry=await page.evaluate(async()=> (await window.shishu.readModel({view:'scan'})).data.scanFlow.find(r=>r.barcodeRaw==='6900000000017'));
        assert.match(await phone.locator('[data-entry-id="'+newEntry.entryId+'"]').getAttribute('class'),/fresh-scan/);
        await page.locator('[data-scan-entry="'+newEntry.entryId+'"] [data-action=scan-delete]').click();
        await phone.waitForFunction(id=>document.querySelector('[data-entry-id="'+id+'"]')?.textContent.includes('已删除'),newEntry.entryId);
      }finally{
        if(phone)await phone.close();
        await page.evaluate(()=>window.shishu.mobileSync({action:'stop'}));
      }
    });
    await t.test('03 同商品仅最新有效流水显示当前状态，删除后上一笔接替',async()=>{
      const current=await page.evaluate(async()=> (await window.shishu.readModel({view:'scan'})).data.scanFlow.find(r=>r.barcodeRaw==='ABC123'));
      assert.equal(current.cumulativeQty,1);
      await enter('ABC123',4);
      const latest=await page.evaluate(async()=> (await window.shishu.readModel({view:'scan'})).data.scanFlow.find(r=>r.barcodeRaw==='ABC123'));
      const oldRow=page.locator('#scanner [data-scan-entry="'+current.entryId+'"]');
      const latestRow=page.locator('#scanner [data-scan-entry="'+latest.entryId+'"]');
      assert.equal(await latestRow.locator('[data-scan-status]').innerText(),'相符');
      assert.equal(await latestRow.locator('.scan-status-pill').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(219, 234, 254)');
      assert.equal(await oldRow.locator('[data-scan-status]').innerText(),'—');
      assert.equal(await oldRow.locator('td').nth(10).innerText(),'—');
      await page.locator('#scan-status').selectOption('盘亏');
      assert.equal(await oldRow.count(),0);
      await page.locator('#scan-status').selectOption('');
      await latestRow.locator('[data-action=scan-delete]').click();
      await oldRow.locator('[data-scan-status="盘亏"]').waitFor();
      assert.equal(await oldRow.locator('td').nth(10).innerText(),'-4');
    });
    await t.test('03 表头与数据同步重排，盘盈盘亏陌生状态颜色正确',async()=>{
      const headers=await page.locator('#scanner .scan-flow-table thead th').allTextContents();
      assert.deepEqual(headers.slice(4,12),['品类','零售价','进货价','账面数量','本次数量','同码累计','当前差异','状态']);
      const productRow=page.locator('#scanner tr[data-scan-entry]').filter({has:page.locator('[data-scan-edit][data-field=retailPrice]')}).first();
      assert.equal(await productRow.locator('td').nth(5).locator('[data-field=retailPrice]').count(),1);
      assert.equal(await productRow.locator('td').nth(6).locator('[data-field=costPrice]').count(),1);
      assert.equal(await productRow.locator('td').nth(8).locator('[data-field=quantity]').count(),1);
      const color=async status=>page.locator('#scanner td[data-scan-status="'+status+'"]').first().evaluate(el=>getComputedStyle(el).color);
      assert.equal(await color('盘盈'),'rgb(21, 128, 61)');
      assert.equal(await color('盘亏'),'rgb(185, 28, 28)');
      const before=await read();
      await enter('9876501234567',1);
      const unknown=page.locator('#scanner tr[data-scan-entry]').filter({has:page.locator('td[data-scan-status="陌生商品"]')}).first();
      await unknown.waitFor();
      assert.equal(await color('陌生商品'),'rgb(161, 98, 7)');
      await nav('reconciliation');
      const frame=page.frameLocator('#reconcile-frame');
      for(const [status,bg] of [['盘盈','rgb(220, 252, 231)'],['盘亏','rgb(254, 226, 226)'],['陌生','rgb(254, 243, 199)']]){
        const flag=frame.locator('.flag[data-r05-status="'+status+'"]').first();
        await flag.waitFor();
        assert.equal(await flag.evaluate(el=>getComputedStyle(el).backgroundColor),bg);
      }
      await nav('scan');
      await unknown.locator('[data-action=scan-delete]').click();
      await page.waitForFunction(async expected=>(await window.shishu.readModel({view:'scan'})).data.scanSummary.physicalUnits===expected,before[1]);
    });
    await t.test('03 表头品类可筛选，导航滚动不遮挡，状态小框可见',async()=>{
      const data=await page.evaluate(async()=> (await window.shishu.readModel({view:'scan'})).data);
      const ids=[...new Set(data.scanFlow.map(p=>p.categoryId).filter(Boolean))];
      assert.ok(ids.length);
      await checkCommonColumns(page,'#scanner .scan-flow-table'); await exerciseHeaderCategory(page,'#scanner .scan-flow-table','#scanner [data-action=scan-cat][data-level=l1][data-id=""]',[ids[0]],data.scanFlow.filter(p=>categoryMatches(p,[ids[0]],data.categoryTree)).length);
      await page.evaluate(()=>window.scrollTo(0,130));
      const navBox=await page.locator('header.bar').boundingBox();
      assert.ok(navBox.y>=-1 && navBox.height>=50,'navigation clipped');
      await page.locator('header nav [data-action=inventory]').click({trial:true});
      await page.evaluate(()=>window.scrollTo(0,0));
      assert.equal(await page.locator('[data-scan-status="盘盈"] .scan-status-pill').first().evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(220, 252, 231)');
    });
    await t.test('扫码数量编辑保留光标，保存后同步差异',async()=>{
      const qty=page.locator('#scanner tr:not(.scan-deleted) [data-scan-edit][data-field=quantity]').first();
      const row=qty.locator('xpath=ancestor::tr');
      for(const field of ['productName','skuCode','quantity','retailPrice','costPrice','note']){
        const cell=row.locator('[data-scan-edit][data-field="'+field+'"]');
        assert.equal(await cell.evaluate(el=>getComputedStyle(el).borderTopStyle),'solid');
        assert.ok(await cell.evaluate(el=>parseFloat(getComputedStyle(el).borderTopWidth)>=0.5));
      }
      const header=await page.locator('#scanner .scan-flow-table thead th').first().boundingBox();
      assert.ok(header.height>=34&&header.height<=42,'compact header height');
      await qty.click();
      await wait(250);
      assert.equal(await qty.locator('input').evaluate(el=>el===document.activeElement),true);
      await qty.locator('input').fill('2.9');
      await qty.locator('input').press('Enter');
      assert.equal(await qty.locator('input').inputValue(),'2.9');
      await qty.locator('input').fill('3');
      await qty.locator('input').press('Enter');
      await page.waitForFunction(async()=> (await window.shishu.readModel({view:'reconcile'})).data.products
        .find(row=>row.barcode==='ABC123')?.physicalQtyUnits===3);
    });
    await t.test('11 页面切换后上一个页面不可占据首屏',async()=>{
      await nav('inventory');
      await nav('ledger');
      const height=await page.locator('#inventory').evaluate(el=>el.getBoundingClientRect().height);
      assert.equal(height,0);
    });
    await t.test('05 核对菜单展开不挤表格且4个入口保留，点击及Esc可收起',async()=>{
      await nav('reconciliation');
      const frame=page.frameLocator('#reconcile-frame');
      const details=frame.locator('#r05-more-actions');
      const menu=details.locator('summary');
      const finance=frame.locator('#r05-finance-toggle');
      const table=frame.locator('.wrap');
      await menu.waitFor();
      const before=await table.boundingBox();
      const financeBefore=await finance.boundingBox();
      await menu.click();
      await details.locator('.workflow-more-panel').waitFor();
      const after=await table.boundingBox();
      const financeAfter=await finance.boundingBox();
      for(const key of ['x','y','width','height']){
        assert.ok(Math.abs(before[key]-after[key])<1,'table moved: '+key);
        assert.ok(Math.abs(financeBefore[key]-financeAfter[key])<1,'finance shifted: '+key);
      }
      for(const id of ['r05-review-all','r05-batch-review','r05-batch-revoke','r05-edit-selected']){
        assert.equal(await frame.locator('#'+id).isVisible(),true);
      }
      await menu.press('Escape');
      assert.equal(await details.getAttribute('open'),null);
      await menu.click();
      await frame.locator('#r05-review-all').click();
      assert.equal(await details.getAttribute('open'),null);
      await frame.locator('#r05-review-all-confirm').waitFor();
      await frame.locator('#ask [data-close-modal]').first().click();
      await menu.click();
      await finance.click();
      assert.equal(await details.getAttribute('open'),null);
      await finance.click();
    });
    await t.test('05 撤销已更正先弹窗，取消不写入、确认只撤销标记',async()=>{
      await nav('reconciliation');
      const frame=page.frameLocator('#reconcile-frame');
      await frame.locator('[data-scope-view=all]').click();
      const getRow=async()=> (await page.evaluate(async()=> (await window.shishu.readModel({view:'reconcile'})).data.products)).find(r=>r.barcode==='ABC123');
      const before=await getRow();
      const row=frame.locator('#body tr[data-pid="'+before.productId+'"]');
      if(!before.isReviewed) await row.locator('[data-act=review-one]').click();
      await row.locator('[data-act=revoke-one]').waitFor();
      await row.locator('[data-act=revoke-one]').click();
      await frame.locator('#r05-confirm-revoke').waitFor();
      await frame.locator('#ask button[data-close-modal]').last().click();
      assert.equal((await getRow()).isReviewed,true);
      await row.locator('[data-act=revoke-one]').click();
      await frame.locator('#r05-confirm-revoke').click();
      await row.locator('[data-act=review-one]').waitFor();
      const after=await getRow();
      assert.equal(after.isReviewed,false);
      assert.equal(after.physicalQtyUnits,before.physicalQtyUnits);
      assert.equal(after.bookQtyMilli,before.bookQtyMilli);
      await frame.locator('[data-scope-view=abnormal]').click();
    });
    await t.test('05 实盘未扫与默认异常互斥筛选自动联动',async()=>{
      await nav('reconciliation');
      const frame=page.frameLocator('#reconcile-frame');
      const abnormal=frame.locator('[data-scope-view=abnormal]');
      const include=frame.locator('[data-scope-view=all]');
      const missing=frame.locator('[data-status="漏扫"]');
      await abnormal.click();
      assert.match(await abnormal.getAttribute('class'),/active/);
      await missing.click();
      assert.match(await include.getAttribute('class'),/active/);
      assert.match(await missing.getAttribute('class'),/active/);
      assert.match(await frame.locator('#body').innerText(),/00400/);
      await abnormal.click();
      assert.match(await abnormal.getAttribute('class'),/active/);
      assert.match(await frame.locator('[data-status=all]').getAttribute('class'),/active/);
      assert.doesNotMatch(await frame.locator('#body').innerText(),/00400/);
      await include.click();
      assert.match(await frame.locator('#body').innerText(),/00400/);
      await abnormal.click();
    });
    await t.test('05 最新扫码差异置顶、陌生商品删除可取消及确认',async()=>{
      await nav('scan');
      await enter('9988557766',2);
      await nav('reconciliation');
      const frame=page.frameLocator('#reconcile-frame');
      const row=await page.evaluate(async()=> (await window.shishu.readModel({view:'reconcile'})).data.products.find(r=>r.barcode==='9988557766'));
      assert.ok(row);
      await frame.locator('[data-scope-view=abnormal]').click();
      await frame.locator('#body tr[data-pid="'+row.productId+'"]').waitFor();
      assert.equal(await frame.locator('#body tr[data-pid]').first().getAttribute('data-pid'),row.productId);
      const item=frame.locator('#body tr[data-pid="'+row.productId+'"]');
      await item.locator('[data-act=delete-stranger]').click();
      await frame.locator('#ask button[data-close-modal]').last().click();
      assert.equal(await item.count(),1);
      await item.locator('[data-act=delete-stranger]').click();
      await frame.locator('#r05-confirm-delete-stranger').click();
      await item.waitFor({state:'detached'});
      await nav('scan');
      const deleted=await page.evaluate(async id=>(await window.shishu.readModel({view:'scan'})).data.scanFlow.find(r=>r.productId===id),row.productId);
      assert.ok(deleted.deletedAt);
      await nav('reconciliation');
    });
    await t.test('05 表头筛选与顶部联动，序号居中',async()=>{
      await nav('reconciliation');
      const frame=page.frameLocator('#reconcile-frame');
      await frame.locator('[data-scope-view=all]').click();
      const data=await page.evaluate(async()=> (await window.shishu.readModel({view:'reconcile'})).data.products);
      const rendered=await frame.locator('#body tr[data-pid]').evaluateAll(rows=>rows.map(r=>r.dataset.pid));
      const rows=data.filter(r=>rendered.includes(r.productId));
      const ids=[...new Set(rows.map(r=>r.categoryLevel2Id||r.categoryLevel1Id).filter(Boolean))];
      assert.ok(ids.length);
      const id=ids[0];
      await checkCommonColumns(frame,'#desktop .wrap table'); await exerciseHeaderCategory(frame,'#desktop .wrap table','#r05-cat-l1 [data-l1=""]',[id],rows.filter(r=>r.categoryLevel2Id===id||r.categoryLevel1Id===id).length);
      assert.equal(await frame.locator('#body tr[data-pid] td').first().evaluate(el=>getComputedStyle(el).textAlign),'center');
      await frame.locator('[data-scope-view=abnormal]').click();
    });
    await t.test('按共用品类筛选汇总，未扫账面 12 件正确显示',async()=>{
      await nav('reconciliation');
      const frame=page.frameLocator('#reconcile-frame');
      await frame.locator('[data-tab=summary]').click();
      await frame.locator('[data-summary-missing]').waitFor();
      assert.match(await frame.locator('.r05-sum-alert').innerText(),/账面 12 件/);
      assert.equal(await frame.locator('#r05-extra-filters').isVisible(),false);
      const missing=await page.evaluate(async()=> (await window.shishu.readModel({view:'reconcile'})).data.products.find(row=>row.barcode==='00400'));
      assert.ok(missing.categoryLevel1Id && missing.categoryLevel2Id);
      await frame.locator('[data-l1="'+missing.categoryLevel1Id+'"]').click();
      await frame.locator('[data-l2="'+missing.categoryLevel2Id+'"]').click();
      assert.match(await frame.locator('.r05-sum-context').innerText(),/共 1 款 · 已计 0 款/);
      await frame.locator('[data-summary-missing]').click();
      assert.equal(await frame.locator('#body tr[data-pid]').count(),1);
      assert.match(await frame.locator('#body').innerText(),/00400/);
    });
    await t.test('12 盘点记录详情的导出按钮可点击并生成 Excel',async()=>{
      await nav('scan');
      await page.locator('#scan [data-action=scan-toggle-stage]').click();
      const frame=page.frameLocator('#reconcile-frame');
      await frame.locator('footer .end').click();
      await frame.locator('#r05-review-all-finish').click();
      await frame.locator('#r05-open-records').click();
      await page.locator('#records .record-actions [data-action=records-export]').first().click({trial:true});
      await page.locator('[data-action="open-archive"]').first().click();
      await page.locator('[data-action="records-tab"][data-tab="summary"][aria-selected="true"]').waitFor();
      await page.locator('[data-action="records-tab"][data-tab="ledger"]').click();
      const frozenTotal=await page.locator('#records .ledger-table tbody tr[data-product-id]').count();assert.ok(frozenTotal>=4); const ledgerSearch=page.locator('#records-ledger-filter-form input');
      await ledgerSearch.fill('ABC123');
      await ledgerSearch.press('Enter');
      assert.equal(await page.locator('#records .ledger-table tbody tr[data-product-id]').count(),1);
      await page.locator('[data-action=records-ledger-clear]').click();
      assert.equal(await page.locator('#records .ledger-table tbody tr[data-product-id]').count(),frozenTotal);
      assert.ok(await page.locator('#records-ledger-cats .cat-btn').count()>1);
      await page.locator('#records-ledger-cats .cat-btn').nth(1).click();
      assert.ok(await page.locator('#records .ledger-table tbody tr[data-product-id]').count()>0);
      await page.locator('[data-action=records-ledger-clear]').click();
      await page.locator('[data-action="records-tab"][data-tab="summary"]').click();
      const exportButton=page.locator('.records-toolbar [data-action="records-export"]');
      await exportButton.click();
      await page.locator('#feedback:not([hidden])').filter({hasText:'已导出'}).waitFor();
      const csvs=fs.readdirSync(path.join(dir,'exports'));
      assert.ok(csvs.some(name=>name.endsWith('.xlsx')));
    });
    await t.test('02 实际库存表头品类筛选，顶部全部恢复',async()=>{
      await nav('inventory');
      const data=await page.evaluate(async()=> (await window.shishu.readModel({view:'inventory'})).data);
      const first=data.products.find(p=>p.categoryId);
      assert.ok(first);
      await checkCommonColumns(page,'#stock-grid'); await exerciseHeaderCategory(page,'#stock-grid','#inventory [data-action=stock-cat-filter][data-level=l1][data-id=""]',[first.categoryId],data.products.filter(p=>categoryMatches(p,[first.categoryId],data.categoryTree)).length);
    });
  } finally {
    if(app)await app.close();
    fs.rmSync(dir,{recursive:true,force:true});
  }
});

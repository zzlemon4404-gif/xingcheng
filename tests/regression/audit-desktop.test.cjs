'use strict';
// 独立 UI 检查，必须在使用 Electron 匹配的原生依赖的干净工程中执行。
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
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
    const w=new Excel.Workbook();
    const sheet=w.addWorksheet('导出商品详情');
    sheet.addRow(['商品类型','条码/简码','商品名称','库存','门店零售价(元)','平均进货价','售卖方式','店内末级品类']);
    for(const code of ['6900000000017','ABC123','123','00400']) {
      sheet.addRow(['标品',code,'测试'+code,code==='00400'?12:5,100,60,'按件',code==='00400'?'球类':'配件']);
    }
    const bytes=Array.from(await w.xlsx.writeBuffer());
    const result=await page.evaluate(async({bytes,requestId})=>{
      const api=window.shishu;
      const p=await api.previewLedger({fileName:'jd.xlsx',fileData:new Uint8Array(bytes)});
      if(!p.ok)return p;
      const state=await api.readModel({view:'scan'});
      return api.commitLedger({previewToken:p.data.previewToken,roundName:'回归',expectedRevision:state.revision,requestId});
    },{bytes,requestId:randomUUID()});
    assert.ok(result.ok,JSON.stringify(result.error));
    await page.reload();
    const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
    const nav=async name=>{
      await page.click('header nav [data-action="'+name+'"]');
      await wait(300);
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
    await nav('scan');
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
    await t.test('扫码数量编辑保留光标，保存后同步差异',async()=>{
      const qty=page.locator('[data-scan-edit][data-field=quantity]').first();
      await qty.dblclick();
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
    await t.test('按共用品类筛选汇总，未扫账面 12 件正确显示',async()=>{
      await nav('reconciliation');
      const frame=page.frameLocator('#reconcile-frame');
      await frame.locator('[data-tab=summary]').click();
      await frame.locator('[data-summary-missing]').waitFor();
      assert.match(await frame.locator('.r05-sum-alert').innerText(),/账面 12 件/);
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
      await page.evaluate(async()=>{
        const api=window.shishu;
        let state=await api.readModel({view:'reconcile'});
        const roundId=state.data.round.roundId;
        async function write(command,args) {
          const response=await api[command]({roundId,requestId:crypto.randomUUID(),expectedRevision:state.revision,...args});
          if(!response.ok)throw Error(response.error.message);
          state=await api.readModel({view:'reconcile'});
        }
        await write('pauseRound',{});
        const scopes=state.data.availableScopes.map(scope=>scope.scopeId);
        const items=state.data.products.filter(row=>row.requiresReview&&!row.isReviewed)
          .map(row=>({productId:row.productId,reviewFingerprint:row.reconcileFingerprint}));
        if(items.length)await write('reviewItem',{source:'reconcile',mode:'review',status:'approved',items,confirmMissingZero:true});
        await write('finishRound',{source:'reconcile',confirmed:true,confirmedScopeIds:scopes});
      });
      await nav('records');
      await page.locator('[data-action="open-archive"]').first().click();
      await page.locator('[data-action="records-tab"][data-tab="summary"]').click();
      const exportButton=page.locator('.records-toolbar [data-action="records-export"]');
      await exportButton.click();
      await page.locator('#feedback:not([hidden])').filter({hasText:'已导出'}).waitFor();
      const csvs=fs.readdirSync(path.join(dir,'exports'));
      assert.ok(csvs.some(name=>name.endsWith('.xlsx')));
    });
  } finally {
    if(app)await app.close();
    fs.rmSync(dir,{recursive:true,force:true});
  }
});

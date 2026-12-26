'use strict';
// 羽落星城 1.0.0 业务回归。运行目录为工程根目录，测试库仅在本进程创建的临时目录内。
// 用法见 README。运行过程中不读取真实盘点资料，不对仓库写文件。
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { createRequire } = require('node:module');
const assert = require('node:assert/strict');
const test = require('node:test');
const load = createRequire(path.resolve('package.json'));
const Excel = load('exceljs');
const { DatabaseManager } = load('./src/main/database');
const { CommandBus } = load('./src/main/command-bus');
const { createPermissionService } = load('./src/main/permission-service');
const { createDomainRegistry } = load('./src/main/domain-registry');
const { createBackupService } = load('./src/main/backup-service');
const A = '6900000000017';
const B = '6900000000024';
const X = '987321';
const ledger = [[A,'测试球拍A',5,100,60],[B,'测试球拍B',2,200,120]];
function isolated(t, now) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'yuluo-regression-'));
  const db = new DatabaseManager(path.join(dir,'test.sqlite'));
  t.after(() => {
    db.close();
    fs.rmSync(dir,{recursive:true,force:true});
  });
  const config = { databaseManager:db, userDataPath:dir };
  const permissionService = createPermissionService(config);
  const domain = createDomainRegistry({...config,permissionService});
  const bus = new CommandBus({...config,domain,now,systemHandlers:createBackupService(config)});
  function send(name,fields) {
    const read = ['readModel','previewLedger','readRound'].includes(name);
    return bus.dispatch(name,read ? fields : {requestId:randomUUID(),expectedRevision:db.revision,...fields});
  }
  async function call(name,fields) {
    const response = await send(name,fields);
    assert.ok(response.ok,name+' 失败 '+JSON.stringify(response.error));
    return response.data;
  }
  const view = (view,roundId) => call('readModel',roundId ? {view,roundId} : {view});
  const scan = (quantity,barcodeRaw=A) => call('scanEntry',{barcodeRaw,quantity});
  async function start(rows=ledger) {
    const w = new Excel.Workbook();
    const sheet = w.addWorksheet('导出商品详情');
    sheet.addRow(['商品类型','条码/简码','商品名称','库存','门店零售价(元)','平均进货价','售卖方式','店内末级品类']);
    for(const row of rows) sheet.addRow(['标品',...row,'按件','配件']);
    const fileData = Buffer.from(await w.xlsx.writeBuffer());
    const preview = await call('previewLedger',{fileName:'test.xlsx',fileData});
    assert.equal(preview.acceptedRows,rows.length);
    return (await call('commitLedger',{previewToken:preview.previewToken,roundName:'合成测试'})).roundId;
  }
  async function finish(roundId) {
    await call('pauseRound',{roundId});
    const m = await view('reconcile');
    const items = m.products.filter(p=>p.requiresReview && !p.isReviewed)
      .map(p=>({productId:p.productId,reviewFingerprint:p.reconcileFingerprint}));
    if(items.length) await call('reviewItem',{roundId,source:'reconcile',mode:'review',status:'approved',items,confirmMissingZero:true});
    await call('finishRound',{roundId,source:'reconcile',confirmed:true,confirmedScopeIds:m.availableScopes.map(s=>s.scopeId)});
  }
  async function exportWorkbook(roundId) {
    const result = await call('exportReport',{kind:'round-workbook',roundId,confirmed:true,scope:{template:'records-six'}});
    const w = new Excel.Workbook();
    await w.xlsx.readFile(result.filePath);
    return w;
  }
  const product = async (viewName,code=A) => (await view(viewName)).products.find(p=>p.barcode===code);
  return {db,start,finish,scan,view,send,call,product,exportWorkbook};
}

test('01 未核对的轮次从扫码页发起结束，应拒绝或进入显式核对',async t=>{
  const a=isolated(t),roundId=await a.start();
  await a.scan(3);
  await a.call('pauseRound',{roundId});
  const m=await a.view('reconcile');
  assert.equal(m.gateStatus.canFinish,false);
  const response=await a.send('finishRound',{roundId,confirmed:true,confirmedScopeIds:m.availableScopes.map(s=>s.scopeId)});
  assert.equal(response.ok,false,'未完成核对就返回了结束成功');
});
test('02 已在实盘中的三件售出一件，结轮库存应是两件',async t=>{
  const a=isolated(t),roundId=await a.start();
  await a.scan(3);
  const m=await a.view('scan');
  const productId=m.products.find(p=>p.barcode===A).productId;
  const hold=await a.call('createHold',{roundId,scopeId:m.availableScopes[0].scopeId,productId,quantity:1,locationId:null});
  await a.call('resolveHold',{holdEventId:hold.holdEventId,resolution:'confirm-sale',saleEventId:randomUUID()});
  await a.finish(roundId);
  assert.equal((await a.product('inventory')).actualPhysicalUnits,2);
});
test('06 新账面已收录上轮陌生码，本轮未扫不得带入上轮数量',async t=>{
  const a=isolated(t),id=await a.start();
  await a.scan(2,X);
  await a.finish(id);
  await a.start([...ledger,[X,'新球',2,10,6]]);
  const row=await a.product('reconcile',X);
  assert.equal(row.hasLedger,true);
  assert.deepEqual([row.status,row.physicalQtyUnits],['漏扫',null]);
});
test('07 单请求同时改数量和零售价，差异页必须与流水一致',async t=>{
  const a=isolated(t);
  await a.start();
  const {entryId}=await a.scan(2);
  await a.call('editScanEntry',{entryId,patch:{quantity:4,retailPriceCents:15000},reason:'回归测试'});
  const r=await a.product('reconcile');
  assert.deepEqual([(await a.view('scan')).scanSummary.physicalUnits,r.physicalQtyUnits,r.retailPriceCents],[4,4,15000]);
});
test('08 手动追加计入本轮总数，且可与逐笔流水核对',async t=>{
  const a=isolated(t),roundId=await a.start();
  await a.scan(2);
  const m=await a.view('scan');
  const productId=m.products.find(p=>p.barcode===A).productId;
  await a.call('adjustCount',{roundId,scopeId:m.availableScopes[0].scopeId,productId,action:'append',quantity:3,locationId:null});
  assert.equal((await a.product('reconcile')).physicalQtyUnits,5);
  const scan = await a.view('scan');
  assert.equal(scan.scanSummary.physicalUnits,5);
  assert.equal(scan.scanSummary.scanCount,1);
  assert.deepEqual(scan.scanFlow.map(row=>[row.source,row.quantity,row.cumulativeQty]),[['manual-count',3,5],['scan',2,2]]);
  await a.finish(roundId);
  const workbook = await a.exportWorkbook(roundId);
  const row = workbook.getWorksheet('扫码录入').getRow(3);
  assert.equal(row.getCell(7).value,3);
  assert.match(row.getCell(13).value,/手动追加/);
});
test('09 重盘同一商品，核对结果仅比较本轮流水',async t=>{
  const a=isolated(t),id=await a.start();
  await a.scan(1);
  await a.finish(id);
  await a.start();
  await a.scan(2);
  assert.equal((await a.product('reconcile')).flowMismatch,false);
});
test('14 Excel 差异汇总的合计行给出净差异',async t=>{
  const a=isolated(t),id=await a.start();
  await a.scan(3);
  await a.scan(3,B);
  await a.finish(id);
  const w=await a.exportWorkbook(id);
  assert.equal(String(w.getWorksheet('差异汇总').getCell('E3').value),'-1');
});
test('对照：删除并恢复一行，总数与结盘一致',async t=>{
  const a=isolated(t),id=await a.start();
  const {entryId}=await a.scan(2);
  await a.call('deleteScanEntry',{entryId});
  assert.equal((await a.view('scan')).scanSummary.physicalUnits,0);
  await a.call('restoreScanEntry',{entryId});
  await a.finish(id);
  assert.equal((await a.product('inventory')).actualPhysicalUnits,2);
});
test('对照：旧版本号并发提交不覆盖新库存',async t=>{
  const a=isolated(t);
  await a.start();
  const expectedRevision=a.db.revision;
  await a.scan(2);
  const stale=await a.send('scanEntry',{expectedRevision,barcodeRaw:A});
  assert.equal(stale.error.code,'CONFLICT');
  assert.equal((await a.view('scan')).scanSummary.physicalUnits,2);
});
test('对照：小备份恢复与撤回，库存按原值还原',async t=>{
  const a=isolated(t);
  await a.start();
  await a.scan(3);
  const f=await a.call('createBackup',{confirmed:true});
  await a.scan(2);
  const restore=filePath=>a.call('restoreBackup',{confirmed:true,fileName:path.basename(filePath),fileData:fs.readFileSync(filePath)});
  const r=await restore(f.filePath);
  assert.equal((await a.view('scan')).scanSummary.physicalUnits,3);
  await restore(path.join(path.dirname(f.filePath),r.preRestoreBackupFileName));
  assert.equal((await a.view('scan')).scanSummary.physicalUnits,5);
});

test('13 大于旧版上限的备份能够还原并撤回', async t=>{
  const a=isolated(t);
  await a.start();
  await a.scan(3);
  a.db.db.exec('CREATE TABLE synthetic_backup_padding (value BLOB)');
  a.db.db.prepare('INSERT INTO synthetic_backup_padding VALUES (zeroblob(?))').run(52*1024*1024);
  const backup=await a.call('createBackup',{confirmed:true});
  assert.ok(fs.statSync(backup.filePath).size > 50*1024*1024);
  await a.scan(2);
  const restore=filePath=>a.call('restoreBackup',{confirmed:true,fileName:path.basename(filePath),fileData:fs.readFileSync(filePath)});
  const restored=await restore(backup.filePath);
  assert.equal((await a.view('scan')).scanSummary.physicalUnits,3);
  await restore(path.join(path.dirname(backup.filePath),restored.preRestoreBackupFileName));
  assert.equal((await a.view('scan')).scanSummary.physicalUnits,5);
});
test('15 上海凌晨日期同时用于活动轮次、归档和筛选', async t=>{
  const a=isolated(t,()=> '2026-12-25T17:13:00.000Z');
  const roundId=await a.start();
  const first=await a.view('records');
  assert.equal(first.records.find(row=>row.roundId===roundId).date,'2026-12-26');
  await a.scan(3);
  await a.finish(roundId);
  const sameDay=await a.call('readModel',{view:'records',filters:{dateFrom:'2026-12-26',dateTo:'2026-12-26'}});
  assert.equal(sameDay.records.find(row=>row.roundId===roundId).date,'2026-12-26');
});

test('16 同一笔挂单重复成交只扣一次，归档保留成交和取消', async t=>{
  const a=isolated(t),roundId=await a.start();
  await a.scan(3);
  const m=await a.view('scan');
  const scopeId=m.availableScopes[0].scopeId;
  const productId=m.products.find(p=>p.barcode===A).productId;
  const hold=()=>a.call('createHold',{roundId,scopeId,productId,quantity:1,locationId:null});
  const sold=await hold(), cancelled=await hold();
  const sale={holdEventId:sold.holdEventId,resolution:'confirm-sale',saleEventId:randomUUID()};
  await a.call('resolveHold',sale);
  await a.call('resolveHold',sale);
  await a.call('resolveHold',{holdEventId:cancelled.holdEventId,resolution:'cancel'});
  assert.equal((await a.view('scan')).scanSummary.physicalUnits,2);
  await a.finish(roundId);
  const archive=await a.call('readRound',{roundId});
  const events=archive.archiveSnapshot.events.businessEvents;
  const frozen=(id)=>events.find(row=>row.eventId===id);
  assert.equal(frozen(sold.holdEventId).resolutionState,'sold');
  assert.equal(frozen(sold.holdEventId).linkedSaleEventId,sale.saleEventId);
  assert.equal(frozen(cancelled.holdEventId).resolutionState,'cancelled');
});

test('02 成交前尚未扫码时，实盘保持未核实', async t=>{
  const a=isolated(t),roundId=await a.start();
  const m=await a.view('scan');
  const productId=m.products.find(p=>p.barcode===A).productId;
  const hold=await a.call('createHold',{roundId,scopeId:m.availableScopes[0].scopeId,productId,quantity:1,locationId:null});
  await a.call('resolveHold',{holdEventId:hold.holdEventId,resolution:'confirm-sale',saleEventId:randomUUID(),countedInRound:false});
  assert.equal((await a.product('reconcile')).physicalQtyUnits,null);
  await a.scan(1);
  assert.equal((await a.product('reconcile')).physicalQtyUnits,1);
});

test('已核对商品再次扫码、改数量、删除及恢复均可保存并使旧核对失效',async t=>{
  const a=isolated(t),roundId=await a.start();
  const {entryId}=await a.scan(2);
  const review=async()=>{
    await a.call('pauseRound',{roundId});
    const p=await a.product('reconcile');
    await a.call('reviewItem',{roundId,source:'reconcile',mode:'review',status:'approved',
      items:[{productId:p.productId,reviewFingerprint:p.reconcileFingerprint}],confirmMissingZero:true});
    assert.equal((await a.product('reconcile')).isReviewed,true);
    await a.call('resumeRound',{roundId});
    assert.equal((await a.product('reconcile')).isReviewed,true);
  };
  const check=async qty=>{
    const p=await a.product('reconcile');
    assert.equal(p.physicalQtyUnits,qty);
    assert.equal(p.isReviewed,false);
    assert.equal(p.reviewState,'invalidated');
  };
  await review();
  await a.scan(1); await check(3);
  await review();
  await a.call('editScanEntry',{entryId,patch:{quantity:3},reason:'回归测试'}); await check(4);
  await review();
  await a.call('deleteScanEntry',{entryId}); await check(1);
  await review();
  await a.call('restoreScanEntry',{entryId}); await check(4);
});

test('05 删除陌生商品原子冲销全部本轮扫码，保留档案并可恢复',async t=>{
  const a=isolated(t),roundId=await a.start();
  const first=await a.scan(2,X); await a.scan(3,X); await a.scan(1,A);
  const stranger=await a.product('reconcile',X), known=await a.product('reconcile',A);
  assert.equal(stranger.physicalQtyUnits,5);
  const reject=await a.send('deleteStrangerScans',{roundId,productId:known.productId,confirmed:true});
  assert.equal(reject.ok,false);
  await a.call('pauseRound',{roundId});
  const cleared=await a.call('deleteStrangerScans',{roundId,productId:stranger.productId,confirmed:true});
  assert.deepEqual([cleared.deletedCount,cleared.quantity],[2,5]);
  assert.equal(await a.product('reconcile',X),undefined);
  assert.equal((await a.product('reconcile',A)).physicalQtyUnits,1);
  assert.equal(a.db.db.prepare('SELECT COUNT(*) n FROM product WHERE product_id=?').get(stranger.productId).n,1);
  assert.equal((await a.view('scan')).scanFlow.filter(r=>r.productId===stranger.productId&&r.deletedAt).length,2);
  await a.call('resumeRound',{roundId});
  await a.call('restoreScanEntry',{entryId:first.entryId});
  assert.equal((await a.product('reconcile',X)).physicalQtyUnits,2);
  await a.scan(1,X);
  assert.equal((await a.product('reconcile',X)).physicalQtyUnits,3);
});

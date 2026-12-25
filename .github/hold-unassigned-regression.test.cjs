'use strict';

// 第06页 盘点记录：统一列表、四标签只读快照、六表导出与授权重开（隔离临时库）。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ExcelJS = require('exceljs');
const { DatabaseManager } = require('../../src/main/database.js');
const { CommandBus } = require('../../src/main/command-bus.js');
const { createDomainRegistry } = require('../../src/main/domain-registry.js');
const { createPermissionService } = require('../../src/main/permission-service.js');

function createHarness(t, dbPath, dir) {
  const state = { manager: new DatabaseManager(dbPath), seq: 0 };
  const buildBus = () => {
    state.permissionService = createPermissionService({ databaseManager: state.manager });
    const domain = createDomainRegistry({ databaseManager: state.manager, userDataPath: dir, permissionService: state.permissionService });
    state.bus = new CommandBus({
      databaseManager: state.manager, domain,
      systemHandlers: { editPermission: payload => state.permissionService.editPermission(payload) }
    });
  };
  buildBus();
  const api = {
    state,
    get db() { return state.manager.db; },
    get revision() { return state.manager.revision; },
    async call(command, fields = {}, expectOk = true) {
      const readOnly = command === 'readModel' || command === 'previewLedger' || command === 'readRound';
      const payload = readOnly ? { ...fields } : { ...fields, requestId: fields.requestId || `req-r06-${++state.seq}`, expectedRevision: fields.expectedRevision ?? state.manager.revision };
      const res = await state.bus.dispatch(command, payload);
      if (expectOk) assert.equal(res.ok, true, `${command} 预期成功，实际失败：${JSON.stringify(res.error)}`);
      return res;
    },
    async records(filters) {
      const res = await api.call('readModel', { view: 'records', ...(filters ? { filters } : {}) });
      return res.data;
    },
    async importJd(rows, roundName = '06测试盘点') {
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('京东账面');
      ws.addRow(['条码/简码', '商品名称', '库存', '门店零售价(元)', '平均进货价', '货号', '商品类型', '店内末级品类']);
      for (const row of rows) ws.addRow(row);
      const fileData = Buffer.from(await wb.xlsx.writeBuffer());
      const preview = await api.call('previewLedger', { fileName: 'jd-06.xlsx', fileData });
      assert.equal(preview.data.acceptedRows, rows.length);
      const commit = await api.call('commitLedger', { previewToken: preview.data.previewToken, roundName });
      return commit.data.roundId;
    },
    async finishWithReview(roundId, scopeId) {
      await api.call('pauseRound', { roundId });
      const m = (await api.call('readModel', { view: 'reconcile' })).data;
      const items = m.products.filter(r => r.requiresReview && !r.isReviewed).map(r => ({ productId: r.productId, reviewFingerprint: r.reconcileFingerprint }));
      if (items.length) await api.call('reviewItem', { roundId, source: 'reconcile', mode: 'review', status: 'approved', items, confirmMissingZero: true });
      return api.call('finishRound', { roundId, source: 'reconcile', confirmed: true, confirmedScopeIds: [scopeId] });
    }
  };
  return api;
}
function makeTemp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shishu-records06-'));
  t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });
  return { dir, dbPath: path.join(dir, 'inventory.sqlite') };
}
const rowsBase = () => [
  ['A001', '商品A', '4', '100.00', '60.00', 'SKU-A', '标品', '羽毛球拍'],
  ['B002', '商品B', '2', '200.00', '120.00', 'SKU-B', '标品', '羽毛球拍']
];
const baseline=process.env.SHISHU_BASELINE==='1';
test('无货位扫码挂单、确认销售、结轮归档与未分配库存修正对照', async t => {
 const {dir,dbPath}=makeTemp(t),api=createHarness(t,dbPath,dir);t.after(()=>api.state.manager.close());
 const roundId=await api.importJd(rowsBase(),'挂单对照');
 const scan=(await api.call('readModel',{view:'scan'})).data;
 const a=scan.products.find(x=>x.skuCode==='SKU-A'),b=scan.products.find(x=>x.skuCode==='SKU-B'),scopeId=scan.availableScopes[0].scopeId;
 const row=async id=>(await api.call('readModel',{view:'reconcile'})).data.products.find(x=>x.productId===id);
 await api.call('scanEntry',{barcodeRaw:'A001',quantity:4});
 const holdId=(await api.call('createHold',{roundId,scopeId,productId:a.productId,locationId:null,quantity:1})).data.holdEventId;
 let pending=await row(a.productId);assert.equal(pending.bookQtyMilli,4000);assert.equal(pending.physicalQtyUnits,4);if(!baseline)assert.match(pending.processingHint,/待核实挂单 1 件/);
 await api.call('resolveHold',{holdEventId:holdId,resolution:'confirm-sale',saleEventId:'SALE-A'});
 const sold=await row(a.productId);console.log('已扫后成交', {book:sold.bookQtyMilli,expected:sold.expectedQtyMilli,actual:sold.physicalQtyUnits,diff:sold.differenceQtyMilli});
 assert.equal(sold.bookQtyMilli,baseline?4000:3000);assert.equal(sold.physicalQtyUnits,baseline?4:3);assert.equal(sold.expectedQtyMilli,3000);
 await api.call('resolveHold',{holdEventId:holdId,resolution:'confirm-sale',saleEventId:'SALE-A'});
 assert.equal((await row(a.productId)).physicalQtyUnits,baseline?4:3);
 const raw=(await api.call('readModel',{view:'scan'})).data.scanFlow;assert.equal(raw[0].quantity,4);
 await api.call('scanEntry',{barcodeRaw:'B002',quantity:2});
 await api.finishWithReview(roundId,scopeId);
 const live=(await api.call('readModel',{view:'inventory'})).data;
 const inv=live.products.find(x=>x.productId===b.productId);assert.equal(inv.actualPhysicalUnits,2);
 const adj=await api.call('adjustInventoryBalance',{productId:b.productId,locationId:null,deltaUnits:1,reason:'合成测试加1'},!baseline);
 assert.equal(adj.ok,!baseline);console.log('未分配调整',adj.ok,adj.error?.message);
 if(!baseline){
  const liveA=(await api.call('readModel',{view:'inventory'})).data.products.find(x=>x.productId===a.productId);assert.equal(liveA.actualPhysicalUnits,3);
  const archive=(await api.records()).rounds[0];assert.equal(archive.actualUnits,5);assert.equal(archive.bookQtyMilli,5000);
  const frozen=(await api.call('readModel',{view:'reconcile',roundId})).data.products.find(x=>x.productId===a.productId);assert.equal(frozen.physicalQtyUnits,3);assert.equal(frozen.bookQtyMilli,3000);
  await api.call('adjustInventoryBalance',{productId:b.productId,locationId:null,deltaUnits:-1,reason:'合成恢复'});
  assert.equal(api.db.prepare('SELECT quantity_units FROM inventory_balance WHERE product_id=?').get(b.productId).quantity_units,2);
  assert.equal(api.db.prepare('SELECT quantity_units FROM product_location_balance WHERE product_id=? AND location_id=?').get(b.productId,'__unassigned__').quantity_units,2);
  // 已配置的实体货位可真实转移，未配置不捏造实体位置。
  const loc='TEST-LOC';const now=new Date().toISOString();api.db.prepare("INSERT INTO location(location_id,name,location_type,is_active,created_at,updated_at) VALUES(?,?,'physical',1,?,?)").run(loc,'测试货位',now,now);
  await api.call('transferLocation',{productId:a.productId,fromLocationId:null,toLocationId:loc,physicalQtyUnits:1});
  assert.equal(api.db.prepare('SELECT quantity_units FROM inventory_balance WHERE product_id=?').get(a.productId).quantity_units,3);
  assert.equal(api.db.prepare('SELECT quantity_units FROM product_location_balance WHERE product_id=? AND location_id=?').get(a.productId,loc).quantity_units,1);
  assert.equal(api.db.prepare('SELECT quantity_units FROM product_location_balance WHERE product_id=? AND location_id=?').get(a.productId,'__unassigned__').quantity_units,2);
  const neg=await api.call('adjustInventoryBalance',{productId:a.productId,locationId:null,deltaUnits:-3,reason:'越界测试'},false);assert.equal(neg.ok,false);
 }
});
test('未盘先确认成交、继续扫码、全部卖完的零实盘保持有效', {skip:baseline}, async t=>{
 const {dir,dbPath}=makeTemp(t),api=createHarness(t,dbPath,dir);t.after(()=>api.state.manager.close());
 const roundId=await api.importJd(rowsBase(),'先卖后盘');
 const scan=(await api.call('readModel',{view:'scan'})).data, a=scan.products.find(x=>x.skuCode==='SKU-A'),b=scan.products.find(x=>x.skuCode==='SKU-B'),scopeId=scan.availableScopes[0].scopeId;
 const row=async id=>(await api.call('readModel',{view:'reconcile'})).data.products.find(x=>x.productId===id);
 let h=(await api.call('createHold',{roundId,scopeId,productId:a.productId,locationId:null,quantity:1})).data.holdEventId;
 await api.call('resolveHold',{holdEventId:h,resolution:'confirm-sale',saleEventId:'SALE-A'});
 let r=await row(a.productId);assert.equal(r.bookQtyMilli,3000);assert.equal(r.physicalQtyUnits,null);
 await api.call('scanEntry',{barcodeRaw:'A001',quantity:3});r=await row(a.productId);assert.equal(r.differenceQtyMilli,0);
 await api.call('scanEntry',{barcodeRaw:'B002',quantity:2});
 h=(await api.call('createHold',{roundId,scopeId,productId:b.productId,locationId:null,quantity:2})).data.holdEventId;
 await api.call('resolveHold',{holdEventId:h,resolution:'confirm-sale',saleEventId:'SALE-B'});
 r=await row(b.productId);assert.equal(r.physicalQtyUnits,0);assert.equal(r.bookQtyMilli,0);assert.equal(r.status,'相符');
 await api.finishWithReview(roundId,scopeId);
 const live=(await api.call('readModel',{view:'inventory'})).data.products;assert.equal(live.find(x=>x.productId===b.productId).actualPhysicalUnits,0);
});

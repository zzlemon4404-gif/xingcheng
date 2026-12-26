'use strict';

const http = require('node:http');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes, timingSafeEqual } = require('node:crypto');
const QRCode = require('qrcode');

const PRIVATE = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;
function interfaces() {
  return Object.entries(os.networkInterfaces()).flatMap(([name, list]) =>
    (list || []).filter(a => !a.internal && (a.family === 'IPv4' || a.family === 4) && PRIVATE.test(a.address))
      .map(a => ({ name, address: a.address }))
  ).sort((a,b) => Number(/virtual|vEthernet|wsl|vpn|tun|tap/i.test(a.name))-Number(/virtual|vEthernet|wsl|vpn|tun|tap/i.test(b.name)));
}
function createMobileSync({ commandBus, clipboard, onSaved=()=>{} }) {
  let session = null, starting = false;
  const html = fs.readFileSync(path.join(__dirname, 'mobile-sync.html'));
  const js = fs.readFileSync(path.join(__dirname, 'mobile-sync-client.js'));
  const headers = {
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
  };
  function send(res, status, data, type='application/json; charset=utf-8') {
    res.writeHead(status, { ...headers, 'Content-Type': type });
    res.end(data == null ? undefined : type.startsWith('application/json') ? JSON.stringify(data) : data);
  }
  function tokenOK(req, state) {
    const actual = Buffer.from(String(req.headers.authorization || ''));
    const expected = Buffer.from('Bearer ' + state.token);
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  }
  function status() {
    return { ok:true, active:Boolean(session), connected:Boolean(session?.lastSeen && Date.now()-session.lastSeen<8000), lastSeen:session?.lastSeen||null, url:session ? session.origin + '/#' + session.token : null, qr:session?.qr || null, interfaces:interfaces() };
  }
  async function readScan() {
    const result = await commandBus.dispatch('readModel', { view:'scan' });
    if (!result.ok) throw new Error('扫码数据暂时不可用');
    const model=result.data || {}, round=model.round, rows=model.scanFlow || [];
    const latest=new Map();
    for(const row of rows){
      if(row.deletedAt)continue;
      const key=row.productId || row.barcodeRaw;
      if(!latest.has(key)||row.seq>latest.get(key).seq)latest.set(key,row);
    }
    const state=round?.state || '';
    return {
      revision:result.revision, round: round ? { id:round.roundId, name:round.name || round.roundName || '本轮盘点', state } : null,
      summary: {
        scannedSkus:model.scanSummary?.scannedSkus || 0, ledgerSkus:model.scanSummary?.ledgerSkus || 0,
        physicalUnits:model.scanSummary?.physicalUnits || 0, scanCount:model.scanSummary?.scanCount || 0
      },
      rows: rows.map(r=>{
        const current=latest.get(r.productId || r.barcodeRaw)?.entryId===r.entryId && !r.deletedAt;
        return { id:r.entryId, seq:r.seq, barcode:r.barcodeRaw, name:r.productName, sku:r.skuCode,
          category:r.categoryPath, quantity:r.quantity, cumulative:r.cumulativeQty, book:r.hasLedger?r.bookQtyMilli/1000:null,
          difference:current&&r.hasLedger?r.differenceQtyMilli/1000:null,
          retailPriceCents:r.retailPriceCents,costPriceCents:r.costPriceCents,note:r.note,source:r.source,status:r.deletedAt?'已删除':current?r.status:'', time:r.occurredAt,
          editable:state==='open'&&!r.deletedAt&&r.source!=='manual-count'
        };
      })
    };
  }
  async function handle(req,res,state) {
    try {
      if(session!==state || req.headers.host!==state.host) return send(res,403,{error:'连接地址不正确'});
      const url=new URL(req.url,state.origin);
      if(url.origin!==state.origin)return send(res,403,{error:'连接地址不正确'});
      if(req.method==='GET'&&url.pathname==='/')return send(res,200,html,'text/html; charset=utf-8');
      if(req.method==='GET'&&url.pathname==='/client.js')return send(res,200,js,'text/javascript; charset=utf-8');
      if(!tokenOK(req,state))return send(res,401,{error:'配对已失效，请回电脑重新获取链接'});
      if(req.method==='GET'&&url.pathname==='/api/state'){
        const since=url.searchParams.get('since');
        if(since!==null&&/^\d+$/.test(since)&&Number(since)===commandBus.databaseManager.revision){state.lastSeen=Date.now();return send(res,204,null);}
        const data=await readScan();state.lastSeen=Date.now();return send(res,200,data);
      }
      if(req.method==='POST'&&['/api/quantity','/api/delete'].includes(url.pathname)){const deleting=url.pathname==='/api/delete';
        if(req.headers.origin!==state.origin || !String(req.headers['content-type']||'').startsWith('application/json'))
          return send(res,403,{error:'不允许跨网站修改'});
        let body='', length=0;
        for await(const chunk of req){length+=chunk.length;if(length>4096)return send(res,413,{error:'请求过大'});body+=chunk.toString('utf8');}
        let data;try{data=JSON.parse(body)}catch{return send(res,400,{error:'请求格式错误'});}
        if(!data||typeof data.entryId!=='string'||data.entryId.length>200||typeof data.roundId!=='string'||
           !Number.isSafeInteger(data.revision)||(!deleting&&(!Number.isSafeInteger(data.quantity)||data.quantity<1||data.quantity>99999))||(deleting&&data.confirmed!==true)||
           typeof data.requestId!=='string'||!/^[a-f0-9]{32}$/.test(data.requestId))
          return send(res,400,{error:deleting?'请确认删除本次扫码':'数量须为1～99999的整数'});
        const scan=await readScan();
        const row=scan.rows.find(x=>x.id===data.entryId);
        if(scan.round?.id!==data.roundId||!row?.editable)return send(res,409,{error:'该流水已不可修改，请刷新'});
        if(scan.revision!==data.revision)return send(res,409,{error:'电脑或其他操作已更新数据，请核对新数量后再保存'});
        const result=await commandBus.dispatch(deleting?'deleteScanEntry':'editScanEntry',{
          entryId:data.entryId,...(deleting?{}:{patch:{quantity:data.quantity},reason:'手机同步 · 修改本次数量'}),
          requestId:'mobile-'+data.requestId,expectedRevision:data.revision
        });
        if(!result.ok)return send(res,409,{error:result.error?.message||'操作未保存'});
        try{onSaved({action:deleting?'delete':'quantity',name:row.name,barcode:row.barcode,quantity:deleting?row.quantity:data.quantity});}catch{}
        return send(res,200,{ok:true,revision:result.revision});
      }
      return send(res,404,{error:'未找到'});
    }catch{if(!res.headersSent)send(res,500,{error:'读取或保存失败，请重试'});else res.end();}
  }
  async function start(address) {
    if(session)return status();
    if(starting)throw new Error('手机同步正在启动');
    if(address!=='127.0.0.1'&&!interfaces().some(x=>x.address===address))throw new Error('请选择本机私有网络地址');
    starting=true;
    const state={token:randomBytes(32).toString('hex'), origin:'', host:'', server:null};
    const server=http.createServer((req,res)=>void handle(req,res,state));
    state.server=server;server.requestTimeout=10000;server.headersTimeout=5000;server.maxHeadersCount=32;server.maxConnections=12;
    try{
      await new Promise((resolve,reject)=>{
        server.once('error',reject);
        server.listen({host:address,port:0,exclusive:true},()=>{server.off('error',reject);resolve();});
      });
      state.host=address+':'+server.address().port;state.origin='http://'+state.host;session=state;
      try{state.qr=await QRCode.toDataURL(state.origin+'/#'+state.token,{width:240,margin:3,errorCorrectionLevel:'M'});}catch{state.qr=null;}
      server.on('error',()=>{if(session===state)stop();});
      return status();
    }catch(error){server.close();throw error;}finally{starting=false;}
  }
  function stop(){const prev=session;session=null;if(prev){prev.server.close();prev.server.closeAllConnections?.();}return status();}
  async function control(payload={}){
    try{
      if(payload.action==='start')return await start(payload.address);
      if(payload.action==='stop')return stop();
      if(payload.action==='copy'){if(!session)throw new Error('同步未开启');clipboard.writeText(status().url);return status();}
      if(payload.action==='status')return status();
      return {ok:false,error:'未知操作'};
    }catch(error){return {ok:false,error:error.message || '无法开启手机同步'};}
  }
  return {control,stop};
}
module.exports={createMobileSync};

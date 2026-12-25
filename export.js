'use strict';
/* 按图片 Excel 导出：毛重及后面的列不要，只留货号和门店会员价 */
const exportHeaders='商品类型|条码/简码|品名|库存|门店零售价(元)|平均进货价|售卖方式|系统末级品类|店内末级品类|款号|门店会员价(元)'.split('|');
async function writeTable(items,archive){
 const zip=new JSZip(),xml='<?xml version="1.0" encoding="UTF-8"?>',ns='http://schemas.openxmlformats.org/',doc=ns+'officeDocument/2006/relationships',sheet=ns+'spreadsheetml/2006/main';
 const add=(path,s)=>zip.file(path,xml+s);
 const rel=(path,type,to)=>add(path,'<Relationships xmlns="'+ns+'package/2006/relationships"><Relationship Id="rId1" Type="'+doc+'/'+type+'" Target="'+to+'"/></Relationships>');
 const ct='application/vnd.openxmlformats-officedocument.spreadsheetml.';
 add('[Content_Types].xml','<Types xmlns="'+ns+'package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/xl/workbook.xml" ContentType="'+ct+'sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="'+ct+'worksheet+xml"/></Types>');
 rel('_rels/.rels','officeDocument','xl/workbook.xml');rel('xl/_rels/workbook.xml.rels','worksheet','worksheets/sheet1.xml');
 add('xl/workbook.xml','<workbook xmlns="'+sheet+'" xmlns:r="'+doc+'"><sheets><sheet name="库存" sheetId="1" r:id="rId1"/></sheets></workbook>');
 const rows=[archive?['类型',...exportHeaders,'差异','差异金额','差异成本','账面库存','异常标注','备注']:exportHeaders];
 items.forEach(o=>{
 const [kind,title,cat,exp,qty,price,cost,h,mark,note]=o.r;
 /* 旧数据 source 是 32 列：只取保留列，毛重(9,10)及图片以后丢掉，货号(11)会员价(12)留下 */
 const kept=o.source?.length>exportHeaders.length?[0,1,2,3,4,5,6,7,8,11,12].map(k=>o.source[k]??''):o.source??[];
 const line=Array.from({length:exportHeaders.length},(_,k)=>kept[k]??'');if(archive)line.unshift(kind);
 const off=archive?1:0;/* 差异导出首列多了「类型」，后面所有列整体右移一位 */
 line[off]||='标品';line[off+1]=o.code;line[off+2]=title;line[off+3]=qty??'';/* 差异导出库存列为本轮实盘，未盘留空；常规导出为实际库存。 */line[off+4]=price??'';line[off+5]=cost??'';/* 店内末级品类导出原始二级，不把“服务项/A护线管”这种内部路径写进京东列 */line[off+8]=(String(cat||'').includes('/')?String(cat).split('/').slice(1).join('/'):cat)||line[off+8];/* 款号/货号导出编辑后的值，不用内部 SKU ID 顶替 */line[off+9]=o.style||line[off+9];if(o.memberPrice!=null)line[off+10]=o.memberPrice;
 /* 未盘或服务项未处理时差异待定；缺零售价/进货价时金额待定，不冒充 0.00 */
 /* 未盘或服务项未处理时差异待定；陌生商品账面无但实盘数量已知，差异按实盘数 */
 const diff=(kind==='未处理'||qty==null)?null:qty-(exp??0);
 if(archive)line.push(diff??'待定',diff==null?'待定':(price==null?'待定':+(price*diff).toFixed(2)),diff==null?'待定':(cost==null?'待定':+(cost*diff).toFixed(2)),exp??'—',mark==='特别标注'?'特别标注':'',note);
 rows.push(line)
 });
 const esc=s=>String(s).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
 const col=j=>(j>=26?'A':'')+String.fromCharCode(65+j%26);
 add('xl/worksheets/sheet1.xml','<worksheet xmlns="'+sheet+'"><sheetData>'+rows.map((row,i)=>'<row r="'+(i+1)+'">'+row.map((v,j)=>'<c r="'+col(j)+(i+1)+'" '+(typeof v==='number'?'><v>'+v+'</v>':'t="inlineStr"><is><t>'+esc(v)+'</t></is>')+'</c>').join('')+'</row>').join('')+'</sheetData></worksheet>');
 const a=document.createElement('a');a.href=URL.createObjectURL(await zip.generateAsync({type:'blob',compression:'DEFLATE'}));a.download=archive?'羽落星城盘点-差异明细.xlsx':'羽落星城盘点-库存.xlsx';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000)
}
/* 店主账面表格式：标题行 + 统计行 + 8 列表头；数量取当前账面库存（同步后即实际库存） */
function writeBook8(){
 const esc=s=>String(s??'').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
 const ns='http://schemas.openxmlformats.org/',sheet=ns+'spreadsheetml/2006/main',doc=ns+'officeDocument/2006/relationships',ct='application/vnd.openxmlformats-officedocument.spreadsheetml.';
 const zip=new JSZip(),xml='<?xml version="1.0" encoding="UTF-8"?>',add=(path,s)=>zip.file(path,xml+s);
 const rel=(path,type,to)=>add(path,'<Relationships xmlns="'+ns+'package/2006/relationships"><Relationship Id="rId1" Type="'+doc+'/'+type+'" Target="'+to+'"/></Relationships>');
 add('[Content_Types].xml','<Types xmlns="'+ns+'package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/xl/workbook.xml" ContentType="'+ct+'sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="'+ct+'worksheet+xml"/></Types>');
 rel('_rels/.rels','officeDocument','xl/workbook.xml');rel('xl/_rels/workbook.xml.rels','worksheet','worksheets/sheet1.xml');
 add('xl/workbook.xml','<workbook xmlns="'+sheet+'" xmlns:r="'+doc+'"><sheets><sheet name="账面库存" sheetId="1" r:id="rId1"/></sheets></workbook>');
 const qtyOf=p=>{let n=0;const z=stock.counts?.[p.id];if(z&&Object.keys(z).length)n=Object.values(z).reduce((n,v)=>n+(v||0),0);n+=stock.unassigned?.[p.id]||0;if(n>0)return n;if(stock.confirmedStock?.[p.code]!=null)return stock.confirmedStock[p.code];return p.expected??0};
 const list=(stock.catalog||[]).map(p=>({p,q:qtyOf(p)}));
 const total=list.reduce((n,o)=>n+(o.q||0),0);
 const date=new Date().toLocaleDateString('sv-SE');
 const rows=[['账面库存（系统导出 '+date+'）'],[list.length+' 个条码，账面合计 '+total+' 件；备注列标出条码不全、系统数量异常的行'],['条码','款号','品名','品类','账面数量','零售价','进货价','备注']];
 for(const {p,q} of list)rows.push([p.code,p.style||'',p.name,p.category||'未填品类',q,p.retail??'',p.cost??'',p.ledgerNote||stock.productNotes?.[p.id]||'']);
 const widths=[17,13,50,11,11,11,11,42];
 const col=j=>(j>=26?'A':'')+String.fromCharCode(65+j%26);
 add('xl/worksheets/sheet1.xml','<worksheet xmlns="'+sheet+'"><cols>'+widths.map((w,i)=>'<col min="'+(i+1)+'" max="'+(i+1)+'" width="'+w+'" customWidth="1"/>').join('')+'</cols><sheetData>'+rows.map((row,i)=>'<row r="'+(i+1)+'">'+row.map((v,j)=>'<c r="'+col(j)+(i+1)+'" '+(typeof v==='number'&&Number.isFinite(v)?'><v>'+v+'</v>':'t="inlineStr"><is><t>'+esc(v)+'</t></is>')+'</c>').join('')+'</row>').join('')+'</sheetData></worksheet>');
 return zip.generateAsync({type:'blob',compression:'DEFLATE'}).then(blob=>{const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='账面库存_'+date+'.xlsx';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000)});
}
window.exportBook8=writeBook8;
document.addEventListener('click',e=>{if(e.target.closest('[data-export]')){const archive=!!document.querySelector('#desktop');writeTable(archive?round.items:stock.rounds.at(-1).items.map(o=>{const p=Stock.products.find(p=>p.id===o.id);if(!p)return o;const r=[...o.r];r[4]=Stock.totals(stock,p).amount;return {...o,r}}),archive)}});

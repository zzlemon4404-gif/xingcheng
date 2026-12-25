'use strict';
(()=>{
const esc = value => String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const code128Patterns={"0":"BaBbBb","1":"BbBaBb","2":"BbBbBa","3":"AbAbBc","4":"AbAcBb","5":"AcAbBb","6":"AbBbAc","7":"AbBcAb","8":"AcBbAb","9":"BbAbAc","10":"BbAcAb","11":"BcAbAb","12":"AaBbCb","13":"AbBaCb","14":"AbBbCa","15":"AaCbBb","16":"AbCaBb","17":"AbCbBa","18":"BbCbAa","19":"BbAaCb","20":"BbAbCa","21":"BaCbAb","22":"BbCaAb","23":"CaBaCa","24":"CaAbBb","25":"CbAaBb","26":"CbAbBa","27":"CaBbAb","28":"CbBaAb","29":"CbBbAa","30":"BaBaBc","31":"BaBcBa","32":"BcBaBa","33":"AaAcBc","34":"AcAaBc","35":"AcAcBa","36":"AaBcAc","37":"AcBaAc","38":"AcBcAa","39":"BaAcAc","40":"BcAaAc","41":"BcAcAa","42":"AaBaCc","43":"AaBcCa","44":"AcBaCa","45":"AaCaBc","46":"AaCcBa","47":"AcCaBa","48":"CaCaBa","49":"BaAcCa","50":"BcAaCa","51":"BaCaAc","52":"BaCcAa","53":"BaCaCa","54":"CaAaBc","55":"CaAcBa","56":"CcAaBa","57":"CaBaAc","58":"CaBcAa","59":"CcBaAa","60":"CaDaAa","61":"BbAdAa","62":"DcAaAa","63":"AaAbBd","64":"AaAdBb","65":"AbAaBd","66":"AbAdBa","67":"AdAaBb","68":"AdAbBa","69":"AaBbAd","70":"AaBdAb","71":"AbBaAd","72":"AbBdAa","73":"AdBaAb","74":"AdBbAa","75":"BdAbAa","76":"BbAaAd","77":"DaCaAa","78":"BdAaAb","79":"AcDaAa","80":"AaAbDb","81":"AbAaDb","82":"AbAbDa","83":"AaDbAb","84":"AbDaAb","85":"AbDbAa","86":"DaAbAb","87":"DbAaAb","88":"DbAbAa","89":"BaBaDa","90":"BaDaBa","91":"DaBaBa","92":"AaAaDc","93":"AaAcDa","94":"AcAaDa","95":"AaDaAc","96":"AaDcAa","97":"DaAaAc","98":"DaAcAa","99":"AaCaDa","100":"AaDaCa","101":"CaAaDa","102":"DaAaCa","103":"BaAdAb","104":"BaAbAd","105":"BaAbCb","106":"BcCaAaB"};
function barcodeFigure(code, copy=true){
  code=String(code||'').trim().slice(0,40);
  if(!code||/[^\x20-\x7e]/.test(code))return '<span class="scan-barcode-empty">—</span>';
  const ids=[104,...Array.from(code,c=>c.charCodeAt(0)-32)];
  const seq=[...ids,ids.reduce((v,n,i)=>v+n*(i||1),0)%103,106].map(k=>code128Patterns[k]).join('');
  let x=10,path='';
  for(const k of seq){const w=k.toLowerCase().charCodeAt(0)-96;if(k===k.toUpperCase())path+='M'+x+' 0h'+w+'v34h-'+w+'Z';x+=w;}
  return '<svg class="scan-barcode-svg" preserveAspectRatio="none" viewBox="0 0 '+(x+10)+' 34" role="img" aria-label="条形码 '+esc(code)+'"><rect width="100%" height="100%" fill="#ffffff"/><path d="'+path+'" fill="#111111"/></svg>'
    +(copy ? '<button type="button" class="scan-code-copy" data-copy-code="'+esc(code)+'" title="点击复制条码数字"><span class="barcode-num">'+esc(code)+'</span><span class="barcode-copy-icon" aria-hidden="true">⧉</span></button>' : '<span class="barcode-num">'+esc(code)+'</span>');
}
window.ShishuBarcodeView=Object.freeze({figure:barcodeFigure});
})();

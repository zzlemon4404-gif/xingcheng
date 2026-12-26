import React,{useMemo,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Theme} from '@astryxdesign/core/theme';
import {neutralTheme} from '@astryxdesign/theme-neutral/built';
import {Button} from '@astryxdesign/core/Button';
import {Badge} from '@astryxdesign/core/Badge';
import {TextInput} from '@astryxdesign/core/TextInput';
import {Card} from '@astryxdesign/core/Card';
import {Table,TableHeader,TableHeaderCell,TableBody,TableRow,TableCell} from '@astryxdesign/core/Table';
import '@astryxdesign/theme-neutral/fonts.css';
import '@astryxdesign/core/reset.css';
import '@astryxdesign/core/astryx.css';
import '@astryxdesign/theme-neutral/theme.css';
import './style.css';
const cats=['全部','球拍','服装','鞋','羽毛球线','配件'];
const seeds=[
 ['6901000000001','AYPT017-1','雷霆 AXFORCE 80 羽毛球拍','球拍','雷霆系列',8,8,899],
 ['6901000000002','AYPR028-3','锋影 BLADEX 700 羽毛球拍','球拍','锋影系列',6,5,699],
 ['6901000000003','AYPU009-4','战戟 HALBERTEC 8000','球拍','战戟系列',5,6,1099],
 ['6901000000004','AAYV013-1','男子比赛短袖 T 恤','服装','男装',12,12,199],
 ['6901000000005','AYTU008-2','女子训练运动鞋','鞋','鞋类',7,0,399],
 ['6901000000006','AXJV007-1','羽毛球线 No.1','羽毛球线','羽毛球线',14,13,49],
 ['6901000000007','ABJU002-3','专业双肩球包','配件','包类',4,4,299],
 ['6901000000008','AYQV021-1','风暴 WINDSTORM 72','球拍','风暴系列',10,9,599],
].map(([barcode,sku,name,category,sub,book,count,price])=>({barcode,sku,name,category,sub,book,count,price}));
const pages=['工作台','实际库存','扫码录入','账面库存','差异对账','盘点记录'];
const fmt=n=>n.toLocaleString('zh-CN');
const amount=n=> '¥'+fmt(n);
const sign=n=>n>0?'+'+n:n;
function App(){
 const [page,setPage]=useState(4),[rows,setRows]=useState(seeds),[search,setSearch]=useState(''),[cat,setCat]=useState('全部'),[filter,setFilter]=useState('全部'),[selected,setSelected]=useState(null),[code,setCode]=useState(''),[qty,setQty]=useState('1'),[message,setMessage]=useState(''),[reviewed,setReviewed]=useState([]),[history,setHistory]=useState([]),[finished,setFinished]=useState(false);
 const input=useRef(null);
 const active=rows.find(r=>r.barcode===selected);
 const sums=useMemo(()=>({book:rows.reduce((a,r)=>a+r.book,0),count:rows.reduce((a,r)=>a+r.count,0),over:rows.filter(r=>r.count>r.book).length,under:rows.filter(r=>r.count>0&&r.count<r.book).length,unseen:rows.filter(r=>r.count===0).length}),[rows]);
 const filtered=rows.filter(r=>(cat==='全部'||r.category===cat)&&(!search||[r.barcode,r.sku,r.name,r.sub].join(' ').toLowerCase().includes(search.toLowerCase()))&&(page!==4||filter==='全部'||filter==='盘盈'&&r.count>r.book||filter==='盘亏'&&r.count>0&&r.count<r.book||filter==='未扫'&&r.count===0||filter==='已核对'&&reviewed.includes(r.barcode)));
 const goto=p=>{setPage(p);setSearch('');setCat('全部');setFilter('全部');setSelected(null);setMessage('');};
 const scan=e=>{e.preventDefault();const hit=rows.find(r=>r.barcode===code.trim());const n=Number(qty);if(finished){setMessage('本轮已结盘');return}if(!hit){setMessage('没有匹配条码（本原型不写入陌生商品）');return}if(!Number.isInteger(n)||n<1){setMessage('请输入正整数数量');return}setRows(old=>old.map(r=>r.barcode===hit.barcode?{...r,count:r.count+n}:r));setHistory(h=>[{name:hit.name,barcode:hit.barcode,qty:n},...h]);setMessage('已记录 '+hit.name+' × '+n);setReviewed(a=>a.filter(x=>x!==hit.barcode));setCode('');input.current?.focus();};
 const updateCount=n=>{if(!active||finished||!Number.isInteger(n)||n<0)return;setRows(old=>old.map(r=>r.barcode===active.barcode?{...r,count:n}:r));setReviewed(a=>a.filter(x=>x!==active.barcode));};
 const tag=r=>reviewed.includes(r.barcode)?['success','已核对']:r.count===0?['warning','未扫']:r.count===r.book?['success','一致']:r.count>r.book?['warning','盘盈']:['error','盘亏'];
 const btn=(label,fn,variant='secondary')=><Button label={label} size="sm" variant={variant} onClick={fn}/>;
 const table=(data,mode='diff')=><div className="table-wrap"><Table density="balanced" hasHover>
 <TableHeader><TableRow isHeaderRow>{(mode==='diff'?['商品 / 款号','条码','品类','账面','实盘','件数差异','状态','操作']:['商品 / 款号','条码','品类','零售价',mode==='book'?'账面库存':'实际库存','操作']).map(h=><TableHeaderCell scope="col" key={h}>{h}</TableHeaderCell>)}</TableRow></TableHeader>
 <TableBody>{data.map(r=>{const [v,label]=tag(r);return <TableRow key={r.barcode}><TableCell><div className="product-name">{r.name}</div><span className="secondary">{r.sku}</span></TableCell><TableCell><span className="barcode">{r.barcode}</span></TableCell><TableCell>{r.category}<small>{r.sub}</small></TableCell>{mode==='diff'?<><TableCell>{r.book}</TableCell><TableCell>{r.count}</TableCell><TableCell><strong className={r.count-r.book<0?'negative':r.count-r.book>0?'positive':''}>{sign(r.count-r.book)}</strong></TableCell><TableCell><Badge variant={v} label={label}/></TableCell></>:<><TableCell>{amount(r.price)}</TableCell><TableCell>{mode==='book'?r.book:r.count}</TableCell></>}<TableCell>{btn('详情',()=>setSelected(r.barcode),'tertiary')}</TableCell></TableRow>})}{!data.length&&<TableRow><TableCell colSpan={8}>没有匹配的商品</TableCell></TableRow>}</TableBody></Table></div>;
 const metrics=<div className="metrics">{[['应盘件数',sums.book,'账面库存'],['实盘件数',sums.count,'当前已记录'],['盘盈 SKU',sums.over,'实盘多于账面'],['盘亏 SKU',sums.under,'不包含未扫码'],['未扫码 SKU',sums.unseen,'等待核对']].map(([title,n,label])=><Card key={title} className="metric"><div className="secondary">{title}</div><div className="number">{fmt(n)}</div><div className="metric-foot">{label}</div></Card>)}</div>;
 const toolbar=<div className="toolbar"><div className="search"><TextInput type="search" label="搜索商品" isLabelHidden placeholder="搜索名称、款号或条码" value={search} onChange={setSearch}/></div><div className="categories">{cats.map(c=><Button key={c} label={c} size="sm" variant={cat===c?'primary':'tertiary'} onClick={()=>setCat(c)}/>)}</div></div>;
 return <div className="shell">
 <aside><div className="brand"><div className="brandmark">✦</div><div><b>羽落星城</b><small>库存盘点</small></div></div><div className="navcaption">工作空间</div><nav>{pages.map((p,i)=><button type="button" key={p} className={page===i?'nav active':'nav'} onClick={()=>goto(i)}><span className="nav-num">{String(i+1).padStart(2,'0')}</span>{p}</button>)}</nav><div className="navbottom"><span className="dot"/>界面实验 · V2<br/><span className="secondary">合成数据，不连接业务库</span></div></aside>
 <main><header className="topbar"><span>盘点工作区 <b className="slash">/</b> {pages[page]}</span><div className="topstatus"><Badge variant={finished?'success':'neutral'} label={finished?'已结盘':'盘点中'}/><span>第 1 轮 · 测试门店</span></div></header>
 <section className="content"><div className="headline"><div><div className="eyebrow">盘点 · 2026 年 12 月</div><h1>{pages[page]}</h1><p>{['选择下一步操作，继续本轮盘点。','查找现有商品和数量，按品类查看。','输入或扫描条码，快速记录实盘数量。','查看本轮京东账面数据，保留原始口径。','集中处理盘盈、盘亏与未扫商品。','查看本轮已完成的盘点记录。'][page]}</p></div><div className="headline-actions">{page===4?btn('返回扫码',()=>goto(2)):null}{page===4?btn(finished?'查看盘点记录':'结束盘点',()=>{if(!finished){if(reviewed.length!==rows.length){setMessage('实验：请先核对全部商品');return}setFinished(true)}goto(5)},'primary'):page===0?btn('继续扫码',()=>goto(2),'primary'):page===2?btn('去核对差异',()=>goto(4),'primary'):null}</div></div>
 {(page===0||page===4||page===5)&&metrics}
 {page===0?<div className="startgrid">{[['01','账面库存','核对导入的商品信息',3],['02','扫码录入','逐件扫描或修改数量',2],['03','差异核对','检查异常并结束盘点',4]].map(([n,t,d,p])=><Card key={n} className="startcard"><span className="eyebrow">{n}</span><h2>{t}</h2><p>{d}</p>{btn('打开',()=>goto(p))}</Card>)}</div>:page===2?<><Card className="scan-card"><form onSubmit={scan}><div className="scan-field"><TextInput ref={input} label="商品条码" placeholder="例如 6901000000001" value={code} onChange={setCode}/></div><div className="qty"><TextInput label="本次数量" value={qty} onChange={setQty}/></div><Button type="submit" label="确认录入" variant="primary"/></form><p className="secondary">试验数据：6901000000001 – 6901000000008</p></Card><h2 className="sectiontitle">本次扫码流水</h2><div className="table-wrap"><Table density="balanced"><TableHeader><TableRow isHeaderRow>{['商品','条码','数量'].map(h=><TableHeaderCell key={h}>{h}</TableHeaderCell>)}</TableRow></TableHeader><TableBody>{history.length?history.map((r,i)=><TableRow key={i}><TableCell>{r.name}</TableCell><TableCell>{r.barcode}</TableCell><TableCell>{r.qty}</TableCell></TableRow>):<TableRow><TableCell colSpan={3}>尚未录入本次测试扫码。</TableCell></TableRow>}</TableBody></Table></div></>:page===5?<Card className="startcard"><h2>{finished?'本轮盘点已结盘':'当前盘点尚未结束'}</h2><p>{finished?'此处仅展示试验记录。':'历史记录在验收版中接入现有只读快照。'}</p>{btn('返回差异核对',()=>goto(4))}</Card>:<><div className="data-panel">{toolbar}{page===4&&<div className="filters"><div>{['全部','盘盈','盘亏','未扫','已核对'].map(f=><button key={f} onClick={()=>setFilter(f)} className={filter===f?'filter chosen':'filter'}>{f}</button>)}</div>{btn('核对全部',()=>setReviewed(rows.map(r=>r.barcode)))}</div>}{table(filtered,page===4?'diff':page===3?'book':'stock')}<footer className="table-footer"><span>共 {filtered.length} 件商品</span><span>第 1 页 / 1</span></footer></div></>}
 {message&&<p role="status" className="message">{message}</p>}</section></main>
 {active&&<div className="overlay" onClick={()=>setSelected(null)}><section className="drawer" onClick={e=>e.stopPropagation()}><div className="drawerhead"><h2>商品信息</h2>{btn('关闭',()=>setSelected(null))}</div><h3>{active.name}</h3><p className="secondary">{active.sku} · {active.barcode}</p><dl><dt>品类</dt><dd>{active.category} / {active.sub}</dd><dt>账面库存</dt><dd>{active.book}</dd><dt>当前实盘</dt><dd>{active.count}</dd><dt>零售价</dt><dd>{amount(active.price)}</dd></dl><div className="stepper">{btn('− 1',()=>updateCount(active.count-1))}<b>{active.count}</b>{btn('+ 1',()=>updateCount(active.count+1))}</div>{btn('确认核对',()=>{setReviewed(a=>[...new Set([...a,active.barcode])]);setSelected(null)},'primary')}<p className="secondary">仅修改内存中的模拟数据，不会写入原软件。</p></section></div>}
 </div>
}
createRoot(document.getElementById('root')).render(<Theme theme={neutralTheme}><App/></Theme>);

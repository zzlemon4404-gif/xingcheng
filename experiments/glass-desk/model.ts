export const pages = [
  "现场盘点",
  "差异核对",
  "账面库存",
  "实际库存",
  "盘点记录",
  "更正复核",
  "库存变动",
];
const start = "序号 品名 款号 条码 品类 ";
export const columns = [
  start +
    "零售价 进货价 账面数量 本次数量 同码累计 当前差异 状态 备注 时间 操作",
  start +
    "零售价 进货价 账面数量 实盘数量 差异 差异金额 差异成本 状态 核对 备注",
  start + "商品类型 属性 账面数量 零售价 会员价 进货价 备注 操作",
  start + "商品类型 属性 实际库存 零售价 会员价 进货价 货位 备注",
  "盘点名称 盘点日期 轮次 状态 扫描次数 账面件数 实盘件数 差异项 差异金额（零售） 差异成本（进货） 操作",
  start + "冻结实盘 收银库存 剩余差异 复核结果 备注",
  "序号 时间 条码 款号 品名 品类 变动类型 变动前 变动数量 变动后 来源单号 货位 原因/备注",
].map((x) => x.split(" "));
export const archiveScan =
  "序号 条码 款号 品名 品类 账面数量 本次数量 同码累计 当前差异 零售价 进货价 状态 备注 时间 操作".split(
    " ",
  );
export const archiveDiff =
  "序号 条码 款号 品名 品类 账面数量 实盘数量 差异 零售价 差异金额 进货价 差异成本 状态 处理提示 异常标注 备注 核对".split(
    " ",
  );
export type Product = {
  code: string;
  name: string;
  sku: string;
  cat: string;
  sub: string;
  price: number | null;
  cost: number | null;
  member: number | null;
  book: number | null;
  pic: number;
  img?: string;
  note: string;
  loc: string;
  type: string;
  attr: string;
  flag?: string;
  custom?: string;
};
export type Entry = {
  id: number;
  code: string;
  qty: number;
  time: string;
  del?: boolean;
  note: string;
};
export type Sale = {
  id: number;
  code: string;
  qty: number;
  status: string;
  taken: boolean;
};
export type Round = {
  id: number;
  title: string;
  date: string;
  stage: string;
  goods: Product[];
  original: Product[];
  entries: Entry[];
  sales: Sale[];
  marks: Record<string, string>;
  zero: string[];
  source: string;
  log: string[];
};
export type Move = {
  p: Product;
  prev: number | null;
  next: number;
  why: string;
  source: string;
  time: string;
};
export type DB = {
  round: Round;
  history: Round[];
  stock: Product[];
  moves: Move[];
  checks: Record<number, Product[]>;
  revision: number;
};
export const day = () =>
  new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Shanghai" });
export const clock = () =>
  new Date().toLocaleTimeString("en-GB", { timeZone: "Asia/Shanghai" });
export const blank = (code: string): Product => ({
  code,
  name: "陌生商品",
  sku: "",
  cat: "未分类",
  sub: "",
  price: null,
  cost: null,
  member: null,
  book: null,
  pic: -1,
  note: "",
  loc: "",
  type: "待确认",
  attr: "待确认",
});
const sample = [
  ["雷霆 80 羽毛球拍", "AYPT017", "球拍", "进攻型", 899, 6],
  ["疾影 Ⅲ 运动鞋", "AYZU009", "球鞋", "羽毛球鞋", 659, 8],
  ["飞行赛羽毛球", "A6PRO", "羽毛球", "比赛用球", 118, 12],
  ["速干训练短袖", "AAYT031", "服装", "上衣", 199, 5],
  ["高弹力球线", "N65", "配件", "球线", 49, 20],
  ["双肩羽毛球包", "ABJU013", "装备", "球包", 359, 3],
  ["锋影 900 球拍", "AYPU028", "球拍", "速度型", 1199, 4],
  ["防滑吸汗带", "GP100", "配件", "手胶", 12, 18],
  ["训练羽毛球", "AS50", "羽毛球", "训练用球", 89, 14],
] as const;
export const demo = (): Product[] =>
  Array.from({ length: 27 }, (_, i) => {
    const [name, sku, cat, sub, price, n] = sample[i % 9],
      g = Math.floor(i / 9);
    return {
      ...blank("69010820" + String(10001 + i)),
      name,
      sku: sku + "-" + (g + 1),
      cat,
      sub,
      price,
      cost: Math.round(price * 0.56),
      member: Math.round(price * 0.9),
      book: n + g,
      pic: i % 9,
      type: "标品",
      attr: "实物",
      loc: "A" + (g + 1) + "-" + ((i % 9) + 1),
    };
  });
export function create(
  goods: Product[],
  id: number,
  title: string,
  date: string,
  source: string,
): Round {
  return {
    id,
    title,
    date,
    source,
    stage: "进行中",
    goods,
    original: structuredClone(goods),
    entries: [],
    sales: [],
    marks: {},
    zero: [],
    log: [],
  };
}
export function seed(): DB {
  const r = create(demo(), 2, "十二月门店盘点", day(), "示例账面.xlsx");
  const prev = create(
    demo(),
    1,
    "十一月门店盘点",
    "2026-11-30",
    "示例账面.xlsx",
  );
  prev.stage = "已结束";
  const enter = (round: Round, i: number, q: number) =>
    round.entries.unshift({
      id: round.entries.length + 1,
      code: round.goods[i].code,
      qty: q,
      time: "14:" + String(10 + round.entries.length) + ":26",
      note: "",
    });
  prev.goods.forEach((p, i) => enter(prev, i, p.book! + (i === 1 ? -1 : 0)));
  for (let i = 18; i >= 0; i--)
    enter(
      r,
      i,
      r.goods[i].book! + (i === 0 || i === 5 ? -1 : i === 1 || i === 7 ? 1 : 0),
    );
  return {
    round: r,
    history: [prev],
    stock: prev.goods.map((p, i) => ({
      ...p,
      book: prev.entries.find((e) => e.code === p.code)!.qty,
    })),
    moves: [],
    checks: {},
    revision: 0,
  };
}
export function derive(r: Round) {
  const counts = new Map<string, number>(),
    last = new Map<string, number>();
  r.zero.forEach((c) => counts.set(c, 0));
  for (const e of r.entries)
    if (!e.del) {
      counts.set(e.code, (counts.get(e.code) || 0) + e.qty);
      if (!last.has(e.code)) last.set(e.code, e.id);
    }
  const sold = new Map<string, number>(),
    taken = new Map<string, number>();
  for (const s of r.sales)
    if (s.status === "已成交") {
      sold.set(s.code, (sold.get(s.code) || 0) + s.qty);
      if (s.taken) taken.set(s.code, (taken.get(s.code) || 0) + s.qty);
    }
  return r.goods.map((p) => {
    const c = p.code,
      actual = counts.has(c) ? counts.get(c)! - (taken.get(c) || 0) : null;
    const book = p.book === null ? null : p.book - (sold.get(c) || 0);
    const ignored = ["课程", "服务", "其他"].includes(p.attr);
    const diff =
      book === null || actual === null || ignored ? null : actual - book;
    const state = ignored
      ? "不参与"
      : book === null
        ? "陌生商品"
        : actual === null
          ? "未扫"
          : diff! > 0
            ? "盘盈"
            : diff! < 0
              ? "盘亏"
              : "相符";
    return {
      p,
      book,
      actual,
      diff,
      state,
      ignored,
      mark: r.marks[c] || "",
      last: last.get(c) || 0,
      active: book !== null || actual !== null,
    };
  });
}
export type Row = ReturnType<typeof derive>[number];
export const sum = (list: Row[], fn: (a: Row) => number | null) =>
  list.reduce((s, a) => s + (fn(a) ?? 0), 0);
export function stats(r: Round) {
  const rows = derive(r).filter((x) => x.active && !x.ignored),
    known = rows.filter((x) => x.book !== null),
    done = known.filter((x) => x.actual !== null);
  const issues = rows.filter((x) => x.state !== "相符" && x.state !== "未扫");
  const open = rows.filter((x) => x.state !== "相符" && !x.mark);
  return {
    rows,
    open,
    done: done.length,
    total: known.length,
    issues: issues.length,
    qty: sum(rows, (x) => x.actual),
    book: sum(rows, (x) => x.book),
    money:
      sum(rows, (x) => (x.diff || 0) * Math.round((x.p.price || 0) * 100)) /
      100,
    cost:
      sum(rows, (x) => (x.diff || 0) * Math.round((x.p.cost || 0) * 100)) / 100,
  };
}
export const signed = (n: number | null) =>
  n === null ? "—" : n > 0 ? "+" + n : String(n);
export const money = (n: number | null) =>
  n === null
    ? "—"
    : n.toLocaleString("zh-CN", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
export const key = "yl-prism-1";
export function read(): DB {
  try {
    return JSON.parse(localStorage.getItem(key) || "null") || seed();
  } catch {
    return seed();
  }
}

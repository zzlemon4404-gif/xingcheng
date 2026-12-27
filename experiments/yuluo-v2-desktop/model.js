// Quantities are whole pieces. Prices are displayed in CNY.
export const date = () =>
  new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Shanghai" });
export const time = () =>
  new Date().toLocaleTimeString("zh-CN", {
    timeZone: "Asia/Shanghai",
    hour12: false,
  });
export const uid = () => crypto.randomUUID();
export const sum = (list, fn) => list.reduce((n, r) => n + (fn(r) ?? 0), 0);
export const fmt = (n) =>
  n == null
    ? "—"
    : Number(n).toLocaleString("zh-CN", { maximumFractionDigits: 3 });
export const cash = (n) =>
  n == null
    ? "—"
    : "¥" +
      n.toLocaleString("zh-CN", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
export const sign = (n) => (n == null ? "—" : (n > 0 ? "+" : "") + fmt(n));
export function assert(test, msg) {
  if (!test) throw Error(msg);
}
export function qty(x, min = 0) {
  assert(
    x !== "" && x != null && Number.isSafeInteger(+x) && +x >= min && +x < 1e8,
    "请输入有效的整数数量，最少 " + min + " 件",
  );
  return +x;
}
export function seeds() {
  return [
    ["雷霆 AXFORCE 80", "AYPT017-1", "球拍", "雷霆系列", 8, 899, 535, 8],
    ["锋影 BLADEX 700", "AYPR028-3", "球拍", "锋影系列", 6, 699, 358, 5],
    ["战戟 HALBERTEC 8000", "AYPU009-4", "球拍", "战戟系列", 5, 1099, 604, 6],
    ["男子比赛短袖 · 黑色 L", "AAYV013-1", "服装", "男装", 12, 199, 92, 12],
    ["疾风专业羽毛球鞋 · 42", "AYTU008-2", "鞋类", "比赛鞋", 7, 399, 216, 7],
    ["一号线 No.1 · 白色", "AXJV007-1", "球线", "小盘线", 14, 49, 25, 14],
    ["专业双肩球包 · 银灰", "ABJU002-3", "配件", "包类", 4, 299, 156, 4],
    ["风暴 WINDSTORM 72", "AYQV021-1", "球拍", "风暴系列", 10, 599, 313, 9],
    ["吸汗手胶 GP1000", "AXJF028-1", "配件", "手胶", 9, 19, 8, 9],
    ["突袭 7 PRO · 白蓝", "AYAS022-3", "鞋类", "比赛鞋", 5, 799, 380, null],
    ["比赛羽毛球 A+600", "AYQR004-2", "羽毛球", "比赛球", 6, 139, 97, null],
    ["运动短袜 · 白色", "AWSR006-1", "服装", "袜子", 8, 29, 13, null],
  ].map(([name, sku, cat, sub, book, price, cost, seed], i) => ({
    code: String(6901000000001 + i),
    name,
    sku,
    cat,
    sub,
    book,
    price,
    cost,
    seed,
    loc: ["A", "B", "C"][i % 3] + "-0" + (1 + Math.floor(i / 3)),
    member: null,
  }));
}
export function make(name, day, items, source = "示例账面.xlsx") {
  return {
    id: uid(),
    name,
    day,
    items: structuredClone(items),
    phase: "扫码中",
    events: [],
    holds: [],
    marks: {},
    aliases: {},
    audit: [{ at: time(), action: "导入账面", note: source }],
    source,
  };
}
export function fresh() {
  const items = seeds(),
    r = make("十二月门店盘点", date(), items),
    past = make("月中例行盘点", "2026-12-16", items);
  const stock = items.map((p) => ({
    ...p,
    actual: p.book,
    origin: past.name,
    day: past.day,
  }));
  for (let p of items)
    past.events.push({ id: uid(), code: p.code, n: p.book, at: "16:00:00" });
  past.phase = "已结束";
  past.frozen = rows(past);
  past.end = "16:30:00";
  const order = [4, 2, 7, 6, 5, 3, 8, 0, 1];
  for (let [i, k] of order.entries()) {
    let p = items[k];
    r.events.unshift({
      id: uid(),
      code: p.code,
      n: p.seed - 1,
      at: "14:" + String(10 + i) + ":08",
    });
  }
  for (let [i, k] of order.entries())
    r.events.unshift({
      id: uid(),
      code: items[k].code,
      n: 1,
      at: "14:" + String(23 + i) + ":" + (11 + i * 3),
    });
  return { r, stock, history: [past], checks: [], changes: [], drafts: [] };
}
export function rows(r) {
  if (r.frozen) return r.frozen;
  let totals = new Map(),
    sold = new Map(),
    countedSale = new Map();
  for (let e of r.events)
    if (!e.del) totals.set(e.code, (totals.get(e.code) || 0) + e.n);
  for (let h of r.holds)
    if (h.status === "已成交") {
      sold.set(h.code, (sold.get(h.code) || 0) + h.n);
      if (h.counted)
        countedSale.set(h.code, (countedSale.get(h.code) || 0) + h.n);
    }
  return r.items
    .map((p) => {
      let sales = sold.get(p.code) || 0,
        expected = p.book == null ? null : p.book - sales,
        raw = totals.get(p.code),
        mark = r.marks[p.code] || {};
      let count =
        raw == null
          ? mark.zero ||
            (expected === 0 && p.book === 0 && !p.unknown && !p.service)
            ? 0
            : null
          : raw - (countedSale.get(p.code) || 0);
      let diff =
        count == null || expected == null || p.service
          ? null
          : +(count - expected).toFixed(3);
      let status = p.service
        ? "服务"
        : p.unknown
          ? "陌生"
          : count == null
            ? "未扫"
            : diff > 0
              ? "盘盈"
              : diff < 0
                ? "盘亏"
                : "相符";
      let pending =
        !p.service && (p.unknown || count == null || (diff !== 0 && !mark.ok));
      return {
        ...p,
        sales,
        expected,
        count,
        diff,
        amount:
          diff == null || p.price == null
            ? null
            : Math.round(diff * p.price * 100) / 100,
        status,
        pending,
        ...mark,
        eligible:
          !pending &&
          !p.service &&
          !mark.partial &&
          (raw != null || !!mark.zero),
      };
    })
    .filter((p) => !p.unknown || p.count != null);
}
export function change(r, code, d = {}) {
  let a = r.marks[code] || {};
  r.marks[code] = { note: a.note, flag: a.flag, partial: a.partial, ...d };
}
export function log(r, action, note) {
  r.audit.unshift({ at: time(), action, note });
}
export function scan(r, input, n = 1) {
  assert(r.phase === "扫码中", "请先恢复扫码");
  let raw = input.trim();
  assert(raw && raw.length <= 80, "请扫描或输入有效条码");
  let code = Object.hasOwn(r.aliases, raw) ? r.aliases[raw] : raw;
  assert(!["__proto__", "constructor", "prototype"].includes(code), "条码无效");
  let p = r.items.find((x) => x.code === code);
  if (!p) {
    p = {
      name: "未识别商品",
      code,
      unknown: true,
      cat: "待分类",
      book: null,
      price: null,
    };
    r.items.push(p);
  }
  assert(!p.service, "服务项目不计入实物扫码");
  r.events.unshift({ code, id: uid(), raw, n: qty(n, 1), at: time() });
  change(r, code);
  log(r, "扫码", p.name + " × " + n);
  return p;
}
export function edit(r, id, n, del) {
  assert(r.phase === "扫码中", "请先恢复扫码");
  let e = r.events.find((x) => x.id === id);
  assert(e, "未找到流水");
  let sold = sum(r.holds, (h) =>
    h.code === e.code && h.counted && h.status === "已成交" ? h.n : 0,
  );
  let rest =
    sum(r.events, (x) =>
      x.code === e.code && !x.del && x.id !== id ? x.n : 0,
    ) + (del ? 0 : qty(n, 1));
  assert(rest >= sold, "数量少于已成交件数，请先核实销售记录");
  log(
    r,
    del ? "撤销扫码" : e.del ? "恢复扫码" : "修改数量",
    e.code + " · " + (e.del ? 0 : e.n) + " → " + (del ? 0 : n),
  );
  e.del = del;
  e.n = +n;
  change(r, e.code);
}
export function settle(r, id, confirm) {
  let h = r.holds.find((h) => h.id === id);
  assert(h?.status === "挂单中", "该挂单已处理");
  let p = rows(r).find((x) => x.code === h.code);
  if (confirm) {
    assert(
      p.expected >= h.n && (p.count == null || p.count >= h.n),
      "应有量或已盘数量不足，请核实后再成交",
    );
    h.counted = p.count != null;
    change(r, p.code);
  }
  h.status = confirm ? "已成交" : "已取消";
  log(r, h.status, p.name + " × " + h.n);
}
export function finish(s) {
  let { r } = s,
    list = rows(r);
  assert(r.phase === "已扫完", "请先扫完并核对");
  assert(!r.holds.some((h) => h.status === "挂单中"), "有挂单未处理");
  assert(!list.some((p) => p.pending || p.count < 0), "请核实全部漏扫和异常项");
  r.phase = "已结束";
  r.end = time();
  r.frozen = structuredClone(list);
  for (let p of list.filter((x) => x.eligible)) {
    let old = s.stock.find((x) => x.code === p.code);
    s.changes.unshift({
      name: p.name,
      code: p.code,
      before: old?.actual,
      after: p.count,
      reason: r.name,
      day: r.day,
    });
    let base = r.items.find((x) => x.code === p.code);
    let up = {
      ...base,
      loc: old?.loc || base.loc,
      actual: p.count,
      day: r.day,
      origin: r.name,
    };
    if (old) Object.assign(old, up);
    else s.stock.push(up);
  }
  log(r, "冻结并归档", list.filter((x) => x.eligible).length + " 款更新");
  s.history.unshift(structuredClone(r));
  s.r = null;
}
export function compare(frozen, latest) {
  const map = new Map(latest.map((p) => [p.code, p])),
    seen = new Set();
  return [
    ...frozen.map((p) => {
      seen.add(p.code);
      let a = map.get(p.code),
        v =
          p.service || p.count == null || p.partial || a?.service
            ? null
            : a?.book;
      let gap = v == null ? null : +(p.count - v).toFixed(3);
      return {
        ...p,
        latest: a?.book,
        gap,
        result: !a
          ? "最新表缺失"
          : gap == null
            ? "待核实"
            : gap === 0
              ? "一致"
              : "剩余差异",
      };
    }),
    ...latest
      .filter((p) => !seen.has(p.code))
      .map((p) => ({ ...p, latest: p.book, result: "最新表新增" })),
  ];
}

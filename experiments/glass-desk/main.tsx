import { loadSheet, download, type Sheet } from "./sheets";
import React, { useState, useRef, useEffect, useMemo } from "react";
import { createRoot } from "react-dom/client";
import { Theme } from "@astryxdesign/core/theme";
import { neutralTheme } from "@astryxdesign/theme-neutral/built";
import { Button } from "@astryxdesign/core/Button";
import { Rail, Overview, ScanCursor } from "./Crystal";
import {
  PanelLeftOpen,
  Focus,
  Maximize2,
  PencilLine,
  Copy,
  Hash,
  Check,
  Image,
  FileDown,
  TriangleAlert,
} from "lucide-react";
import "@astryxdesign/core/reset.css";
import "@astryxdesign/core/astryx.css";
import "@astryxdesign/theme-neutral/theme.css";
import { motion, AnimatePresence, MotionConfig } from "motion/react";
import {
  ScanBarcode,
  CheckCircle2,
  ArrowUpRight,
  ChevronDown,
  Search,
  SlidersHorizontal,
  Ellipsis,
  Plus,
  Minus,
  RotateCcw,
  ShoppingBag,
  Download,
  X,
  ArrowLeft,
  PackageOpen,
  Play,
  Settings2,
  ChevronLeft,
  ChevronRight,
  FileSpreadsheet,
  ChartPie,
  Trash2,
  CalendarDays,
} from "lucide-react";
import JsBarcode from "jsbarcode";
import {
  pages,
  columns,
  derive,
  stats,
  blank,
  read,
  seed,
  key,
  clock,
  day,
  create,
  demo,
  signed,
  money,
  archiveScan,
  archiveDiff,
  type Product,
  type Round,
  type DB,
  type Entry,
  type Row,
} from "./model";
import "./style.css";
import "./prism.css";
import "./silver.css";
import "./frost.css";
import { SkinPicker, saved, swatch, skins } from "./Skins";
import {
  Surface,
  Quantity,
  Recap,
  Preferences,
  PhotoStage,
  Segments,
  anchored,
  type Origin,
} from "./Layers";
import "./layers.css";
import {
  CategoryProgress,
  Comparison,
  PairBars,
  Distribution,
  Location,
  Status,
  Tally,
} from "./Pulse";
import "./pulse.css";
const spring = {
  type: "spring",
  stiffness: 490,
  damping: 32,
  mass: 0.9,
} as const;
const tones: Record<string, string> = {
  相符: "equal",
  盘盈: "good",
  盘亏: "bad",
  陌生商品: "warn",
  未扫: "muted",
  未匹配: "warn",
  已删除: "muted",
  仍有差异: "bad",
  一致: "good",
};
const widths: Record<string, number> = {
  序号: 42,
  品名: 163,
  款号: 89,
  条码: 117,
  品类: 77,
  零售价: 70,
  会员价: 69,
  进货价: 69,
  账面数量: 68,
  实盘数量: 68,
  本次数量: 90,
  同码累计: 68,
  当前差异: 68,
  状态: 72,
  时间: 78,
  操作: 67,
  备注: 69,
  核对: 96,
  盘点名称: 176,
  盘点日期: 135,
  差异金额: 92,
  差异成本: 92,
  来源单号: 146,
  货位: 100,
};
const Pic = ({ p }: { p: Product }) =>
  p.img ? (
    <img className="pic" alt={p.name} src={p.img} />
  ) : p.pic >= 0 ? (
    <span
      className="pic"
      role="img"
      aria-label={p.name}
      style={{
        backgroundImage: "url(/goods.webp)",
        backgroundPosition:
          (p.pic % 3) * 50 + "% " + Math.floor(p.pic / 3) * 50 + "%",
      }}
    />
  ) : (
    <span className="pic blank">
      <PackageOpen />
    </span>
  );
const Code = React.memo(({ code }: { code: string }) => {
  const ref = useRef<SVGSVGElement>(null);
  useEffect(() => {
    try {
      JsBarcode(ref.current!, code, {
        format: "CODE128",
        displayValue: false,
        height: 32,
        margin: 1,
        width: 2,
      });
      ref.current?.setAttribute("preserveAspectRatio", "none");
    } catch {
      ref.current?.replaceChildren();
    }
  }, [code]);
  return (
    <span className="barcode">
      <svg ref={ref} />
      {code}
    </span>
  );
});
function A({
  children,
  click,
  primary = false,
  disabled = false,
}: {
  children: string;
  click: () => void;
  primary?: boolean;
  disabled?: boolean;
}) {
  return (
    <span className={primary ? "ax primary" : "ax"}>
      <Button
        size="sm"
        variant={primary ? "primary" : "secondary"}
        isDisabled={disabled}
        label={children}
        onClick={click}
      />
    </span>
  );
}
function NumberText({ n }: { n: number | string }) {
  return (
    <motion.strong
      key={n}
      initial={{ opacity: 0.55, y: 3 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.16 }}
    >
      {n}
    </motion.strong>
  );
}
const uniq = (v: string[]) => Array.from(new Set(v.filter(Boolean)));
type Item = Row & {
  e?: Entry;
  h?: Round;
  m?: DB["moves"][number];
  check?: Product;
  idx: number;
  extra?: boolean;
};
function App() {
  const [db, set] = useState<DB>(read),
    dbRef = useRef(db),
    [currentSkin, setSkin] = useState(() =>
      saved(localStorage.theme === "dark"),
    );
  const [trial, previewSkin] = useState<(typeof skins)[number] | null>(null);
  const [glass, setGlass] = useState(() => {
    const v = Number(localStorage.getItem("yl-glass"));
    return Number.isInteger(v) && v >= 1 && v <= 4 ? v : 3;
  });
  const [glassTrial, previewGlass] = useState<number | null>(null);
  const level = glassTrial ?? glass;
  const skin = trial ?? currentSkin;
  const dark = skin.dark;
  const [folded, fold] = useState(() =>
    localStorage.rail ? localStorage.rail === "1" : window.innerWidth < 1380,
  );
  const [immersive, max] = useState(false);
  const [serial, tick] = useState(0);
  const previousRows = useRef<Map<string, number>>(new Map());
  // Measure only visible rows. If the next scan interrupts an animation, take
  // its current screen position rather than waiting for it to finish.
  function beforeInsert() {
    const el = grid.current;
    const previous = previousRows.current;
    previous.clear();
    if (
      !el ||
      el.scrollTop > 0 ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;
    const bottom = el.getBoundingClientRect().bottom;
    for (const row of el.querySelectorAll<HTMLElement>("tbody tr")) {
      const y = row.getBoundingClientRect().top;
      if (y >= bottom) break;
      previous.set(row.dataset.row!, y);
    }
  }
  React.useLayoutEffect(() => {
    const el = grid.current,
      previous = previousRows.current;
    if (!el || !serial || !previous.size) return;
    const rows = [...el.querySelectorAll<HTMLElement>("tbody tr")].slice(
      1,
      previous.size + 1,
    );
    rows.forEach((row) =>
      row
        .getAnimations()
        .filter((a) => a.id === "make-room")
        .forEach((a) => a.cancel()),
    );
    const ys = rows.map((row) => row.getBoundingClientRect().top);
    rows.forEach((row, i) => {
      const delta = (previous.get(row.dataset.row!) ?? ys[i]) - ys[i];
      if (delta < 0 && delta > -160)
        row.animate(
          [{ transform: "translateY(" + delta + "px)" }, { transform: "none" }],
          {
            duration: 270,
            easing: "cubic-bezier(.22,.78,.21,1)",
            id: "make-room",
          },
        );
    });
    previous.clear();
  }, [serial]);
  React.useLayoutEffect(() => {
    if (
      !serial ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;
    const rows =
      grid.current?.querySelectorAll<HTMLTableRowElement>("tbody tr");
    if (!rows?.length) return;
    const code = rows[0].dataset.code;
    for (const row of rows) {
      if (row.dataset.code !== code) continue;
      const cell = row.querySelector<HTMLElement>('[data-col="同码累计"] .val');
      if (!cell) continue;
      cell
        .getAnimations()
        .filter((a) => a.id === "scan-sum")
        .forEach((a) => a.cancel());
      cell.animate(
        [
          { transform: "translateY(3px)", opacity: 0.75 },
          {
            transform: "translateY(-1px)",
            color: "var(--accent)",
            offset: 0.35,
          },
          { transform: "translateY(0)", opacity: 1 },
        ],
        { duration: 420, id: "scan-sum", easing: "ease-out" },
      );
    }
  }, [serial]);
  const origin = useRef({ x: 0, y: 0, scale: 0.08 });
  function toggle() {
    localStorage.rail = folded ? "0" : "1";
    fold(!folded);
  }
  function setTheme(v: boolean) {
    const update = () => {
      setSkin(saved(v));
      localStorage.theme = v ? "dark" : "light";
    };
    if (
      document.startViewTransition &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      document.startViewTransition(update);
    else update();
  }
  const [page, view] = useState(0),
    [archive, hist] = useState(0),
    [dialog, show] = useState(""),
    [code, pick] = useState(""),
    [eid, line] = useState(0);
  const [q, query] = useState(""),
    [category, cat] = useState(""),
    [sub, subcat] = useState(""),
    [filter, filterBy] = useState("全部"),
    [offset, flip] = useState(0),
    [dense, density] = useState(
      () => localStorage.getItem("yl-row-density") === "compact",
    ),
    [fin, finance] = useState(false),
    [sort, order] = useState(""),
    [asc, direction] = useState(true);
  useEffect(() => {
    localStorage.setItem("yl-row-density", dense ? "compact" : "normal");
  }, [dense]);
  const [toast, say] = useState(""),
    [undo, canUndo] = useState<number[]>([]),
    [err, error] = useState(""),
    timer = useRef(0);
  const input = useRef<HTMLInputElement>(null),
    search = useRef<HTMLInputElement>(null),
    grid = useRef<HTMLDivElement>(null);
  const r = db.round,
    old = db.history.find((a) => a.id === archive),
    round = old || r,
    frozen = !!old || r.stage === "已结束",
    locked = frozen || r.stage === "已扫完";
  const source = page === 5 ? old || db.history[0] : round;
  const st = useMemo(() => stats(source), [source]),
    progress = Math.round((st.done * 100) / Math.max(1, st.total)),
    data = useMemo(() => derive(source), [source]);
  const bookMap = new Map(data.map((x) => [x.p.code, x]));
  const ent = source.entries.find((e) => e.id === eid);
  const selected = bookMap.get(code),
    stock = db.stock.find((p) => p.code === code);
  const product =
    page === 3
      ? stock
      : page === 6
        ? db.moves.find((m) => m.p.code === code)?.p
        : page === 5
          ? selected?.p || db.checks[source.id]?.find((p) => p.code === code)
          : selected?.p;
  function note(s: string, ids: number[] = []) {
    say(s);
    canUndo(ids);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => say(""), 3500);
  }
  function save(fn: (d: DB, r: Round) => void, msg = "") {
    try {
      const base = dbRef.current;
      const current = localStorage.getItem(key);
      if (current && JSON.parse(current).revision !== base.revision)
        throw Error("其他标签页已有更改，请刷新后再操作");
      const d = structuredClone(base);
      fn(d, d.round);
      if (derive(d.round).some((a) => a.actual !== null && a.actual < 0))
        throw Error("实盘不足以抵扣已成交数量，请先核实销售记录");
      d.revision++;
      localStorage.setItem(key, JSON.stringify(d));
      dbRef.current = d;
      set(d);
      if (msg) note(msg);
      error("");
      return true;
    } catch (e) {
      const s = (e as Error).message;
      error(s);
      note(s);
      return false;
    }
  }
  const anchor = useRef<Origin>({ trigger: null, thumb: null });
  const pointer = useRef<HTMLElement | null>(null);
  const [dirty, edit] = useState(false);
  const [discard, confirmDiscard] = useState(false);
  const deferred = useRef<(() => void) | null>(null);
  const [copied, copyStatus] = useState("");
  const [pane, selectPane] = useState(0);
  const [summaryView, setSummaryView] = useState(0);
  const [paneDirection, setPaneDirection] = useState(1);
  const [qtyDraft, setDraftQty] = useState("");
  function tryLeave(action: () => void) {
    if (dialog === "商品详情" && (dirty || image)) {
      deferred.current = action;
      confirmDiscard(true);
    } else action();
  }
  function dismiss() {
    if (discard) {
      confirmDiscard(false);
      return;
    }
    tryLeave(close);
  }
  function open(s: string, c = "", id = 0) {
    if (!dialog) {
      const el = pointer.current?.isConnected
        ? pointer.current
        : (document.activeElement as HTMLElement | null);
      anchor.current = {
        trigger: el,
        thumb:
          el?.closest("tr")?.querySelector<HTMLElement>(".thumbnail .pic") ||
          null,
      };
    } else if (dialog === "商品图片" && s === "商品详情") {
      anchor.current = {
        ...anchor.current,
        thumb:
          panelRef.current?.querySelector<HTMLElement>(".enlarged .pic") ||
          null,
      };
    }
    if (s === "修改本次数量") {
      const qty = anchor.current.trigger
        ?.closest("tr")
        ?.querySelector<HTMLElement>(".step input");
      if (qty) anchor.current = { ...anchor.current, trigger: qty };
    }
    if (s === "差异汇总") setSummaryView(0);
    if (s === "商品详情") {
      selectPane(page === 3 || page === 2 ? 1 : 0);
      setDraftQty(String(db.stock.find((a) => a.code === c)?.book ?? 0));
    }
    edit(false);
    confirmDiscard(false);
    copyStatus("");
    prepare(s);
    error("");
    pick(c);
    line(id);
    show(s);
  }
  function close() {
    generation.current++;
    confirmDiscard(false);
    edit(false);
    previewSkin(null);
    previewGlass(null);
    show("");
    error("");
    if (dialog && (page !== 0 || locked)) {
      const node = anchor.current.trigger;
      setTimeout(() => {
        if (
          !panelRef.current &&
          node?.isConnected &&
          document.activeElement === document.body
        )
          node.focus({ preventScroll: true });
      }, 255);
    }
    if (page === 0 && !locked)
      setTimeout(() => {
        if (
          !panelRef.current &&
          !document.activeElement?.matches("input,select,textarea")
        )
          input.current?.focus();
      }, 310);
  }
  function reset() {
    query("");
    cat("");
    subcat("");
    filterBy("全部");
    order("");
    flip(0);
  }
  function go(i: number, h = 0) {
    canUndo([]);
    max(false);
    reset();
    hist(h);
    view(i);
    show("");
    say("");
    if (i === 1 && !h) filterBy("待核对");
  }
  // All drill-downs are scoped to this round, including historical views.
  function jump(filter: string, category = "") {
    go(1, archive);
    filterBy(filter);
    cat(category);
    grid.current?.scrollTo(0, 0);
  }
  function focus() {
    input.current?.focus();
    input.current?.select();
  }
  React.useLayoutEffect(() => {
    if (!page && !locked) focus();
  }, [page, locked]);
  useEffect(() => {
    let fn = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (dialog) dismiss();
        else if (immersive) max(false);
        else {
          reset();
          focus();
        }
      }
      if (dialog) {
        if (e.key === "Tab") {
          const ns = Array.from(
            panelRef.current?.querySelectorAll<HTMLElement>(
              "button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled)",
            ) || [],
          ).filter((el) => el.getClientRects().length > 0);
          if (
            ns.length &&
            ((e.shiftKey && document.activeElement === ns[0]) ||
              (!e.shiftKey && document.activeElement === ns.at(-1)))
          ) {
            e.preventDefault();
            ns[e.shiftKey ? ns.length - 1 : 0].focus();
          }
        }
        return;
      }
      if (e.key === "F2") {
        e.preventDefault();
        go(0);
        if (!page && !locked) focus();
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        search.current?.focus();
      }
      if (
        e.key === "Enter" &&
        e.target === document.body &&
        !page &&
        !locked &&
        input.current?.value
      ) {
        e.preventDefault();
        scan(input.current.value);
        return;
      }
      if (
        !page &&
        !locked &&
        e.key.length === 1 &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !["INPUT", "TEXTAREA", "SELECT"].includes(
          (e.target as HTMLElement).tagName,
        ) &&
        /^[a-z0-9]$/i.test(e.key)
      ) {
        input.current?.focus();
      }
    };
    window.addEventListener("keydown", fn);
    return () => window.removeEventListener("keydown", fn);
  });
  function scan(raw: string) {
    const c = raw.trim();
    if (!/^[a-zA-Z0-9_.+/-]{1,64}$/.test(c)) {
      note("请输入有效条码，保留开头的 0");
      focus();
      return;
    }
    if (locked) return;
    beforeInsert();
    if (
      save((d, t) => {
        const p = t.goods.find((p) => p.code === c);
        if (p && ["服务", "课程", "其他"].includes(p.attr))
          throw Error("非实物商品不参与扫码");
        if (!p) {
          const known = d.stock.find((p) => p.code === c);
          t.goods.push(known ? { ...known, book: null } : blank(c));
        }
        t.entries.unshift({
          id: t.entries.length + 1,
          code: c,
          qty: 1,
          time: clock(),
          note: "",
        });
        delete t.marks[c];
      })
    ) {
      reset();
      if (input.current) input.current.value = "";
      focus();
      say("");
      tick((n) => n + 1);
      const viewport = grid.current;
      viewport?.scrollTo(0, 0);
    }
  }
  function change(ids: number[], what: "del" | "back" | number) {
    if (locked) return;
    if (
      save((d, t) => {
        for (const e of t.entries)
          if (ids.includes(e.id)) {
            if (typeof what === "number") {
              if (!Number.isSafeInteger(what) || what < 1 || what > 999999)
                throw Error("本次数量应为 1 至 999999 的整数");
              e.qty = what;
            } else e.del = what === "del";
            delete t.marks[e.code];
          }
      })
    ) {
      if (what === "del")
        note("已删除 " + ids.length + " 笔扫码，可在已删除中恢复", ids);
      if (what === "back") note("已恢复扫码");
      close();
    }
  }
  const summaryHeads = [
    "项目",
    "SKU数",
    "账面件数",
    "实盘件数",
    "差异件数",
    "零售差异金额(元)",
    "进货差异成本(元)",
  ];
  const groups = st.rows.filter((x) => x.diff !== null);
  const subtotal = (name: string, group: Row[]) => {
    const value = (k: "price" | "cost") =>
      group.reduce((s, x) => s + x.diff! * Math.round((x.p[k] || 0) * 100), 0) /
      100;
    const sum = (k: "book" | "actual" | "diff") =>
      group.reduce((s, x) => s + x[k]!, 0);
    return [
      name,
      group.length,
      sum("book"),
      sum("actual"),
      sum("diff"),
      value("price"),
      value("cost"),
    ];
  };
  const totals = [
    subtotal("合计", groups),
    subtotal(
      "盘盈合计",
      groups.filter((x) => x.diff! > 0),
    ),
    subtotal(
      "盘亏合计",
      groups.filter((x) => x.diff! < 0),
    ),
    ...uniq(groups.map((x) => x.p.cat || "未分类")).map((c) =>
      subtotal(
        c,
        groups.filter((x) => (x.p.cat || "未分类") === c),
      ),
    ),
  ];
  const checks = db.checks[source.id];
  let items: Item[] = data
    .filter((a) => a.active)
    .map((a, i) => ({ ...a, idx: i + 1 }));
  const item = (p: Product, i: number): Item => ({
    p,
    idx: i + 1,
    actual: p.book,
    book: p.book,
    diff: null,
    ignored: false,
    active: true,
    state: "",
    last: 0,
    mark: "",
  });
  if (!page)
    items = source.entries.map((e) => ({
      ...bookMap.get(e.code)!,
      idx: e.id,
      e,
    }));
  if (page === 1) items.sort((a, b) => b.last - a.last);
  if (page === 2) items = items.filter((x) => x.p.book !== null);
  if (page === 3) items = db.stock.map(item);
  if (page === 4)
    items = db.history.map((h, i) => ({ ...item(blank(""), i), h }));
  if (page === 5) {
    const byCode = new Map(checks?.map((p) => [p.code, p]));
    items = items
      .filter((x) => !x.ignored)
      .map((x) => ({ ...x, check: byCode.get(x.p.code) }));
    checks?.forEach((p, i) => {
      if (!items.some((x) => x.p.code === p.code))
        items.push({
          ...item(p, 100000 + i),
          actual: null,
          check: p,
          extra: true,
        });
    });
  }
  if (page === 6)
    items = db.moves.map((m, i) => ({ ...item(m.p, db.moves.length - i), m }));
  const cats = uniq(items.map((x) => x.p.cat || "未分类")),
    subs = uniq(
      items
        .filter((x) => (x.p.cat || "未分类") === category)
        .map((x) => x.p.sub),
    );
  const options =
    page === 4
      ? ["全部"]
      : page === 5
        ? ["全部", "仍有差异", "未匹配", "一致"]
        : page === 0
          ? ["全部", "盘盈", "盘亏", "相符", "陌生商品", "已删除"]
          : page === 1
            ? [
                "全部",
                "待核对",
                "盘盈",
                "盘亏",
                "陌生商品",
                "未扫",
                "相符",
                "已更正",
                "已核对",
                "差异商品",
                "账内实物",
                "有实盘",
                "已盘商品",
              ]
            : [
                "全部",
                "标品",
                "非标品",
                "实物",
                "服务",
                "课程",
                "其他",
                "待确认",
              ];
  function result(x: Item) {
    return !checks
      ? "待导入"
      : x.actual === null || x.check?.book == null
        ? "未匹配"
        : x.check.book === x.actual
          ? "一致"
          : "仍有差异";
  }
  function values(x: Item): Record<string, any> {
    const { p, e, h, m, actual, diff } = x;
    if (h) {
      let z = stats(h);
      return Object.fromEntries(
        columns[4].map((c, i) => [
          c,
          [
            h.title,
            h.date,
            h.id,
            h.stage,
            h.entries.filter((e) => !e.del).length,
            z.book,
            z.qty,
            z.issues,
            z.money,
            z.cost,
            "查看",
          ][i],
        ]),
      );
    }
    return {
      序号: x.extra ? "+" : x.idx,
      品名: p.name,
      款号: p.sku,
      条码: p.code,
      品类: [p.cat, p.sub].filter(Boolean).join(" / "),
      零售价: p.price,
      进货价: p.cost,
      会员价: p.member,
      账面数量: x.book,
      实盘数量: actual,
      实际库存: p.book,
      本次数量: e?.qty,
      同码累计: actual,
      当前差异: diff,
      差异: diff,
      差异金额:
        diff === null || p.price === null
          ? null
          : (diff * Math.round(p.price * 100)) / 100,
      差异成本:
        diff === null || p.cost === null
          ? null
          : (diff * Math.round(p.cost * 100)) / 100,
      状态: e?.del ? "已删除" : x.state,
      备注: e?.note || p.note,
      时间: m?.time || e?.time,
      商品类型: p.type,
      属性: p.attr,
      货位: p.loc,
      核对: x.mark || "待核对",
      操作: "",
      处理提示: x.ignored ? "排除" : x.state,
      异常标注: p.flag,
      冻结实盘: actual,
      收银库存: x.check?.book,
      剩余差异:
        actual === null || x.check?.book == null ? null : x.check.book - actual,
      复核结果: result(x),
      变动类型: m?.why.split("·")[0],
      变动前: m?.prev,
      变动后: m?.next,
      变动数量: m && m.next - (m.prev || 0),
      来源单号: m?.source,
      "原因/备注": m?.why,
    };
  }
  const matches = (x: Item, category: string, sub: string, filter: string) => {
    const { p, e, h } = x;
    return (
      (!q ||
        [p.name, p.code, p.sku, p.note, e?.note, p.loc, h?.title, h?.date]
          .join(" ")
          .toLowerCase()
          .includes(q.toLowerCase().trim())) &&
      (!category || (p.cat || "未分类") === category) &&
      (!sub || p.sub === sub) &&
      (!e || !!e.del === (filter === "已删除")) &&
      (filter === "全部" ||
        filter === "已删除" ||
        (page === 5
          ? result(x) === filter
          : filter === "差异商品"
            ? !x.ignored && x.state !== "相符" && x.state !== "未扫"
            : filter === "账内实物"
              ? !x.ignored && x.book !== null
              : filter === "有实盘"
                ? !x.ignored && x.actual !== null
                : filter === "已盘商品"
                  ? x.diff !== null
                  : filter === "待核对"
                    ? !x.mark && !x.ignored && x.state !== "相符"
                    : [x.state, x.mark, p.type, p.attr].includes(filter)))
    );
  };
  const list = items.filter((x) => matches(x, category, sub, filter));
  if (sort)
    list.sort(
      (x, y) =>
        String(values(x)[sort] ?? "").localeCompare(
          String(values(y)[sort] ?? ""),
          "zh-CN",
          { numeric: true },
        ) * (asc ? 1 : -1),
    );
  const limit = 50,
    lastPage = Math.max(Math.ceil(list.length / limit) - 1, 0),
    pos = Math.min(lastPage, offset);
  useEffect(() => {
    grid.current?.scrollTo(0, 0);
  }, [pos, category, filter, q]);
  const cols =
    old && page === 2
      ? columns[2].slice(0, -1)
      : old && page === 0
        ? archiveScan
        : old && page === 1
          ? archiveDiff
          : columns[page].filter(
              (c) =>
                page !== 1 ||
                fin ||
                !["进货价", "差异金额", "差异成本"].includes(c),
            );
  const width = (c: string) => widths[c] || Math.max(78, c.length * 15 + 18);
  function cell(x: Item, c: string, v: any) {
    const { e, p, h, mark } = x,
      detail = () => open("商品详情", p.code, e?.id);
    if (c === "品名")
      return (
        <>
          <button
            className="thumbnail"
            aria-label={"放大图片 " + p.name}
            onClick={(event) => {
              const box = event.currentTarget.getBoundingClientRect();
              origin.current = {
                x: box.left + box.width / 2 - innerWidth / 2,
                y: box.top + box.height / 2 - innerHeight / 2,
                scale: box.width / Math.min(380, innerHeight * 0.55),
              };
              open("商品图片", p.code, e?.id);
            }}
          >
            <Pic p={p} />
            <Maximize2 />
          </button>
          <button className="product" title={p.name} onClick={detail}>
            <span>{p.name}</span>
            {p.loc && !cols.includes("货位") && <Location value={p.loc} />}
          </button>
        </>
      );
    if (c === "条码")
      return (
        <button title={p.code} onClick={detail}>
          <Code code={p.code} />
        </button>
      );
    if (c === "品类")
      return (
        <div className="cat">
          {p.cat}
          <small>{p.sub}</small>
        </div>
      );
    if (c === "状态" || c === "复核结果")
      return <Status state={v} tone={tones[v] || "equal"} />;
    if (c === "本次数量" && e && !locked && !e.del)
      return (
        <div className="step">
          <button
            aria-label="减少"
            disabled={v <= 1}
            onClick={() => change([e.id], v - 1)}
          >
            <Minus />
          </button>
          <input
            key={v}
            style={{
              width: v > 99 ? Math.min(58, String(v).length * 9 + 9) : 31,
            }}
            type="number"
            min="1"
            aria-label={"数量 " + e.id}
            defaultValue={v}
            onFocus={(a) => a.currentTarget.select()}
            onClick={() => open("修改本次数量", p.code, e.id)}
            onKeyDown={(a) => {
              if (a.key === "Escape") {
                a.currentTarget.value = String(v);
                a.stopPropagation();
              }
              if (["Enter", "Escape"].includes(a.key)) a.currentTarget.blur();
            }}
            onBlur={(a) => {
              const n = Number(a.target.value);
              a.target.value = String(v);
              if (n !== v) change([e.id], n);
            }}
          />
          <button aria-label="增加" onClick={() => change([e.id], v + 1)}>
            <Plus />
          </button>
        </div>
      );
    if (c === "操作")
      return h ? (
        <button className="link" onClick={() => go(1, h.id)}>
          查看
        </button>
      ) : frozen ? (
        "只读"
      ) : e?.del ? (
        <button
          disabled={locked}
          className="link"
          onClick={() => change([e.id], "back")}
        >
          恢复
        </button>
      ) : (
        <div className="actions">
          <button
            title="更多操作"
            aria-label="更多操作"
            onClick={() => open("更多操作", p.code, e?.id)}
          >
            <Ellipsis />
          </button>
          {e && !locked && (
            <button
              title="删除该笔"
              onClick={() => open("删除扫码", p.code, e.id)}
            >
              <Trash2 />
            </button>
          )}
        </div>
      );
    if (c === "核对")
      return frozen ? (
        mark || "—"
      ) : x.ignored ? (
        "排除"
      ) : (
        <button className="link" onClick={() => open("核对商品", p.code)}>
          {mark || "核对"}
        </button>
      );
    if (c.includes("差异") && ["当前差异", "差异", "剩余差异"].includes(c))
      return (
        <b className={v > 0 ? "good" : v < 0 ? "bad" : "muted"}>{signed(v)}</b>
      );
    if (c.includes("价") || c.includes("金额") || c.includes("成本"))
      return money(v);
    if (c === "同码累计" || c === "实盘数量")
      return (
        <Tally item={x}>
          <NumberText n={v ?? "—"} />
        </Tally>
      );
    return <span title={String(v ?? "")}>{v || v === 0 ? v : "—"}</span>;
  }
  const [upload, preview] = useState<Product[]>([]),
    [fileName, file] = useState(""),
    [issues, bad] = useState<string[]>([]),
    [busy, wait] = useState(false),
    [image, picture] = useState(""),
    [saleCode, sell] = useState(""),
    [ask, agree] = useState(false),
    [draft, choose] = useState(""),
    [leaf, child] = useState(""),
    [status, setStatus] = useState("全部");
  const generation = useRef(0);
  const panelRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!dialog) return;
    const n = requestAnimationFrame(() =>
      (
        panelRef.current?.querySelector<HTMLElement>("[data-first]") ??
        panelRef.current?.querySelector<HTMLElement>("button")
      )?.focus({ preventScroll: true }),
    );
    return () => cancelAnimationFrame(n);
  }, [dialog]);
  function prepare(s: string) {
    generation.current++;
    wait(false);
    preview([]);
    file("");
    bad([]);
    picture("");
    agree(false);
    choose(category);
    child(sub);
    setStatus(filter);
    sell(r.goods.find((p) => p.attr === "实物")?.code || "");
  }
  function log(t: Round, s: string) {
    t.log.unshift(day() + " " + clock() + " · " + s);
  }
  function update(fn: (d: DB, t: Round) => void, msg: string) {
    if (save(fn, msg)) close();
  }
  function move(d: DB, p: Product, next: number, why: string, source: string) {
    const i = d.stock.findIndex((a) => a.code === p.code),
      prev = d.stock[i]?.book ?? null;
    const current = { ...p, book: next };
    d.moves.unshift({
      p: current,
      prev,
      next,
      why,
      source,
      time: day() + " " + clock(),
    });
    if (i < 0) d.stock.unshift(current);
    else d.stock[i] = current;
  }
  function finish() {
    if (
      save((d, t) => {
        if (
          t.stage !== "已扫完" ||
          stats(t).open.length ||
          t.sales.some((s) => s.status === "挂单")
        )
          throw Error("请先完成核对与挂单处理");
        t.stage = "已结束";
        d.history.unshift(structuredClone(t));
        for (const a of stats(t).rows)
          if (a.actual !== null && a.book !== null)
            move(d, a.p, a.actual, "盘点同步", t.title);
      }, "本轮已冻结并同步实际库存")
    )
      go(4);
  }
  function review(rows: Row[], mark: string) {
    if (frozen) return;
    update((d, t) => {
      for (const x of rows) {
        if (x.ignored) continue;
        if (x.actual === null && mark) {
          if (!ask) throw Error("请先确认未扫商品无货");
          t.zero.push(x.p.code);
        }
        if (mark) t.marks[x.p.code] = mark;
        else delete t.marks[x.p.code];
        log(t, x.p.code + " " + (mark || "撤销标记"));
      }
    }, mark || "已撤销标记");
  }
  async function readFile(f?: File) {
    if (!f) return;
    const turn = ++generation.current;
    wait(true);
    error("");
    bad([]);
    preview([]);
    file(f.name);
    agree(false);
    try {
      const z = await loadSheet(f);
      if (turn !== generation.current) return;
      preview(z.goods);
      bad(z.bad);
    } catch (e) {
      if (turn === generation.current)
        error("读取失败 · " + (e as Error).message);
    } finally {
      if (turn === generation.current) wait(false);
    }
  }
  async function exportData(mode: string) {
    const pack: Sheet[] = [];
    if (mode === "模板")
      pack.push({
        name: "商品明细",
        heads: [
          "条码",
          "商品名称",
          "款号",
          "库存",
          "品类",
          "二级品类",
          "零售价",
          "进货价",
          "会员价",
          "属性",
          "商品类型",
          "货位",
          "备注",
        ],
        rows: demo()
          .slice(0, 3)
          .map((p) => [
            p.code,
            p.name,
            p.sku,
            p.book,
            p.cat,
            p.sub,
            p.price,
            p.cost,
            p.member,
            p.attr,
            p.type,
            p.loc,
            p.note,
          ]),
      });
    else if (mode === "本轮") {
      const rows = data
        .filter((x) => x.active)
        .map((x, i) => ({ ...x, idx: i + 1 }));
      const add = (name: string, heads: string[], items: Item[]) =>
        pack.push({
          name,
          heads,
          rows: items.map((x) => {
            let v = values(x);
            return heads.map((k) => v[k]);
          }),
        });
      pack.push({
        name: "使用说明",
        heads: ["盘点名称", source.title],
        rows: [
          ["日期", source.date],
          ["状态", source.stage],
          ["来源", source.source],
          ["差异", "仅汇总账面与实盘均已核实的实物，缺价不计入金额"],
          ["标记", "已更正仅表示已在外部收银台处理"],
        ],
      });
      add(
        "账面库存",
        "序号 条码 款号 品名 品类 商品类型 属性 账面数量 零售价 会员价 进货价 备注".split(
          " ",
        ),
        rows.filter((x) => x.book !== null),
      );
      add(
        "扫码录入",
        archiveScan.slice(0, -1),
        source.entries
          .slice()
          .reverse()
          .map((e) => ({ ...bookMap.get(e.code)!, idx: e.id, e })),
      );
      add("差异比对", archiveDiff, rows);
      add(
        "异常项",
        archiveDiff,
        rows.filter((x) => !x.ignored && x.state !== "相符"),
      );
      pack.push({
        name: "差异汇总",
        heads: ["差异汇总", "整轮实物", "", "", "", "", ""],
        rows: [summaryHeads, ...totals],
      });
    } else
      pack.push({
        name: pages[page],
        heads: cols,
        rows: list.map((x) => {
          const data = values(x);
          return cols.map((c) => data[c]);
        }),
      });
    try {
      await download(
        mode === "模板"
          ? "盘点导入模板"
          : source.title + "-" + (mode === "本轮" ? "盘点报告" : pages[page]),
        pack,
      );
      note("已生成 Excel");
      if (mode !== "模板") close();
    } catch (e) {
      error(String(e));
    }
  }
  function submitProduct(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget),
      get = (k: string) => String(fd.get(k) ?? "").trim();
    update((d, t) => {
      const p =
        page === 3
          ? d.stock.find((p) => p.code === code)!
          : t.goods.find((p) => p.code === code)!;
      const before = structuredClone(p);
      for (const k of [
        "name",
        "sku",
        "cat",
        "sub",
        "loc",
        "note",
        "flag",
        "type",
        "attr",
      ] as const)
        if (fd.has(k)) p[k] = get(k);
      if (!p.name || !p.cat) throw Error("品名和品类不能为空");
      for (const k of ["price", "cost", "member"] as const)
        if (fd.has(k)) p[k] = get(k) === "" ? null : Number(get(k));
      if (image) p.img = image;
      if (page === 3) {
        const next = Number(get("qty"));
        if (!Number.isSafeInteger(next) || next < 0)
          throw Error("库存需要非负整数");
        move(d, p, next, "手工调整 · " + get("why"), "手动");
      } else {
        if (fd.has("book")) p.book = Number(get("book"));
        if (fd.has("entry")) {
          const a = t.entries.find((e) => e.id === eid)!;
          a.note = get("entry");
        }
        if (
          before.attr !== p.attr &&
          p.attr !== "实物" &&
          t.entries.some((a) => a.code === code && !a.del)
        )
          throw Error("该商品有扫码，请先删除对应流水");
        if (
          ["price", "cost", "book", "attr"].some(
            (k) => p[k as keyof Product] !== before[k as keyof Product],
          )
        )
          delete t.marks[code];
        log(
          t,
          code +
            " 修改 " +
            Object.keys(p)
              .filter(
                (k) => p[k as keyof Product] !== before[k as keyof Product],
              )
              .map((k) =>
                k === "img"
                  ? "商品图"
                  : k +
                    " " +
                    (before[k as keyof Product] ?? "—") +
                    " → " +
                    (p[k as keyof Product] ?? "—"),
              )
              .join("，"),
        );
      }
    }, "已保存");
  }
  function deal(id: number, action: string) {
    save((d, t) => {
      const s = t.sales.find((s) => s.id === id);
      if (!s || s.status !== "挂单") throw Error("挂单状态已改变");
      const a = derive(t).find((x) => x.p.code === s.code)!;
      if (action === "已成交") {
        if (a.actual !== null && a.actual < s.qty)
          throw Error("实盘不足，请先核实");
        s.taken = a.actual !== null;
        delete t.marks[s.code];
      }
      s.status = action;
      log(t, "挂单 " + id + " " + action);
    });
  }
  function setPic(f?: File) {
    if (!f) return;
    if (
      f.size > 250000 ||
      !["image/png", "image/jpeg", "image/webp"].includes(f.type)
    )
      return error("请使用 250 KB 内的 PNG、JPG 或 WebP");
    const reader = new FileReader();
    const turn = generation.current;
    reader.onload = () => {
      if (turn === generation.current) picture(String(reader.result));
    };
    reader.readAsDataURL(f);
  }

  const [railHidden, hideRail] = useState(false);
  const tab = page === 6 ? 3 : page;
  const currentStats = useMemo(
    () => (source === r ? st : stats(r)),
    [source, r, st],
  );
  const totalWidth = cols.reduce((a, c) => a + width(c), 0);
  const initialStage = source.stage === "进行中";

  return (
    <Theme theme={neutralTheme} mode={dark ? "dark" : "light"}>
      <MotionConfig reducedMotion="user" transition={spring}>
        <main
          data-dark={dark}
          data-skin={skin.id}
          data-glass={level}
          style={swatch(skin)}
          className={dense ? "dense" : ""}
          data-focus={immersive}
          data-depth={!!dialog && !anchored(dialog)}
          data-hidden={railHidden}
          onPointerDownCapture={(e) => {
            pointer.current = (e.target as HTMLElement).closest<HTMLElement>(
              "button,input",
            );
          }}
          onKeyDownCapture={() => {
            pointer.current = null;
          }}
          onPointerMove={(e) => {
            if (window.matchMedia("(prefers-reduced-motion: reduce)").matches)
              return;
            const tile = (e.target as HTMLElement).closest<HTMLElement>(
              ".overview,.intake,.breakdown,.rail,.panel.layer",
            );
            if (!tile) return;
            const rect = tile.getBoundingClientRect();
            tile.style.setProperty("--shine", e.clientX - rect.left + "px");
            tile.style.setProperty("--beam", e.clientY - rect.top + "px");
          }}
        >
          <Rail
            hide={() => hideRail(true)}
            hidden={railHidden}
            inactive={!!dialog}
            tab={tab}
            collapsed={folded}
            toggle={toggle}
            dark={dark}
            fishTone={skin.dark ? skin.tint : skin.pane}
            theme={setTheme}
            skins={() => open("切换外观")}
            settings={() => open("偏好设置")}
            go={go}
            openCount={currentStats.open.length}
          />
          <section
            className="workspace"
            inert={!!dialog}
            data-page={page}
            data-folded={folded}
          >
            <div className="heading">
              {railHidden && (
                <button
                  className="restore-rail"
                  aria-label="显示工作台"
                  title="显示工作台"
                  onClick={() => hideRail(false)}
                >
                  <PanelLeftOpen />
                </button>
              )}
              <motion.h1
                key={page}
                transition={{ duration: 0.31, ease: [0.2, 0.86, 0.3, 1] }}
                initial={{ opacity: 0, x: 12 }}
                animate={{ opacity: 1, x: 0 }}
              >
                {pages[page]}
              </motion.h1>
              {page < 3 && (
                <span className="stage" data-active={initialStage}>
                  <i />
                  {source.stage}
                </span>
              )}
              {page >= 2 && page !== 4 && page !== 6 && (
                <button className="batch" onClick={() => open("盘点批次")}>
                  <CalendarDays />
                  {page === 3 ? db.history[0].title : source.title}
                  <ChevronDown />
                </button>
              )}
              {page < 2 && (
                <span className="date">
                  {source.date.replaceAll("-", " / ")}
                </span>
              )}
              <div className="tools">
                {old && (
                  <>
                    <button onClick={() => go(4)}>
                      <ArrowLeft />
                      全部记录
                    </button>
                    {[2, 0, 1, 5].map((i) => (
                      <button
                        key={i}
                        className={page === i ? "chosen" : ""}
                        onClick={() => go(i, archive)}
                      >
                        {pages[i]}
                      </button>
                    ))}
                  </>
                )}
                {!old && page < 2 && !frozen && (
                  <button onClick={() => open("营业与挂单")}>
                    <ShoppingBag />
                    挂单
                    {r.sales.filter((s) => s.status === "挂单").length || ""}
                  </button>
                )}
                {page === 1 && (
                  <button onClick={() => open("差异汇总")}>
                    <ChartPie />
                    汇总
                  </button>
                )}
                {page === 3 && <button onClick={() => go(6)}>变动记录</button>}
                {page === 6 && <button onClick={() => go(3)}>返回库存</button>}
                <button onClick={() => open("导出表格")}>
                  <Download />
                  导出
                </button>
                {page === 2 && !old && (
                  <A primary click={() => open("导入账面")}>
                    导入账面
                  </A>
                )}
                {page === 5 && (
                  <A primary click={() => open("导入复核")}>
                    导入收银库存
                  </A>
                )}
                {!old &&
                  page < 2 &&
                  (frozen ? (
                    <A primary click={() => open("导入账面")}>
                      开启新盘点
                    </A>
                  ) : locked ? (
                    <>
                      <A click={() => open("继续扫码")}>继续扫码</A>
                      <A primary click={() => open("结束盘点")}>
                        结束盘点
                      </A>
                    </>
                  ) : (
                    <A primary click={() => open("扫完核对")}>
                      扫完核对
                    </A>
                  ))}
              </div>
            </div>
            <AnimatePresence initial={false}>
              {page < 2 && (
                <motion.div
                  className="deck"
                  key="controls"
                  initial={{ height: 0, opacity: 0, overflow: "hidden" }}
                  animate={{
                    height: "auto",
                    opacity: 1,
                    transitionEnd: { overflow: "visible" },
                  }}
                  exit={{ height: 0, opacity: 0, overflow: "hidden" }}
                  transition={{ duration: 0.28, ease: [0.16, 0.78, 0.32, 1] }}
                >
                  {!page && !locked && (
                    <form
                      className="intake glass"
                      key="scan"
                      onSubmit={(e) => {
                        e.preventDefault();
                        scan(input.current!.value);
                      }}
                    >
                      <div className="scan-head">
                        <strong>
                          <ScanBarcode />
                          扫码录入
                        </strong>
                        <button
                          className="simulate"
                          type="button"
                          title="模拟扫码"
                          onClick={() => {
                            const next =
                              data.find((x) => !x.ignored && x.state === "未扫")
                                ?.p || r.goods.find((p) => p.attr === "实物");
                            scan(next?.code || "6901082010001");
                          }}
                        >
                          <Play />
                          模拟扫码
                        </button>
                      </div>
                      <div className="scanner">
                        <i
                          className="read-head"
                          key={serial}
                          data-hit={serial > 0}
                          aria-hidden
                        >
                          <ScanBarcode />
                        </i>
                        <input
                          aria-label="扫描条码"
                          autoComplete="off"
                          ref={input}
                          placeholder="扫描或输入商品条码"
                        />
                        <kbd>F2</kbd>
                        <button type="submit">录入</button>
                        <ScanCursor serial={serial} />
                      </div>
                      <div className="scan-tail">
                        <AnimatePresence initial={false} mode="popLayout">
                          <motion.span
                            role="status"
                            key={serial}
                            initial={{ opacity: 0, y: 9 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: -8 }}
                            transition={{ duration: 0.18 }}
                          >
                            {(() => {
                              const e = r.entries.find((e) => !e.del);
                              const x = e && bookMap.get(e.code);
                              return x && e ? (
                                <>
                                  {serial > 0 && (
                                    <CheckCircle2 className="scan-ok" />
                                  )}
                                  <span className="last-label">最近录入</span>
                                  <Pic p={x.p} />
                                  <button
                                    type="button"
                                    onClick={() =>
                                      open("商品详情", e.code, e.id)
                                    }
                                  >
                                    {x.p.name}
                                  </button>
                                  <b>× {e.qty}</b>
                                  {x.actual !== e.qty && (
                                    <small className="repeat">
                                      同码累计 {x.actual}
                                    </small>
                                  )}
                                </>
                              ) : (
                                "等待首次扫码"
                              );
                            })()}
                          </motion.span>
                        </AnimatePresence>
                        <button
                          title={immersive ? "退出专注" : "专注扫码"}
                          type="button"
                          onClick={() => {
                            max(!immersive);
                            focus();
                          }}
                        >
                          <Focus />
                          {immersive ? "退出专注" : "专注扫码"}
                        </button>
                      </div>
                    </form>
                  )}
                  {!immersive && (
                    <Overview
                      info={st}
                      round={source}
                      progress={progress}
                      select={() => open("盘点批次")}
                      jump={jump}
                      show={() => open("品类进度")}
                    />
                  )}
                  {(page !== 0 || locked) && (
                    <div className="glass breakdown" key="audit">
                      <div className="scan-head">
                        <strong>
                          <ChartPie />
                          差异汇总
                        </strong>
                        <button
                          className="simulate"
                          onClick={() => open("差异汇总")}
                        >
                          查看明细
                        </button>
                      </div>
                      <div className="audit-numbers">
                        <button onClick={() => open("差异汇总")}>
                          差异金额
                          <NumberText n={"¥ " + money(st.money)} />
                        </button>
                        <button onClick={() => open("差异汇总")}>
                          差异成本
                          <NumberText n={"¥ " + money(st.cost)} />
                        </button>
                        <button onClick={() => jump("待核对")}>
                          待核对
                          <NumberText n={st.open.length} />
                        </button>
                      </div>
                      <Distribution
                        info={st}
                        jump={jump}
                        active={page === 1 && !q && !category ? filter : ""}
                      />
                    </div>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
            <section className="sheet" key={page + ":" + archive}>
              <div className="bar">
                {page === 4 ? (
                  <b>已归档 · {items.length} 轮</b>
                ) : (
                  <div className="switch">
                    {options
                      .slice(
                        0,
                        page === 1
                          ? 6
                          : page === 0
                            ? 5
                            : page === 5
                              ? 4
                              : page === 4
                                ? 0
                                : 4,
                      )
                      .map((v) => (
                        <button
                          key={v}
                          aria-label={v}
                          aria-pressed={filter === v}
                          className={filter === v ? "on" : ""}
                          onClick={() => {
                            filterBy(v);
                            flip(0);
                          }}
                        >
                          {filter === v && (
                            <motion.i layoutId="selected" className="lens" />
                          )}
                          <span>{v}</span>
                          {page < 2 && (
                            <motion.em
                              className="selection-count"
                              initial={false}
                              aria-hidden={filter !== v}
                              animate={{
                                width:
                                  filter === v
                                    ? String(list.length).length * 8 + 2
                                    : 0,
                                marginLeft: filter === v ? 6 : 0,
                                opacity: filter === v ? 1 : 0,
                              }}
                              transition={{
                                duration: 0.28,
                                ease: [0.2, 0.83, 0.3, 1],
                              }}
                            >
                              {list.length}
                            </motion.em>
                          )}
                        </button>
                      ))}
                  </div>
                )}
                {page === 5 && (
                  <b>
                    {checks
                      ? "剩余 " +
                        items.filter((x) => result(x) !== "一致").length +
                        " 项"
                      : "等待导入更正后的收银库存"}
                  </b>
                )}
                {page === 1 && !frozen && (
                  <button onClick={() => open("批量核对")}>批量核对</button>
                )}
                {page === 1 && !old && (
                  <button
                    className={fin ? "chosen" : ""}
                    onClick={() => finance(!fin)}
                  >
                    财务列
                  </button>
                )}
                <div className="tools">
                  <label className="find">
                    <Search />
                    <input
                      type="search"
                      ref={search}
                      aria-label="搜索"
                      placeholder={
                        page === 4 ? "搜索批次或日期" : "搜索品名、款号、条码"
                      }
                      value={q}
                      onChange={(e) => {
                        query(e.target.value);
                        flip(0);
                      }}
                    />
                  </label>
                  {page !== 4 && (
                    <button
                      className={category || filter !== "全部" ? "chosen" : ""}
                      onClick={() => open("筛选商品")}
                    >
                      <SlidersHorizontal />
                      <span className="filter-caption">
                        {category ||
                          (!options
                            .slice(0, page === 1 ? 6 : 5)
                            .includes(filter)
                            ? filter
                            : "筛选")}
                      </span>
                      <ChevronDown />
                    </button>
                  )}
                  <button
                    title="表格密度"
                    aria-pressed={dense}
                    onClick={() => density(!dense)}
                  >
                    <Settings2 />
                  </button>
                </div>
              </div>
              <div
                className={"grid " + (cols[1] === "品名" ? "pin" : "")}
                ref={grid}
                style={
                  {
                    "--min": totalWidth + "px",
                  } as React.CSSProperties
                }
              >
                <table aria-label={pages[page]}>
                  <colgroup>
                    {cols.map((c) => (
                      <col
                        key={c}
                        style={{ width: (100 * width(c)) / totalWidth + "%" }}
                      />
                    ))}
                  </colgroup>
                  <thead>
                    <tr>
                      {cols.map((c) => (
                        <th key={c}>
                          <button
                            title={"按" + c + "排序"}
                            onClick={() => {
                              direction(c !== sort || !asc);
                              order(c);
                              flip(0);
                            }}
                          >
                            {c}
                            {sort === c ? (asc ? " ↑" : " ↓") : ""}
                          </button>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody key={filter + category + sub}>
                    {list.slice(pos * limit, (pos + 1) * limit).map((x) => {
                      const v = values(x);
                      return (
                        <tr
                          data-code={x.p.code}
                          data-row={x.idx}
                          key={x.idx + "-" + x.p.code}
                          className={
                            serial > 0 &&
                            !page &&
                            x.e?.id === source.entries[0]?.id
                              ? "fresh"
                              : ""
                          }
                        >
                          {cols.map((c) => (
                            <td key={c} data-col={c}>
                              <div
                                className={"val " + (x.e?.del ? "deleted" : "")}
                              >
                                {cell(x, c, v[c])}
                              </div>
                            </td>
                          ))}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {!list.length && (
                  <div className="empty">
                    <PackageOpen />
                    {items.length ? "没有符合条件的记录" : "暂无记录"}
                    <A click={reset}>清除筛选</A>
                  </div>
                )}
              </div>
              <footer>
                共 {list.length} 条
                {page < 2 && (
                  <>
                    <i />
                    已盘 {st.done} / {st.total} 款<i />
                    未扫 {st.total - st.done} 款
                  </>
                )}
                {page === 1 && !options.slice(0, 6).includes(filter) && (
                  <b className="scope">{filter}</b>
                )}
                {(q || category || filter !== "全部" || sort) && (
                  <button className="link" onClick={reset}>
                    重置
                  </button>
                )}
                <div className="tools">
                  <button
                    aria-label="上一页"
                    disabled={!pos}
                    onClick={() => flip(pos - 1)}
                  >
                    <ChevronLeft />
                  </button>
                  {pos + 1} / {lastPage + 1}
                  <button
                    aria-label="下一页"
                    disabled={pos === lastPage}
                    onClick={() => flip(pos + 1)}
                  >
                    <ChevronRight />
                  </button>
                </div>
              </footer>
            </section>
          </section>
          <AnimatePresence>
            {dialog && dialog !== "商品图片" && (
              <motion.div
                className={
                  "veil " +
                  (dialog === "切换外观"
                    ? "skin-veil"
                    : anchored(dialog)
                      ? "local-veil"
                      : "depth-veil")
                }
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: dialog === "商品详情" ? 0.24 : 0.15 }}
                onMouseDown={(e) => {
                  if (e.target === e.currentTarget) dismiss();
                }}
              >
                <Surface
                  key={dialog}
                  panelRef={panelRef}
                  title={dialog}
                  origin={anchor.current}
                  close={dismiss}
                  error={err}
                >
                  {panel()}
                </Surface>
              </motion.div>
            )}
          </AnimatePresence>
          <AnimatePresence>
            {dialog === "商品图片" && product && (
              <motion.div
                role="dialog"
                aria-modal="true"
                aria-label="商品图片"
                className="veil zoom"
                ref={panelRef as React.RefObject<HTMLDivElement>}
                onMouseDown={(e) => {
                  if (e.target === e.currentTarget) close();
                }}
                initial={{
                  backgroundColor: "rgba(14,26,46,0)",
                  backdropFilter: "blur(0px)",
                }}
                animate={{
                  backgroundColor: "rgba(14,26,46,.35)",
                  backdropFilter: "blur(14px)",
                }}
                exit={{
                  backgroundColor: "rgba(14,26,46,0)",
                  backdropFilter: "blur(0px)",
                }}
                transition={{ duration: 0.27 }}
              >
                <motion.button
                  aria-label="关闭"
                  className="enlarged"
                  onClick={close}
                  initial={origin.current}
                  animate={{ x: 0, y: 0, scale: 1 }}
                  exit={origin.current}
                  transition={{
                    type: "spring",
                    damping: 31,
                    stiffness: 310,
                    mass: 0.9,
                  }}
                >
                  <Pic p={product} />
                </motion.button>
                <motion.div
                  className="caption glass"
                  initial={{ y: 18, opacity: 0 }}
                  animate={{ y: 0, opacity: 1 }}
                  exit={{ y: 12, opacity: 0 }}
                >
                  <div>
                    <b>{product.name}</b>
                    <small>
                      {product.sku}　{product.code}
                    </small>
                  </div>
                  <button onClick={() => open("商品详情", product.code, eid)}>
                    商品详情
                  </button>
                  <button title="关闭图片" onClick={close}>
                    <X />
                  </button>
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>
          <AnimatePresence>
            {toast && !dialog && (
              <motion.div
                role="status"
                className="toast"
                initial={{ opacity: 0, y: 18 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 12 }}
              >
                {toast}
                {undo.length > 0 && (
                  <button onClick={() => change(undo, "back")}>
                    <RotateCcw />
                    撤销
                  </button>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </main>
      </MotionConfig>
    </Theme>
  );
  function panel() {
    const actions = (name: string, action: () => void, off = false) => (
      <div className="row end">
        <A click={close}>取消</A>
        <A primary click={action} disabled={off}>
          {name}
        </A>
      </div>
    );
    const confirm = (s: string) => (
      <label className="confirm">
        <input
          type="checkbox"
          checked={ask}
          onChange={(e) => agree(e.target.checked)}
        />
        {s}
      </label>
    );
    const contents = (...fields: (string | number)[]) => (
      <div className="facts">
        {fields.map((f, i) => (
          <div key={i}>{f}</div>
        ))}
      </div>
    );
    const heading = selected && (
      <div className="focusproduct">
        <Pic p={selected.p} />
        <div>
          <h2>{selected.p.name}</h2>
          {selected.p.sku} · {selected.p.code}
        </div>
        <span className={"badge " + tones[selected.state]}>
          {selected.state}
        </span>
      </div>
    );
    switch (dialog) {
      case "品类进度":
        return <CategoryProgress info={st} jump={jump} />;
      case "切换外观":
        return (
          <SkinPicker
            active={skin}
            preview={previewSkin}
            level={level}
            previewGlass={previewGlass}
            cancel={close}
            apply={() => {
              localStorage.setItem("skin-" + dark, skin.id);
              localStorage.theme = dark ? "dark" : "light";
              localStorage.setItem("yl-glass", String(level));
              setGlass(level);
              setSkin(skin);
              close();
            }}
          />
        );
      case "更多操作": {
        if (!product) return null;
        return (
          <div className="option-menu">
            <div className="menu-head">
              <Pic p={product} />
              <div>
                <strong>{product.name}</strong>
                <small>{product.sku || code}</small>
              </div>
            </div>
            <button onClick={() => open("商品详情", code, eid)}>
              <PencilLine />
              商品详情
            </button>
            {ent && !locked && (
              <button
                aria-label="修改本次数量"
                onClick={() => open("修改本次数量", code, eid)}
              >
                <Hash />
                修改本次数量<b>{ent.qty}</b>
              </button>
            )}
            <button
              onClick={() => {
                const rc = anchor.current.thumb?.getBoundingClientRect();
                if (rc)
                  origin.current = {
                    x: rc.left + rc.width / 2 - innerWidth / 2,
                    y: rc.top + rc.height / 2 - innerHeight / 2,
                    scale: rc.width / Math.min(380, innerHeight * 0.55),
                  };
                open("商品图片", code, eid);
              }}
            >
              <Image />
              查看大图
            </button>
            <button
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(code);
                  copyStatus("已复制");
                } catch {
                  copyStatus(code);
                }
              }}
            >
              {copied === "已复制" ? <Check /> : <Copy />}
              {copied || "复制条码"}
            </button>
            {ent && !locked && (
              <button
                className="danger"
                onClick={() => open("删除扫码", code, eid)}
              >
                <Trash2 />
                删除该笔扫码
              </button>
            )}
          </div>
        );
      }
      case "修改本次数量":
        return ent && selected && !locked ? (
          <Quantity
            entry={ent}
            item={selected}
            apply={(n) => change([eid], n)}
          />
        ) : null;
      case "偏好设置":
        return (
          <Preferences
            skin={skin}
            dense={dense}
            density={density}
            open={open}
          />
        );
      case "恢复演示数据":
        return (
          <>
            <p>本浏览器里的所有演示轮次、库存调整和导入内容都会被清空。</p>
            {actions("确认重置", () => {
              if (
                save((d) => {
                  const v = d.revision;
                  Object.assign(d, seed(), { revision: v });
                })
              )
                go(0);
            })}
          </>
        );
      case "删除扫码":
      case "删除陌生商品": {
        const ids = eid
          ? [eid]
          : r.entries.filter((x) => x.code === code && !x.del).map((x) => x.id);
        const protectedRow = r.sales.some(
          (s) => s.code === code && s.status !== "已取消",
        );
        return (
          <>
            {heading}
            <p>
              {eid
                ? "将移除第 " + eid + " 笔的 " + ent?.qty + " 件。"
                : "将移除本轮此条码的全部 " + ids.length + " 笔扫码。"}
              保留商品资料，可从「筛选 · 已删除」恢复。
            </p>
            {protectedRow && <p className="warn">存在营业记录，暂不能删除。</p>}
            {actions(
              "确认删除",
              () => change(ids, "del"),
              protectedRow || locked,
            )}
          </>
        );
      }
      case "筛选商品":
        return (
          <>
            <div className="filter-label">
              <h3>状态</h3>
              <small>
                匹配{" "}
                <NumberText
                  n={
                    items.filter((x) => matches(x, draft, leaf, status)).length
                  }
                />{" "}
                条
              </small>
            </div>
            <div className="chips status-chips">
              {options.map((v) => (
                <button
                  aria-pressed={status === v}
                  className={status === v ? "chosen" : ""}
                  key={v}
                  onClick={() => setStatus(v)}
                >
                  {v}
                </button>
              ))}
            </div>
            <h3>品类</h3>
            <div className="chips category-chips">
              {["", ...cats].map((v) => (
                <button
                  key={v}
                  aria-pressed={draft === v}
                  className={draft === v ? "chosen" : ""}
                  onClick={() => {
                    choose(v);
                    child("");
                  }}
                >
                  {v || "全部品类"}
                </button>
              ))}
            </div>
            {draft && (
              <motion.div
                initial={{ opacity: 0, y: -5 }}
                animate={{ opacity: 1, y: 0 }}
                className="chips leaf-chips"
              >
                <span>二级品类</span>
                {uniq(
                  items
                    .filter((x) => (x.p.cat || "未分类") === draft)
                    .map((x) => x.p.sub),
                ).map((v) => (
                  <button
                    aria-pressed={v === leaf}
                    className={v === leaf ? "chosen" : ""}
                    key={v}
                    onClick={() => child(v === leaf ? "" : v)}
                  >
                    {v}
                  </button>
                ))}
              </motion.div>
            )}
            <div className="row end">
              <A
                click={() => {
                  reset();
                  close();
                }}
              >
                清空筛选
              </A>
              <A
                primary
                click={() => {
                  cat(draft);
                  subcat(leaf);
                  filterBy(status);
                  flip(0);
                  close();
                }}
              >
                应用筛选
              </A>
            </div>
          </>
        );
      case "盘点批次":
        return (
          <>
            <p>
              {source.source} · {source.date}
            </p>
            {page !== 3 && !old && !frozen && (
              <form
                className="editor"
                onSubmit={(e) => {
                  e.preventDefault();
                  const fd = new FormData(e.currentTarget);
                  update((d, t) => {
                    t.title = String(fd.get("title")).trim();
                    t.date = String(fd.get("date"));
                    if (!t.title) throw Error("请输入名称");
                  }, "已更新");
                }}
              >
                <label>
                  盘点名称
                  <input
                    required
                    maxLength={32}
                    name="title"
                    defaultValue={r.title}
                  />
                </label>
                <label>
                  日期
                  <input
                    type="date"
                    name="date"
                    required
                    defaultValue={r.date}
                  />
                </label>
                <button className="submit">保存信息</button>
              </form>
            )}
            {db.history.map((a) => (
              <button
                key={a.id}
                className="listbtn"
                onClick={() => go(page === 5 ? 5 : 1, a.id)}
              >
                {a.title}
                <span>{a.date} · 已结束</span>
              </button>
            ))}
            <A click={() => open("导入账面")}>导入新账面</A>
            <A click={() => open("操作记录")}>操作记录</A>
          </>
        );
      case "操作记录":
        return (
          <>
            {source.log.length ? (
              <ol className="event-log">
                {source.log.map((s, i) => {
                  const split = s.indexOf(" · ");
                  return (
                    <li key={i}>
                      {split >= 0 ? (
                        <>
                          <time>{s.slice(0, split)}</time>
                          {s.slice(split + 3)}
                        </>
                      ) : (
                        s
                      )}
                    </li>
                  );
                })}
              </ol>
            ) : (
              <p>本轮暂无变更记录</p>
            )}
          </>
        );
      case "扫完核对":
        return (
          <>
            <p>
              暂停扫码并进入核对。还有 {st.total - st.done}{" "}
              款未扫，不会自动计为零。核对途中可以继续扫码。
            </p>
            {actions("进入核对", () => {
              if (
                save((d, t) => {
                  t.stage = "已扫完";
                })
              )
                go(1);
            })}
          </>
        );
      case "继续扫码":
        return (
          <>
            <p>解除本轮扫码锁定，已核对项在数量变化后需要重新核对。</p>
            {actions("继续扫码", () => {
              if (
                save((d, t) => {
                  t.stage = "进行中";
                })
              )
                go(0);
            })}
          </>
        );
      case "结束盘点": {
        const n = r.sales.filter((s) => s.status === "挂单").length;
        return n ? (
          <>
            <p>还有 {n} 笔挂单没有处理。</p>
            <A primary click={() => open("营业与挂单")}>
              处理挂单
            </A>
          </>
        ) : st.open.length ? (
          <>
            <p>还有 {st.open.length} 项待核对，请先确认实盘和差异。</p>
            <A
              primary
              click={() => {
                go(1);
                filterBy("待核对");
              }}
            >
              查看待核对
            </A>
          </>
        ) : (
          <>
            <p>
              将冻结「{r.title}
              」并归档。已核实的账内实物将按实盘同步到实际库存，陌生商品单独保存在本轮记录。结束后不可修改。
            </p>
            {contents("实盘件数", st.qty, "差异商品", st.issues)}
            {actions("确认结束盘点", finish)}
          </>
        );
      }
      case "差异汇总":
        return (
          <>
            <Recap st={st} source={source} />
            <div className="report-switch">
              <Segments
                id="汇总视图"
                tabs={["明细表", "品类对比"]}
                index={summaryView}
                select={setSummaryView}
              />
              <span>
                已盘 {st.done} 款 · {totals.length - 3} 个品类
              </span>
            </div>
            {summaryView === 1 ? (
              <Comparison totals={totals} jump={jump} />
            ) : (
              <div className="sum">
                <table>
                  <thead>
                    <tr>
                      {summaryHeads.map((c) => (
                        <th key={c}>{c}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody key={filter + category + sub}>
                    {totals.map((r, i) => (
                      <tr key={i}>
                        {r.map((c, j) => (
                          <td
                            key={j}
                            className={
                              j >= 4
                                ? Number(c) < 0
                                  ? "bad"
                                  : Number(c) > 0
                                    ? "good"
                                    : ""
                                : ""
                            }
                          >
                            {j === 0 ? (
                              <button
                                className="report-link"
                                title={"查看" + c + "对应商品"}
                                onClick={() =>
                                  jump(
                                    i === 1
                                      ? "盘盈"
                                      : i === 2
                                        ? "盘亏"
                                        : "已盘商品",
                                    i >= 3 ? String(c) : "",
                                  )
                                }
                              >
                                {c}
                                <ArrowUpRight />
                              </button>
                            ) : j >= 5 ? (
                              money(Number(c))
                            ) : j === 4 ? (
                              signed(Number(c))
                            ) : (
                              c
                            )}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="summary-tail">
              <p>未扫、陌生商品和非实物不计入差额，缺价项不计入对应金额。</p>
              <button className="soft" onClick={() => exportData("本轮")}>
                <FileDown />
                导出本轮完整报告
              </button>
            </div>
          </>
        );
      case "批量核对": {
        const pending = list.filter(
            (x) => !x.ignored && !x.mark && x.state !== "相符",
          ),
          missing = pending.filter((x) => x.actual === null);
        return (
          <>
            <p>
              当前筛选共 {pending.length} 项待核对，含 {missing.length}{" "}
              项未扫。不会替你标记「已更正」。
            </p>
            <div className="short">
              {pending.map((a) => (
                <div className="listbtn" key={a.p.code}>
                  {a.p.name} · {a.p.sku}
                  <b>
                    {a.state} {signed(a.diff)}
                  </b>
                </div>
              ))}
            </div>
            {!!missing.length &&
              confirm("已逐项确认这批未扫商品确实无货，同意实盘记为 0")}
            {actions(
              "确认核对 " + pending.length + " 项",
              () => review(pending, "已核对"),
              !pending.length || (!!missing.length && !ask),
            )}
          </>
        );
      }
      case "核对商品":
      case "标记更正":
      case "撤销标记": {
        if (!selected) return null;
        const a = selected;
        if (dialog === "标记更正")
          return (
            <>
              {heading}
              <p>
                仅在真实收银台完成调整后标记。保留原始差异，不改变账面、实盘或实际库存。
              </p>
              {confirm("我已在收银台完成更正")}
              {actions("确认已更正", () => review([a], "已更正"), !ask)}
            </>
          );
        if (dialog === "撤销标记")
          return (
            <>
              {heading}
              <p>撤销「{a.mark}」并回到待核对，数量不变。</p>
              {actions("确认撤销", () => review([a], ""))}
            </>
          );
        return (
          <>
            {heading}
            <div className="stat-ribbon">
              <div>
                <span>账面数量</span>
                <b>{a.book ?? "未匹配"}</b>
              </div>
              <div>
                <span>实盘数量</span>
                <b>{a.actual ?? "未核实"}</b>
              </div>
              <div>
                <span>当前差异</span>
                <b className={tones[a.state]}>{signed(a.diff)}</b>
              </div>
            </div>
            {contents(
              "差异金额",
              money(values({ ...a, idx: 0 }).差异金额),
              "异常标注",
              a.p.flag || "无",
              "处理提示",
              a.actual === null
                ? "核实是否缺货"
                : a.book === null
                  ? "补全商品资料"
                  : "核对数量及收银记录",
            )}
            {a.actual === null && confirm("已核实无货，将实盘记为 0")}
            <div className="row">
              {a.mark ? (
                <A click={() => open("撤销标记", code)}>撤销标记</A>
              ) : (
                <A
                  primary
                  disabled={a.actual === null && !ask}
                  click={() => review([a], "已核对")}
                >
                  确认核对
                </A>
              )}
              {a.actual !== null &&
                a.mark !== "已更正" &&
                a.state !== "相符" && (
                  <A click={() => open("标记更正", code)}>收银台已更正</A>
                )}
            </div>
            <A click={() => open("商品详情", code)}>查看或补充商品资料</A>
            {a.book === null && !locked && (
              <button
                className="bad"
                onClick={() => open("删除陌生商品", code)}
              >
                删除本轮全部同码流水
              </button>
            )}
          </>
        );
      }
      case "商品详情": {
        const p = product || items.find((x) => x.p.code === code)?.p;
        if (!p) return null;
        const allow =
          page === 3 ||
          (!frozen && page <= 2 && !ent?.del && (!locked || page === 1));
        const stockMode = page === 3,
          recheck = page === 5;
        const receipt = checks?.find((x) => x.code === code);
        const valid =
          qtyDraft !== "" && Number.isSafeInteger(+qtyDraft) && +qtyDraft >= 0;
        const leftCount = stockMode
          ? p.book
          : recheck
            ? selected?.actual
            : selected?.book;
        const rightCount = stockMode
          ? valid
            ? +qtyDraft
            : null
          : recheck
            ? receipt?.book
            : selected?.actual;
        const delta = stockMode
          ? valid
            ? +qtyDraft - (p.book || 0)
            : null
          : recheck
            ? receipt?.book == null || selected?.actual == null
              ? null
              : receipt.book - selected.actual
            : (selected?.diff ?? null);
        return (
          <>
            <div className="inspector">
              <PhotoStage
                origin={anchor.current}
                category={[p.cat, p.sub].filter(Boolean).join(" / ")}
                upload={allow ? setPic : undefined}
                changed={!!image}
                code={p.code}
                barcode={<Code code={p.code} />}
                caption={
                  <>
                    <h3>{p.name}</h3>
                    <p>
                      {p.sku || "款号待补充"} {p.loc && "　·　" + p.loc}
                    </p>
                  </>
                }
              >
                <Pic p={image ? { ...p, img: image } : p} />
              </PhotoStage>
              <form
                id="product-form"
                className="detail-form"
                onSubmit={submitProduct}
                onChange={() => edit(true)}
                onInvalid={(e) => {
                  const el = e.target as HTMLInputElement,
                    group = el.closest<HTMLElement>("[data-pane]");
                  if (group?.hidden) {
                    e.preventDefault();
                    selectPane(Number(group.dataset.pane));
                    requestAnimationFrame(() => {
                      el.focus();
                      el.reportValidity();
                    });
                  }
                }}
              >
                {page !== 6 && (
                  <div className="stat-ribbon">
                    <div>
                      <span>
                        {stockMode
                          ? "调整前"
                          : recheck
                            ? "冻结实盘"
                            : "账面数量"}
                      </span>
                      <b>{leftCount ?? "—"}</b>
                    </div>
                    <div>
                      <span>
                        {stockMode
                          ? "调整后"
                          : recheck
                            ? "收银库存"
                            : "实盘数量"}
                      </span>
                      <NumberText n={rightCount ?? "—"} />
                    </div>
                    <div>
                      <span>
                        {stockMode
                          ? "本次调整"
                          : recheck
                            ? "剩余差异"
                            : "当前差异"}
                      </span>
                      <b className={delta ? (delta > 0 ? "good" : "bad") : ""}>
                        {signed(delta)}
                      </b>
                      {page < 3 && selected && (
                        <small className={tones[selected.state]}>
                          {selected.state}
                        </small>
                      )}
                    </div>
                    {leftCount != null && rightCount != null && (
                      <PairBars before={leftCount} after={rightCount} />
                    )}
                  </div>
                )}
                <Segments
                  id="商品字段"
                  tabs={[
                    "基本资料",
                    stockMode ? "库存调整" : "价格与库存",
                    "备注与标注",
                  ]}
                  index={pane}
                  select={(i) => {
                    setPaneDirection(i > pane ? 1 : -1);
                    selectPane(i);
                  }}
                />
                <div className="form-panes" data-dir={paneDirection}>
                  {[0, 1, 2].map((i) => (
                    <section
                      className="editor"
                      key={i}
                      data-pane={i}
                      hidden={pane !== i}
                    >
                      {(
                        [
                          ["name", "品名"],
                          ["sku", "款号"],
                          ["cat", "品类"],
                          ["sub", "二级品类"],
                          ["price", "零售价"],
                          ["cost", "进货价"],
                          ["member", "会员价"],
                          ["loc", "货位"],
                          ["note", "商品备注"],
                          ["flag", "异常标注"],
                        ] as const
                      )
                        .filter((_, idx) => Math.floor(idx / 4) === i)
                        .map(([k, v]) => (
                          <label key={k}>
                            {v}
                            <input
                              disabled={!allow}
                              maxLength={70}
                              name={k}
                              defaultValue={p[k] ?? ""}
                              required={k === "name" || k === "cat"}
                              {...(["price", "cost", "member"].includes(k)
                                ? { type: "number", min: 0, step: 0.01 }
                                : {})}
                            />
                          </label>
                        ))}
                      {i === 0 &&
                        (["type", "attr"] as const).map((k) => (
                          <label key={k}>
                            {k === "type" ? "商品类型" : "属性"}
                            <select
                              disabled={!allow}
                              name={k}
                              defaultValue={p[k]}
                            >
                              {uniq([
                                p[k],
                                ...(k === "type"
                                  ? ["标品", "非标品"]
                                  : ["实物", "服务", "课程", "其他"]),
                                "待确认",
                              ]).map((s) => (
                                <option key={s}>{s}</option>
                              ))}
                            </select>
                          </label>
                        ))}
                      {i === 1 && page === 2 && (
                        <label>
                          账面数量
                          <input
                            name="book"
                            type="number"
                            required
                            disabled={!allow}
                            defaultValue={p.book ?? ""}
                          />
                        </label>
                      )}
                      {i === 2 && ent && (
                        <label>
                          流水备注
                          <input
                            name="entry"
                            disabled={!allow}
                            defaultValue={ent.note}
                          />
                        </label>
                      )}
                      {i === 1 && page === 3 && (
                        <>
                          <label>
                            实际库存
                            <input
                              name="qty"
                              type="number"
                              min={0}
                              required
                              value={qtyDraft}
                              onChange={(e) => setDraftQty(e.target.value)}
                            />
                          </label>
                          <label>
                            调整原因
                            <input required name="why" />
                          </label>
                        </>
                      )}
                      {i === 1 && page === 2 && (
                        <label>
                          导入原值
                          <input
                            disabled
                            value={
                              (source.original.find((a) => a.code === code)
                                ?.book ?? "—") + " 件"
                            }
                          />
                        </label>
                      )}
                      {i === 1 && page < 2 && (
                        <div className="wide detail-footnote">
                          差异金额　
                          {selected?.diff == null || p.price === null
                            ? "—"
                            : "¥ " +
                              money(
                                (selected.diff * Math.round(p.price * 100)) /
                                  100,
                              )}
                          　·　按已保存的零售价计算
                        </div>
                      )}
                    </section>
                  ))}
                </div>
                <div className="detail-footnote">
                  {!allow
                    ? "只读记录"
                    : dirty || image
                      ? "有未保存的修改"
                      : stockMode
                        ? "调整后将记录库存变动"
                        : ent
                          ? "第 " +
                            ent.id +
                            " 笔扫码　·　" +
                            ent.time +
                            "　·　" +
                            ent.qty +
                            " 件"
                          : "商品资料"}{" "}
                  {page < 3 && selected?.mark && "　·　" + selected.mark}
                </div>
              </form>
            </div>
            <div className="inspector-actions">
              {discard ? (
                <>
                  <span role="alert">
                    <TriangleAlert />
                    放弃未保存的修改？
                  </span>
                  <button
                    className="soft"
                    onClick={() => confirmDiscard(false)}
                  >
                    继续编辑
                  </button>
                  <button
                    className="solid destructive"
                    onClick={() => deferred.current?.()}
                  >
                    放弃修改
                  </button>
                </>
              ) : (
                <>
                  {!page && !locked && ent && !ent.del && (
                    <button
                      className="delete-link"
                      onClick={() =>
                        tryLeave(() => open("删除扫码", code, eid))
                      }
                    >
                      <Trash2 />
                      删除该笔扫码
                    </button>
                  )}
                  <i />
                  {page === 1 && !frozen && (
                    <button
                      className="soft"
                      onClick={() => tryLeave(() => open("核对商品", code))}
                    >
                      核对商品
                    </button>
                  )}
                  <button className="soft" onClick={dismiss}>
                    {allow ? "取消" : "返回列表"}
                  </button>
                  {allow && (
                    <button type="submit" form="product-form" className="solid">
                      保存修改
                    </button>
                  )}
                </>
              )}
            </div>
          </>
        );
      }
      case "营业与挂单":
        return (
          <>
            <p>
              挂单不扣库存。确认成交后扣减账面，已盘过的商品同时扣减实盘，未扫商品保留未核实状态。
            </p>
            <form
              className="editor"
              onSubmit={(e) => {
                e.preventDefault();
                const qty = Number(new FormData(e.currentTarget).get("qty"));
                save((d, t) => {
                  t.sales.unshift({
                    id: t.sales.length + 1,
                    code: saleCode,
                    qty,
                    taken: false,
                    status: "挂单",
                  });
                  log(t, "挂单 " + saleCode + " × " + qty);
                });
              }}
            >
              <label className="wide">
                商品
                <select
                  required
                  value={saleCode}
                  onChange={(e) => sell(e.target.value)}
                >
                  {r.goods
                    .filter((p) => p.attr === "实物" && p.book !== null)
                    .map((p) => (
                      <option key={p.code} value={p.code}>
                        {p.name} · {p.sku} · {p.code}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                数量
                <input
                  type="number"
                  min={1}
                  max={99999}
                  name="qty"
                  required
                  defaultValue={1}
                />
              </label>
              <button className="submit">新增挂单</button>
            </form>
            {r.sales.map((s) => (
              <div className="listbtn" key={s.id}>
                #{s.id} {bookMap.get(s.code)?.p.name} × {s.qty}
                {s.status === "挂单" ? (
                  <>
                    <A click={() => deal(s.id, "已取消")}>取消挂单</A>
                    <A primary click={() => deal(s.id, "已成交")}>
                      确认成交
                    </A>
                  </>
                ) : (
                  s.status
                )}
              </div>
            ))}
          </>
        );
      case "导出表格":
        return (
          <>
            <button
              className="export-option"
              onClick={() => exportData("表格")}
              aria-label={"导出当前列表 · " + list.length + " 行"}
            >
              <FileSpreadsheet />
              <span>
                <b>当前列表 · {list.length} 行</b>
                <small>按现有筛选导出全部页</small>
              </span>
              <Download />
            </button>
            {[0, 1, 2, 5].includes(page) && (
              <button
                className="export-option"
                aria-label="导出本轮完整报告"
                onClick={() => exportData("本轮")}
              >
                <FileDown />
                <span>
                  <b>本轮完整报告</b>
                  <small>含库存、扫码和差异等 6 张表</small>
                </span>
                <Download />
              </button>
            )}
            <small className="detail-footnote">
              Excel 工作簿 · 条码以文本格式保留
            </small>
          </>
        );
      case "导入账面":
      case "导入复核": {
        const check = dialog === "导入复核",
          pristine = db.revision === 0 && r.source === "示例账面.xlsx",
          active = !check && r.stage !== "已结束" && !pristine;
        return (
          <>
            <p>
              {check
                ? "对比「" +
                  source.title +
                  "」的冻结实盘。收银库存减去冻结实盘得到剩余差异，不会修改历史。"
                : "首张工作表需含条码和库存。请使用测试数据，条码列务必设为文本。"}
            </p>
            <label
              className="drop"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                readFile(e.dataTransfer.files[0]);
              }}
            >
              <FileSpreadsheet />
              {busy ? "正在读取…" : fileName || "选择或拖入 .xlsx 文件"}
              <input
                type="file"
                accept=".xlsx"
                onChange={(e) => readFile(e.target.files?.[0])}
              />
            </label>
            <div className="row">
              <button className="link" onClick={() => exportData("模板")}>
                下载模板
              </button>
              <button
                className="link"
                disabled={busy}
                onClick={() => {
                  bad([]);
                  error("");
                  file("示例.xlsx");
                  preview(
                    check
                      ? st.rows
                          .filter((x) => x.actual !== null)
                          .map((x, i) => ({
                            ...x.p,
                            book: x.actual! + (i === 0 ? 1 : 0),
                          }))
                      : demo().slice(0, 6),
                  );
                }}
              >
                {check ? "模拟收银回传" : "使用示例账面"}
              </button>
            </div>
            {!!issues.length && (
              <p className="bad">
                发现 {issues.length} 处错误，整批未写入。
                {issues.slice(0, 4).join("；")}
              </p>
            )}
            {!!upload.length && (
              <>
                <b>预览 · {upload.length} 款</b>
                <div className="short">
                  {upload.map((p) => (
                    <div className="listbtn" key={p.code}>
                      {p.code} · {p.name}
                      <b>{p.book} 件</b>
                    </div>
                  ))}
                </div>
              </>
            )}
            {!check && pristine && confirm("替换初始示例数据，开启新的盘点")}{" "}
            {active && (
              <p className="warn">
                当前盘点尚未结束。可以预览，请先归档当前轮次再新建。
              </p>
            )}
            {check &&
              checks &&
              confirm("替换这次复核的收银对照表，冻结实盘保持不变")}
            <form
              className="editor"
              onSubmit={(e) => {
                e.preventDefault();
                const fd = new FormData(e.currentTarget);
                if (
                  save((d, t) => {
                    if (check) d.checks[source.id] = upload;
                    else {
                      if (t.stage !== "已结束" && !(pristine && ask))
                        throw Error("仍有活动轮次");
                      const title = String(fd.get("title")).trim();
                      if (!title) throw Error("请输入名称");
                      d.round = create(
                        upload.map((p) => {
                          const found = d.stock.find((a) => a.code === p.code);
                          return found
                            ? { ...p, pic: found.pic, img: found.img }
                            : p;
                        }),
                        t.id + 1,
                        title,
                        String(fd.get("date")),
                        fileName,
                      );
                    }
                  })
                ) {
                  go(check ? 5 : 0, check ? source.id : 0);
                  note(check ? "复核已更新" : "新一轮盘点已开始");
                }
              }}
            >
              {!check && (
                <>
                  <label>
                    盘点名称
                    <input
                      required
                      name="title"
                      defaultValue={"门店盘点 " + (r.id + 1)}
                      maxLength={32}
                    />
                  </label>
                  <label>
                    盘点日期
                    <input
                      required
                      type="date"
                      name="date"
                      defaultValue={day()}
                    />
                  </label>
                </>
              )}
              <button
                disabled={
                  busy ||
                  !upload.length ||
                  !!issues.length ||
                  active ||
                  (!check && pristine && !ask) ||
                  (check && !!checks && !ask)
                }
                className="submit wide"
              >
                {check ? "确认对比" : "确认开始盘点"}
              </button>
            </form>
          </>
        );
      }
    }
  }
}
createRoot(document.getElementById("root")!).render(<App />);

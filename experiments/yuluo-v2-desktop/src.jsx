import React, { useState as state, useRef, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { Theme } from "@astryxdesign/core/theme";
import { neutralTheme } from "@astryxdesign/theme-neutral/built";
import { Button } from "@astryxdesign/core/Button";
import { Badge } from "@astryxdesign/core/Badge";
import { TextInput } from "@astryxdesign/core/TextInput";
import {
  Table,
  TableHeader,
  TableHeaderCell,
  TableBody,
  TableRow,
  TableCell,
} from "@astryxdesign/core/Table";
import "@astryxdesign/theme-neutral/fonts.css";
import "@astryxdesign/core/reset.css";
import "@astryxdesign/core/astryx.css";
import { motion, AnimatePresence, MotionConfig } from "motion/react";
import {
  ScanBarcode,
  Layers,
  ClipboardCheck,
  BookOpen,
  Clock3,
  PackageOpen,
  FileCheck2,
  Plus,
  Import,
  ChevronRight,
  ChevronLeft,
  ChevronDown,
  Check,
  X,
  ArrowDownToLine,
  FileSpreadsheet,
  PanelLeft,
  Undo2,
  Trash2,
  Pencil,
  Pause,
  Play,
  RotateCcw,
  SlidersHorizontal,
  AlertCircle,
  ArrowUpDown,
  Volume2,
  VolumeX,
  History,
  Box,
  ScanLine,
  CirclePlay,
  Search,
  MoreHorizontal,
  Receipt,
  ArrowRight,
  CloudCheck,
  Bookmark,
  FolderClosed,
} from "lucide-react";
import JsBarcode from "jsbarcode";
import "@astryxdesign/theme-neutral/theme.css";
import "./style.css";
import {
  date,
  time,
  uid,
  sum,
  fmt,
  cash,
  sign,
  assert,
  qty,
  seeds,
  make,
  fresh,
  rows,
  change,
  log,
  scan,
  edit,
  settle,
  finish,
  compare,
} from "./model.js";
import { download, parse, exportBook } from "./excel.js";
const key = "ylv2-desk-r3",
  safe = () => {
    try {
      return JSON.parse(localStorage.getItem(key)) || fresh();
    } catch {
      return fresh();
    }
  };
const nav = [
  ["现场盘点", ScanBarcode],
  ["差异核对", ClipboardCheck],
  ["挂单管理", Receipt],
  ["账面库存", BookOpen],
  ["实际库存", Layers],
  ["盘点记录", History],
  ["更正复核", FileCheck2],
];
const btn = (t, click, I, variant = "secondary", off = false) => (
  <Button
    className={variant === "primary" ? "act accent" : "act"}
    type="button"
    size="lg"
    label={t}
    onClick={click}
    icon={I ? <I size={16} /> : undefined}
    variant={variant}
    isDisabled={off}
  />
);
const primary = (t, f, I, off) => btn(t, f, I, "primary", off);
const mini = (t, f, I, off = false) => (
  <button
    type="button"
    className="mini"
    title={t}
    aria-label={t}
    onClick={(e) => {
      e.stopPropagation();
      f();
    }}
    disabled={off}
  >
    <I size={16} />
  </button>
);
const link = (t, f) => (
  <button
    type="button"
    className="link"
    onClick={(e) => {
      e.stopPropagation();
      f();
    }}
  >
    {t}
  </button>
);
const label = (t, v) => (
  <span
    className={
      "pill " +
      (v ||
        (["盘亏", "剩余差异"].includes(t)
          ? "red"
          : [
                "盘盈",
                "挂单中",
                "陌生",
                "未扫",
                "待核实",
                "最新表缺失",
                "最新表新增",
              ].includes(t)
            ? "amber"
            : ["相符", "已成交", "已更正", "已核对", "一致", "已结束"].includes(
                  t,
                )
              ? "green"
              : "gray"))
    }
  >
    {t}
  </span>
);
const delta = (n) => (
  <b className={n > 0 ? "up" : n < 0 ? "down" : ""}>{sign(n)}</b>
);
const title = (p) => (
  <div className="name">
    <strong>{p.name}</strong>
    <small>{[p.sku, p.sub].filter(Boolean).join(" · ") || p.code}</small>
  </div>
);
const segments = (list, value, onChange) => (
  <div className="segments">
    {list.map((t) => (
      <button
        key={t}
        className={t === value ? "chosen" : ""}
        onClick={() => onChange(t)}
      >
        {t}
      </button>
    ))}
  </div>
);
const dropdown = (a, v, set, name) => (
  <div className="select">
    <select aria-label={name} value={v} onChange={(e) => set(e.target.value)}>
      {a.map((t) => (
        <option key={t}>{t}</option>
      ))}
    </select>
    <ChevronDown size={14} />
  </div>
);
const field = (t, n, v = "", type = "text", props = {}) => (
  <label className="field">
    {t}
    <input name={n} defaultValue={v ?? ""} type={type} {...props} />
  </label>
);
const amount = (n = 1, min = 1) =>
  field("数量（件）", "n", n, "number", { required: true, min, step: 1 });
const line = (t, v) => (
  <div className="line">
    <span>{t}</span>
    <strong>{v ?? "—"}</strong>
  </div>
);
function Code({ code }) {
  let el = useRef();
  useEffect(() => {
    try {
      JsBarcode(el.current, code, {
        height: 38,
        width: 2,
        displayValue: false,
        margin: 3,
      });
    } catch {}
  }, [code]);
  return (
    <div className="barcode">
      <svg ref={el} />
      <div>{code}</div>
    </div>
  );
}
function Grid({
  heads,
  data,
  render,
  open,
  empty = "没有符合条件的记录",
  current,
  resetKey = "",
}) {
  const [page, set] = state(0);
  let max = Math.max(1, Math.ceil(data.length / 50)),
    i = Math.min(page, max - 1);
  useEffect(() => set(0), [resetKey]);
  return (
    <>
      <div className="tableBox">
        <Table density="balanced" hasHover>
          <TableHeader>
            <TableRow isHeaderRow>
              {heads.map((h, j) => (
                <TableHeaderCell scope="col" key={j}>
                  {h}
                </TableHeaderCell>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.slice(i * 50, i * 50 + 50).map((r, k) => (
              <TableRow
                key={r.id || r.code || k}
                className={
                  (r.del ? "del " : "") +
                  (open ? "pointer " : "") +
                  (current && current === (r.id || r.code) ? "selected" : "")
                }
                onClick={open ? () => open(r) : undefined}
              >
                {render(r, k + i * 50).map((v, j) => (
                  <TableCell key={j}>{v ?? "—"}</TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {!data.length && (
        <div className="empty">
          <FolderClosed size={26} />
          {empty}
        </div>
      )}
      <div className="foot">
        共 {data.length} 条<span />
        {mini("上一页", () => set(i - 1), ChevronLeft, i === 0)}
        {i + 1} / {max}
        {mini("下一页", () => set(i + 1), ChevronRight, i + 1 >= max)}
      </div>
    </>
  );
}
function Dialog({ m, close, save }) {
  let ref = useRef();
  useEffect(() => {
    ref.current.showModal();
    return () => ref.current?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={m.wide ? "wide" : ""}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <motion.form
        initial={{ opacity: 0, y: 12, scale: 0.99 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.18 }}
        onSubmit={(e) => {
          e.preventDefault();
          save(new FormData(e.currentTarget));
        }}
      >
        <div className="dhead">
          <h2>{m.title}</h2>
          {mini("关闭", close, X)}
        </div>
        <div className="dbody">
          {m.body}
          {m.error && (
            <p className="err" role="alert">
              {m.error}
            </p>
          )}
        </div>
        <div className="dfoot">
          <button type="button" onClick={close} className="cancel">
            {m.submit ? "取消" : "关闭"}
          </button>
          {m.submit && (
            <button type="submit" className="mainbtn">
              {m.submit}
            </button>
          )}
        </div>
      </motion.form>
    </dialog>
  );
}
function Drop({ review, onRead, onSample }) {
  const input = useRef(),
    [drag, set] = state(false);
  return (
    <div
      className={"drop " + (drag ? "drag" : "")}
      onDragOver={(e) => {
        e.preventDefault();
        set(true);
      }}
      onDragLeave={() => set(false)}
      onDrop={(e) => {
        e.preventDefault();
        set(false);
        onRead(e.dataTransfer.files[0]);
      }}
    >
      <FileSpreadsheet size={32} />
      <h3>{review ? "拖入最新收银台 Excel" : "拖入京东账面 Excel"}</h3>
      <p>
        {review
          ? "按条码对比已冻结的实盘，单独保存每次复核结果。"
          : "读取首张工作表，预览后确认。只使用测试文件。"}
      </p>
      <div className="actions">
        {primary("选择 .xlsx 文件", () => input.current.click(), Import)}
        {btn("使用示例表", onSample)}
      </div>
      <input
        hidden
        type="file"
        accept=".xlsx"
        ref={input}
        onChange={(e) => {
          onRead(e.target.files[0]);
          e.target.value = "";
        }}
      />
    </div>
  );
}
function App() {
  const [s, setS] = state(safe),
    [v, V] = state(0),
    [m, M] = state(null),
    [toast, T] = state(""),
    [q, Q] = state(""),
    [f, F] = state("全部"),
    [cat, C] = state("全部品类"),
    [sub, S] = state("全部子类"),
    [loc, L] = state("全部货位"),
    [sort, O] = state(false),
    [picked, P] = state(""),
    [hist, H] = state(""),
    [tab, A] = state("商品明细"),
    [fold, B] = state(false),
    [sound, U] = state(false),
    [checkId, K] = state(""),
    [saved, D] = state(true),
    [demo, G] = state(null),
    [busy, W] = state(false);
  const timer = useRef(),
    input = useRef(),
    num = useRef(),
    audio = useRef();
  const r = s.r,
    open = r?.phase === "扫码中",
    rs = r ? rows(r) : [],
    known = rs.filter((p) => !p.service && !p.unknown),
    todo = rs.filter((p) => p.pending),
    miss = rs.filter((p) => p.status === "未扫"),
    holds = r?.holds.filter((h) => h.status === "挂单中") || [],
    done = known.filter(
      (p) => p.count != null && (!p.book ? p.zero || p.count > 0 : true),
    ).length,
    total = known.length,
    units = sum(rs, (p) => (p.service ? 0 : p.count)),
    by = new Map(rs.map((p) => [p.code, p])),
    h = s.history.find((x) => x.id === hist) || s.history[0],
    checks = s.checks.filter((x) => x.round === h?.id),
    latest = checks.find((x) => x.id === checkId) || checks[0];
  const tell = (t) => {
    T(t);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => T(""), 2800);
  };
  const reset = () => {
    Q("");
    F("全部");
    C("全部品类");
    S("全部子类");
    L("全部货位");
    O(false);
    P("");
    A("商品明细");
  };
  function go(i) {
    reset();
    V(i);
    M(null);
    document.querySelector(".canvas")?.scrollTo(0, 0);
  }
  function focus() {
    if (v === 0 && open) input.current?.focus({ preventScroll: true });
  }
  useEffect(() => {
    if (!m) focus();
  }, [m, v, open]);
  function commit(x, msg) {
    try {
      if (!demo) localStorage.setItem(key, JSON.stringify(x));
      D(true);
    } catch {
      D(false);
    }
    setS(x);
    M(null);
    if (msg) tell(msg);
  }
  function err(e) {
    let t = e.message || "操作失败";
    if (m) M({ ...m, error: t });
    else tell(t);
  }
  function tx(fn, msg) {
    try {
      let x = structuredClone(s);
      fn(x.r, x);
      commit(x, msg);
      return true;
    } catch (e) {
      err(e);
      return false;
    }
  }
  const modal = (title, body, submit, run, wide = false) =>
    M({ title, body, submit, run, wide });
  const pick = (p) => (
    <label className="field">
      选择商品
      <select name="code" defaultValue={p?.code}>
        {known.map((x) => (
          <option key={x.code} value={x.code}>
            {x.name} · {x.code}
          </option>
        ))}
      </select>
    </label>
  );
  function play(unknown) {
    if (!sound) return;
    try {
      let ctx = (audio.current ??= new AudioContext());
      let o = ctx.createOscillator(),
        a = ctx.createGain();
      o.frequency.value = unknown ? 270 : 840;
      o.connect(a);
      a.connect(ctx.destination);
      a.gain.value = 0.035;
      o.start();
      o.stop(ctx.currentTime + 0.1);
    } catch {}
  }
  function enter(code, n = 1) {
    let p;
    if (
      tx((x) => {
        p = scan(x, code, n);
      })
    ) {
      reset();
      P(p.code);
      play(p.unknown);
      tell((p.unknown ? "陌生码已保留" : p.name) + "  +" + n);
      if (input.current) {
        input.current.value = "";
        num.current.value = 1;
        focus();
      }
    }
  }
  function editEvent(e) {
    modal(
      "修改本次数量",
      <>
        <h3>{by.get(e.code)?.name}</h3>
        {line("扫码时间", e.at)}
        {amount(e.n)}
        <p>修改会同步更新实盘与差异，原核对标记将失效。</p>
      </>,
      "保存修改",
      (a) => tx((x) => edit(x, e.id, qty(a.n, 1), false), "本次数量已更新"),
    );
  }
  function remove(e) {
    let run = () =>
      tx(
        (x) => edit(x, e.id, e.n, !e.del),
        e.del ? "已恢复流水" : "已撤销，可在已撤销中恢复",
      );
    if (e.del) run();
    else
      modal(
        "撤销本笔扫码",
        <p>
          {by.get(e.code)?.name} · 本笔 {e.n} 件将从累计中移除，可恢复。
        </p>,
        "确认撤销",
        run,
      );
  }
  function hold(p) {
    modal(
      "新建挂单",
      <>
        {pick(p)}
        {amount()}
        {field("备注", "note")}
        <p>挂单不扣库存，确认成交后才记录销售。</p>
      </>,
      "保存挂单",
      (a) =>
        tx((x) => {
          x.holds.unshift({
            ...a,
            n: qty(a.n, 1),
            id: uid(),
            at: time(),
            status: "挂单中",
          });
          log(x, "创建挂单", a.code + " × " + a.n);
        }, "挂单已保存"),
    );
  }
  function mark(p, d, msg) {
    tx((x) => {
      x.marks[p.code] = { ...x.marks[p.code], ...d };
      log(x, msg, p.code);
    }, msg);
  }
  function markFixed(p) {
    modal(
      p.fixed ? "撤销更正标记" : "收银台已更正",
      <>
        <h3>{p.name}</h3>
        {line("原始差异", delta(p.diff))}
        <p>
          {p.fixed
            ? "只撤销本地更正标记，已核对状态保留。"
            : "请确认已经在收银台处理。保留原始差异，不会写回收银台。"}
        </p>
      </>,
      p.fixed ? "撤销标记" : "确认已更正",
      () =>
        mark(
          p,
          p.fixed ? { fixed: false } : { fixed: true, ok: true },
          p.fixed ? "已撤销更正" : "已标记更正",
        ),
    );
  }
  function resolve(p) {
    modal(
      "处理陌生商品",
      <>
        <Code code={p.code} />
        {line("本轮已扫", p.count + " 件")}
        <div className="stack">
          {btn("关联账面商品", () =>
            modal(
              "关联账面商品",
              <>
                {pick()}
                <p>本轮该码流水将合并到目标商品，保留原始条码。</p>
              </>,
              "确认关联",
              (a) =>
                tx((x) => {
                  x.aliases[p.code] = a.code;
                  x.events.forEach((e) => {
                    if (e.code === p.code) {
                      e.raw ??= e.code;
                      e.code = a.code;
                    }
                  });
                  change(x, a.code);
                  log(x, "关联陌生码", p.code + " → " + a.code);
                }, "已关联，未重复计数"),
            ),
          )}
          {btn("补录新商品", () =>
            modal(
              "新商品建档",
              <>
                {field("商品名称", "name", "", "text", { required: true })}
                {field("款号", "sku")}
                {field("品类", "cat")}
                {field("零售价", "price", "", "number", {
                  min: 0,
                  step: ".01",
                })}
                <p>
                  请确认原账面没有该商品，以账面 0
                  建档，数量保留并进入盘盈核对。
                </p>
              </>,
              "确认原账面为零",
              (a) =>
                tx((x) => {
                  assert(a.name.trim(), "请输入商品名称");
                  Object.assign(
                    x.items.find((t) => t.code === p.code),
                    {
                      ...a,
                      cat: a.cat || "未分类",
                      price: a.price ? +a.price : null,
                      unknown: false,
                      book: 0,
                    },
                  );
                  change(x, p.code);
                  log(x, "陌生码建档", p.code);
                }, "新商品已建档"),
            ),
          )}
          {btn(
            "撤销该码全部流水",
            () =>
              modal(
                "撤销该码全部流水",
                <p>本轮将撤销 {p.count} 件。可以在扫码流水中恢复。</p>,
                "撤销全部",
                () =>
                  tx((x) => {
                    x.events
                      .filter((e) => e.code === p.code)
                      .forEach((e) => (e.del = true));
                    log(x, "撤销陌生商品", p.code);
                  }, "流水已撤销"),
              ),
            Trash2,
            "destructive",
          )}
        </div>
      </>,
    );
  }
  function review(p) {
    if (p.unknown) return resolve(p);
    if (p.count == null)
      return modal(
        "现场确认无货",
        <>
          <h3>{p.name}</h3>
          <p>
            应有 {p.expected} 件。仅在所有货位已核实无货时确认，实盘将记为 0。
          </p>
        </>,
        "确认无货并核对",
        () => mark(p, { zero: true, ok: true }, "已核实为零"),
      );
    mark(
      p,
      { ok: !p.ok, fixed: false },
      p.ok ? "已撤销核对及更正标记" : "已核对",
    );
  }
  function details(p, readonly = false) {
    modal(
      readonly ? "历史商品明细" : "商品详情",
      <>
        <h3>{p.name}</h3>
        <Code code={p.code} />
        {line("款号 / 货位", [p.sku, p.loc].filter(Boolean).join(" · "))}
        {line("原账面 / 已售", fmt(p.book) + " / " + fmt(p.sales))}
        {line("应有 / 实盘", fmt(p.expected) + " / " + fmt(p.count))}
        {line("差异金额", cash(p.amount))}
        {line("零售 / 进货", cash(p.price) + " / " + cash(p.cost))}
        {readonly ? (
          <>
            {line("标注", p.flag)}
            {line("备注", p.note)}
          </>
        ) : (
          <>
            {field("核对备注", "note", p.note)}
            <label className="field">
              标注
              <select name="flag" defaultValue={p.flag || ""}>
                <option value="">无</option>
                {[
                  "特别标注",
                  "疑似卖出",
                  "回架核对",
                  "少货待查",
                  "多货待查",
                  "待确认",
                ].map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </label>
            <label className="tick">
              <input
                type="checkbox"
                name="partial"
                defaultChecked={!!p.partial}
              />
              货位覆盖不完整，保留长期库存
            </label>
            <div className="actions">
              {p.pending &&
                btn(
                  p.unknown
                    ? "处理陌生码"
                    : p.count == null
                      ? "确认无货"
                      : "核对",
                  () => review(p),
                )}
              {p.diff != null &&
                !!p.diff &&
                btn(p.fixed ? "撤销更正" : "标记已更正", () => markFixed(p))}
            </div>
          </>
        )}
      </>,
      readonly ? null : "保存备注与范围",
      (a) =>
        mark(
          p,
          { note: a.note, flag: a.flag, partial: !!a.partial },
          "备注与范围已保存",
        ),
    );
  }
  function closeRound() {
    if (open) return pause();
    let ok = rs.filter((p) => p.eligible).length;
    if (holds.length || todo.length)
      return modal(
        "仍有事项待处理",
        <>
          {line("待确认挂单", holds.length)}
          {line("未核实的商品", miss.length)}
          {line("其他待核对", todo.length - miss.length)}
        </>,
        holds.length ? "处理挂单" : "查看待核对",
        () => {
          go(holds.length ? 2 : 1);
          F(holds.length ? "挂单中" : "待核对");
        },
      );
    modal(
      "结束盘点并归档",
      <>
        <h3>{r.name}</h3>
        {line("实盘件数", units)}
        {line("同步至实际库存", ok + " 款")}
        {line("保留原库存", rs.length - ok + " 款")}
        <p>本轮实盘、账面、差异和操作记录将冻结。结束后可拖入最新账面复核。</p>
      </>,
      "确认结束盘点",
      () => {
        if (tx((_, x) => finish(x), "归档完成")) {
          H(r.id);
          go(5);
        }
      },
    );
  }
  function pause() {
    tx((x) => {
      x.phase = open ? "已扫完" : "扫码中";
      log(x, x.phase, x.name);
    });
    go(open ? 1 : 0);
    if (open) F("待核对");
  }
  async function output(mode = "盘点报告", a = r, data) {
    try {
      await download(mode, a, data);
      tell("已生成 " + mode + ".xlsx");
    } catch (e) {
      err(e);
    }
  }
  function importBox() {
    modal(
      "导入新账面",
      <>
        <Drop onRead={(file) => read(file)} onSample={() => sample(false)} />
        {link("下载京东格式示例", () => output("账面模板", null, seeds()))}
        <p>开始新轮次时，原轮次会存入草稿，保留所有流水。实际库存不受影响。</p>
      </>,
    );
  }
  async function sample(check) {
    const src = check
      ? h.frozen
          .filter((p) => !p.unknown)
          .map((p, i) => ({
            ...p,
            book: (p.count ?? p.book) + (i === 1 ? 1 : 0),
          }))
      : seeds();
    const data = await exportBook("账面模板", null, src);
    await read(
      new File([data], check ? "复核样例.xlsx" : "账面样例.xlsx"),
      check,
    );
  }
  async function read(file, check = false) {
    if (!file || busy) return;
    W(true);
    try {
      assert(
        /\.xlsx$/i.test(file.name) && file.size < 16 * 1024 * 1024,
        "请使用小于 16 MB 的 .xlsx 文件",
      );
      let list = await parse(await file.arrayBuffer(), check);
      if (check) {
        let result = compare(h.frozen, list),
          id = uid();
        K(id);
        F("全部");
        Q("");
        tx((_, x) => {
          x.checks.unshift({
            id,
            round: h.id,
            when: date() + " " + time(),
            file: file.name,
            result,
          });
        }, "复核完成，历史实盘未修改");
        return;
      }
      modal(
        "确认账面导入",
        <>
          <h3>{file.name}</h3>
          {line("有效商品", list.length + " 款")}
          {line("账面库存", fmt(sum(list, (x) => x.book)) + " 件")}
          {line("服务项目", list.filter((x) => x.service).length + " 款")}
          {line(
            "零售价或成本缺失",
            list.filter((x) => x.price == null || x.cost == null).length +
              " 款",
          )}
          {field("盘点名称", "name", "门店例行盘点", "text", {
            required: true,
          })}
          {field("盘点日期", "day", date(), "date", { required: true })}
          <Grid
            data={list}
            heads={["商品", "条码", "账面"]}
            render={(p) => [p.name, p.code, p.book]}
          />
          {r && <p>「{r.name}」将存为草稿，当前长期库存保持不变。</p>}
        </>,
        "确认导入",
        (a) => {
          assert(a.name.trim(), "请输入盘点名称");
          tx((x, z) => {
            if (x) z.drafts.unshift(x);
            z.r = make(a.name, a.day, list, file.name);
          }, "新轮次已创建");
          go(0);
        },
        true,
      );
    } catch (e) {
      let t = e.message || "无法读取 Excel";
      if (m) M({ ...m, error: t });
      else modal("文件未导入", <p className="err">{t}</p>);
    } finally {
      W(false);
    }
  }

  function update(p, stock) {
    modal(
      stock ? "维护实际库存" : "修改本轮账面",
      <>
        <h3>{p.name}</h3>
        {field("商品名称", "name", p.name, "text", { required: true })}
        <div className="two">
          {field("款号", "sku", p.sku)}
          {field("货位", "loc", p.loc)}
          {field("一级品类", "cat", p.cat)}
          {field("二级品类", "sub", p.sub)}
          {field("零售价", "price", p.price, "number", { min: 0, step: "any" })}
          {field("进货价", "cost", p.cost, "number", { min: 0, step: "any" })}
          {field("会员价", "member", p.member, "number", {
            min: 0,
            step: "any",
          })}
          {field(
            stock ? "实际库存" : "账面数量",
            "n",
            stock ? p.actual : p.book,
            "number",
            { required: true, min: 0, step: stock ? 1 : "0.001" },
          )}
        </div>
        {field("修改原因", "reason", "", "text", { required: true })}
        <p>
          {stock
            ? "只调整长期库存，已结束盘点保留原值。"
            : "只改变本轮账面，撤销受影响的核对状态。"}
        </p>
      </>,
      "保存修改",
      (a) =>
        tx((x, z) => {
          assert(a.reason.trim() && a.name.trim(), "请填写名称和修改原因");
          let t = (stock ? z.stock : x.items).find((t) => t.code === p.code),
            before = stock ? t.actual : t.book;
          for (let k of ["name", "sku", "loc", "cat", "sub"]) t[k] = a[k];
          for (let k of ["price", "cost", "member"])
            t[k] = a[k] === "" ? null : +a[k];
          if (stock) {
            t.actual = qty(a.n);
            t.origin = "手动调整";
            t.day = date();
            z.changes.unshift({
              code: t.code,
              name: t.name,
              before,
              after: t.actual,
              day: t.day,
              reason: a.reason,
            });
          } else {
            assert(+a.n >= p.sales, "账面数量不能低于已售数量");
            t.book = +a.n;
            change(x, p.code);
            log(
              x,
              "编辑账面",
              p.code +
                " · " +
                [
                  "name",
                  "sku",
                  "book",
                  "cat",
                  "sub",
                  "loc",
                  "price",
                  "cost",
                  "member",
                ]
                  .filter((k) => String(p[k] ?? "") !== String(t[k] ?? ""))
                  .map(
                    (k) =>
                      ({
                        name: "品名",
                        sku: "货号",
                        book: "账面",
                        cat: "品类",
                        sub: "子类",
                        loc: "货位",
                        price: "零售价",
                        cost: "进价",
                        member: "会员价",
                      })[k] +
                      " " +
                      (p[k] ?? "—") +
                      " → " +
                      (t[k] ?? "—"),
                  )
                  .join("，") +
                " · " +
                a.reason,
            );
          }
        }, "修改已保存"),
    );
  }
  function draft() {
    modal(
      "切换盘点草稿",
      <div className="stack">
        {s.drafts.map((d) => (
          <button
            className="draft"
            key={d.id}
            onClick={() => {
              tx((a, z) => {
                z.r = z.drafts.find((t) => t.id === d.id);
                z.drafts = z.drafts.filter((t) => t.id !== d.id);
                if (a) z.drafts.unshift(a);
              }, "草稿已切换");
              go(0);
            }}
          >
            {d.name} · {d.day} · {d.events.length} 笔 <ChevronRight size={14} />
          </button>
        ))}
      </div>,
    );
  }
  function trail(list) {
    return (
      <Grid
        heads={["时间", "操作", "详情"]}
        data={list}
        render={(x) => [x.at, x.action, x.note]}
      />
    );
  }
  const search = (
    <div className="search">
      <TextInput
        type="search"
        label="查找商品"
        isLabelHidden
        placeholder="搜索名称、款号、条码"
        value={q}
        onChange={Q}
      />
    </div>
  );
  const match = (p) =>
    [p.name, p.code, p.sku, p.loc, p.cat, p.sub, p.note, p.flag].some((t) =>
      t?.toLowerCase().includes(q.trim().toLowerCase()),
    ) &&
    (cat === "全部品类" || p.cat === cat) &&
    (sub === "全部子类" || p.sub === sub) &&
    (loc === "全部货位" || p.loc === loc);
  function filters(list, types = [], location = false) {
    let options = (k) => [
      ...new Set(
        list
          .filter((x) => k !== "sub" || cat === "全部品类" || x.cat === cat)
          .map((x) => x[k])
          .filter(Boolean),
      ),
    ];
    return (
      <div className="tools">
        {search}
        {types.length > 0 && dropdown(types, f, F, "状态")}
        {dropdown(
          ["全部品类", ...options("cat")],
          cat,
          (t) => {
            C(t);
            S("全部子类");
          },
          "品类",
        )}
        {cat !== "全部品类" &&
          dropdown(["全部子类", ...options("sub")], sub, S, "子类")}
        {location && dropdown(["全部货位", ...options("loc")], loc, L, "货位")}
        {(q || cat !== "全部品类" || f !== "全部" || loc !== "全部货位") &&
          link("重置筛选", reset)}
      </div>
    );
  }
  const resetKey = [q, f, cat, sub, loc, v, tab].join("|");
  const status = (p) =>
    p.fixed
      ? label("已更正")
      : p.ok
        ? label("已核对")
        : p.pending
          ? label("待核对", "amber")
          : label(p.status);
  function scanView() {
    let events = r.events.filter((e) => {
      let p = by.get(e.code) || r.items.find((x) => x.code === e.code);
      return (
        match(p) &&
        (f === "全部" ||
          (f === "已撤销"
            ? e.del
            : f === "陌生"
              ? p.unknown && !e.del
              : !e.del))
      );
    });
    let current =
      by.get(picked) || by.get(r.events.find((e) => !e.del)?.code) || known[0];
    let progress = total ? Math.round((done * 100) / total) : 0;
    return (
      <>
        <div className="metrics">
          <div className="progress">
            <small>
              已盘商品 <span>{progress}%</span>
            </small>
            <strong>
              {done}
              <em> / {total} 款</em>
            </strong>
            <div className="track">
              <motion.i animate={{ width: progress + "%" }} />
            </div>
          </div>
          {[
            [units, "实盘件数", "件"],
            [r.events.filter((x) => !x.del).length, "有效扫码", "笔"],
            [miss.length, "未扫商品", "款"],
            [todo.length - miss.length, "待核对异常", "款"],
          ].map(([n, t, k], i) => (
            <button
              key={t}
              onClick={() => {
                if (i < 2) {
                  reset();
                  F("有效");
                } else {
                  go(1);
                  F(i === 2 ? "未扫" : "异常");
                }
              }}
            >
              <small>
                {t}
                {i >= 2 && <ChevronRight size={14} />}
              </small>
              <motion.strong
                key={n}
                initial={{ opacity: 0.7, y: 3 }}
                animate={{ opacity: 1, y: 0 }}
                className={i === 3 && n ? "warn" : ""}
              >
                {n}
                <em> {k}</em>
              </motion.strong>
            </button>
          ))}
        </div>
        <div className="station">
          {open ? (
            <>
              <form
                className="scan"
                onSubmit={(e) => {
                  e.preventDefault();
                  enter(input.current.value, +num.current.value);
                }}
              >
                <div className="scanField">
                  <ScanBarcode size={23} />
                  <input
                    aria-label="扫码条码"
                    ref={input}
                    autoComplete="off"
                    placeholder="扫描或输入条码，回车录入"
                    required
                  />
                  <kbd>↵</kbd>
                </div>
                <label className="stepper">
                  <button
                    type="button"
                    aria-label="减一"
                    onClick={() => {
                      num.current.value = Math.max(1, +num.current.value - 1);
                      focus();
                    }}
                  >
                    −
                  </button>
                  <input
                    aria-label="本次数量"
                    type="number"
                    min="1"
                    required
                    defaultValue="1"
                    ref={num}
                  />
                  <button
                    type="button"
                    aria-label="加一"
                    onClick={() => {
                      num.current.value = +num.current.value + 1;
                      focus();
                    }}
                  >
                    +
                  </button>
                </label>
                <button className="mainbtn" type="submit">
                  录入
                </button>
                {btn(
                  "手动追加",
                  () =>
                    modal(
                      "手动追加",
                      <>
                        {pick(current)}
                        {amount()}
                      </>,
                      "追加",
                      (a) => enter(a.code, qty(a.n, 1)),
                    ),
                  Plus,
                )}
                {mini(
                  sound ? "关闭提示音" : "开启提示音",
                  () => U(!sound),
                  sound ? Volume2 : VolumeX,
                )}
              </form>
              <div className="samples">
                <span>试扫</span>
                {[
                  ["鞋", 9],
                  ["羽毛球", 10],
                  ["运动袜", 11],
                  ["陌生码", -1],
                ].map(([n, i]) => (
                  <button
                    key={n}
                    onClick={() =>
                      enter(i < 0 ? "0099123456789" : seeds()[i].code)
                    }
                  >
                    {n}
                  </button>
                ))}
              </div>
            </>
          ) : (
            <div className="bar">
              <b>已暂停扫码，可核对差异或继续录入</b>
              {primary("继续扫码", pause, Play)}
            </div>
          )}
        </div>
        <div className="panel">
          <div className="bar">
            <h2>
              扫码流水 <small>{r.events.length} 笔</small>
            </h2>
            {segments(["全部", "有效", "陌生", "已撤销"], f, F)}
          </div>
          {filters(rs)}
          <Grid
            resetKey={resetKey}
            heads={[
              "商品 / 款号",
              "扫码时间",
              "本次",
              "累计",
              "应有",
              "差异",
              "状态",
              "操作",
            ]}
            current={
              r.events.find((e) => e.code === current?.code && !e.del)?.id
            }
            data={events}
            open={(e) => {
              P(e.code);
              details(
                by.get(e.code) || r.items.find((x) => x.code === e.code),
                !!e.del,
              );
            }}
            render={(e) => {
              let p = by.get(e.code) || r.items.find((x) => x.code === e.code);
              return [
                title(p),
                <span className="mono">{e.at}</span>,
                <b className="blue">+{e.n}</b>,
                fmt(p.count),
                fmt(p.expected),
                delta(p.diff),
                e.del
                  ? label("已撤销")
                  : p.unknown
                    ? link("处理陌生码", () => resolve(p))
                    : label("已录入", "green"),
                <div className="actions">
                  {!e.del &&
                    mini("修改数量", () => editEvent(e), Pencil, !open)}
                  {mini(
                    e.del ? "恢复" : "撤销",
                    () => remove(e),
                    e.del ? Undo2 : Trash2,
                    !open,
                  )}
                </div>,
              ];
            }}
          />
        </div>
      </>
    );
  }
  function reconView() {
    let d = rs.filter(
      (p) =>
        match(p) &&
        (f === "全部" ||
          f === p.status ||
          (f === "待核对" && p.pending) ||
          (f === "异常" && p.pending && p.status !== "未扫") ||
          (f === "已更正" && p.fixed) ||
          (f === "已核对" && p.ok)),
    );
    let bulk = d.filter((p) => p.pending && !p.unknown && p.count !== null);
    return (
      <>
        <div className="substats">
          {line("未核实", miss.length + " 款")}
          {line("待核对", todo.length + " 款")}
          {line("净差异", sign(sum(rs, (p) => p.diff)) + " 件")}
          {line("已知差异金额", cash(sum(rs, (p) => p.amount)))}
        </div>
        <section className="panel">
          <div className="bar">
            {segments(["商品明细", "品类汇总"], tab, A)}
            <div className="actions">
              {btn(
                "核对筛选结果",
                () =>
                  modal(
                    "批量核对",
                    <p>
                      只核对筛选内已盘的 {bulk.length}{" "}
                      款差异，不含未扫、陌生码和服务项，不标记收银台已更正。
                    </p>,
                    "确认核对",
                    () =>
                      tx((x) => {
                        bulk.forEach(
                          (p) =>
                            (x.marks[p.code] = {
                              ...x.marks[p.code],
                              ok: true,
                            }),
                        );
                        log(x, "批量核对", bulk.length + " 款");
                      }, "批量核对完成"),
                  ),
                Check,
                "secondary",
                !bulk.length,
              )}
              {btn("导出", () => output(), ArrowDownToLine)}
            </div>
          </div>
          {filters(rs, [
            "全部",
            "待核对",
            "异常",
            "未扫",
            "陌生",
            "相符",
            "盘盈",
            "盘亏",
            "已核对",
            "已更正",
            "服务",
          ])}
          {tab === "品类汇总" ? (
            <Grid
              data={[...new Set(d.map((p) => p.cat))].map((cat) => ({
                cat,
                d: d.filter((p) => p.cat === cat),
              }))}
              heads={[
                "品类",
                "商品",
                "应有",
                "实盘",
                "未扫",
                "净差异",
                "已知差异金额",
              ]}
              render={(x) => [
                x.cat,
                x.d.length,
                sum(x.d, (p) => (p.service ? 0 : p.expected)),
                sum(x.d, (p) => p.count),
                x.d.filter((p) => p.status === "未扫").length,
                delta(sum(x.d, (p) => p.diff)),
                cash(sum(x.d, (p) => p.amount)),
              ]}
            />
          ) : (
            <Grid
              resetKey={resetKey}
              data={d}
              heads={[
                "商品 / 款号",
                "应有",
                "实盘",
                "差异",
                "差异金额",
                "状态",
                "处理",
                "操作",
              ]}
              open={(p) => details(p)}
              render={(p) => [
                title(p),
                fmt(p.expected),
                fmt(p.count),
                delta(p.diff),
                cash(p.amount),
                label(p.status),
                p.fixed || p.ok ? status(p) : p.flag || "—",
                <div className="actions">
                  {!p.service &&
                    (p.pending || p.ok) &&
                    link(
                      p.unknown
                        ? "补录关联"
                        : p.count == null
                          ? "确认无货"
                          : p.ok
                            ? "撤销核对"
                            : "核对",
                      () => review(p),
                    )}
                  {!!p.diff &&
                    link(p.fixed ? "撤销更正" : "标记更正", () => markFixed(p))}
                  {mini("查看商品", () => details(p), MoreHorizontal)}
                </div>,
              ]}
            />
          )}
        </section>
        <p className="caption">
          未扫不计入净差异。缺价差异{" "}
          {rs.filter((p) => p.diff && p.price == null).length}{" "}
          款。点击商品可标注、补充备注或注明货位不完整。
        </p>
      </>
    );
  }
  function holdsView() {
    return (
      <section className="panel">
        <div className="bar">
          <h2>营业挂单</h2>
          {segments(["全部", "挂单中", "已成交", "已取消"], f, F)}
        </div>
        <Grid
          heads={["商品", "时间", "数量", "备注", "状态", "操作"]}
          data={r.holds.filter((a) => f === "全部" || a.status === f)}
          render={(a) => [
            title(by.get(a.code)),
            a.at,
            a.n,
            a.note || "—",
            label(a.status),
            a.status === "挂单中" ? (
              <div className="actions">
                {link("确认成交", () =>
                  modal(
                    "确认成交",
                    <p>
                      {by.get(a.code).name} × {a.n}
                      。应有量将扣减，已盘商品同时扣减实盘，未扫商品保持未核实。
                    </p>,
                    "确认成交",
                    () => tx((x) => settle(x, a.id, true), "已记录成交"),
                  ),
                )}
                {link("取消挂单", () =>
                  tx((x) => settle(x, a.id, false), "已取消挂单"),
                )}
              </div>
            ) : (
              "—"
            ),
          ]}
          empty="暂无挂单。盘点期间可在此暂存交易。"
        />
      </section>
    );
  }
  function stockView(stock) {
    let data = stock ? s.stock : rs.filter((x) => !x.unknown),
      d = data.filter(
        (p) =>
          match(p) &&
          (f === "全部" ||
            (f === "会员价待补"
              ? p.member == null
              : f === "有货"
                ? (stock ? p.actual : p.book) > 0
                : (stock ? p.actual : p.book) === 0)),
      );
    if (sort) d.sort((a, b) => (stock ? b.actual - a.actual : b.book - a.book));
    let amount = (p) => (p.service ? 0 : stock ? p.actual : p.book);
    return (
      <>
        <div className="substats">
          {line("商品种类", d.length + " 款")}
          {line("库存数量", fmt(sum(d, amount)) + " 件")}
          {line("已知零售货值", cash(sum(d, (p) => amount(p) * p.price)))}
          {line("已知成本", cash(sum(d, (p) => amount(p) * p.cost)))}
        </div>
        <section className="panel">
          <div className="bar">
            {segments(
              stock ? ["商品明细", "库存变动"] : ["商品明细", "操作记录"],
              tab,
              A,
            )}
            {btn(sort ? "恢复顺序" : "数量降序", () => O(!sort), ArrowUpDown)}
          </div>
          {tab === "商品明细" ? (
            <>
              {filters(data, ["全部", "有货", "零库存", "会员价待补"], true)}
              <Grid
                resetKey={resetKey}
                data={d}
                heads={[
                  "商品 / 款号",
                  "条码",
                  "品类",
                  "货位",
                  stock ? "实存" : "账面",
                  "零售 / 会员",
                  "进货价",
                  stock ? "来源" : "属性",
                  "操作",
                ]}
                open={(p) => update(p, stock)}
                render={(p) => [
                  title(p),
                  link(p.code, () => modal("商品条码", <Code code={p.code} />)),
                  p.cat,
                  p.loc || "—",
                  fmt(amount(p)),
                  <div>
                    {cash(p.price)}
                    <small>{cash(p.member)}</small>
                  </div>,
                  cash(p.cost),
                  stock ? (
                    <div>
                      {p.origin}
                      <small>{p.day}</small>
                    </div>
                  ) : p.service ? (
                    "服务"
                  ) : (
                    "实物"
                  ),
                  mini("编辑商品", () => update(p, stock), Pencil),
                ]}
              />
            </>
          ) : stock ? (
            <Grid
              data={s.changes}
              heads={["日期", "商品", "调整前", "调整后", "原因"]}
              render={(p) => [p.day, p.name, p.before, p.after, p.reason]}
            />
          ) : (
            trail(r.audit)
          )}
        </section>
      </>
    );
  }
  function historyView() {
    if (!h) return <div className="empty">尚无已结束的盘点</div>;
    return (
      <>
        <div className="hist">
          {s.history.map((a) => (
            <button
              key={a.id}
              className={a.id === h.id ? "active" : ""}
              onClick={() => {
                H(a.id);
                K("");
                reset();
              }}
            >
              <History size={17} />
              <div>
                {a.name}
                <small>
                  {a.day} · {a.end} · {sum(a.frozen, (p) => p.count)} 件
                </small>
              </div>
            </button>
          ))}
        </div>
        <section className="panel">
          <div className="bar">
            <h2>
              {h.name} {label("只读归档")}
            </h2>
            {btn("更正复核", () => go(6), FileCheck2)}
          </div>
          <div className="tools">
            {segments(
              ["商品明细", "扫码流水", "挂单与成交", "操作记录"],
              tab,
              A,
            )}
          </div>
          {tab === "商品明细" ? (
            <Grid
              data={h.frozen}
              heads={[
                "商品",
                "原账面",
                "应有",
                "实盘",
                "差异",
                "金额",
                "处理",
                "库存同步",
              ]}
              open={(p) => details(p, true)}
              render={(p) => [
                title(p),
                fmt(p.book),
                fmt(p.expected),
                fmt(p.count),
                delta(p.diff),
                cash(p.amount),
                status(p),
                p.eligible ? "已同步" : "保留原值",
              ]}
            />
          ) : tab === "操作记录" ? (
            trail(h.audit)
          ) : (
            <Grid
              data={tab === "扫码流水" ? h.events : h.holds}
              heads={["时间", "条码", "数量", "状态"]}
              render={(e) => [
                e.at,
                e.raw || e.code,
                e.n,
                e.status || (e.del ? "已撤销" : "有效"),
              ]}
            />
          )}
        </section>
      </>
    );
  }
  function checkView() {
    if (!h) return <div className="empty">结束本轮后即可复核</div>;
    let result = latest?.result || [],
      remain = result.filter((p) => p.result !== "一致");
    return (
      <>
        <div className="bar histpick">
          <span>历史实盘</span>
          <select
            aria-label="选择历史盘点"
            value={h.id}
            onChange={(e) => {
              H(e.target.value);
              K("");
              reset();
            }}
          >
            {s.history.map((x) => (
              <option value={x.id} key={x.id}>
                {x.day} · {x.name} · {x.end}
              </option>
            ))}
          </select>
          {label("只读")}
          <span className="grow" />
          {link("下载复核样例", () =>
            output(
              "复核样例",
              h,
              h.frozen.map((p, i) => ({
                ...p,
                book: (p.count ?? p.book) + (i === 1 ? 1 : 0),
              })),
            ),
          )}
        </div>
        <Drop
          review
          onRead={(a) => read(a, true)}
          onSample={() => sample(true)}
        />
        <p className="caption">
          剩余差异 = 历史实盘 −
          最新库存。两次导出之间如有营业变动，需另行核实。复核不修改库存、历史或收银台。
        </p>
        {latest && (
          <section className="panel">
            <div className="bar">
              <h2>
                待查 {remain.length} 款{" "}
                <small>一致 {result.length - remain.length} 款</small>
              </h2>
              <select
                aria-label="复核批次"
                value={latest.id}
                onChange={(e) => K(e.target.value)}
              >
                {checks.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.when} · {x.file}
                  </option>
                ))}
              </select>
            </div>
            <div className="tools">
              {segments(["全部", "待查", "一致"], f, F)}
              {search}
            </div>
            <Grid
              data={(f === "待查"
                ? remain
                : f === "一致"
                  ? result.filter((x) => x.result === "一致")
                  : result
              ).filter(match)}
              resetKey={resetKey}
              heads={[
                "商品",
                "条码",
                "历史实盘",
                "原差异",
                "最新库存",
                "剩余差异",
                "结果",
              ]}
              render={(p) => [
                title(p),
                p.code,
                fmt(p.count),
                delta(p.diff),
                fmt(p.latest),
                delta(p.gap),
                label(p.result),
              ]}
            />
          </section>
        )}
      </>
    );
  }

  const demoSteps = [
    "从示例账面开始，点下一步模拟三款补扫。",
    "补扫已累计。核对三项差异并标记一项已更正。",
    "原差异仍在。下一步冻结盘点，更新可信库存。",
    "历史已冻结。用最新收银台表复核。",
    "最新表仍有一款差异，原始盘点没有变化。",
  ];
  function demoStep() {
    let x = fresh(),
      a = x.r;
    if (demo.n >= 0) {
      for (let p of a.items.slice(9)) scan(a, p.code, p.book);
    }
    if (demo.n >= 1) {
      a.phase = "已扫完";
      for (let p of rows(a).filter((p) => p.pending))
        a.marks[p.code] = { ok: true, fixed: p.code === a.items[1].code };
    }
    if (demo.n >= 2) finish(x);
    if (demo.n >= 3) {
      let b = x.history[0].frozen;
      x.checks = [
        {
          round: a.id,
          id: uid(),
          file: "最新账面示例.xlsx",
          when: time(),
          result: compare(
            b,
            b.map((p, i) => ({ ...p, book: p.count + (i === 1 ? 1 : 0) })),
          ),
        },
      ];
    }
    setS(x);
    H("");
    K("");
    go([0, 1, 5, 6][demo.n]);
    G({ ...demo, n: demo.n + 1 });
  }
  function leave() {
    setS(demo.prev);
    G(null);
    go(0);
    H("");
    K("");
  }
  function reopen() {
    modal(
      "从最新归档重开",
      <p>
        将原流水复制到新轮次，保留原始归档与当前实际库存。重开后需要重新核对异常。
      </p>,
      "确认重开",
      () => {
        tx((_, z) => {
          assert(!z.r && z.history[0].id === h.id, "只能重开最新归档");
          let t = structuredClone(h);
          delete t.frozen;
          delete t.end;
          t.id = uid();
          t.day = date();
          t.phase = "扫码中";
          t.name = h.name + " · 重开";
          for (let a of Object.values(t.marks)) {
            delete a.ok;
            delete a.fixed;
          }
          log(t, "从归档重开", h.name);
          z.r = t;
        }, "已创建新轮次");
        go(0);
      },
    );
  }
  const actions = [
    <>
      {btn("挂单", () => hold(), Receipt)}
      {open
        ? primary("扫完去核对", pause, ClipboardCheck)
        : primary("继续扫码", pause, Play)}
    </>,
    <>
      {open ? btn("暂停扫码", pause, Pause) : btn("继续扫码", pause, Play)}
      {primary("结束盘点", closeRound, Check, !!open)}
    </>,
    primary("新建挂单", () => hold(), Plus),
    <>
      {btn(
        "导出账面",
        () =>
          output(
            "账面库存",
            r,
            r.items.filter((x) => !x.unknown),
          ),
        ArrowDownToLine,
      )}
      {primary("导入账面", importBox, Import)}
    </>,
    primary(
      "导出库存",
      () => output("实际库存", null, s.stock),
      ArrowDownToLine,
    ),
    h && (
      <>
        {!r && s.history[0].id === h.id && btn("重开最近一轮", reopen, History)}
        {primary("导出本次报告", () => output("盘点报告", h), ArrowDownToLine)}
      </>
    ),
    latest &&
      primary(
        "导出复核结果",
        () => output("更正复核", h, latest.result),
        ArrowDownToLine,
      ),
  ];
  const noRound = !r && v < 4,
    pages = [
      scanView,
      reconView,
      holdsView,
      () => stockView(false),
      () => stockView(true),
      historyView,
      checkView,
    ];
  useEffect(() => {
    if (!open || m || v !== 0) return;
    function after(e) {
      if (e.target.closest("button") && !e.target.closest(".search"))
        requestAnimationFrame(() => {
          if (!document.querySelector("dialog[open]"))
            input.current?.focus({ preventScroll: true });
        });
    }
    document.addEventListener("click", after);
    return () => document.removeEventListener("click", after);
  }, [v, m, open]);
  return (
    <div className={"desk " + (fold ? "fold" : "")}>
      <aside className="rail">
        <div className="brand">
          <img src="./logo.png" />
          <div>
            羽落星城<small>盘点工作台</small>
          </div>
        </div>
        <button className="new" onClick={importBox}>
          <Plus size={17} />
          <span>新建盘点</span>
        </button>
        {nav.map(([name, I], i) => (
          <React.Fragment key={i}>
            {(i === 0 || i === 3 || i === 5) && (
              <div className="group">
                {i === 0 ? "当前盘点" : i === 3 ? "商品库存" : "历史与复核"}
              </div>
            )}
            <button
              title={name}
              className={"nav " + (v === i ? "on" : "")}
              onClick={() => go(i)}
            >
              {v === i && (
                <motion.div
                  className="navBg"
                  layoutId="active"
                  transition={{ duration: 0.18 }}
                />
              )}
              <I size={18} />
              <span>{name}</span>
              {((i === 1 && todo.length > 0) ||
                (i === 2 && holds.length > 0)) && (
                <em>{i === 1 ? todo.length : holds.length}</em>
              )}
            </button>
          </React.Fragment>
        ))}
        <div className="grow" />
        {!!s.drafts.length && (
          <button className="nav" onClick={draft}>
            <FolderClosed size={18} />
            <span>盘点草稿 · {s.drafts.length}</span>
          </button>
        )}
        <button
          title="操作演示"
          className="nav"
          onClick={() => {
            if (demo) return leave();
            G({ prev: s, n: 0 });
            setS(fresh());
            go(0);
          }}
        >
          <CirclePlay size={18} />
          <span>{demo ? "退出演示" : "操作演示"}</span>
        </button>
        <button
          className="nav"
          title="恢复样例"
          onClick={() =>
            modal(
              "恢复初始样例",
              <p>将清除本浏览器中本原型的练习记录、草稿与复核结果。</p>,
              "恢复样例",
              () => {
                commit(fresh(), "样例已恢复");
                go(0);
                H("");
                K("");
              },
            )
          }
        >
          <RotateCcw size={17} />
          <span>恢复样例</span>
        </button>
        <div className="profile">
          <div>星</div>
          <span>
            门店工作区<small>V2 · 隔离原型</small>
          </span>
        </div>
      </aside>
      <div className="workspace" inert={busy}>
        <header>
          {mini("切换导航", () => B(!fold), PanelLeft)}
          <span className="bread">工作台</span>
          <ChevronRight size={14} />
          <b>{nav[v][0]}</b>
          <div className="grow" />
          <span className="local">
            <CloudCheck size={16} />
            {demo ? "演示中" : saved ? "仅本机浏览器" : "未保存 · 存储空间不足"}
          </span>
          <Badge variant="warning" label="模拟数据" />
        </header>
        <div className="canvas">
          <main>
            {demo && (
              <div className="tour">
                <b>{demo.n + 1} / 5</b>
                <span>{demoSteps[demo.n]}</span>
                {demo.n < 4 && primary("下一步", demoStep)}
                {btn("退出演示", leave)}
              </div>
            )}
            <motion.div
              key={v}
              initial={{ opacity: 0.65, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18 }}
            >
              <div className="heading">
                <div>
                  <h1>
                    {v < 3 && r ? r.name : nav[v][0]}{" "}
                    {v < 3 && r && label(r.phase, open ? "blue" : "amber")}
                  </h1>
                  <p>
                    {v < 3 && r
                      ? r.day + "   /   " + r.source
                      : v === 3 && r
                        ? r.source
                        : v === 4
                          ? "已确认的长期库存 · 未结束的盘点不会覆盖这里"
                          : v === 5
                            ? "按批次查看结束时的账面、流水和差异"
                            : v === 6
                              ? "对照历史实盘，确认收银台是否仍有差异"
                              : "导入一份账面开始盘点"}
                  </p>
                </div>
                <div className="actions">{!noRound && actions[v]}</div>
              </div>
              {noRound ? (
                <>
                  <Drop
                    onRead={(file) => read(file)}
                    onSample={() => sample(false)}
                  />
                  {!!s.drafts.length && btn("恢复盘点草稿", draft)}
                </>
              ) : (
                pages[v]()
              )}
            </motion.div>
          </main>
        </div>
      </div>
      {m && (
        <Dialog
          key={m.title}
          m={m}
          close={() => {
            if (!busy) M(null);
          }}
          save={(data) => {
            try {
              m.run(Object.fromEntries(data));
            } catch (e) {
              err(e);
            }
          }}
        />
      )}
      <AnimatePresence>
        {(toast || busy) && !m && (
          <motion.div
            role="status"
            className="toast"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
          >
            {busy ? "正在读取 Excel…" : toast}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
createRoot(document.getElementById("root")).render(
  <Theme theme={neutralTheme}>
    <MotionConfig reducedMotion="user">
      <App />
    </MotionConfig>
  </Theme>,
);

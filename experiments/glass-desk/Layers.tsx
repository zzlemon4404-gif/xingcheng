import React, { useState, useLayoutEffect } from "react";
import { motion, useReducedMotion, useIsPresent } from "motion/react";
import {
  Check,
  ChevronRight,
  Database,
  Keyboard,
  Palette,
  Minus,
  Plus,
  ZoomIn,
  ZoomOut,
  Copy,
  Camera,
  ArrowUpRight,
  ArrowDownRight,
  Settings2,
  ClipboardCheck,
  Barcode,
  FileDown,
  ChartPie,
  Trash2,
  CalendarDays,
  ListFilter,
  Package,
  ShoppingBag,
  History,
  FileSpreadsheet,
  X,
} from "lucide-react";
import {
  signed,
  money,
  type Row,
  type Entry,
  type Round,
  stats,
} from "./model";
import { type skins, swatch } from "./Skins";

const icons: Record<string, typeof Package> = {
  商品详情: Package,
  品类进度: ChartPie,
  差异汇总: ChartPie,
  切换外观: Palette,
  偏好设置: Settings2,
  营业与挂单: ShoppingBag,
  导入账面: FileSpreadsheet,
  导入复核: FileSpreadsheet,
  导出表格: FileDown,
  筛选商品: ListFilter,
  删除扫码: Trash2,
  删除陌生商品: Trash2,
  操作记录: History,
  盘点批次: CalendarDays,
  修改本次数量: Barcode,
  恢复演示数据: Database,
};
export const anchored = (s: string) =>
  [
    "品类进度",
    "更多操作",
    "修改本次数量",
    "筛选商品",
    "删除扫码",
    "导出表格",
  ].includes(s);
export type Origin = { trigger: HTMLElement | null; thumb: HTMLElement | null };
const spring = {
  type: "spring",
  stiffness: 395,
  damping: 35,
  mass: 0.88,
} as const;
export function Surface({
  title,
  origin,
  close,
  error,
  children,
  panelRef,
}: {
  title: string;
  origin: Origin;
  close: () => void;
  error: string;
  children: React.ReactNode;
  panelRef: React.RefObject<HTMLElement | null>;
}) {
  const local = anchored(title),
    detail = title === "商品详情",
    menu = title === "更多操作";
  const Icon = icons[title] || ClipboardCheck;
  const reduce = useReducedMotion();
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel || !local) return;
    const place = () => {
      const box = origin.trigger?.getBoundingClientRect();
      if (!box?.width) return;
      const w = panel.offsetWidth,
        h = panel.offsetHeight;
      const below =
        innerHeight - box.bottom >= h + 20 ||
        innerHeight - box.bottom >= box.top;
      const center = box.left + box.width / 2;
      const left = Math.max(
        12,
        Math.min(
          title === "修改本次数量" ? center - w / 2 : box.right - w,
          innerWidth - w - 12,
        ),
      );
      const top = Math.max(
        12,
        Math.min(
          below ? box.bottom + 9 : box.top - h - 9,
          innerHeight - h - 12,
        ),
      );
      panel.style.left = left + "px";
      panel.style.top = top + "px";
      panel.style.transformOrigin =
        Math.min(w, Math.max(0, center - left)) +
        "px " +
        (below ? "0%" : "100%");
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(panel);
    window.addEventListener("resize", place);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
    };
  }, [title, local, origin, panelRef]);
  const start =
    reduce || detail
      ? { opacity: 0 }
      : local
        ? { scale: 0.91, opacity: 0 }
        : { scale: 0.955, y: 14, opacity: 0 };
  return (
    <motion.section
      ref={panelRef}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className={"panel glass layer" + (local ? " anchored" : "")}
      data-window={title}
      initial={start}
      animate={{ scale: 1, y: 0, opacity: 1 }}
      transition={{ ...spring, opacity: { duration: reduce ? 0 : 0.16 } }}
      exit={{ ...start, transition: { duration: reduce ? 0 : 0.18 } }}
      onKeyDown={(e) => {
        if (!menu || !["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key))
          return;
        e.preventDefault();
        const buttons = Array.from(
          e.currentTarget.querySelectorAll<HTMLButtonElement>("button:enabled"),
        );
        const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
        buttons[
          e.key === "Home"
            ? 0
            : e.key === "End"
              ? buttons.length - 1
              : (i + (e.key === "ArrowDown" ? 1 : -1) + buttons.length) %
                buttons.length
        ]?.focus();
      }}
    >
      {!menu && (
        <div className="paneltitle">
          <h2>
            <span className="titlemark">
              <Icon />
            </span>
            {title}
          </h2>
          <button aria-label="关闭" onClick={close}>
            <X />
          </button>
        </div>
      )}
      {children}
      {error && (
        <div role="alert" className="inline-error bad">
          {error}
        </div>
      )}
    </motion.section>
  );
}
export function Segments({
  tabs,
  index,
  select,
  id,
}: {
  tabs: string[];
  index: number;
  select: (i: number) => void;
  id: string;
}) {
  return (
    <div className="segments" role="group" aria-label={id}>
      {tabs.map((t, i) => (
        <button
          type="button"
          key={t}
          aria-pressed={index === i}
          onClick={() => select(i)}
        >
          {index === i && <motion.i layoutId={id} transition={spring} />}
          <span>{t}</span>
        </button>
      ))}
    </div>
  );
}
export function Quantity({
  item,
  entry,
  apply,
}: {
  item: Row;
  entry: Entry;
  apply: (n: number) => void;
}) {
  const [value, set] = useState(String(entry.qty));
  const n = Number(value),
    next = (item.actual ?? 0) - entry.qty + n;
  const valid = Number.isSafeInteger(n) && n > 0 && n <= 999999 && next >= 0;
  const diff = valid && item.book !== null ? next - item.book : null;
  return (
    <form
      className="quick-qty"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) apply(n);
      }}
    >
      <div className="subline">
        {item.p.name} · 第 {entry.id} 笔
      </div>
      <div className="counter-wheel">
        <button
          type="button"
          aria-label="减一"
          disabled={n <= 1}
          onClick={() => set(String(n - 1))}
        >
          <Minus />
        </button>
        <input
          data-first
          aria-label="本次数量"
          inputMode="numeric"
          maxLength={6}
          autoComplete="off"
          value={value}
          onFocus={(e) => e.target.select()}
          onChange={(e) => {
            if (/^\d*$/.test(e.target.value)) set(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowUp" || e.key === "ArrowDown") {
              e.preventDefault();
              set(
                String(
                  Math.min(
                    999999,
                    Math.max(1, n + (e.key === "ArrowUp" ? 1 : -1)),
                  ),
                ),
              );
            }
          }}
        />
        <button
          type="button"
          aria-label="加一"
          disabled={n >= 999999}
          onClick={() => set(String(n + 1))}
        >
          <Plus />
        </button>
      </div>
      <div className="quick-add">
        {[1, 5, 10, 20].map((v) => (
          <button type="button" key={v} onClick={() => set(String(v))}>
            {v} 件
          </button>
        ))}
      </div>
      {valid ? (
        <div className="qty-result" aria-live="polite">
          同码累计 <b>{next}</b>差异
          <b
            className={
              diff === null ? "warn" : diff < 0 ? "bad" : diff > 0 ? "good" : ""
            }
          >
            {signed(diff)}
          </b>
        </div>
      ) : (
        <small className="bad">
          {next < 0
            ? "累计数量不足以抵扣成交记录"
            : "请输入 1 至 999999 的整数"}
        </small>
      )}
      <button className="solid" disabled={!valid}>
        确认修改
      </button>
    </form>
  );
}
export function Preferences({
  skin,
  dense,
  density,
  open,
}: {
  skin: (typeof skins)[number];
  dense: boolean;
  density: (d: boolean) => void;
  open: (s: string) => void;
}) {
  const [tab, select] = useState(0);
  return (
    <div className="preferences">
      <nav>
        {[Palette, Keyboard, Database].map((Icon, i) => (
          <button key={i} aria-pressed={tab === i} onClick={() => select(i)}>
            {tab === i && <motion.i layoutId="prefTab" transition={spring} />}
            <Icon />
            {["外观与显示", "快捷键", "本机数据"][i]}
          </button>
        ))}
      </nav>
      <motion.div
        className="prefs-body"
        key={tab}
        initial={{ opacity: 0, x: 6 }}
        animate={{ opacity: 1, x: 0 }}
      >
        {tab === 0 ? (
          <>
            <h3>外观与显示</h3>
            <button
              className="theme-link"
              style={swatch(skin)}
              onClick={() => open("切换外观")}
            >
              <span className="theme-sample">
                <i />
                <i />
                <i />
              </span>
              <div>
                <b>{skin.label}</b>
                <small>切换外观</small>
              </div>
              <ChevronRight />
            </button>
            <h4>表格行高</h4>
            <Segments
              tabs={["标准", "紧凑"]}
              id="行高"
              index={Number(dense)}
              select={(i) => density(!!i)}
            />
            <div className="density-demo" data-small={dense}>
              {[1, 2, 3].map((n) => (
                <i key={n} />
              ))}
            </div>
          </>
        ) : tab === 1 ? (
          <>
            <h3>键盘操作</h3>
            {[
              ["聚焦扫码框", "F2"],
              ["提交扫码或数量", "Enter"],
              ["搜索当前表", "Ctrl / ⌘ K"],
              ["关闭浮层或清除筛选", "Esc"],
              ["切换控件", "Tab"],
            ].map(([a, b]) => (
              <div className="keyrow" key={b}>
                {a}
                <kbd>{b}</kbd>
              </div>
            ))}
          </>
        ) : (
          <>
            <h3>本机数据</h3>
            <p>
              当前浏览器独立保存模拟盘点数据。请使用测试表格，勿导入真实门店资料。
            </p>
            <button
              className="soft danger"
              onClick={() => open("恢复演示数据")}
            >
              <Database />
              恢复演示数据
            </button>
          </>
        )}
      </motion.div>
    </div>
  );
}
export function Recap({
  st,
  source,
}: {
  st: ReturnType<typeof stats>;
  source: Round;
}) {
  const up = st.rows.reduce((s, x) => s + Math.max(0, x.diff || 0), 0);
  const down = st.rows.reduce((s, x) => s + Math.min(0, x.diff || 0), 0);
  const total = up - down;
  return (
    <div className="recap">
      <section className="balance">
        <span>{source.title} · 零售差异金额</span>
        <strong>¥ {money(st.money)}</strong>
        <small>差异成本　¥ {money(st.cost)}</small>
      </section>
      <section className="split">
        <div>
          <span className="good">
            <ArrowUpRight />
            盘盈 {signed(up)} 件
          </span>
          <span className="bad">
            <ArrowDownRight />
            盘亏 {down} 件
          </span>
        </div>
        <div className="split-track">
          {!!total &&
            [up, -down].map((n, i) => (
              <motion.i
                key={i}
                initial={{ scaleX: 0 }}
                animate={{ scaleX: 1 }}
                style={{ width: (n / total) * 100 + "%" }}
              />
            ))}
        </div>
        <div>
          <span>可比实盘 {st.done} 款</span>
          <span>未扫 {st.total - st.done} 款</span>
          <span>
            陌生商品 {st.rows.filter((x) => x.book === null).length} 款
          </span>
        </div>
      </section>
    </div>
  );
}

export function PhotoStage({
  origin,
  children,
  category,
  upload,
  changed,
  code,
  barcode,
  caption,
}: {
  origin: Origin;
  children: React.ReactNode;
  category: string;
  upload?: (f: File) => void;
  changed: boolean;
  code: string;
  barcode: React.ReactNode;
  caption: React.ReactNode;
}) {
  const ref = React.useRef<HTMLButtonElement>(null),
    file = React.useRef<HTMLInputElement>(null);
  const [zoom, expand] = useState(false),
    [copied, set] = useState("");
  const visible = useIsPresent(),
    reduce = useReducedMotion();
  useLayoutEffect(() => {
    const el = ref.current?.querySelector<HTMLElement>(".pic");
    const source = visible
      ? origin.thumb
      : origin.trigger
          ?.closest("tr")
          ?.querySelector<HTMLElement>(".thumbnail .pic") || origin.thumb;
    if (!el || !source?.isConnected || reduce) return;
    const from = source.getBoundingClientRect(),
      to = el.getBoundingClientRect();
    if (
      !from.width ||
      !to.width ||
      from.right < 0 ||
      from.top > innerHeight ||
      from.bottom < 0
    )
      return;
    const copy = el.cloneNode(true) as HTMLElement;
    copy.setAttribute("aria-hidden", "true");
    Object.assign(copy.style, {
      position: "fixed",
      zIndex: "100",
      pointerEvents: "none",
      top: to.top + "px",
      left: to.left + "px",
      width: to.width + "px",
      height: to.height + "px",
      border: "0",
      borderRadius: "15px",
    });
    document.body.append(copy);
    el.style.visibility = "hidden";
    const dx = from.left + from.width / 2 - to.left - to.width / 2,
      dy = from.top + from.height / 2 - to.top - to.height / 2;
    const path = [
      {
        transform:
          "translate(" +
          dx +
          "px," +
          dy +
          "px) scale(" +
          from.width / to.width +
          ")",
      },
      { transform: "none" },
    ];
    const anim = copy.animate(visible ? path : path.reverse(), {
      duration: visible ? 355 : 225,
      easing: "cubic-bezier(.2,.77,.22,1)",
      fill: "both",
    });
    const clear = () => {
      copy.remove();
      el.style.removeProperty("visibility");
    };
    anim.onfinish = clear;
    return () => {
      anim.cancel();
      clear();
    };
  }, [origin, visible, reduce]);
  return (
    <div className="presentation">
      <div className="studio">
        <div className="studio-controls">
          <span>{category}</span>
          {upload && (
            <>
              <button
                type="button"
                title="更换商品图片"
                aria-label="更换商品图片"
                onClick={() => file.current?.click()}
              >
                <Camera />
              </button>
              <input
                ref={file}
                hidden
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(e) => {
                  const f = e.currentTarget.files?.[0];
                  if (f) upload(f);
                  e.currentTarget.value = "";
                }}
              />
            </>
          )}
        </div>
        <button
          ref={ref}
          type="button"
          className="hero-photo"
          aria-label={zoom ? "还原图片" : "查看大图"}
          aria-pressed={zoom}
          onClick={() => expand(!zoom)}
          onPointerMove={(e) => {
            if (reduce || e.pointerType === "touch") return;
            const el = e.currentTarget,
              b = el.getBoundingClientRect();
            el.style.setProperty(
              "--px",
              ((e.clientX - b.left) / b.width) * 100 + "%",
            );
            el.style.setProperty(
              "--py",
              ((e.clientY - b.top) / b.height) * 100 + "%",
            );
          }}
        >
          {children}
          <span>{zoom ? <ZoomOut /> : <ZoomIn />}</span>
        </button>
        {changed && <small>新图片待保存</small>}
      </div>
      <div className="identity">
        {caption}
        <div className="copy-code">
          {barcode}
          <button
            type="button"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(code);
                set("已复制");
              } catch {
                set("请选中条码复制");
              }
              setTimeout(() => set(""), 2200);
            }}
            title="复制条码"
            aria-label="复制条码"
          >
            {copied === "已复制" ? <Check /> : <Copy />}
          </button>
          <small role="status">{copied}</small>
        </div>
      </div>
    </div>
  );
}

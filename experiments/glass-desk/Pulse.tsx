import React from "react";
import { motion, useReducedMotion } from "motion/react";
import {
  ArrowDownRight,
  ArrowUpRight,
  Check,
  ChevronRight,
  CircleHelp,
  ScanLine,
  MapPin,
} from "lucide-react";
import { type Row, type stats, signed, money } from "./model";

type Stats = ReturnType<typeof stats>;
export type Jump = (filter: string, category?: string) => void;
const ease = [0.2, 0.8, 0.2, 1] as const;

// Fine, curved glass etching follows the parallax of the surrounding pane.
export const Etching = React.memo(function Etching() {
  return (
    <svg
      className="etch"
      viewBox="0 0 640 180"
      preserveAspectRatio="none"
      aria-hidden
    >
      <defs>
        <linearGradient id="strand" x1="0" x2="1">
          <stop offset="0" stopColor="currentColor" stopOpacity="0" />
          <stop offset=".45" stopColor="currentColor" stopOpacity=".22" />
          <stop offset=".75" stopColor="currentColor" stopOpacity=".56" />
          <stop offset="1" stopColor="currentColor" stopOpacity=".06" />
        </linearGradient>
      </defs>
      <g stroke="url(#strand)" fill="none">
        {Array.from({ length: 23 }, (_, i) => (
          <path
            key={i}
            strokeWidth={i % 11 === 0 ? 1.5 : 0.68}
            d={`M${160 - i * 3} ${226 - i * 1.7} C${365 + i * 2} ${212 - i * 2.3} ${452 - i * 4} ${145 - i * 7.2} ${493 + i * 8} -35`}
          />
        ))}
      </g>
    </svg>
  );
});

export const DialMarks = React.memo(function DialMarks() {
  return (
    <g
      className="ticks"
      stroke="currentColor"
      strokeWidth=".9"
      strokeLinecap="round"
    >
      {Array.from({ length: 60 }, (_, i) => (
        <path
          key={i}
          transform={`rotate(${i * 6} 64 64)`}
          opacity={i % 5 === 0 ? 0.88 : 0.43}
          d={i % 5 === 0 ? "M64 1v3.6" : "M64 2v1.6"}
        />
      ))}
    </g>
  );
});

export function Status({ state, tone }: { state: string; tone: string }) {
  const Icon =
    state === "盘盈"
      ? ArrowUpRight
      : state === "盘亏"
        ? ArrowDownRight
        : state === "相符" || state === "一致"
          ? Check
          : state === "未扫"
            ? ScanLine
            : state === "陌生商品"
              ? CircleHelp
              : null;
  return (
    <span className={"badge result-tag " + tone}>
      {Icon && <Icon aria-hidden />}
      {state === "陌生商品" ? <span>陌生商品</span> : state}
    </span>
  );
}

export function Location({ value }: { value: string }) {
  return (
    <small className="bin" title={"货位 " + value}>
      <MapPin aria-hidden />
      {value}
    </small>
  );
}

// Use the same eligibility rules as the dial. Unknown codes and services do not count.
export function CategoryProgress({ info, jump }: { info: Stats; jump: Jump }) {
  const reduce = useReducedMotion();
  const cats = new Map<string, { done: number; total: number }>();
  for (const x of info.rows) {
    if (x.book === null) continue;
    const row = cats.get(x.p.cat || "未分类") ?? { done: 0, total: 0 };
    row.total++;
    if (x.actual !== null) row.done++;
    cats.set(x.p.cat || "未分类", row);
  }
  return (
    <div className="pace">
      <div className="pace-head">
        <span>
          已盘 <b>{info.done}</b> / {info.total} 款
        </span>
        <button onClick={() => jump("未扫")}>
          未扫 {info.total - info.done} 款<ChevronRight />
        </button>
      </div>
      <div className="pace-body">
        {[...cats].map(([cat, row], i) => {
          const left = row.total - row.done;
          const frac = row.done / row.total;
          return (
            <button
              className="pace-row"
              key={cat}
              title={left ? "查看该品类未扫商品" : "查看该品类已盘商品"}
              onClick={() => jump(left ? "未扫" : "已盘商品", cat)}
            >
              <span className="pace-name">{cat || "未分类"}</span>
              <div>
                <span>
                  <b>{row.done}</b> / {row.total} 款
                </span>
                <div className="pace-track">
                  <motion.i
                    initial={{ scaleX: reduce ? frac : 0 }}
                    animate={{ scaleX: frac }}
                    transition={{
                      duration: reduce ? 0 : 0.44,
                      delay: reduce ? 0 : Math.min(i, 8) * 0.04,
                      ease,
                    }}
                  />
                </div>
              </div>
              <small className={left ? "" : "good"}>
                {left ? "未扫 " + left : "已盘完"}
                <ChevronRight />
              </small>
            </button>
          );
        })}
      </div>
      {!cats.size && <p>暂无账内实物</p>}
    </div>
  );
}

const states = ["相符", "盘盈", "盘亏", "陌生商品", "未扫"];
export function Distribution({
  info,
  jump,
  active,
}: {
  info: Stats;
  jump: Jump;
  active: string;
}) {
  const [hot, hover] = React.useState("");
  const parts = states.map((k) => ({
    k,
    n: info.rows.filter((x) => x.state === k).length,
  }));
  return (
    <div className="mix" role="group" aria-label="本轮盘点状态分布，按商品款数">
      <div className="mix-track" aria-hidden>
        {parts.map(
          ({ k, n }) =>
            n > 0 && (
              <button
                key={k}
                data-kind={k}
                data-dim={!!hot && hot !== k}
                tabIndex={-1}
                title={k + " " + n + " 款"}
                style={{ flexGrow: n }}
                onPointerEnter={() => hover(k)}
                onPointerLeave={() => hover("")}
                onClick={() => jump(k)}
              />
            ),
        )}
      </div>
      <div className="mix-labels">
        {parts.map(({ k, n }) => (
          <button
            key={k}
            data-kind={k}
            data-lit={hot === k || active === k}
            aria-pressed={active === k}
            aria-label={"查看" + k + " " + n + " 款"}
            onClick={() => jump(k)}
            onPointerEnter={() => hover(k)}
            onPointerLeave={() => hover("")}
            onFocus={() => hover(k)}
            onBlur={() => hover("")}
          >
            <i />
            {k}
            <b>{n}</b>
          </button>
        ))}
      </div>
    </div>
  );
}

export function Tally({
  item,
  children,
}: {
  item: Row;
  children: React.ReactNode;
}) {
  const { book, actual, diff } = item;
  if (
    diff === null ||
    book === null ||
    actual === null ||
    Math.min(actual, book) < 0
  )
    return <>{children}</>;
  const full = Math.max(1, actual, book);
  return (
    <span
      className="tally"
      title={"账面 " + book + " 件，实盘 " + actual + " 件"}
    >
      {children}
      <i data-kind={item.state}>
        <i style={{ width: (Math.min(book, actual) / full) * 100 + "%" }} />
        <i style={{ width: (Math.abs(diff) / full) * 100 + "%" }} />
      </i>
    </span>
  );
}

// Both the table and the plot consume the same subtotal rows used by Excel.
export function Comparison({
  totals,
  jump,
}: {
  totals: (string | number)[][];
  jump: Jump;
}) {
  const reduce = useReducedMotion();
  const cats = totals.slice(3).sort((a, b) => Number(b[2]) - Number(a[2]));
  const scale = cats.reduce(
    (m, row) => Math.max(m, Math.abs(+row[2]), Math.abs(+row[3])),
    1,
  );
  const negative = cats.some((row) => +row[2] < 0 || +row[3] < 0);
  return (
    <div className="compare" aria-label="已盘商品按品类对比">
      <div className="plot-columns">
        <span>品类</span>
        <span className="plot-key">
          <i />
          账面件数
          <i />
          实盘件数
        </span>
        <span>账面</span>
        <span>实盘</span>
        <span>差异件数</span>
        <span>零售差异金额</span>
      </div>
      <div className="plot-scroll">
        {cats.map(([key, sku, book, count, diff, retail], i) => (
          <button
            key={key}
            className="plot-columns"
            title={key + " · 查看 " + sku + " 款已盘商品"}
            onClick={() => jump("已盘商品", String(key))}
          >
            <span>
              <span className="cat-text">{key}</span>
              <ChevronRight />
            </span>
            <span className={"bars" + (negative ? " diverge" : "")} aria-hidden>
              {[+book, +count].map((v, j) => (
                <motion.i
                  key={j}
                  initial={reduce ? false : { scaleX: 0 }}
                  animate={{ scaleX: Math.abs(v) / scale }}
                  style={{
                    transformOrigin: v < 0 ? "right" : "left",
                    left: negative && v >= 0 ? "50%" : "0%",
                  }}
                  transition={{
                    delay: reduce ? 0 : Math.min(i, 7) * 0.045 + j * 0.04,
                    ease,
                    duration: reduce ? 0 : 0.52,
                  }}
                />
              ))}
            </span>
            <span>{book}</span>
            <b>{count}</b>
            <span className={+diff > 0 ? "good" : +diff < 0 ? "bad" : "muted"}>
              {signed(+diff)}
            </span>
            <span
              className={+retail > 0 ? "good" : +retail < 0 ? "bad" : "muted"}
            >
              {money(+retail)}
            </span>
          </button>
        ))}
        {!cats.length && <p>暂无可比商品，完成账内商品扫码后再查看。</p>}
      </div>
    </div>
  );
}

export function PairBars({ before, after }: { before: number; after: number }) {
  const reduce = useReducedMotion();
  const scale = Math.max(1, before, after);
  if (before < 0 || after < 0) return null;
  return (
    <span className="pair-bars" aria-hidden>
      {[before, after].map((v, i) => (
        <motion.i
          key={i}
          initial={reduce ? false : { scaleX: 0 }}
          animate={{ scaleX: v / scale }}
          transition={{ duration: reduce ? 0 : 0.35, ease }}
        />
      ))}
    </span>
  );
}

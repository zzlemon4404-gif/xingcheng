import React, { useEffect, useState, useRef } from "react";
import {
  AnimatePresence,
  animate,
  motion,
  useMotionValue,
  useReducedMotion,
  useTransform,
} from "motion/react";
import {
  ScanBarcode,
  BookOpen,
  Layers,
  Box,
  History,
  ClipboardCheck,
  Sun,
  Moon,
  PanelLeft,
  PanelLeftClose,
  Settings2,
  Palette,
  ChevronDown,
  ChevronRight,
} from "lucide-react";
import { pages, stats, type Round } from "./model";

import { DialMarks, type Jump } from "./Pulse";
const icons = [ScanBarcode, Layers, BookOpen, Box, History, ClipboardCheck];
const glide = {
  type: "spring",
  stiffness: 340,
  damping: 32,
  mass: 0.84,
} as const;
const timing = [0.2, 0.86, 0.23, 1] as const;
// Contrast colors are intentionally softened for the small brand mark.
// They only tint the original artwork, never the theme or the badge surface.
const fishTones: Record<string, string> = {
  pearl: "#FFE4BE", prism: "#FFD6AE", silver: "#FFE0A8",
  neutral: "#C8F5E2", carbon: "#CDE9FF", ocean: "#FFDEB1",
  slate: "#FFDCED", mono: "#C9F5DF", teal: "#F1E3FF",
  midnight: "#FFE2B4", ember: "#CAFFF1", rose: "#D4F8E8",
  signal: "#BCEEF7", vermillion: "#B9F6EC", skyline: "#FFCDBC",
  lagoon: "#FFD0EA", sapphire: "#FFE6AE",
};
function FishMark({ skinId }: { skinId: string }) {
  const tone = fishTones[skinId] ?? "#FFFFFF";
  const [r, g, b] = [1, 3, 5].map(i => parseInt(tone.slice(i, i + 2), 16) / 255);
  const matrix = `${r} 0 0 0 0  0 ${g} 0 0 0  0 0 ${b} 0 0  0 0 0 1 0`;
  return (
    <span className="fish-mark" aria-hidden="true" data-fish-tone={tone}>
      <svg viewBox="0 0 256 256" focusable="false">
        <defs>
          <filter id="fish-tint" colorInterpolationFilters="sRGB" x="0" y="0" width="100%" height="100%">
            <feColorMatrix type="matrix" values={matrix} />
          </filter>
        </defs>
        <image href="/fish-mark.png" width="256" height="256" filter="url(#fish-tint)" />
      </svg>
    </span>
  );
}

export function Rail({
  hide,
  hidden,
  inactive,
  tab,
  go,
  collapsed,
  toggle,
  dark,
  skinId,
  theme,
  settings,
  skins,
  openCount,
}: {
  hide: () => void;
  hidden: boolean;
  inactive: boolean;
  tab: number;
  go: (i: number) => void;
  collapsed: boolean;
  toggle: () => void;
  dark: boolean;
  skinId: string;
  theme: (v: boolean) => void;
  settings: () => void;
  skins: () => void;
  openCount: number;
}) {
  const [hot, setHot] = useState(-1);
  const reduce = useReducedMotion();
  const button = (i: number) => {
    const Icon = icons[i];
    return (
      <motion.button
        type="button"
        key={i}
        aria-label={pages[i]}
        title={pages[i]}
        aria-current={tab === i ? "page" : undefined}
        onPointerEnter={() => setHot(i)}
        onPointerLeave={() => setHot(-1)}
        onClick={() => go(i)}
        whileTap={{ scale: 0.964 }}
        className="rail-item"
      >
        {tab === i && (
          <motion.i
            layoutId="navigator"
            transition={glide}
            className="selectedGlass"
          />
        )}
        {hot === i && tab !== i && (
          <motion.i layoutId="hotspot" transition={glide} className="hotspot" />
        )}
        <motion.span
          className="icon-holder"
          animate={{
            scale: hot === i ? 1.11 : 1,
            rotate: hot === i && i === 3 ? -8 : 0,
          }}
        >
          <Icon />
        </motion.span>
        <span className="rail-copy">{pages[i]}</span>
        {i === 1 && !!openCount && (
          <span className="bubble rail-copy">{openCount}</span>
        )}
      </motion.button>
    );
  };
  return (
    <motion.aside
      inert={hidden || inactive}
      initial={false}
      animate={{ width: collapsed ? 68 : 186 }}
      transition={
        reduce
          ? { duration: 0 }
          : { duration: 0.41, ease: [0.22, 0.83, 0.21, 1] }
      }
      className="rail glass"
      data-folded={collapsed}
    >
      <div className="wordmark">
        <FishMark skinId={skinId} />
        <span className="rail-copy">羽落星城</span>
      </div>
      <div className="rail-toggle">
        <button
          aria-label={collapsed ? "展开侧栏" : "收起侧栏"}
          title={collapsed ? "展开侧栏" : "收起侧栏"}
          onClick={toggle}
        >
          <PanelLeft />
        </button>
        <span className="rail-copy">工作台</span>
        {!collapsed && (
          <button
            className="hide-rail rail-copy"
            title="隐藏工作台"
            aria-label="隐藏工作台"
            onClick={hide}
          >
            <PanelLeftClose />
          </button>
        )}
      </div>
      <nav className="rail-nav" aria-label="工作台">
        {[0, 1, 2, 3].map(button)}
        <div className="separator" />
        {[4, 5].map(button)}
      </nav>
      <div className="rail-bottom">
        <button
          className="rail-item setup"
          title="切换外观"
          aria-label="切换外观"
          onClick={skins}
        >
          <span className="icon-holder">
            <Palette />
          </span>
          <span className="rail-copy">切换外观</span>
          <i className="rail-copy skin-dot" />
        </button>
        <button
          className="rail-item setup"
          title="快捷键与设置"
          onClick={settings}
        >
          <span className="icon-holder">
            <Settings2 />
          </span>
          <span className="rail-copy">偏好设置</span>
        </button>
        <div className="modes" role="group" aria-label="外观">
          {[false, true].map((v, i) => (
            <button
              key={i}
              title={dark === v ? (v ? "深色外观" : "浅色外观") : "切换外观"}
              aria-pressed={v === dark}
              aria-label={v ? "深色外观" : "浅色外观"}
              onClick={() => theme(v)}
            >
              {dark === v && (
                <motion.i
                  className="lens"
                  layoutId="light"
                  transition={glide}
                />
              )}
              {v ? <Moon /> : <Sun />}
              <span className="rail-copy">{v ? "深色" : "浅色"}</span>
            </button>
          ))}
        </div>
        <button
          title="切换外观"
          className="mini-mode"
          onClick={() => theme(!dark)}
        >
          {dark ? <Sun /> : <Moon />}
        </button>
      </div>
    </motion.aside>
  );
}

function StartCount({ n }: { n: number }) {
  const [v, set] = useState(0);
  useEffect(() => {
    const a = animate(0, n, {
      delay: 0.11,
      duration: 0.76,
      ease: timing,
      onUpdate: (x) => set(Math.round(x)),
    });
    return () => a.stop();
  }, []);
  return <>{v}</>;
}

export function Digits({ n }: { n: number }) {
  const reduce = useReducedMotion(),
    first = useRef(n);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setReady(true), 925);
    return () => clearTimeout(timer);
  }, []);
  const s = String(n);
  return (
    <strong className="digits" aria-label={s}>
      {!reduce && !ready && n === first.current ? (
        <StartCount n={n} />
      ) : (
        s.split("").map((c, i) => (
          <span key={s.length - i} className="wheel" aria-hidden>
            <AnimatePresence initial={false}>
              <motion.span
                key={c}
                transition={{ duration: 0.3, ease: timing }}
                initial={{ y: "95%", opacity: 0 }}
                animate={{ y: 0, opacity: 1 }}
                exit={{ y: "-95%", opacity: 0 }}
              >
                {c}
              </motion.span>
            </AnimatePresence>
          </span>
        ))
      )}
    </strong>
  );
}

function Orbit({ progress, show }: { progress: number; show: () => void }) {
  const reduce = useReducedMotion();
  const amount = useMotionValue(reduce ? progress : 0);
  const length = useTransform(amount, (p) => p / 100);
  const turn = useTransform(amount, (p) => p * 3.6);
  const first = useRef(true);
  useEffect(() => {
    const a = animate(amount, progress, {
      duration: reduce ? 0 : first.current ? 0.92 : 0.45,
      ease: timing,
      delay: reduce || !first.current ? 0 : 0.1,
    });
    first.current = false;
    return () => a.stop();
  }, [progress, reduce]);
  return (
    <button
      type="button"
      onClick={show}
      title="按品类查看盘点进度"
      className="orbit"
      aria-label={"盘点进度 " + progress + "%"}
    >
      <svg viewBox="0 0 128 128" aria-hidden>
        <circle
          cx="64"
          cy="64"
          r="55"
          fill="none"
          stroke="#ffffff38"
          strokeWidth="7"
        />
        <motion.circle
          cx="64"
          cy="64"
          r="55"
          fill="none"
          stroke="#fff"
          strokeWidth="7"
          strokeLinecap="round"
          transform="rotate(-90 64 64)"
          style={{ pathLength: length }}
        />
        <DialMarks />
        {progress > 0 && (
          <motion.g
            style={{
              rotate: turn,
              transformOrigin: "64px 64px",
              transformBox: "view-box",
            }}
          >
            <circle cx="64" cy="9" r="8" fill="white" opacity=".3" />
            <circle cx="64" cy="9" r="5.3" fill="white" />
          </motion.g>
        )}
      </svg>
      <span>
        <Digits n={progress} />
        <b>%</b>
      </span>
      <small>盘点进度</small>
    </button>
  );
}

export function Overview({
  info,
  round,
  progress,
  select,
  jump,
  show,
}: {
  info: ReturnType<typeof stats>;
  round: Round;
  progress: number;
  select: () => void;
  jump: Jump;
  show: () => void;
}) {
  return (
    <motion.div
      className="overview"
      initial={{ opacity: 0, y: 15 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.46, ease: timing }}
    >
      <div className="ov-left">
        <button className="roundname" title="盘点批次" onClick={select}>
          <span>{round.title}</span>
          <ChevronDown />
        </button>
        <button
          className="round-detail"
          onClick={show}
          aria-label="查看品类进度"
        >
          已盘 {info.done} / {info.total} 款 <i /> 未扫 {info.total - info.done}{" "}
          款 <ChevronRight />
        </button>
        <div className="counters">
          <button title="查看本轮账内实物" onClick={() => jump("账内实物")}>
            <span>账面件数</span>
            <Digits n={info.book} />
          </button>
          <button title="查看有实盘数量的商品" onClick={() => jump("有实盘")}>
            <span>实盘件数</span>
            <Digits n={info.qty} />
          </button>
          <button
            title="查看盘盈、盘亏和陌生商品"
            onClick={() => jump("差异商品")}
          >
            <span>差异商品</span>
            <Digits n={info.issues} />
          </button>
        </div>
      </div>
      <Orbit progress={progress} show={show} />
    </motion.div>
  );
}
export function ScanCursor({ serial }: { serial: number }) {
  const reduce = useReducedMotion();
  return (
    <AnimatePresence>
      {serial > 0 && !reduce && (
        <motion.i
          key={serial}
          className="sweep"
          initial={{ x: "-100%", opacity: 0 }}
          animate={{ x: "465%", opacity: [0, 1, 0.55, 0] }}
          transition={{ duration: 0.46, ease: "easeOut" }}
        />
      )}
    </AnimatePresence>
  );
}

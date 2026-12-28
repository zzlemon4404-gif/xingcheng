import { chromium } from "playwright-core";
import { resolve } from "node:path";
import assert from "node:assert/strict";

const b = await chromium.launch({ executablePath: process.env.BROWSER });
try {
  const p = await b.newPage({ viewport: { width: 1500, height: 900 } });
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.setDefaultTimeout(7000);
  await p.route("http://localhost/**", (r) =>
    r.fulfill({
      path: resolve(
        "dist",
        "." +
          (new URL(r.request().url()).pathname === "/"
            ? "/index.html"
            : new URL(r.request().url()).pathname),
      ),
    }),
  );
  await p.goto("http://localhost/");
  const click = (name) =>
    p.getByRole("button", { name, exact: true }).first().click();
  const el = (s) => p.locator(s).first();
  const box = async (s) => await el(s).boundingBox();
  const db = () =>
    p.evaluate(() => JSON.parse(localStorage.getItem("yl-prism-1")));
  await el("tbody tr").waitFor();
  await p.waitForTimeout(1200);
  assert.deepEqual(
    await p.locator("th").allInnerTexts(),
    "序号 品名 款号 条码 品类 零售价 进货价 账面数量 本次数量 同码累计 当前差异 状态 备注 时间 操作".split(
      " ",
    ),
  );
  const old = await box(".sheet");
  await click("隐藏工作台"); await p.waitForTimeout(580);
  assert((await box(".sheet")).width > old.width+175);
  await click("显示工作台"); await p.waitForTimeout(580);
  assert(Math.abs((await box(".sheet")).width-old.width)<1);
  await click("收起侧栏");
  await p.waitForTimeout(580);
  assert((await box(".sheet")).width > old.width + 105);
  await click("展开侧栏");
  await p.waitForTimeout(540);
  assert(Math.abs((await box(".sheet")).width - old.width) < 1);
  console.log("rail width, scan columns OK");
  await click("模拟扫码");
  assert.equal((await db()).round.entries.length, 20);
  assert.equal(await el(".orbit").getAttribute("aria-label"), "盘点进度 74%");
  await p.keyboard.type("6901082010020");
  await p.keyboard.press("Enter");
  assert.equal((await db()).round.entries.length, 21);
  assert.equal(await el(".orbit").getAttribute("aria-label"), "盘点进度 74%");
  assert.equal(
    await el(".counters>div:nth-child(2) strong").getAttribute("aria-label"),
    "199",
  );
  await click("专注扫码");
  assert(!(await el(".rail").isVisible()));
  await p.keyboard.press("Escape");
  await el(".rail").waitFor();
  await el(".thumbnail").click();
  await p.waitForTimeout(550);
  const enlarged = await box(".enlarged");
  assert(
    enlarged.width > 340 && Math.abs(enlarged.x + enlarged.width / 2 - 750) < 2,
  );
  await p.keyboard.press("Escape");
  await el(".enlarged").waitFor({ state: "detached" });
  await click("盘盈");
  assert.equal(await p.locator("tbody tr").count(), 2);
  await click("全部");
  assert.equal(await p.locator("tbody tr").count(), 21);
  console.log("progress, duplicate code, focus, zoom and filters OK");
  await p.emulateMedia({ reducedMotion: "reduce" });
  for (const w of [1050, 1280, 1440, 1920]) {
    await p.setViewportSize({ width: w, height: w > 1300 ? 900 : 680 });
    for (const rail of ["收起侧栏", "展开侧栏"]) {
      await click(rail);
      await p.waitForTimeout(150);
      for (const key of ["现场盘点", "差异核对"]) {
        await click(key);
        await p.waitForTimeout(170);
        const sizes = await p.evaluate(() =>
          [".bar", ".heading", ".scan-head", ".overview", ".rail", ".scan-tail"]
            .map((s) => document.querySelector(s))
            .filter(Boolean)
            .map((e) => [
              e.className,
              e.scrollWidth - e.clientWidth,
              Math.round(e.getBoundingClientRect().right) - innerWidth,
            ]),
        );
        for (const [c, delta, r] of sizes)
          assert(
            r < 1 &&
              (c.includes("rail") || c.includes("overview") || delta < 3),
            JSON.stringify({ w, key, rail, c, delta, r }),
          );
      }
    }
  }
  assert.deepEqual(errors, []);
  console.log(
    "both rail states at four sizes, reduced motion and no JS errors OK",
  );
} finally {
  await b.close();
}

import { chromium } from "playwright-core";
import { resolve } from "node:path";
import assert from "node:assert/strict";

const browser = await chromium.launch({ executablePath: process.env.BROWSER });
try {
  const p = await browser.newPage({
    viewport: { width: 1560, height: 940 },
    reducedMotion: "reduce",
  });
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.setDefaultTimeout(18000);
  await p.route("http://localhost/**", (r) => {
    const path = new URL(r.request().url()).pathname;
    return r.fulfill({
      path: resolve("dist", "." + (path === "/" ? "/index.html" : path)),
    });
  });
  const el = (s) => p.locator(s).first();
  const click = (name) =>
    p.getByRole("button", { name, exact: true }).first().click();
  const rows = p.locator(".grid tbody tr");
  const count = async (n) => {
    await p.waitForFunction(
      (n) => document.querySelectorAll(".grid tbody tr").length === n,
      n,
    );
  };
  const shot = async (name) => {
    if (!process.env.SHOTS) return;
    await p.mouse.move(750, 49);
    await p.waitForTimeout(460);
    await p.screenshot({ path: resolve(process.env.SHOTS, name + ".png") });
  };
  const closed = () => p.getByRole("dialog").waitFor({ state: "detached" });
  const state = () => p.evaluate(() => localStorage.getItem("yl-prism-1"));
  await p.goto("http://localhost/");
  await count(19);
  assert.equal(await p.locator(".overview .prism, .overview .etch").count(), 0);
  const initial = await state();
  await shot("现场");
  await el(".orbit").click();
  await shot("品类进度");
  assert.equal(await p.locator(".pace-row").count(), 6);
  await p.locator(".pace-row").filter({ hasText: "球鞋" }).click();
  await closed();
  await count(1);
  assert.match(await rows.first().innerText(), /未扫/);
  assert.match(await rows.first().innerText(), /球鞋/);
  await el(".counters button:nth-child(3)").click();
  await count(4);
  assert.ok((await rows.allInnerTexts()).every((txt) => /盘盈|盘亏/.test(txt)));
  await shot("差异商品");
  for (const [name, n] of [
    ["相符", 15],
    ["盘亏", 2],
    ["盘盈", 2],
    ["未扫", 8],
    ["陌生商品", 0],
  ]) {
    await el('.mix-labels [data-kind="' + name + '"]').click();
    await count(n);
  }
  await el(".audit-numbers button:last-child").click();
  await count(12);
  await shot("状态分布");
  await el(".counters button:first-child").click();
  await count(27);
  await el(".counters button:nth-child(2)").click();
  await count(19);
  console.log(
    "status distribution, overview totals and category drill-down OK",
  );
  await click("汇总");
  await shot("汇总表");
  await click("品类对比");
  await shot("品类对比");
  await p.locator(".plot-scroll button").filter({ hasText: "球拍" }).click();
  await closed();
  await count(5);
  assert.ok(
    (await rows.allInnerTexts()).every(
      (t) => t.includes("球拍") && !t.includes("未扫"),
    ),
  );
  await click("汇总");
  await click("盘亏合计");
  await closed();
  await count(2);
  await el("tbody .product").click();
  await shot("资料");
  assert.equal(await p.locator(".pair-bars i").count(), 2);
  const ruler = await el(".pair-bars").boundingBox();
  const card = await el(".stat-ribbon").boundingBox();
  assert(ruler.x > card.x && ruler.x + ruler.width < card.x + card.width);

  await click("关闭");
  await closed();
  assert.equal(await state(), initial);
  console.log("category vs. report, stock comparison, no data writes OK");
  await p.setViewportSize({ width: 1050, height: 680 });
  await click("查看品类进度");
  const box = await el(".panel").boundingBox();
  assert(
    box.x >= 0 &&
      box.y >= 0 &&
      box.x + box.width <= 1050 &&
      box.y + box.height <= 680,
  );
  await click("关闭");
  await closed();
  await click("现场盘点");
  await p.keyboard.press("F2");
  for (const c of ["6901082010001", "6901082010001", "00001234"]) {
    await p.keyboard.type(c);
    await p.keyboard.press("Enter");
  }
  await count(22);
  assert.match(await rows.first().innerText(), /陌生商品/);
  await el(".counters button:nth-child(3)").click();
  await count(5);
  await click("查看陌生商品 1 款");
  await count(1);
  assert.match(await rows.first().innerText(), /00001234/);
  assert.deepEqual(errors, []);
  console.log(
    "small window, rapid repeats, unknown SKU progress and filters OK",
  );
} catch (e) {
  console.error(e);
  process.exitCode = 1;
} finally {
  await browser.close();
}

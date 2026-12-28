import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import Excel from "exceljs";
import { resolve } from "node:path";
const b = await chromium.launch({
  args: ["--disable-gpu"],
  executablePath: process.env.BROWSER,
});
const p = await b.newPage({ viewport: { width: 1560, height: 940 } });
const errors = [];
p.on("pageerror", (e) => {
  console.error(e);
  errors.push(e.message);
});
p.setDefaultTimeout(3000);
await p.route("http://localhost/**", (r) => {
  const path = new URL(r.request().url()).pathname;
  return r.fulfill({
    path: resolve("dist", "." + (path === "/" ? "/index.html" : path)),
  });
});
const btn = (name) => p.getByRole("button", { name, exact: true }).first();
const click = async (name) => {
  console.log("click", name);
  await btn(name).click();
};
const data = () =>
  p.evaluate(() => JSON.parse(localStorage.getItem("yl-prism-1")));
const scan = async (c) => {
  const input = p.getByLabel("扫描条码");
  await input.fill(c);
  await input.press("Enter");
};
const snap = async (n) => {
  await p.waitForTimeout(530);
  await p.screenshot({
    path: (process.env.SHOTS || "/tmp") + "/" + n + ".png",
  });
};
const row = p.locator("tbody tr").first();
const txt = () => row.innerText();
const wait = () => p.waitForTimeout(280);
try {
  await p.goto("http://localhost/");
  await row.waitFor();
  await p.keyboard.press("F2");
  for (let i = 0; i < 6; i++) {
    await p.keyboard.type("6901082010001");
    await p.keyboard.press("Enter");
  }
  assert.equal((await data()).round.entries.length, 25);
  assert.equal(await row.locator("td").nth(9).innerText(), "11");
  console.log("keyboard burst OK");
  await click("差异核对");
  await click("财务列");
  assert.equal(await p.locator("th").count(), 15);
  await click("汇总");
  await p.getByRole("dialog").getByText("合计", { exact: true }).waitFor();
  await click("关闭");
  await click("实际库存");
  await row.locator(".product").click();
  await p.locator("[name=qty]").fill("11");
  await p.locator("[name=why]").fill("测试");
  await click("保存修改");
  assert.equal((await data()).stock[0].book, 11);
  assert.equal((await data()).history[0].entries.at(-1).qty, 6);
  await click("账面库存");
  await click("导入账面");
  await click("使用示例账面");
  assert.ok(await btn("确认开始盘点").isDisabled());
  console.log("stock adjustment isolation and active import gate OK");
  const phone = await b.newPage({
    isMobile: true,
    hasTouch: true,
    viewport: { width: 393, height: 852 },
  });
  await phone.route("http://localhost/**", (r) => {
    const path = new URL(r.request().url()).pathname;
    return r.fulfill({
      path: resolve("dist", "." + (path === "/" ? "/index.html" : path)),
    });
  });
  await phone.goto("http://localhost/");
  await phone.getByRole("button", { name: "模拟扫码" }).tap();
  await phone.getByRole("button", { name: "差异核对" }).tap();
  await phone.getByRole("heading", { name: "差异核对" }).waitFor();
  console.log("393x852 desktop viewport touch OK");
  assert.deepEqual(errors, []);
} catch (e) {
  await snap("FAIL");
  throw e;
} finally {
  await b.close();
}

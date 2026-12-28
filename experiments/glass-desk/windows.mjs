import { chromium } from "playwright-core";
import { resolve } from "node:path";
import assert from "node:assert/strict";
const browser = await chromium.launch({ executablePath: process.env.BROWSER });
const p = await browser.newPage({
  viewport: { width: 1500, height: 900 },
  reducedMotion: "reduce",
});
const errors = [];
p.on("pageerror", (e) => errors.push(e.message));
p.setDefaultTimeout(18000);
await p.route("http://localhost/**", (route) => {
  const path = new URL(route.request().url()).pathname;
  return route.fulfill({
    path: resolve("dist", "." + (path === "/" ? "/index.html" : path)),
  });
});
const dialog = p.getByRole("dialog");
const click = (name) =>
  p.getByRole("button", { name, exact: true }).first().click();
const press = (key) => p.keyboard.press(key);
const shot = async (name) => {
  if (!process.env.SHOTS) return;
  await p.mouse.move(655, 32);
  await p.waitForTimeout(280);
  await p.screenshot({ path: resolve(process.env.SHOTS, name + ".png") });
};
const current = () =>
  p.evaluate(() => JSON.parse(localStorage.getItem("yl-prism-1")));
const closed = () => dialog.waitFor({ state: "detached" });
const measure = async (name) => {
  await dialog.waitFor();
  const ok = await dialog.evaluate((el) => {
    const b = el.getBoundingClientRect();
    const hit = document.elementFromPoint(b.left + b.width / 2, b.top + 30);
    return (
      b.top >= -1 &&
      b.left >= -1 &&
      b.bottom <= innerHeight + 1 &&
      b.right <= innerWidth + 1 &&
      el.scrollWidth <= el.clientWidth + 1 &&
      el.contains(hit)
    );
  });
  assert(ok, "layer overflow or occlusion: " + name);
};
try {
  await p.goto("http://localhost/");
  const first = p.locator("tbody tr").first();
  await first.locator(".product").click();
  await measure("detail");
  await shot("商品详情");
  const field = dialog.locator("[name=name]");
  const original = await field.inputValue();
  await field.fill("检查未保存内容");
  await click("价格与库存");
  await click("备注与标注");
  await dialog.locator("[name=note]").fill("试填");
  await press("Escape");
  await click("继续编辑");
  await click("基本资料");
  assert.equal(await field.inputValue(), "检查未保存内容");
  await click("取消");
  await click("放弃修改");
  await closed();
  assert((await first.innerText()).includes(original));
  await first.locator(".product").click();
  await click("查看大图");
  await click("还原图片");
  await click("备注与标注");
  await dialog.locator("[name=entry]").fill("核对 01");
  await click("保存修改");
  await closed();
  assert.equal((await current()).round.entries[0].note, "核对 01");
  console.log("tab state, edit protection, inline zoom and saved notes OK");
  await first.locator(".step input").click();
  const quantity = dialog.getByLabel("本次数量", { exact: true });
  await quantity.fill("0");
  assert(await dialog.getByText("确认修改", { exact: true }).isDisabled());
  await quantity.fill("7");
  await measure("quantity");
  await shot("快捷改数");
  await press("Enter");
  await closed();
  assert.equal((await current()).round.entries[0].qty, 7);
  assert.match(await first.innerText(), /盘盈/);
  await first.getByTitle("更多操作").click();
  await shot("行旁菜单");
  await press("ArrowDown");
  await click("修改本次数量");
  await measure("quantity from menu");
  await click("5 件");
  await click("确认修改");
  await closed();
  await click("筛选");
  await click("球鞋");
  await measure("filter");
  await shot("分类筛选");
  assert.match(await dialog.locator(".filter-label").innerText(), /2/);
  await click("羽毛球鞋");
  await click("应用筛选");
  await closed();
  assert.equal(await p.locator("tbody tr").count(), 2);
  await click("重置");
  console.log("quantity from cell and menu, two-level filters OK");
  await p.setViewportSize({ width: 1050, height: 680 });
  const last = p.locator("tbody tr").last();
  await last.locator(".actions button").first().click();
  await measure("menu on last row");
  await click("删除该笔扫码");
  await measure("delete on last row");
  await click("取消");
  await closed();
  await p.locator(".grid").evaluate((el) => {
    el.scrollTop = 0;
    el.scrollLeft = 0;
  });
  await first.locator(".product").click();
  await measure("short detail");
  await click("取消");
  await closed();
  await p.getByTitle("快捷键与设置").click();
  await measure("preferences");
  await shot("偏好设置");
  await click("紧凑");
  await click("快捷键");
  await click("本机数据");
  await click("外观与显示");
  await p.locator(".theme-link").click();
  await measure("theme picker");
  await click("翡翠夜");
  await click("应用外观");
  await closed();
  await p.locator("main[data-skin=teal]").waitFor();
  await p.locator(".rail-item[aria-label=差异核对]").click();
  await click("汇总");
  await measure("compact summary");
  await p.setViewportSize({ width: 1500, height: 900 });
  await shot("差异汇总");
  await click("关闭");
  await closed();
  await p.locator(".rail-item[aria-label=现场盘点]").click();
  await p.locator("tbody .product").nth(1).click();
  await shot("暗色详情");
  console.log("last row, 1050x680, compact setting, theme and recap OK");
  assert.deepEqual(errors, []);
} catch (e) {
  await shot("window-test");
  throw e;
} finally {
  await browser.close();
}

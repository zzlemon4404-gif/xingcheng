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
p.setDefaultTimeout(8000);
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
  await p.waitForTimeout(1200);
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
  assert.equal(await p.locator("th").count(), 15);
  await click("模拟扫码");
  console.log("scan", await txt());
  assert.equal((await data()).round.entries.length, 20);
  await scan("6901082010001");
  await scan("6901082010001");
  assert.match(await txt(), /盘盈/);
  await row.getByTitle("删除该笔").click();
  await click("确认删除");
  await click("撤销");
  assert.equal((await data()).round.entries[0].del, false);
  await row.getByLabel("增加").click();
  assert.equal((await data()).round.entries[0].qty, 2);
  await p.getByLabel("搜索", { exact: true }).fill("疾影");
  assert.equal(await p.locator("tbody tr").count(), 3);
  await click("筛选");
  await click("球鞋");
  await click("应用筛选");
  assert.match(await txt(), /疾影/);
  await click("重置");
  await scan("00101001");
  assert.match(await txt(), /陌生商品/);
  await row.getByTitle("更多操作").click();
  await click("商品详情");
  await p.getByRole("dialog").locator("[name=name]").fill("试用护腕");
  await click("保存修改");
  assert.match(await txt(), /试用护腕/);
  await click("差异核对");
  await row.getByText("核对", { exact: true }).click();
  await click("收银台已更正");
  await p.getByRole("checkbox").check();
  await click("确认已更正");
  assert.equal((await data()).round.marks["00101001"], "已更正");
  await click("现场盘点");
  await scan("00101001");
  assert.equal((await data()).round.marks["00101001"], undefined);
  await click("挂单");
  await click("新增挂单");
  await click("确认成交");
  assert.equal((await data()).round.sales[0].status, "已成交");
  await click("关闭");
  console.log("scan, adjustment, undo, search, filter, correction, sale OK");
  await click("扫完核对");
  await click("进入核对");
  await click("结束盘点");
  await click("查看待核对");
  await click("批量核对");
  await p.getByRole("checkbox").check();
  await p.getByRole("button", { name: /确认核对 .* 项/ }).click();
  await click("结束盘点");
  await click("确认结束盘点");
  assert.equal((await data()).history.length, 2);
  await click("实际库存");
  assert.equal((await data()).stock[0].book, 7);
  await click("变动记录");
  await row.waitFor();
  await click("盘点记录");
  await click("查看");
  await click("导出");
  let dl = p.waitForEvent("download");
  await click("导出本轮完整报告");
  const w = new Excel.Workbook();
  await w.xlsx.readFile(await (await dl).path());
  assert.equal(w.worksheets.length, 6);
  assert.deepEqual(
    w.worksheets.map((s) => s.name),
    ["使用说明", "账面库存", "扫码录入", "差异比对", "异常项", "差异汇总"],
  );
  assert.equal(
    w.getWorksheet("差异汇总").getCell("E3").value,
    (await data()).history[0].entries.reduce(
      (n, e) => n + (e.code === "00101001" ? 0 : e.qty),
      0,
    ) - 297,
  );
  await click("更正复核");
  await click("导入收银库存");
  await click("模拟收银回传");
  await click("确认对比");
  assert.match(await txt(), /仍有差异/);
  await p.reload();
  await click("账面库存");
  await click("导入账面");
  const sh = new Excel.Workbook(),
    ws = sh.addWorksheet("test");
  ws.addRows([
    ["条码/简码", "商品名称", "库存"],
    ["000100", "测试球", 2],
    ["000100", "第二项", 3],
  ]);
  const choose = async () =>
    p.locator("input[type=file]").setInputFiles({
      name: "test.xlsx",
      mimeType:
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer: await sh.xlsx.writeBuffer(),
    });
  await choose();
  await p.getByText(/条码重复/).waitFor();
  assert.equal(await btn("确认开始盘点").isDisabled(), true);
  ws.spliceRows(3, 1);
  await choose();
  await click("确认开始盘点");
  await scan("000100");
  assert.match(await txt(), /测试球/);
  assert.equal((await data()).history[0].entries.length, 24);
  console.log(
    "end gate, zero, freeze, stock, export, post-check, duplicate, reimport OK",
  );
  await p.evaluate(() => localStorage.clear());
  await p.reload();
  await row.waitFor();
  await snap("盘点桌面");
  await click("深色外观");
  await click("差异核对");
  await click("全部");
  await snap("夜间核对");
  await row.getByTitle("雷霆 80 羽毛球拍").click();
  await snap("商品面板");
  await click("关闭");
  await click("浅色外观");
  for (const [width, height] of [
    [1050, 680],
    [1280, 720],
    [1440, 900],
    [1920, 1080],
  ]) {
    await p.setViewportSize({ width, height });
    for (const name of [
      "现场盘点",
      "差异核对",
      "账面库存",
      "实际库存",
      "盘点记录",
      "更正复核",
    ]) {
      await click(name);
      await wait();
      const sizes = await p.evaluate(() => [
        document.documentElement.scrollWidth,
        document.documentElement.scrollHeight,
        document.querySelector("footer").getBoundingClientRect().bottom,
        document.querySelector(".bar").scrollWidth,
        document.querySelector(".bar").clientWidth,
      ]);
      assert(
        sizes[0] <= width &&
          sizes[1] <= height &&
          sizes[2] <= height &&
          sizes[3] <= sizes[4] + 1,
        name + sizes,
      );
      if (name === "现场盘点") {
        await click("筛选");
        await wait();
        assert(
          await p.getByRole("dialog").evaluate((el) => {
            let rc = el.getBoundingClientRect();
            return (
              rc.bottom <= innerHeight &&
              el.contains(document.elementFromPoint(rc.x + 44, rc.y + 48))
            );
          }),
        );
        await click("关闭");
      }
    }
    console.log(width, height, "ok");
  }
  assert.deepEqual(errors, []);
} catch (e) {
  await snap("FAIL");
  throw e;
} finally {
  await b.close();
}

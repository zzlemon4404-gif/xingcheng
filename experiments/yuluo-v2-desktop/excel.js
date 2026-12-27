import ExcelJS from "exceljs";
import { assert, rows, sum } from "./model.js";
const keys = {
  code: ["条码/简码", "条形码", "条码", "商品条码"],
  name: ["商品名称", "品名", "商品"],
  book: ["库存", "库存数量", "账面数量", "账面库存", "最新库存"],
  sku: ["货号", "款号"],
  cat: ["品类", "一级品类"],
  sub: ["店内末级品类", "二级品类"],
  price: ["门店零售价(元)", "零售价"],
  cost: ["平均进货价", "进货价"],
  member: ["门店会员价(元)", "会员价"],
  loc: ["货位"],
  kind: ["商品类型", "属性"],
};
const cols = Object.entries(keys).map(([k, v]) => [v[0], k]);
export const recon = [
  ["商品名称", "name"],
  ["条码", "code"],
  ["货号", "sku"],
  ["品类", "cat"],
  ["原账面", "book"],
  ["成交", "sales"],
  ["应有", "expected"],
  ["实盘", "count"],
  ["数量差异", "diff"],
  ["零售价", "price"],
  ["差异金额", "amount"],
  ["状态", "status"],
  ["已核对", (p) => (p.ok ? "是" : "否")],
  ["收银台已更正", (p) => (p.fixed ? "是" : "否")],
  ["标注", "flag"],
  ["备注", "note"],
];
export const review = [
  ["商品名称", "name"],
  ["条码", "code"],
  ["历史实盘", "count"],
  ["当时差异", "diff"],
  ["最新库存", "latest"],
  ["剩余差异", "gap"],
  ["复核状态", "result"],
];
function sheet(w, name, columns, list) {
  const t = w.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1 }] });
  t.columns = columns.map(([header, k]) => ({
    header,
    width: k === "name" || k === "note" ? 32 : k === "code" ? 24 : 17,
  }));
  for (let p of list)
    t.addRow(
      columns.map(([, k]) => (typeof k === "function" ? k(p) : p[k]) ?? null),
    );
  t.getRow(1).eachCell((c) => {
    c.font = { bold: true, color: { argb: "FFFFFFFF" } };
    c.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF234A76" },
    };
  });
  t.getRow(1).height = 24;
}
export async function exportBook(mode, r, list) {
  let w = new ExcelJS.Workbook();
  if (mode === "账面模板" || mode === "复核样例" || mode === "账面库存")
    sheet(w, mode, cols, list);
  else if (mode === "更正复核") sheet(w, mode, review, list);
  else if (mode === "实际库存")
    sheet(
      w,
      mode,
      [
        ...cols.filter((c) => c[1] !== "book"),
        ["实际库存", "actual"],
        ["来源", "origin"],
        ["确认日期", "day"],
      ],
      list,
    );
  else {
    let d = rows(r),
      map = new Map(d.map((x) => [x.code, x.name]));
    sheet(
      w,
      "盘点汇总",
      [
        ["名称", "name"],
        ["日期", "day"],
        ["状态", "phase"],
        ["实盘件数", "units"],
        ["净差异件数", "gap"],
        ["已知差异金额", "amt"],
        ["缺价差异款数", "missing"],
      ],
      [
        {
          ...r,
          units: sum(d, (p) => (p.service ? 0 : p.count)),
          gap: sum(d, (p) => p.diff),
          amt: sum(d, (p) => p.amount),
          missing: d.filter((p) => p.diff && p.price == null).length,
        },
      ],
    );
    sheet(
      w,
      "账面库存",
      cols,
      r.items.filter((x) => !x.unknown),
    );
    sheet(w, "实盘与差异", recon, d);
    sheet(
      w,
      "扫码流水",
      [
        ["时间", "at"],
        ["原始条码", (e) => e.raw || e.code],
        ["归属条码", "code"],
        ["商品", (e) => map.get(e.code)],
        ["本次数量", "n"],
        ["状态", (e) => (e.del ? "已撤销" : "有效")],
      ],
      r.events,
    );
    sheet(
      w,
      "挂单与成交",
      [
        ["时间", "at"],
        ["条码", "code"],
        ["数量", "n"],
        ["状态", "status"],
      ],
      r.holds,
    );
    sheet(
      w,
      "操作记录",
      [
        ["时间", "at"],
        ["操作", "action"],
        ["详情", "note"],
      ],
      r.audit,
    );
  }
  return await w.xlsx.writeBuffer();
}
export async function download(mode, r, list) {
  const data = await exportBook(mode, r, list);
  let url = URL.createObjectURL(
      new Blob([data], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      }),
    ),
    a = document.createElement("a");
  a.href = url;
  a.download = (r?.name || "羽落星城") + "-" + mode + ".xlsx";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
export async function parse(buf, check = false) {
  let w = new ExcelJS.Workbook();
  await w.xlsx.load(buf);
  let t = w.worksheets[0];
  assert(t, "没有工作表");
  let norm = (x) => String(x).normalize("NFKC").replace(/\s/g, "");
  let header = t.getRow(1).values.map(norm);
  const pos = Object.fromEntries(
    Object.entries(keys).map(([k, names]) => [
      k,
      header.findIndex((x) => names.includes(x)),
    ]),
  );
  for (let k of check
    ? ["code", "book"]
    : ["code", "name", "book", "price", "cost"])
    assert(pos[k] > 0, "缺少列「" + keys[k][0] + "」");
  let list = [],
    seen = new Set(),
    errors = [];
  t.eachRow((row, i) => {
    if (i === 1) return;
    try {
      const cell = (k) => (pos[k] > 0 ? row.getCell(pos[k]) : null);
      const val = (k) => cell(k)?.text?.trim() || "";
      const number = (k) => {
        let s = val(k).replace(/,/g, "");
        if (!s || s === "-") return null;
        assert(
          Number.isFinite(+s) &&
            (!["member", "cost", "price"].includes(k) || +s >= 0),
          "无效数值 " + s,
        );
        return +s;
      };
      let code = val("code"),
        n = number("book"),
        name = val("name");
      assert(code && n !== null && (check || name), "条码、库存或品名缺失");
      assert(
        !cell("code").formula &&
          !/[eE][+-]\d+$/.test(code) &&
          !(typeof cell("code").value === "number" && code.length > 15),
        "条码精度不明，请改成文本",
      );
      assert(!seen.has(code), "条码重复 " + code);
      seen.add(code);
      let sub = val("sub"),
        cat =
          val("cat") ||
          (/雷霆|风暴|锋影|战戟|球拍/.test(sub)
            ? "球拍"
            : /装|裤|裙/.test(sub)
              ? "服装"
              : /鞋/.test(sub)
                ? "鞋类"
                : sub || "未分类");
      list.push({
        code,
        name: name || code,
        book: n,
        sku: val("sku"),
        cat,
        sub,
        price: number("price"),
        cost: number("cost"),
        member: number("member"),
        loc: val("loc"),
        kind: val("kind"),
        service: /服务|课程/.test(val("kind")),
      });
    } catch (e) {
      errors.push("第 " + i + " 行 · " + e.message);
    }
  });
  assert(
    !errors.length,
    errors.slice(0, 4).join(" / ") +
      "。共 " +
      errors.length +
      " 条异常，未导入。",
  );
  assert(list.length, "没有有效商品");
  return list;
}

import { blank, type Product } from "./model";
export async function loadSheet(file: File) {
  const Excel = (await import("exceljs")).default;
  if (file.size > 10 * 1024 * 1024)
    throw Error("请选择小于 10 MB 的 XLSX 文件");
  const wb = new Excel.Workbook();
  await wb.xlsx.load(await file.arrayBuffer());
  const sheet = wb.worksheets[0],
    goods: Product[] = [],
    bad: string[] = [],
    seen = new Set<string>();
  const names: string[] = [],
    head = sheet.getRow(1);
  head.eachCell((cell, i) => (names[i] = cell.text.trim()));
  const find = (...keys: string[]) => names.findIndex((v) => keys.includes(v));
  const bc = find("条码", "条码/简码", "商品条码"),
    qty = find("库存", "账面数量", "收银库存", "实际库存", "库存数量");
  if (bc < 1 || qty < 1) throw Error("首行缺少条码或库存列，请下载模板核对");
  sheet.eachRow((row, i) => {
    if (i === 1) return;
    const get = (...keys: string[]) => {
      const k = find(...keys);
      return k > 0 ? row.getCell(k).text.trim() : "";
    };
    const code = row.getCell(bc).text.trim(),
      stock = row.getCell(qty).text.trim();
    const price = (...keys: string[]) => {
      const s = get(...keys);
      return s === "" ? null : Number(s);
    };
    const p = {
      ...blank(code),
      name: get("商品名称", "品名") || code,
      sku: get("款号", "货号"),
      book: Number(stock),
      cat: get("品类", "店内末级品类") || "未分类",
      sub: get("二级品类"),
      price: price("零售价", "门店零售价(元)"),
      cost: price("进货价", "平均进货价"),
      member: price("会员价", "门店会员价(元)"),
      type: get("商品类型") || "标品",
      attr: get("属性") || "实物",
      note: get("备注"),
      loc: get("货位"),
    };
    let reason =
      !/^[a-zA-Z0-9_.+/-]{1,64}$/.test(code) ||
      /e[+-]\d+$/i.test(code) ||
      (typeof row.getCell(bc).value === "number" && code.length > 15)
        ? "条码为空或格式不安全"
        : seen.has(code)
          ? "条码重复"
          : !stock || !Number.isSafeInteger(p.book)
            ? "库存应为整数"
            : [p.price, p.cost, p.member].some(
                  (n) => n !== null && (!Number.isFinite(n) || n < 0),
                )
              ? "价格无效"
              : "";
    if (reason) bad.push("第 " + i + " 行 · " + reason);
    else {
      goods.push(p);
      seen.add(code);
    }
  });
  if (!goods.length && !bad.length) throw Error("表格为空");
  return { goods, bad };
}
export type Sheet = {
  name: string;
  heads: string[];
  rows: (string | number | null | undefined)[][];
};
export async function download(title: string, sheets: Sheet[]) {
  const Excel = (await import("exceljs")).default;
  const wb = new Excel.Workbook();
  for (const { name, heads, rows } of sheets) {
    const sheet = wb.addWorksheet(name, {
      views: [{ state: "frozen", ySplit: 1 }],
    });
    sheet.columns = heads.map((header) => ({
      header,
      width:
        header === "品名" || header === "备注"
          ? 30
          : header === "条码"
            ? 24
            : 17,
    }));
    sheet.addRows(rows);
    sheet.autoFilter = { from: "A1", to: { row: 1, column: heads.length } };
    sheet.getRow(1).eachCell((cell) => {
      cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
      cell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "FF325D90" },
      };
    });
  }
  const link = document.createElement("a");
  link.href = URL.createObjectURL(
    new Blob([await wb.xlsx.writeBuffer()], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    }),
  );
  link.download = title + ".xlsx";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

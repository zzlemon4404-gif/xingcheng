import {
  fresh,
  rows,
  finish,
  scan,
  edit,
  settle,
  compare,
  seeds,
  uid,
  make,
} from "./model.js";
import { parse, exportBook } from "./excel.js";
import a from "node:assert/strict";
import Excel from "exceljs";
const s = fresh(),
  r = s.r,
  code = r.items[1].code,
  row = () => rows(r)[1];
a.equal(row().count, 5);
a.equal(rows(r)[11].count, null);
r.marks[code] = { fixed: true, ok: true };
scan(r, code);
a.equal(row().diff, 0);
a.ok(!row().fixed);
const id = r.events[0].id;
edit(r, id, 3, false);
a.equal(row().count, 8);
edit(r, id, 3, true);
a.equal(row().count, 5);
edit(r, id, 3, false);
a.equal(row().count, 8);
let hold = { code, n: 1, status: "挂单中", id: uid() };
r.holds.push(hold);
settle(r, hold.id, true);
a.equal(row().count, 7);
a.equal(row().expected, 5);
a.throws(() => settle(r, hold.id, true));
let h2 = { code: r.items[10].code, n: 1, status: "挂单中", id: uid() };
r.holds.push(h2);
settle(r, h2.id, true);
a.equal(rows(r)[10].count, null);
scan(r, "00012");
a.equal(rows(r).at(-1).status, "陌生");
edit(r, r.events[0].id, 1, true);
r.phase = "已扫完";
a.throws(() => finish(s));
a.throws(() => scan(r, code));
r.phase = "扫码中";
for (let p of rows(r).filter((p) => p.count == null))
  scan(r, p.code, p.expected);
for (let p of rows(r))
  r.marks[p.code] = {
    ok: true,
    fixed: !!p.diff,
    partial: p.code === r.items[2].code,
  };
r.phase = "已扫完";
finish(s);
a.equal(s.stock[2].actual, 5);
a.equal(s.stock[1].actual, 7);
const past = s.history[0],
  snap = JSON.stringify(past);
let src = seeds();
src[0].code = "00012345678901234567";
let data = await exportBook("账面模板", null, src),
  back = await parse(data);
a.equal(back[0].code, src[0].code);
a.equal(back.length, 12);
let changed = compare(past.frozen, back);
a.equal(changed[0].result, "最新表缺失");
a.equal(changed.at(-1).result, "最新表新增");
a.equal(changed[1].gap, 1);
await a.rejects(parse(await exportBook("账面模板", null, [src[0], src[0]])));
let w = new Excel.Workbook();
await w.xlsx.load(await exportBook("盘点报告", past));
a.equal(w.worksheets.length, 6);
a.equal(w.worksheets[2].getCell("H3").value, 7);
let w2 = new Excel.Workbook();
await w2.xlsx.load(await exportBook("更正复核", past, changed));
a.equal(w2.worksheets[0].getCell("F3").value, 1);
a.equal(JSON.stringify(past), snap);
console.log(
  "PASS · scan, edit, restore, review invalidation, unknown, sale, gates, coverage, snapshot, XLSX roundtrip, leading zero, duplicate, added/missing, six sheets, recheck",
);

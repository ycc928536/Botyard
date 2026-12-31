import {it,expect} from "vitest";
import {csvBytes,workbook} from "./gridExport";
it("quotes CSV and does not execute formulas in either export",()=>{
  const rows=[["=1+2",'A,"B"'],["中文","<value>"]];
  const decoded=new TextDecoder().decode(csvBytes(rows));
  expect(decoded).toBe('"\'=1+2","A,""B"""\r\n"中文","<value>"');
  const xlsx=new TextDecoder().decode(workbook(rows));
  expect(xlsx).toContain("xl/worksheets/sheet1.xml");
  expect(xlsx).toContain("&lt;value&gt;");
  expect(xlsx).not.toContain("<f>");
});

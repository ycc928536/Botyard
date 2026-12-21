import {expect,it} from "vitest";
import {checkSummary,diffChunks} from "./teamEvidence";

it("keeps every line and refuses sensitive patches or missing test results",()=>{
  const patch="diff --git a/code b/code\n"+"+change\n".repeat(4000);
  expect(diffChunks(patch).join("")).toBe(patch);
  expect(()=>diffChunks("diff --git a/.env b/.env\n+secret")).toThrow("凭据");
  expect(()=>checkSummary([])).toThrow("未返回");
});

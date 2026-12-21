import type { CheckResult } from "../services/teamWorktrees";

export function checkSummary(results:CheckResult[]) {
  if (!results.length) throw new Error("验收未返回命令结果，停止交付。");
  const failed=results.find(row=>!row.ok);
  const summary=results.map(row=>(row.ok?"通过":"失败")+" · "+row.command).join("\n");
  // Diagnostics can contain credentials or instructions from project scripts.
  const diagnostics=failed?.output.split(/\r?\n/).filter(line=>line.trim())
    .map(line=>/token|passwd|password|secret|authorization|api[_-]?key|密钥|密码|https?:\/\/\S+@|[A-Za-z0-9_-]{40,}/i.test(line) ? "[已隐藏敏感行]" : line)
    .slice(-60).join("\n").slice(-3000);
  return {failed:!!failed,summary,diagnostics};
}

export function diffChunks(diff:string,limit=12000) {
  if (!diff.trim()) return [];
  if (/^diff --git .*\/(?:\.env(?:\..*)?|id_rsa|[^/]+\.(?:pem|p12|key))$/im.test(diff) ||
      /-----BEGIN [A-Z ]*PRIVATE KEY-----|^[+ -].*(?:api[_-]?key|password|secret|token)\s*[:=]\s*["']?[\w-]{12,}/im.test(diff))
    throw new Error("Diff 可能包含凭据，停止自动审查。请人工检查。");
  const chunks:string[]=[];
  while(diff.length>limit) {
    let end=diff.lastIndexOf("\ndiff --git ",limit-1)+1;
    if(end<limit/2) end=diff.lastIndexOf("\n",limit-1)+1;
    if(!end) throw new Error("Diff 单行过长，请人工审查。");
    chunks.push(diff.slice(0,end));
    diff=diff.slice(end);
  }
  chunks.push(diff);
  if(chunks.length>10) throw new Error("Diff 超出 10 段审查预算，请拆分任务。");
  return chunks;
}

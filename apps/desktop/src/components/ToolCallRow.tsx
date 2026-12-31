import { ExternalLink } from "./ExternalLink";
import { isWebSearch, webTarget } from "../utils/webTarget";
import { isPlanTool, planCaption } from "../utils/activity";
import { useEffect,useState } from "react";
import type { ToolCall } from "../types/app";
import { skillDisplayName } from "../utils/bundledSkills";
import "./toolCall.css";

export type ToolKind = "command" | "read" | "edit" | "create" | "search" | "web" | "mcp" | "agent" | "plan" | "skill" | "other";

export function toolKind(name: string): ToolKind {
  if (/^(bash|shell|terminal|exec|command|local_shell)$/i.test(name)) return "command";
  if (/^(read|notebookread)$/i.test(name)) return "read";
  if (/^(edit|multiedit|notebookedit|apply_patch)$/i.test(name)) return "edit";
  if (/^write$/i.test(name)) return "create";
  if (/^(grep|glob|ls|search|find)$/i.test(name)) return "search";
  if (/^(webfetch|websearch|web_search)$/i.test(name)) return "web";
  if (isPlanTool(name)) return "plan";
  if (name === "Skill") return "skill";
  if (name.startsWith("mcp__")) return "mcp";
  if (/^(task|agent)$/i.test(name)) return "agent";
  return "other";
}

const VERB: Record<ToolKind, string> = {
  command: "运行",
  read: "读取",
  edit: "编辑",
  create: "创建",
  search: "搜索",
  web: "访问",
  mcp: "调用",
  agent: "子任务",
  plan: "更新计划",
  skill: "使用 Skill：",
  other: ""
};

/** "运行 3 条命令 · 读取 2 个文件" — the collapsed summary of a run of tool calls. */
export function summarizeToolCalls(calls: ToolCall[], extra = 0): string {
  const counts = new Map<ToolKind, number>();
  for (const call of calls) counts.set(toolKind(call.name), (counts.get(toolKind(call.name)) ?? 0) + 1);
  const parts: string[] = [];
  // Named rather than counted, so a used skill stays visible while the calls are folded away.
  const skills = [...new Set(calls.filter(call => toolKind(call.name) === "skill").map(call => skillDisplayName(call.target ?? call.name)))];
  if (skills.length) parts.push(VERB.skill + skills.join("、"));
  const unit: Partial<Record<ToolKind, string>> = {
    command: "条命令", read: "个文件", edit: "个文件", create: "个文件", search: "次", web: "个网页", mcp: "个 MCP 工具", agent: "个", plan: "次"
  };
  for (const kind of ["command", "read", "edit", "create", "search", "web", "mcp", "agent", "plan"] as ToolKind[]) {
    const count = counts.get(kind);
    if (kind === "web" && count) {
      const searches = calls.filter(call => isWebSearch(call.name)).length;
      if (searches) parts.push(`搜索网页 ${searches} 次`);
      if (count > searches) parts.push(`访问 ${count - searches} 个网页`);
      continue;
    }
    if (count) parts.push(kind === "plan" ? "更新计划" : `${VERB[kind]} ${count} ${unit[kind]}`);
  }
  const other = (counts.get("other") ?? 0) + extra;
  if (other) parts.push(`${other} 个其他操作`);
  return parts.join(" · ");
}

function formatDuration(call: ToolCall): string | undefined {
  if (call.startedAt === undefined || call.endedAt === undefined) return undefined;
  const ms = call.endedAt - call.startedAt;
  if (ms < 100) return undefined;
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)}s`;
  return `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`;
}

function splitPath(path: string): { name: string; dir: string } {
  const trimmed = path.replace(/[\\/]+$/, "");
  const index = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  return index < 0 ? { name: trimmed, dir: "" } : { name: trimmed.slice(index + 1), dir: trimmed.slice(0, index + 1) };
}

function Target({ call, kind }: { call: ToolCall; kind: ToolKind }) {
  const target = call.target?.trim();
  if (kind === "plan") return <span className="tool-call-target">{planCaption(call)}</span>;
  if (kind === "skill") return <span className="tool-call-target"><strong>{skillDisplayName(target ?? call.name)}</strong></span>;
  if (kind === "mcp") {
    const [, server = "", tool = call.name] = call.name.split("__");
    return <span className="tool-call-target"><strong>{server}</strong><span className="tool-call-dim">{tool}</span></span>;
  }
  if (kind === "web") {
    const web = webTarget(call.name, target);
    if (!web) return <span className="tool-call-target">{isWebSearch(call.name) ? "未记录关键词" : "未记录网址"}</span>;
    return <span className="tool-call-target" title={web.text}>
      <strong>{siteLabel(web.host) ?? web.host ?? web.text}</strong>
      {web.path && web.path !== "/" && <span className="tool-call-dim">{web.path}</span>}
    </span>;
  }
  // Structured inputs (TodoWrite, unknown tools) carry no useful one-line target.
  if (!target || target.startsWith("{") || target.startsWith("[")) {
    return kind === "other" ? <span className="tool-call-target"><strong>{call.name}</strong></span> : null;
  }
  if (kind === "read" || kind === "edit" || kind === "create") {
    const { name, dir } = splitPath(target);
    return <span className="tool-call-target" title={target}><strong>{name}</strong>{dir && <span className="tool-call-dim">{dir}</span>}</span>;
  }
  if (kind === "other") {
    return <span className="tool-call-target" title={target}><strong>{call.name}</strong><span className="tool-call-dim">{target}</span></span>;
  }
  return <code className="tool-call-target mono" title={target}>{target}</code>;
}

function KindIcon({ kind }: { kind: ToolKind }) {
  const paths: Record<ToolKind, string> = {
    command: "M3 4.5l3.5 3.5L3 11.5M8 12h5",
    read: "M4 1.5h5l3.5 3.5v9.5h-8.5zM9 1.5V5h3.5",
    edit: "m3 10.5 7.5-7.5 2.5 2.5-7.5 7.5L2.5 13.5zM9 4.5l2.5 2.5",
    create: "M4 1.5h5l3.5 3.5v9.5h-8.5zM8.2 7.5v4.5M6 9.75h4.5",
    search: "M7 12a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM10.6 10.6 14 14",
    web: "M8 14.5a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM1.5 8h13M8 1.5c2 2 2 11 0 13M8 1.5c-2 2-2 11 0 13",
    mcp: "M5.5 2.5v3M10.5 2.5v3M3.5 5.5h9v2.5a4.5 4.5 0 0 1-9 0zM8 12.5v2",
    agent: "M8 1.5l1.6 3.9 4 .4-3 2.7.9 4-3.5-2.1-3.5 2.1.9-4-3-2.7 4-.4z",
    plan: "M6 4h8M6 8h8M6 12h8M2 4l.8.8L4.3 3.3M2 8l.8.8 1.5-1.5M2 12l.8.8 1.5-1.5",
    skill: "M8 1.5l6 3-6 3-6-3zM2 8l6 3 6-3M2 11.5l6 3 6-3",
    other: "M8 5v3.5M8 11h.01M8 14.5a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13z"
  };
  return (
    <svg className="tool-call-icon" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={paths[kind]} />
    </svg>
  );
}

export function toolFailure(text: string) {
  if (/certificate|cert_altname|SSL|TLS/i.test(text)) return "安全证书校验失败，请核对域名和证书。";
  if (/timeout|timed out|ETIMEDOUT/i.test(text)) return "访问超时，请稍后重试。";
  if (/ENOTFOUND|EAI_AGAIN/i.test(text)) return "无法解析域名，请检查网络或地址。";
  if (/\b429\b|rate limit/i.test(text)) return "请求过于频繁，请稍后重试。";
  if (/\b40[13]\b|permission denied|unauthorized/i.test(text)) return "没有访问权限，请检查授权。";
  if (/\b404\b|ENOENT/i.test(text)) return "找不到目标资源，请检查路径。";
  if (/ECONN|fetch failed/i.test(text)) return "网络连接失败，请检查网络或服务状态。";
}

export function ToolCallRow({ call, active, index, retryWeb, expand }: { expand?:{value:boolean}; retryWeb?: (url:string) => void; call: ToolCall; active: boolean; index?: number }) {
  const [open, setOpen] = useState(false);
  useEffect(()=>{if(expand)setOpen(expand.value)},[expand]);
  const [copied, setCopied] = useState(false);
  const kind = toolKind(call.name);
  const interrupted = call.status === "running" && !active;
  const status = interrupted ? "interrupted" : call.status;
  const duration = formatDuration(call);
  const output = call.output?.trim();
  const web = kind === "web" ? webTarget(call.name, call.target) : undefined;
  const reason = status === "error" && output ? toolFailure(output) : undefined;
  const expandable = !!output || !!web;
  const verb = isWebSearch(call.name) ? "搜索网页" : kind === "plan" && /create$/i.test(call.name) ? "创建子任务" : kind === "plan" && /Task(Get|List)/.test(call.name) ? "查看子任务" : VERB[kind];

  const header = (
    <>
      {web?.host ? <span aria-hidden="true" className="website-symbol">{web.host.replace(/^www\./,"")[0]?.toUpperCase()}</span> : <KindIcon kind={kind} />}
      {verb && <span className="tool-call-verb">{verb}</span>}
      <Target call={call} kind={kind} />
      <span className="tool-call-meta">
        {(call.plus || call.minus) ? <span className="tool-call-lines"><ins>+{call.plus ?? 0}</ins><del>−{call.minus ?? 0}</del></span> : null}
        {status === "running" && <span className="tool-call-spinner" role="status" aria-label="运行中" />}
        {status === "error" && <span className="tool-call-status error">失败</span>}
        {status === "interrupted" && <span className="tool-call-status">已中断</span>}
        {(status === "done" || status === "error") && duration && <span className="tool-call-duration">{duration}</span>}
        {expandable && (
          <svg className="tool-call-chevron" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M6 4l4 4-4 4" />
          </svg>
        )}
      </span>
    </>
  );

  return (
    <div className="tool-call" data-status={status} data-kind={kind} data-open={open || undefined} data-message-index={index}>
      {expandable ? (
        <button type="button" className="tool-call-head" aria-expanded={open} onClick={() => setOpen(!open)}>{header}</button>
      ) : (
        <div className="tool-call-head">{header}</div>
      )}
      {web && output && status==="done" && <small className="web-excerpt">{output.replace(/\s+/g," ").slice(0,125)}</small>}
      {open && reason && <div className="tool-reason">{reason}</div>}
      {open && web && <div className="tool-web-address">
        {web.href && retryWeb && !active && status === "error" && <button type="button" onClick={() => retryWeb(web.href!)}>重试访问</button>}
        {web.href ? <ExternalLink href={web.href}>{web.text}</ExternalLink> : web.text}
      </div>}
      {open && output && (
        <div className="tool-call-output">
          <button type="button" className="tool-call-copy" onClick={() => {
            void navigator.clipboard?.writeText(call.output ?? "").then(() => {
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1500);
            }, () => undefined);
          }}>{copied ? "已复制" : "复制"}</button>
          <pre>{output}</pre>
          {call.outputTruncated && <small>输出过长，只保留了前面的部分。</small>}
        </div>
      )}
    </div>
  );
}

function siteLabel(host?: string) {
  const names: Record<string,string> = {
    "sse.com.cn":"上交所", "szse.cn":"深交所", "eastmoney.com":"东方财富",
    "cninfo.com.cn":"巨潮资讯", "chinabond.com.cn":"中国债券信息网",
    "shfe.com.cn":"上期所", "github.com":"GitHub"
  };
  const domain = host && Object.keys(names).find(d => host === d || host.endsWith("." + d));
  return domain ? names[domain] + " · " + host : undefined;
}

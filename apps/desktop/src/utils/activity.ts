import type { AgentEvent } from "../services/agentClient";
import type { RunState, ToolCall } from "../types/app";
import type { TeamProgress } from "../components/TeamPanel";

export type Phase = "running" | "pending" | "done" | "error" | "stopped";
export type Activity = {
  id:string; title:string; phase:Phase; detail?:string; worker?:string; start?:number;
  source?:string; group?:string; end?:number; from?:string;
};
export const labels: Record<Phase,string> = {
  running:"执行中", pending:"待执行", done:"已完成", error:"失败", stopped:"已停止"
};
function record(value:unknown):Record<string,unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string,unknown> : {};
}
function parse(value?:string) {
  try { return value ? record(JSON.parse(value)) : {}; } catch { return {}; }
}
function text(value:unknown) {
  return typeof value === "string" ? value.trim() : "";
}
function phase(value:unknown):Phase {
  switch (value) {
    case "completed": case "done": return "done";
    case "running": case "in_progress": return "running";
    case "failed": case "error": return "error";
    case "stopped": case "cancelled": return "stopped";
    default: return "pending";
  }
}
function todoItems(raw:unknown, group:string, worker?:string):Activity[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((value,i) => {
    const item = record(value);
    const title = text(item.content) || text(item.text) || text(item.step);
    return title ? [{id:group+":"+i,group,title,worker,phase:item.completed === true ? "done" as const : phase(item.status)}] : [];
  });
}

// Background lifecycle events have no transcript row. Keep only the latest state per task.
export function updateActivity(state: RunState, event: Extract<AgentEvent,{type:"sdk_message"}>):RunState {
  const data=record(event.payload);
  const scope=event.scope ?? "";
  const items=state.activity ?? [];
  if (event.messageType === "codex_plan") {
    const group=scope+":plan";
    return {...state,activity:[...items.filter(x=>x.group!==group),...todoItems(data.items,group,event.worker)]};
  }
  if (event.messageType !== "background_task" || !text(data.id)) return state;
  const id = scope+":background:"+text(data.id);
  const previous=items.find(x=>x.id===id);
  const next:Activity = {
    id, source:text(data.toolId) ? scope+text(data.toolId) : previous?.source, worker:event.worker,
    title:previous?.title || text(data.description) || text(data.summary) || "后台任务 "+text(data.id),
    detail:text(data.summary) || text(data.lastTool) || previous?.detail,
    phase:phase(data.status),start:previous?.start ?? Date.now()
  };
  return {...state,activity:[...items.filter(x=>x.id!==id),next]};
}

const taskNames = /^(TaskCreate|TaskUpdate|TaskList|TaskGet|TodoWrite|(?:mcp__codebench__)?codebench_task_(?:create|update|complete))$/i;
export function isPlanTool(name:string) { return taskNames.test(name); }
function taskNumber(tool:ToolCall, input:Record<string,unknown>) {
  const output = parse(tool.output);
  return String(input.taskId ?? output.taskId ?? record(output.task).id ?? output.id ??
    tool.output?.match(/Task\s*#([\w-]+)/i)?.[1] ?? "");
}
export function planCaption(tool:ToolCall) {
  const input=parse(tool.target);
  const id=taskNumber(tool,input);
  const status=input.status === "deleted" ? "已删除" : input.status ? labels[phase(input.status)] : "";
  return [id && "#"+id, text(input.subject) || text(input.title), status].filter(Boolean).join(" · ");
}

export function activityFor(state:RunState,progress?:TeamProgress) {
  const live=state.status==="running" || state.status==="queued";
  const plans=new Map<string,Activity>();
  const processes:Activity[]=[];
  const todos=new Map<string,Activity[]>();
  const background = state.activity ?? [];
  const tracked=new Set(background.map(x=>x.source).filter(Boolean));
  const rows=state.transcript;
  let first=rows.length;
  while (first>0 && rows[first-1]?.tone!=="user") first--;
  for(let i=first;i<rows.length;i++) {
    const tool=rows[i]?.tool;
    if (!tool) continue;
    const worker=tool.worker ?? rows[i]?.author;
    const scope=tool.scope ?? "";
    if (isPlanTool(tool.name)) {
      const input=parse(tool.target);
      if (tool.status === "error") {
        processes.push({id:tool.id,title:tool.name,detail:tool.output,phase:"error",worker});
        continue;
      }
      if (Array.isArray(input.todos)) {
        todos.set(scope,todoItems(input.todos,scope+":todos",worker));
        continue;
      }
      const number=taskNumber(tool,input);
      if (/TaskList|TaskGet/i.test(tool.name)) {
        const output = tool.output ?? "";
        for (const match of output.matchAll(/^#([\w-]+)\s+\[(pending|in_progress|completed)\]\s+(.+)$/gmi)) {
          const id = scope+":task:"+match[1];
          plans.set(id,{...plans.get(id),id,title:match[3]!.trim(),worker,phase:phase(match[2]!.toLowerCase())});
        }
        const header = /^Task #([\w-]+):\s*(.+)$/mi.exec(output);
        if (header) {
          const id = scope+":task:"+header[1];
          plans.set(id,{...plans.get(id),id,title:header[2]!,worker,phase:phase(/^Status:\s*(\w+)/mi.exec(output)?.[1])});
        }
        continue;
      }
      const key=scope+":task:"+(number || tool.id);
      const prev=plans.get(key);
      if (input.status==="deleted") { plans.delete(key); continue; }
      const status = /_complete$/i.test(tool.name) ? "completed" : input.status;
      const title=text(input.subject)||text(input.title)||prev?.title||text(input.activeForm)||"子任务 "+(number || "");
      plans.set(key,{id:key,title,worker:text(input.owner)||prev?.worker||worker,
        detail:text(input.description)||prev?.detail,phase:status ? phase(status) : prev?.phase ?? "pending",
        start:status==="in_progress" ? tool.startedAt : prev?.start});
    } else if (tool.status==="running" && !tracked.has(tool.id)) {
      const target=parse(tool.target);
      const command=/^(bash|shell|terminal|exec|command|local_shell)$/i.test(tool.name);
      processes.push({id:tool.id,title:command ? (tool.target?.split("\n")[0]?.slice(0,92) || "终端命令") : text(target.description)||tool.name,
        detail:tool.target,worker,start:tool.startedAt,phase:"running"});
    }
  }
  for (const item of background) {
    if (item.group) plans.set(item.id,item);
    else processes.push(item);
  }
  const tasks=[...plans.values(),...[...todos.values()].flat()];
  const steps:Activity[] = progress?.steps.map((step,i)=>({
    id:"step-"+i,title:step.task,worker:step.name,from:step.from,
    start:step.startedAt,end:step.finishedAt,
    detail:[step.result && "执行结果\n"+step.result,
      step.files?.length && "改动文件\n"+step.files.join("\n"),
      step.review && "审查记录\n"+step.review].filter(Boolean).join("\n\n") || undefined,
    phase:step.failed ? "error" : progress.done?.includes(i) || progress.phase==="done" ? "done" :
      progress.phase==="stopped" ? "stopped" : progress.running?.includes(i) ? "running" : "pending"
  })) ?? [];
  if (progress?.phase==="planning" || progress?.phase==="summary") steps.push({
    id:"coord", title:progress.phase==="planning"?"制定协作计划":"审查与汇总",phase:"running"
  });
  const settle=(x:Activity):Activity=>!live && x.phase==="running" ? {...x,phase:"stopped"} : x;
  return {tasks:tasks.map(settle),processes:processes.map(settle),steps:steps.map(settle)};
}

export type SubagentItem = {
  id: string;
  title: string;
  subtitle?: string;
  phase: Phase;
  detail?: string;
  startedAt?: number;
  endedAt?: number;
  threadId?: string;
  messageIndex?: number;
  kind: "tool" | "team" | "peer";
};

export type PeerAgentSummary = {
  id: string;
  label: string;
  title: string;
  live: boolean;
  files: string[];
};

const subagentToolRe = /^(Agent|Task|invoke_subagent|subagent)$/i;
const shellToolRe = /^(bash|shell|terminal|exec|command|local_shell|run_command)$/i;

function latestTurnStart(rows: RunState["transcript"]): number {
  let first = rows.length;
  while (first > 0 && rows[first - 1]?.tone !== "user") first--;
  return first;
}

function summarizeSubagentTool(tool: ToolCall): { title: string; subtitle?: string } {
  const input = parse(tool.target);
  const role = text(input.role) || text(input.description) || text(input.subagent_type) || text(input.name);
  const typeName = text(input.subagent_type) || text(input.typeName);
  if (role) {
    return {
      title: role.split("\n")[0]!.slice(0, 72),
      subtitle: typeName && typeName !== role ? typeName : tool.worker
    };
  }
  const raw = (tool.target ?? "").trim().split("\n")[0]?.slice(0, 72);
  return {
    title: raw || tool.worker || "子智能体",
    subtitle: tool.name
  };
}

export function subagentsFor(
  state: RunState,
  progress?: TeamProgress,
  peers: PeerAgentSummary[] = []
): SubagentItem[] {
  const live = state.status === "running" || state.status === "queued";
  const rows = state.transcript;
  const start = latestTurnStart(rows);
  const items: SubagentItem[] = [];

  for (let i = start; i < rows.length; i++) {
    const tool = rows[i]?.tool;
    if (!tool || !subagentToolRe.test(tool.name)) continue;
    const { title, subtitle } = summarizeSubagentTool(tool);
    const toolPhase: Phase = tool.status === "running" ? (live ? "running" : "stopped") : tool.status === "error" ? "error" : "done";
    items.push({
      id: "tool:" + tool.id,
      title,
      subtitle,
      phase: toolPhase,
      detail: [tool.target && "任务输入\n" + tool.target, tool.output && "返回结果\n" + tool.output].filter(Boolean).join("\n\n") || undefined,
      startedAt: tool.startedAt,
      endedAt: tool.endedAt,
      messageIndex: i,
      kind: "tool"
    });
  }

  if (progress?.steps.length) {
    progress.steps.forEach((step, idx) => {
      const stepPhase: Phase = step.failed
        ? "error"
        : progress.done?.includes(idx) || progress.phase === "done"
          ? "done"
          : progress.phase === "stopped"
            ? "stopped"
            : progress.running?.includes(idx)
              ? (live ? "running" : "stopped")
              : "pending";
      items.push({
        id: "team:" + idx,
        title: step.name + (step.task ? " · " + step.task.split("\n")[0]!.slice(0, 48) : ""),
        subtitle: step.from ? `${step.from} → ${step.name}` : step.name,
        phase: stepPhase,
        detail: [
          step.task && "分工目标\n" + step.task,
          step.result && "执行结果\n" + step.result,
          step.files?.length && "改动文件\n" + step.files.join("\n"),
          step.review && "审查记录\n" + step.review
        ].filter(Boolean).join("\n\n") || undefined,
        startedAt: step.startedAt,
        endedAt: step.finishedAt,
        kind: "team"
      });
    });
  }

  for (const peer of peers) {
    items.push({
      id: "peer:" + peer.id,
      title: `${peer.label} · ${peer.title}`,
      subtitle: peer.files.length ? peer.files.slice(0, 2).join("、") : "项目协作会话",
      phase: peer.live ? "running" : "done",
      detail: peer.files.length ? "已涉及文件\n" + peer.files.join("\n") : "点击跳转到该协作会话",
      threadId: peer.id,
      kind: "peer"
    });
  }

  return items;
}

export type BackgroundTaskItem = {
  id: string;
  title: string;
  command?: string;
  phase: Phase;
  detail?: string;
  startedAt?: number;
  endedAt?: number;
  messageIndex?: number;
  source: "background" | "shell";
};

function summarizeShellTool(tool: ToolCall): { title: string; command?: string } {
  const input = parse(tool.target);
  const desc = text(input.description) || text(input.toolSummary);
  const cmd = text(input.command) || text(input.CommandLine) || (tool.target ?? "").trim();
  const firstLine = cmd.split("\n")[0]?.trim() ?? "";
  return {
    title: (desc || firstLine || tool.name).slice(0, 88),
    command: cmd || undefined
  };
}

export function backgroundTasksFor(state: RunState): BackgroundTaskItem[] {
  const live = state.status === "running" || state.status === "queued";
  const rows = state.transcript;
  const start = latestTurnStart(rows);
  const background = (state.activity ?? []).filter(item => !item.group);
  const trackedSources = new Set(background.map(item => item.source).filter(Boolean));
  const result: BackgroundTaskItem[] = [];

  for (const item of background) {
    result.push({
      id: item.id,
      title: item.title,
      phase: !live && item.phase === "running" ? "stopped" : item.phase,
      detail: item.detail,
      startedAt: item.start,
      endedAt: item.end,
      source: "background"
    });
  }

  for (let i = start; i < rows.length; i++) {
    const tool = rows[i]?.tool;
    if (!tool || !shellToolRe.test(tool.name)) continue;
    const scopeKey = (tool.scope ?? "") + tool.id;
    if (trackedSources.has(scopeKey) || trackedSources.has(tool.id)) continue;
    const { title, command } = summarizeShellTool(tool);
    const toolPhase: Phase = tool.status === "running"
      ? (live ? "running" : "stopped")
      : tool.status === "error"
        ? "error"
        : "done";
    result.push({
      id: "shell:" + tool.id,
      title,
      command,
      phase: toolPhase,
      detail: tool.output,
      startedAt: tool.startedAt,
      endedAt: tool.endedAt,
      messageIndex: i,
      source: "shell"
    });
  }

  // Show the newest background tasks first.
  return result.reverse();
}

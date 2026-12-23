import { checkFact } from "@app/protocol";
import type { AgentEvent } from "../services/agentClient";
import type { Bot } from "./bots";
import { addMemoryLine } from "./botMemoryOps";

export function safeLesson(text:string) {
  return checkFact(text).ok && !/密钥|密码|口令|令牌|token|api[_ -]?key|secret|password|https?:\/\/|[A-Za-z0-9_-]{32,}/i.test(text);
}

export function teamDecisions(verdict:string) {
  const facts = new Set<string>();
  for (const line of verdict.split("\n")) {
    const fact = line.trim().match(/^团队决策[：:]\s*(.{3,150})$/u)?.[1]?.trim();
    if (fact && safeLesson(fact)) facts.add("团队决策："+fact);
  }
  return [...facts].slice(0,2);
}

export function mergeDecisions(memory:string, facts:string[]) {
  const lines = new Set(memory.split("\n").map(line=>line.trim()));
  const added = facts.filter(fact=>!lines.has(fact));
  const merged = [memory,...added].filter(Boolean).join("\n");
  return merged.length <= 4000 ? merged : memory;
}

export function lessons(prompt: string, answer: string, project?: string) {
  const facts = new Set<string>();
  function consider(text:string) {
    if (safeLesson(text)) facts.add(text);
  }
  for (const line of prompt.split("\n")) {
    const match = line.trim().match(/^(?:请记住[：:，, ]*|我偏好|以后请|我习惯|偏好[：:])(.{2,150})$/u);
    if (match) consider("用户偏好：" + match[1]);
  }
  for (const line of answer.split("\n")) {
    const match = line.trim().replace(/^[-*]\s+/, "").replaceAll("**","").match(/^(项目约定|项目知识|排错经验|解决方案)[：:]\s*(.{3,160})$/u);
    if (match && !/待验证|未验证|尚未确认|可能是/.test(match[2])) {
      consider((project ? "[项目：" + project + "] " : "") + match[1] + "：" + match[2]);
    }
  }
  return [...facts].slice(0,3);
}

const writes = new Map<string,Promise<void>>();
export async function* learnOnSuccess(bot: Bot | undefined, prompt:string, project:string|undefined, stream:AsyncIterable<AgentEvent>, cancelled:()=>boolean) {
  if (!bot?.policy?.learn) { yield* stream; return; }
  let answer = "";
  let success = false;
  let failed = false;
  for await (const event of stream) {
    if (event.type === "text_delta" && !event.parentToolUseId) answer = (answer + event.text).slice(-4000);
    if (event.type === "error") failed = true;
    if (event.type === "result") {
      success = event.subtype === "success";
      if (!success) failed = true;
      if (event.result) answer = event.result.slice(-4000);
    }
    yield event;
  }
  if (!success || failed || cancelled()) return;
  await rememberLessons(bot,prompt,answer,project,cancelled);
}

export async function rememberLessons(bot:Bot,prompt:string,answer:string,project:string|undefined,cancelled:()=>boolean) {
  if (!bot.policy?.learn || cancelled()) return;
  const pending = (writes.get(bot.id) ?? Promise.resolve()).then(async () => {
    for (const fact of lessons(prompt,answer,project)) {
      if (cancelled()) break;
      await addMemoryLine(bot.id,fact,"bot");
    }
  }).catch(() => console.warn("Bot 自动记忆写入失败"));
  writes.set(bot.id,pending);
  await pending;
  if (writes.get(bot.id) === pending) writes.delete(bot.id);
}

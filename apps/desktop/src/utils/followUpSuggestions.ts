import type { ChangedFile, RunStatus, TranscriptItem } from "../types/app";

export type FollowUpSuggestion = {
  id: string;
  label: string;
  prompt: string;
};

type PredictInput = {
  messages: TranscriptItem[];
  changedFiles: ChangedFile[];
  status: RunStatus;
  hasCwd: boolean;
};

/**
 * Predicts 2–3 high-signal next follow-up prompts based on the latest turn's reply,
 * tool activity, changed files, and run outcome. Runs locally with zero latency.
 */
export function predictFollowUps({ messages, changedFiles, status, hasCwd }: PredictInput): FollowUpSuggestion[] {
  if (status === "running" || status === "queued" || messages.length === 0) return [];

  // Locate the latest user prompt and everything produced after it.
  let lastUserIdx = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]!.tone === "user") {
      lastUserIdx = i;
      break;
    }
  }
  if (lastUserIdx < 0) return [];

  const turnItems = messages.slice(lastUserIdx + 1);
  if (turnItems.length === 0) return [];

  const lastError = [...turnItems].reverse().find(item => item.tone === "error");
  const replies = turnItems.filter(item => (!item.tone || item.tone === "normal") && item.text.trim());
  const lastReply = replies.at(-1)?.text ?? "";
  const tools = turnItems.flatMap(item => item.tool ? [item.tool] : []);

  if (status === "error" || lastError) {
    return [
      { id: "err-root", label: "定位根因并修复", prompt: "请先定位这次失败的具体根因，再给出最小改动修复方案。" },
      { id: "err-alt", label: "换更稳妥的思路", prompt: "请换一种更稳妥、依赖更少的实现方式重新处理刚才的任务。" }
    ];
  }

  if (!lastReply) return [];

  const editedFiles = changedFiles.length > 0 || tools.some(t => /^(edit|multiedit|write|apply_patch)$/i.test(t.name));
  const ranCommand = tools.some(t => /^(bash|shell|terminal|exec|command)$/i.test(t.name));
  const looksLikePlan = /(?:方案|建议|计划|步骤|可以按以下|推荐先做|分为.*步|1\.\s.+\n[\s\S]*2\.\s)/.test(lastReply);
  const mentionsTests = /(?:测试|vitest|jest|pytest|cargo test|单测)/i.test(lastReply);
  const mentionsBuildOrPack = /(?:打包|build|bundle|编译|发布)/i.test(lastReply);
  const asksChoice = /(?:你想先做|哪几项|告诉我|是否需要|要不要|选哪|你更偏向|\?|？)\s*$/.test(lastReply.trim());

  const picks: FollowUpSuggestion[] = [];
  const push = (item: FollowUpSuggestion) => {
    if (!picks.some(existing => existing.id === item.id) && picks.length < 3) {
      picks.push(item);
    }
  };

  if (editedFiles && hasCwd) {
    if (!mentionsTests) {
      push({ id: "verify-tests", label: "运行测试验证", prompt: "请运行相关测试并检查本次改动有没有引入回归问题。" });
    }
    push({ id: "review-diff", label: "审查改动边界", prompt: "请再自查一遍这次改动的 diff，看看有没有遗漏的边界条件或异常处理。" });
    if (!mentionsBuildOrPack) {
      push({ id: "build-check", label: "重新构建验证", prompt: "请执行一次完整构建，确认类型检查和打包全部通过。" });
    } else {
      push({ id: "commit-msg", label: "整理提交说明", prompt: "请汇总这次改动并生成一份简洁清晰的 Git Commit Message。" });
    }
  } else if (looksLikePlan || asksChoice) {
    push({ id: "do-recommended", label: "按推荐方案直接做", prompt: "按你推荐的方案直接开始实现，做完后运行测试验证。" });
    push({ id: "risk-check", label: "补充风险与边界", prompt: "动手之前，请先把这个方案里最容易踩坑的边界条件和影响范围列出来。" });
    if (hasCwd) {
      push({ id: "mvp-first", label: "先做最小可用版", prompt: "先做最小可用版本跑通核心链路，保持改动克制。" });
    }
  } else if (ranCommand && hasCwd) {
    push({ id: "fix-output", label: "修复发现的问题", prompt: "请根据上面的命令输出，直接修复发现的问题并重新验证。" });
    push({ id: "add-tests", label: "补充单元测试", prompt: "请为核心逻辑补充覆盖边界场景的单元测试。" });
  } else {
    push({ id: "deepen", label: "继续细化实现", prompt: "请把上面的结论进一步细化到具体代码改动和验证步骤。" });
    if (hasCwd) {
      push({ id: "apply-now", label: "直接落地修改", prompt: "好的，请直接在当前项目里按这个思路落地修改。" });
    } else {
      push({ id: "examples", label: "给一个具体例子", prompt: "请给一个更具体的示例来说明刚才的方案。" });
    }
  }

  return picks;
}

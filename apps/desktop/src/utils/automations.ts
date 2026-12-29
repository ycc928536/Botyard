import type { Project } from "../types/app";

export type AutomationSchedule =
  | { kind: "interval"; minutes: number }
  | { kind: "daily"; time: string }; // "HH:mm"

export type AutomationRule = {
  id: string;
  name: string;
  enabled: boolean;
  prompt: string;
  projectId?: string;
  botId?: string;
  schedule: AutomationSchedule;
  createdAt: number;
  lastRunAt?: number;
  lastStatus?: "ok" | "error";
  nextRunAt: number;
};

const STORAGE_KEY = "am.automations";

export function computeNextRunAt(schedule: AutomationSchedule, fromMs = Date.now()): number {
  if (schedule.kind === "interval") {
    const mins = Math.max(1, Math.round(schedule.minutes || 60));
    return fromMs + mins * 60_000;
  }
  const [rawH, rawM] = schedule.time.split(":");
  const h = Math.min(23, Math.max(0, Number.parseInt(rawH ?? "9", 10) || 0));
  const m = Math.min(59, Math.max(0, Number.parseInt(rawM ?? "0", 10) || 0));
  const candidate = new Date(fromMs);
  candidate.setHours(h, m, 0, 0);
  if (candidate.getTime() <= fromMs) {
    candidate.setDate(candidate.getDate() + 1);
  }
  return candidate.getTime();
}

export function isRuleDue(rule: AutomationRule, now = Date.now()): boolean {
  return rule.enabled && rule.nextRunAt > 0 && rule.nextRunAt <= now;
}

export function formatScheduleLabel(schedule: AutomationSchedule): string {
  if (schedule.kind === "daily") return `每天 ${schedule.time}`;
  const mins = schedule.minutes;
  if (mins >= 60 && mins % 60 === 0) return `每 ${mins / 60} 小时`;
  return `每 ${mins} 分钟`;
}

export function loadAutomations(): AutomationRule[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is AutomationRule =>
        !!item && typeof item === "object" && typeof item.id === "string"
        && typeof item.name === "string" && typeof item.prompt === "string" && !!item.schedule
    );
  } catch {
    return [];
  }
}

export function saveAutomations(rules: AutomationRule[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(rules));
  } catch { /* ignore */ }
}

/** A rule tied to a project that no longer exists, is archived, or has no path must never run. */
export function isRuleProjectUnavailable(rule: AutomationRule, projects: Project[]): boolean {
  if (!rule.projectId) return false;
  const project = projects.find(p => p.id === rule.projectId);
  return !project || project.archived === true || !project.path;
}

/** Applies one rule's run (success) to the latest rule list; always built on `rules`, never a stale snapshot. */
export function markRuleRan(rules: AutomationRule[], ruleId: string, now = Date.now()): AutomationRule[] {
  return rules.map(item => item.id === ruleId ? {
    ...item,
    lastRunAt: now,
    lastStatus: "ok",
    nextRunAt: computeNextRunAt(item.schedule, now)
  } : item);
}

/** Pauses a rule whose project became unavailable, so it is never run again until fixed. */
export function markRuleProjectUnavailable(rules: AutomationRule[], ruleId: string): AutomationRule[] {
  return rules.map(item => item.id === ruleId ? {
    ...item,
    enabled: false,
    lastStatus: "error"
  } : item);
}

export function createAutomationRule(draft: {
  name: string;
  prompt: string;
  projectId?: string;
  botId?: string;
  schedule: AutomationSchedule;
}): AutomationRule {
  const now = Date.now();
  return {
    id: `auto-${now}-${Math.random().toString(16).slice(2, 6)}`,
    name: draft.name.trim() || "未命名定时任务",
    enabled: true,
    prompt: draft.prompt.trim(),
    ...(draft.projectId ? { projectId: draft.projectId } : {}),
    ...(draft.botId ? { botId: draft.botId } : {}),
    schedule: draft.schedule,
    createdAt: now,
    nextRunAt: computeNextRunAt(draft.schedule, now)
  };
}

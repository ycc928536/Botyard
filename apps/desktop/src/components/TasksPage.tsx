import { resumeLabel, resumeDescription } from "../utils/taskRecovery";
import { useMemo, useState } from "react";
import type { WorkspaceState, ThreadItem, TaskRun, Project } from "../types/app";
import type { Bot } from "../utils/bots";
import type { AttentionItem } from "../utils/attention";
import { formatElapsed, getStatusLabel } from "../utils/misc";
import { displayTextFromPrompt } from "../utils/transcript";
import {
  computeNextRunAt,
  createAutomationRule,
  formatScheduleLabel,
  isRuleProjectUnavailable,
  type AutomationRule
} from "../utils/automations";
import { clearUsageRecords, loadUsageRecords, summarizeUsage } from "../utils/usageStats";
import { ChevronRightIcon, SidebarIcon, TasksIcon } from "./Icons";
import "./tasksPage.css";

export type TasksTab = "tasks" | "automations" | "usage";

const TAB_LABELS: Record<TasksTab, string> = { tasks: "任务", automations: "定时", usage: "用量" };
const TABS: TasksTab[] = ["tasks", "automations", "usage"];

function formatTokens(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (tokens >= 1000) return `${(tokens / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  return String(tokens);
}

/** `known`/`complete` follow the UsageSummary/DayBucket/RankedBucket fields of the same names:
 * nothing known → "未知"; some known but not all → "至少 X" (X understates the real total);
 * everything known → plain "X". */
function formatTokensKnown(tokens: number, known: boolean, complete: boolean): string {
  if (!known) return "未知";
  return complete ? formatTokens(tokens) : `至少 ${formatTokens(tokens)}`;
}

export function TasksPage({
  state,
  threads,
  projects = [],
  bots = [],
  automations = [],
  onSaveAutomations,
  onRunAutomation,
  jump,
  restore,
  resume,
  resumeCwd,
  unread,
  waiting,
  stop,
  retry,
  attention,
  onOpenItem,
  initialTab,
  onToggleSidebar
}: {
  state: WorkspaceState;
  threads: ThreadItem[];
  projects?: Project[];
  bots?: Bot[];
  automations?: AutomationRule[];
  onSaveAutomations?: (rules: AutomationRule[]) => void;
  onRunAutomation?: (rule: AutomationRule) => void;
  jump: (id: string, index?: number) => void;
  restore: (task: TaskRun) => Promise<void>;
  resume: (task: TaskRun) => void;
  resumeCwd: (thread: ThreadItem) => string | undefined;
  unread: Set<string>;
  waiting: Set<string>;
  stop: (id: string) => void;
  retry: (task: TaskRun) => void;
  attention: AttentionItem[];
  onOpenItem: (item: AttentionItem) => void;
  initialTab?: TasksTab;
  onToggleSidebar?: () => void;
}) {
  const [activeTab, setActiveTab] = useState<TasksTab>(initialTab ?? "tasks");
  const [limit, setLimit] = useState(50);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  // Automation draft state
  const [autoName, setAutoName] = useState("");
  const [autoPrompt, setAutoPrompt] = useState("");
  const [autoProjectId, setAutoProjectId] = useState("");
  const [autoBotId, setAutoBotId] = useState("");
  const [autoKind, setAutoKind] = useState<"daily" | "interval">("daily");
  const [autoTime, setAutoTime] = useState("09:00");
  const [autoMinutes, setAutoMinutes] = useState("60");

  // Usage stats state
  const [usageRange, setUsageRange] = useState<7 | 30>(7);
  const [usageRevision, setUsageRevision] = useState(0);

  const byId = new Map(threads.map(t => [t.id, t]));
  const tasks = activeTab === "tasks" ? Object.values(state.taskRunsById).filter(t => byId.has(t.threadId)).sort((a, b) => b.createdAt - a.createdAt) : [];
  const groups: Record<string, TaskRun[]> = { "执行中": [], "已完成": [], "异常与取消": [] };
  for (const task of tasks) {
    groups[["queued", "running"].includes(task.status) ? "执行中" : task.status === "complete" ? "已完成" : "异常与取消"].push(task);
  }

  const usage = useMemo(() => {
    if (activeTab !== "usage") return undefined;
    void usageRevision;
    return summarizeUsage(loadUsageRecords(), state, usageRange);
  }, [activeTab, state, usageRange, usageRevision]);

  const maxDayRuns = useMemo(() => Math.max(1, ...(usage?.byDay.map(d => d.runs) ?? [1])), [usage]);

  function handleAddAutomation(event: React.FormEvent) {
    event.preventDefault();
    if (!onSaveAutomations || !autoPrompt.trim()) return;
    const schedule = autoKind === "daily"
      ? { kind: "daily" as const, time: autoTime || "09:00" }
      : { kind: "interval" as const, minutes: Math.max(5, Number.parseInt(autoMinutes, 10) || 60) };
    const created = createAutomationRule({
      name: autoName.trim() || autoPrompt.trim().slice(0, 18),
      prompt: autoPrompt,
      projectId: autoProjectId || undefined,
      botId: autoBotId || undefined,
      schedule
    });
    onSaveAutomations([created, ...automations]);
    setAutoName("");
    setAutoPrompt("");
  }

  return (
    <section className="tasks-page" aria-label="任务页">
      <nav data-tauri-drag-region="">
        {onToggleSidebar && (
          <button type="button" className="tp-sidebar-toggle" aria-label="切换侧栏" title="切换侧栏" onClick={onToggleSidebar}>
            <SidebarIcon size={16} strokeWidth={1.7} aria-hidden="true" />
          </button>
        )}
        <div data-tauri-drag-region="" className="tp-tab-bar" role="tablist" aria-label="任务页视图">
          {TABS.map(item => (
            <button
              key={item}
              type="button"
              role="tab"
              aria-selected={activeTab === item}
              aria-pressed={activeTab === item}
              onClick={() => setActiveTab(item)}
            >
              {TAB_LABELS[item]}
            </button>
          ))}
        </div>
      </nav>

      <div className="tasks-page-body">
        {activeTab === "tasks" && (
          <>
            {!tasks.length && !attention.length && <div className="tp-empty"><TasksIcon size={26} aria-hidden="true" /><p>暂无任务。发送第一条消息后，可在这里查看进度。</p></div>}

            {attention.length > 0 && (
              <section className="tp-attention">
                <h3>等你处理 · {attention.length}</h3>
                {attention.map(item => {
                  const run = item.threadId ? state.runStateByThread[item.threadId] : undefined;
                  return (
                    <div className="tp-row" key={item.key}>
                      <button className="tp-main" onClick={() => onOpenItem(item)}>
                        <strong>{item.title}</strong>
                        <small>{item.detail}</small>
                        {item.kind === "interrupted" && item.task && run && <small>{resumeDescription(item.task, run)}</small>}
                      </button>
                      {item.kind === "interrupted" && item.task && (
                        <button className="resume-task" onClick={() => resume(item.task!)}>{resumeLabel(item.task)}</button>
                      )}
                    </div>
                  );
                })}
              </section>
            )}

            {Object.entries(groups).map(([label, list]) => list.length > 0 && (
              <section key={label} className="tp-history" data-completed={label === "已完成"}>
                <h3><button type="button" className="tp-fold" aria-expanded={!collapsed[label]}
                  onClick={() => setCollapsed(prev => ({ ...prev, [label]: !prev[label] }))}>
                  <ChevronRightIcon size={13} aria-hidden="true" />{label} · {list.length}
                </button></h3>
                {!collapsed[label] && list.slice(0, limit).map(task => {
                  const id = task.threadId;
                  const current = state.runStateByThread[id];
                  return (
                    <div className="tp-row" key={task.id} data-status={task.status}>
                      <button className="tp-main" onClick={() => jump(id)}>
                        <strong>{unread.has(id) ? "● " : ""}{byId.get(id)?.title} · {task.teamRecovery?.pending ? "待确认分工" : task.interrupted ? "已中断" : getStatusLabel(task.status)}</strong>
                        <small>{new Date(task.createdAt).toLocaleString()} · {displayTextFromPrompt(task.prompt).slice(0, 110)}</small>
                        {task.error && <small>{task.error}</small>}{task.checkpointError && <small>{task.checkpointError}</small>}
                      </button>
                      {["running", "queued"].includes(task.status) && <button onClick={() => stop(id)}>停止</button>}
                      {label === "异常与取消" && <button disabled={waiting.has(id) || ["running", "queued"].includes(current?.status)} onClick={() => retry(task)}>重试</button>}
                      {task.checkpoint && <button disabled={["running", "queued"].includes(current?.status)} onClick={() => void restore(task)}>回退本轮</button>}
                    </div>
                  );
                })}
                {!collapsed[label] && list.length > limit && <button onClick={() => setLimit(limit + 50)}>更多任务</button>}
              </section>
            ))}
          </>
        )}

        {activeTab === "automations" && (
          <div className="tp-automations">
            <form className="tp-auto-form" onSubmit={handleAddAutomation}>
              <div className="tp-auto-grid">
                <input
                  aria-label="任务名称"
                  placeholder="任务名称（如：每日变更日报）"
                  value={autoName}
                  onChange={e => setAutoName(e.target.value)}
                />
                <div className="tp-auto-schedule">
                  <select aria-label="调度方式" value={autoKind} onChange={e => setAutoKind(e.target.value as "daily" | "interval")}>
                    <option value="daily">每天定时</option>
                    <option value="interval">按间隔循环</option>
                  </select>
                  {autoKind === "daily" ? (
                    <input aria-label="触发时间" type="time" value={autoTime} onChange={e => setAutoTime(e.target.value)} />
                  ) : (
                    <select aria-label="循环间隔" value={autoMinutes} onChange={e => setAutoMinutes(e.target.value)}>
                      <option value="15">每 15 分钟</option>
                      <option value="30">每 30 分钟</option>
                      <option value="60">每 1 小时</option>
                      <option value="240">每 4 小时</option>
                    </select>
                  )}
                </div>
                <select aria-label="目标工作区" value={autoProjectId} onChange={e => setAutoProjectId(e.target.value)}>
                  <option value="">默认 / 当前工作区</option>
                  {projects.filter(p => !p.archived && p.path).map(p => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
                <select aria-label="执行 Bot" value={autoBotId} onChange={e => setAutoBotId(e.target.value)}>
                  <option value="">默认助手</option>
                  {bots.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              </div>
              <textarea
                aria-label="定时执行指令"
                rows={2}
                placeholder="输入到点自动执行的提示词，例如：检查过去 24 小时的 git log 并汇总主要改动与风险。"
                value={autoPrompt}
                onChange={e => setAutoPrompt(e.target.value)}
              />
              <div className="tp-auto-form-actions">
                <small>应用运行期间每 30 秒检查一次到点任务，完成后自动沉淀为独立会话并提醒。</small>
                <button type="submit" className="tp-auto-submit" disabled={!autoPrompt.trim()}>添加定时任务</button>
              </div>
            </form>

            <section>
              <h3>已配置规则 · {automations.length}</h3>
              {automations.length === 0 ? (
                <p>还没有定时自动化任务。创建后可以让 Bot 定时巡检项目、跑测试或拉取变更摘要。</p>
              ) : automations.map(rule => {
                const project = projects.find(p => p.id === rule.projectId);
                const bot = bots.find(b => b.id === rule.botId);
                const projectUnavailable = isRuleProjectUnavailable(rule, projects);
                return (
                  <div className="tp-row" key={rule.id}>
                    <label className="tp-auto-toggle">
                      <input
                        type="checkbox"
                        aria-label={`启用 ${rule.name}`}
                        checked={rule.enabled}
                        onChange={e => {
                          if (!onSaveAutomations) return;
                          const nextEnabled = e.target.checked;
                          onSaveAutomations(automations.map(item => item.id === rule.id ? {
                            ...item,
                            enabled: nextEnabled,
                            nextRunAt: nextEnabled ? computeNextRunAt(item.schedule) : item.nextRunAt
                          } : item));
                        }}
                      />
                    </label>
                    <div className="tp-main">
                      <strong>
                        {rule.name}
                        <span className="tp-auto-badge">{formatScheduleLabel(rule.schedule)}</span>
                        {project && <span className="tp-auto-badge">{project.name}</span>}
                        {bot && <span className="tp-auto-badge">{bot.name}</span>}
                      </strong>
                      <small>{rule.prompt}</small>
                      <small>
                        下次执行：{rule.enabled ? new Date(rule.nextRunAt).toLocaleString() : "已暂停"}
                        {rule.lastRunAt ? ` · 上次：${new Date(rule.lastRunAt).toLocaleTimeString()}` : ""}
                      </small>
                      {projectUnavailable && <small role="status">项目已不可用（缺失、已归档或无路径），规则已自动暂停。</small>}
                    </div>
                    {onRunAutomation && (
                      <button type="button" onClick={() => onRunAutomation(rule)}>立即运行</button>
                    )}
                    {onSaveAutomations && (
                      <button type="button" onClick={() => onSaveAutomations(automations.filter(item => item.id !== rule.id))}>删除</button>
                    )}
                  </div>
                );
              })}
            </section>
          </div>
        )}

        {activeTab === "usage" && usage && (
          <div className="tp-usage">
            <div className="tp-usage-toolbar">
              <div className="tp-usage-range" role="group" aria-label="统计周期">
                <button type="button" aria-pressed={usageRange === 7} onClick={() => setUsageRange(7)}>近 7 天</button>
                <button type="button" aria-pressed={usageRange === 30} onClick={() => setUsageRange(30)}>近 30 天</button>
              </div>
              <button
                type="button"
                className="tp-usage-clear"
                onClick={() => {
                  clearUsageRecords();
                  setUsageRevision(v => v + 1);
                }}
              >
                清空统计记录
              </button>
            </div>

            {usage.reportedUsd !== undefined && <p>模型报告费用合计 ${usage.reportedUsd.toFixed(4)} USD（仅含已上报记录，以服务商账单为准）</p>}
            <div className="tp-kpi-grid">
              <div className="tp-kpi-card">
                <span>总运行次数</span>
                <strong>{usage.totalRuns}</strong>
                <small>成功率 {usage.successRate}%</small>
              </div>
              <div className="tp-kpi-card">
                <span>累计 Tokens</span>
                <strong>{formatTokensKnown(usage.totalTokens, usage.tokensKnown, !usage.totalIncomplete)}</strong>
                <small>
                  {usage.hasLegacyTokenRecords ? "按本轮实际消耗统计；更早的记录仅计入次数" : "按本轮实际消耗统计"}
                  {usage.totalIncomplete ? "；部分运行的用量未知" : ""}
                </small>
              </div>
              <div className="tp-kpi-card">
                <span>累计耗时</span>
                <strong>{usage.totalDurationMs > 0 ? formatElapsed(usage.totalDurationMs) : "0s"}</strong>
                <small>共调用 {usage.totalTools} 次工具</small>
              </div>
            </div>

            <section>
              <h3>每日运行趋势</h3>
              <div className="tp-day-bars" role="img" aria-label="每日运行趋势柱状图">
                {usage.byDay.map(bucket => (
                  <div className="tp-day-bar" key={bucket.day} title={`${bucket.day} · ${bucket.runs} 次 · ${formatTokensKnown(bucket.tokens, bucket.tokensKnown, bucket.tokensComplete)} tokens`}>
                    <div className="tp-day-track">
                      <i style={{ height: `${bucket.runs ? Math.max(10, Math.round((bucket.runs / maxDayRuns) * 100)) : 0}%` }} />
                    </div>
                    <span>{bucket.day.slice(3)}</span>
                  </div>
                ))}
              </div>
            </section>

            <div className="tp-rank-grid">
              <section>
                <h3>按模型 / 引擎</h3>
                {usage.byModel.length === 0 ? <p>暂无统计数据</p> : usage.byModel.slice(0, 6).map(item => (
                  <div className="tp-rank-row" key={item.name}>
                    <strong>{item.name}</strong>
                    <span>{item.runs} 次 · {formatTokensKnown(item.tokens, item.tokensKnown, item.tokensComplete)}</span>
                  </div>
                ))}
              </section>
              <section>
                <h3>按工作区</h3>
                {usage.byProject.length === 0 ? <p>暂无统计数据</p> : usage.byProject.slice(0, 6).map(item => (
                  <div className="tp-rank-row" key={item.name}>
                    <strong>{item.name}</strong>
                    <span>{item.runs} 次 · {item.durationMs > 0 ? formatElapsed(item.durationMs) : "—"}</span>
                  </div>
                ))}
              </section>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

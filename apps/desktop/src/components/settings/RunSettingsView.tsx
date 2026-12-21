import { useEffect, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import type { RunSettings } from "../../types/app";
import { PERMISSION_MODE_OPTIONS } from "../../constants";
import { JsonOptions } from "./JsonOptions";
import { skillsMode, localPluginPaths, pluginsMode, formatLocalPlugins } from "./shared";
import { SkillsCatalog } from "./SkillsCatalog";
import "./runSettings.css";

const COMMON_TOOLS = ["Read", "Edit", "Write", "Bash", "Glob", "Grep", "WebSearch", "WebFetch"] as const;
const EFFORT_PRESETS = [
  { value: "", label: "默认" },
  { value: "low", label: "low" },
  { value: "medium", label: "medium" },
  { value: "high", label: "high" },
  { value: "max", label: "max" }
] as const;

async function pickPath(directory: boolean, title: string): Promise<string | undefined> {
  try {
    const selected = await openDialog({ directory, multiple: false, title });
    const value = Array.isArray(selected) ? selected[0] : selected;
    return typeof value === "string" && value.trim() ? value.trim() : undefined;
  } catch {
    return undefined;
  }
}

function parseCsvList(value: string): string[] {
  return value.split(/[,\n]/).map((item) => item.trim()).filter(Boolean);
}

function toggleCsvItem(value: string, item: string): string {
  const list = parseCsvList(value);
  const exists = list.includes(item);
  const next = exists ? list.filter((entry) => entry !== item) : [...list, item];
  return next.join(", ");
}

function validateJson(value: string, expectArray = false): "empty" | "ok" | "error" {
  const trimmed = value.trim();
  if (!trimmed) return "empty";
  try {
    const parsed = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== "object") return "error";
    if (Array.isArray(parsed) !== expectArray) return "error";
    return "ok";
  } catch {
    return "error";
  }
}

function formatJson(value: string): string | null {
  try {
    return JSON.stringify(JSON.parse(value), null, 2);
  } catch {
    return null;
  }
}

function JsonField({
  label,
  ariaLabel,
  value,
  placeholder,
  rows = 3,
  disabled,
  expectArray = false,
  templates,
  onChange
}: {
  label: string;
  ariaLabel: string;
  value: string;
  placeholder: string;
  rows?: number;
  disabled: boolean;
  expectArray?: boolean;
  templates?: { label: string; value: string }[];
  onChange: (next: string) => void;
}) {
  const status = validateJson(value, expectArray);
  return (
    <div className="settings-field wide">
      <div className="settings-field-bar">
        <span>{label}</span>
        <div className="settings-field-tools">
          {status !== "empty" && (
            <span className={`settings-json-status ${status === "ok" ? "ok" : "err"}`}>
              {status === "ok" ? "JSON 有效" : "格式有误"}
            </span>
          )}
          <button
            type="button"
            className="settings-inline-link"
            disabled={disabled || status !== "ok"}
            onClick={() => {
              const formatted = formatJson(value);
              if (formatted !== null) onChange(formatted);
            }}
          >
            格式化
          </button>
          {value.trim() && (
            <button type="button" className="settings-inline-link" disabled={disabled} onClick={() => onChange("")}>
              清空
            </button>
          )}
        </div>
      </div>
      <textarea
        className="code-textarea"
        aria-label={ariaLabel}
        aria-invalid={status === "error"}
        spellCheck={false}
        disabled={disabled}
        rows={rows}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      {templates && templates.length > 0 && (
        <div className="settings-chip-bar">
          <span className="settings-chip-bar-label">快捷模板</span>
          {templates.map((tpl) => (
            <button
              key={tpl.label}
              type="button"
              className="settings-chip"
              disabled={disabled}
              onClick={() => onChange(tpl.value)}
            >
              {tpl.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function RunSettingsView({
  disabled,
  settings,
  onUpdate,
  page,
}: {
  page: import("./shared").SettingsPage;
  disabled: boolean;
  settings: RunSettings;
  onUpdate: (key: keyof RunSettings, value: string | boolean | number) => void;
}) {
  const [skillEditorMode, setSkillEditorMode] = useState<"all" | "list" | "off">(() => skillsMode(settings.skills));
  const [pluginEditorMode, setPluginEditorMode] = useState<"paths" | "json">(() => pluginsMode(settings.plugins));
  const [pluginPathsDraft, setPluginPathsDraft] = useState(() => (localPluginPaths(settings.plugins) ?? []).join("\n"));
  const [toolChipTarget, setToolChipTarget] = useState<"allowedTools" | "disallowedTools">("allowedTools");

  useEffect(() => {
    const nextMode = skillsMode(settings.skills);
    setSkillEditorMode((current) => (nextMode === "off" && current === "list" ? current : nextMode));
  }, [settings.skills]);

  useEffect(() => {
    setPluginEditorMode(pluginsMode(settings.plugins));
    setPluginPathsDraft((localPluginPaths(settings.plugins) ?? []).join("\n"));
  }, [settings.plugins]);

  const skillItems = settings.skills.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const parsedPluginPaths = localPluginPaths(settings.plugins);
  const pluginCount = parsedPluginPaths?.length ?? 0;
  const [showSkillCatalog, setShowSkillCatalog] = useState(false);

  function addSkill(id: string) {
    const current = settings.skills.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    if (current.includes(id)) return;
    const next = [...current.filter((item) => item !== "all"), id].join("\n");
    onUpdate("skills", next);
  }

  function removeSkill(id: string) {
    const next = skillItems.filter((item) => item !== id).join("\n");
    onUpdate("skills", next);
  }

  const activeToolList = parseCsvList(settings[toolChipTarget]);

  return (
    <div className="settings-stack run-settings-stack">
      {/* ═══════ 基础运行 ═══════ */}
      {page === "run" && (
        <>
          <section className="settings-card">
            <div className="settings-card-head">
              <div>
                <h3>基础运行</h3>
                <p>配置默认工作目录、工具审批级别与单次任务轮次上限</p>
              </div>
            </div>

            <div className="settings-field wide">
              <span className="settings-field-bar"><span>工作目录</span></span>
              <div className="settings-path-row">
                <input
                  aria-label="工作目录"
                  disabled={disabled}
                  placeholder="选择或输入默认项目路径"
                  value={settings.cwd}
                  onChange={(e) => onUpdate("cwd", e.target.value)}
                />
                <button
                  type="button"
                  className="settings-mini-btn"
                  disabled={disabled}
                  onClick={() => void pickPath(true, "选择默认工作目录").then((path) => { if (path) onUpdate("cwd", path); })}
                >
                  选择文件夹
                </button>
              </div>
            </div>

            <div className="settings-row-2col">
              <label className="settings-field">
                <span>权限模式</span>
                <select
                  aria-label="权限模式"
                  disabled={disabled}
                  value={settings.permissionMode}
                  onChange={(e) => onUpdate("permissionMode", e.target.value)}
                >
                  {PERMISSION_MODE_OPTIONS.map((mode) => (
                    <option key={mode.value} value={mode.value}>{mode.label}</option>
                  ))}
                </select>
              </label>
              <label className="settings-field">
                <span>最大轮次</span>
                <input
                  aria-label="最大轮次"
                  disabled={disabled}
                  inputMode="numeric"
                  placeholder="1000"
                  value={settings.maxTurns ?? ""}
                  onChange={(e) => onUpdate("maxTurns", e.target.value === "" ? 0 : Number(e.target.value))}
                />
              </label>
            </div>

            <div className="settings-chip-bar">
              <span className="settings-chip-bar-label">常用轮次</span>
              {[25, 100, 300, 1000].map((turns) => (
                <button
                  key={turns}
                  type="button"
                  className={`settings-chip ${settings.maxTurns === turns ? "active" : ""}`}
                  disabled={disabled}
                  onClick={() => onUpdate("maxTurns", turns)}
                >
                  {turns} 轮
                </button>
              ))}
            </div>
          </section>

          <section className="settings-card">
            <div className="settings-card-head">
              <div>
                <h3>附加系统提示</h3>
                <p>追加到全局系统提示词末尾，对所有未覆盖该项的会话生效</p>
              </div>
              <div className="settings-card-actions">
                <span className="settings-json-status muted">{settings.systemPrompt.trim().length} 字</span>
                {settings.systemPrompt.trim() && (
                  <button type="button" className="settings-inline-link" disabled={disabled} onClick={() => onUpdate("systemPrompt", "")}>
                    清空
                  </button>
                )}
              </div>
            </div>
            <label className="settings-field wide">
              <textarea
                aria-label="附加系统提示"
                disabled={disabled}
                rows={4}
                placeholder="例如：优先用中文回复，修改代码前先给出简短方案并运行测试。"
                value={settings.systemPrompt}
                onChange={(e) => onUpdate("systemPrompt", e.target.value)}
              />
            </label>
          </section>
        </>
      )}

      {/* ═══════ 工具与子 Agent ═══════ */}
      {page === "tools" && (
        <>
          <section className="settings-card">
            <div className="settings-card-head">
              <div>
                <h3>工具权限与内置集</h3>
                <p>快速勾选允许或禁用的内置工具，也可手动填写 MCP 工具名</p>
              </div>
              <div className="settings-segmented" role="group" aria-label="快捷工具写入目标">
                <button type="button" className={toolChipTarget === "allowedTools" ? "active" : ""} onClick={() => setToolChipTarget("allowedTools")}>
                  添加到允许
                </button>
                <button type="button" className={toolChipTarget === "disallowedTools" ? "active" : ""} onClick={() => setToolChipTarget("disallowedTools")}>
                  添加到禁用
                </button>
              </div>
            </div>

            <div className="settings-chip-bar">
              <span className="settings-chip-bar-label">常用工具</span>
              {COMMON_TOOLS.map((tool) => {
                const active = activeToolList.includes(tool);
                return (
                  <button
                    key={tool}
                    type="button"
                    className={`settings-chip ${active ? (toolChipTarget === "disallowedTools" ? "danger" : "active") : ""}`}
                    disabled={disabled}
                    onClick={() => onUpdate(toolChipTarget, toggleCsvItem(settings[toolChipTarget], tool))}
                  >
                    {active ? (toolChipTarget === "disallowedTools" ? "✕ " : "✓ ") : "+ "}
                    {tool}
                  </button>
                );
              })}
              <button
                type="button"
                className="settings-inline-link"
                disabled={disabled}
                onClick={() => onUpdate("allowedTools", "Read, Glob, Grep")}
              >
                只读预设
              </button>
            </div>

            <div className="settings-row-2col">
              <label className="settings-field">
                <span>允许工具</span>
                <input aria-label="允许工具" disabled={disabled} placeholder="留空=全部允许" value={settings.allowedTools} onChange={(e) => onUpdate("allowedTools", e.target.value)} />
              </label>
              <label className="settings-field">
                <span>禁用工具</span>
                <input aria-label="禁用工具" disabled={disabled} placeholder="逗号分隔" value={settings.disallowedTools} onChange={(e) => onUpdate("disallowedTools", e.target.value)} />
              </label>
            </div>

            <div className="settings-row-2col">
              <label className="settings-field">
                <span>主 Agent</span>
                <input aria-label="主 Agent" disabled={disabled} placeholder="留空使用默认主 Agent" value={settings.agent} onChange={(e) => onUpdate("agent", e.target.value)} />
              </label>
              <label className="settings-field">
                <span>内置工具集</span>
                <input aria-label="内置工具集" disabled={disabled} placeholder="preset:claude_code" value={settings.tools} onChange={(e) => onUpdate("tools", e.target.value)} />
              </label>
            </div>
          </section>

          <section className="settings-card">
            <div className="settings-card-head">
              <div>
                <h3>附加目录与子 Agent 行为</h3>
                <p>授权访问工作区之外的目录，并控制子 Agent 的输出展示方式</p>
              </div>
              <button
                type="button"
                className="settings-mini-btn"
                disabled={disabled}
                onClick={() => void pickPath(true, "添加附加目录").then((path) => {
                  if (!path) return;
                  const existing = settings.additionalDirectories.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
                  if (!existing.includes(path)) onUpdate("additionalDirectories", [...existing, path].join("\n"));
                })}
              >
                ＋ 添加目录
              </button>
            </div>

            <label className="settings-field wide">
              <span>附加目录</span>
              <textarea aria-label="附加目录" disabled={disabled} rows={2} placeholder="每行一个路径，或逗号分隔" value={settings.additionalDirectories} onChange={(e) => onUpdate("additionalDirectories", e.target.value)} />
            </label>

            <div className="settings-switch-grid">
              <label className="toggle-row">
                <input type="checkbox" aria-label="转发子 Agent 文本" checked={settings.forwardSubagentText} disabled={disabled} onChange={(e) => onUpdate("forwardSubagentText", e.target.checked)} />
                <span>
                  <strong>转发子 Agent 文本</strong>
                  <small>在主对话流中实时展示子 Agent 产出的文本回复</small>
                </span>
              </label>
              <label className="toggle-row">
                <input type="checkbox" aria-label="子 Agent 进度摘要" checked={settings.agentProgressSummaries} disabled={disabled} onChange={(e) => onUpdate("agentProgressSummaries", e.target.checked)} />
                <span>
                  <strong>子 Agent 进度摘要</strong>
                  <small>定期汇总后台子任务的当前进展</small>
                </span>
              </label>
            </div>
          </section>

          <section className="settings-card">
            <div className="settings-card-head">
              <div>
                <h3>工具别名与自定义 Agents</h3>
                <p>通过 JSON 映射工具名称或声明专属子 Agent（实时校验语法）</p>
              </div>
            </div>
            <JsonField
              label="工具别名 (JSON)"
              ariaLabel="工具别名 JSON"
              value={settings.toolAliases}
              placeholder='{"Bash":"mcp__x__bash"}'
              rows={2}
              disabled={disabled}
              onChange={(val) => onUpdate("toolAliases", val)}
            />
            <JsonField
              label="自定义 Agents (JSON)"
              ariaLabel="Agents JSON"
              value={settings.agents}
              placeholder='{"planner":{"description":"架构规划","prompt":"先读代码再给方案"}}'
              rows={3}
              disabled={disabled}
              onChange={(val) => onUpdate("agents", val)}
            />
          </section>
        </>
      )}

      {/* ═══════ 会话与安全 ═══════ */}
      {page === "session" && (
        <>
          <section className="settings-card">
            <div className="settings-card-head">
              <div>
                <h3>会话持久化与恢复策略</h3>
                <p>控制 SDK 会话续接、分支恢复与文件变更回退点</p>
              </div>
            </div>
            <div className="settings-switch-grid">
              <label className="toggle-row">
                <input type="checkbox" aria-label="继续最近会话" checked={settings.continueSession} disabled={disabled} onChange={(e) => onUpdate("continueSession", e.target.checked)} />
                <span>
                  <strong>继续最近会话</strong>
                  <small>自动沿用上一次 SDK 会话上下文继续对话</small>
                </span>
              </label>
              <label className="toggle-row">
                <input type="checkbox" aria-label="恢复时 Fork 会话" checked={settings.forkSession} disabled={disabled} onChange={(e) => onUpdate("forkSession", e.target.checked)} />
                <span>
                  <strong>恢复时 Fork 会话</strong>
                  <small>恢复历史会话时创建新分支，不覆盖原记录</small>
                </span>
              </label>
              <label className="toggle-row">
                <input type="checkbox" aria-label="持久化 SDK 会话" checked={settings.persistSession} disabled={disabled} onChange={(e) => onUpdate("persistSession", e.target.checked)} />
                <span>
                  <strong>持久化 SDK 会话</strong>
                  <small>将会话状态写入本机磁盘，便于跨重启恢复</small>
                </span>
              </label>
              <label className="toggle-row">
                <input type="checkbox" aria-label="启用文件 Checkpoint" checked={settings.enableFileCheckpointing} disabled={disabled} onChange={(e) => onUpdate("enableFileCheckpointing", e.target.checked)} />
                <span>
                  <strong>启用文件 Checkpoint</strong>
                  <small>在工具修改文件前记录快照，支持按轮次一键回退</small>
                </span>
              </label>
            </div>
          </section>

          <section className="settings-card">
            <div className="settings-card-head">
              <div>
                <h3>定点恢复与沙箱隔离</h3>
                <p>指定回溯的消息 ID 或配置命令执行沙箱策略</p>
              </div>
            </div>
            <div className="settings-field wide">
              <div className="settings-field-bar">
                <span>恢复到消息 ID</span>
                {settings.resumeSessionAt.trim() && (
                  <button type="button" className="settings-inline-link" disabled={disabled} onClick={() => onUpdate("resumeSessionAt", "")}>清空</button>
                )}
              </div>
              <input aria-label="恢复到消息 ID" disabled={disabled} placeholder="msg_..." value={settings.resumeSessionAt} onChange={(e) => onUpdate("resumeSessionAt", e.target.value)} />
            </div>
            <JsonField
              label="Sandbox 配置 (JSON)"
              ariaLabel="Sandbox JSON"
              value={settings.sandbox}
              placeholder='{"enabled":true,"autoAllowBashIfSandboxed":true}'
              rows={3}
              disabled={disabled}
              templates={[
                { label: "启用命令沙箱", value: JSON.stringify({ enabled: true, autoAllowBashIfSandboxed: true }, null, 2) },
                { label: "严格沙箱", value: JSON.stringify({ enabled: true, autoAllowBashIfSandboxed: false }, null, 2) }
              ]}
              onChange={(val) => onUpdate("sandbox", val)}
            />
          </section>
        </>
      )}

      {/* ═══════ 推理与预算 ═══════ */}
      {page === "budget" && (
        <>
          <section className="settings-card">
            <div className="settings-card-head">
              <div>
                <h3>推理强度与思考上限</h3>
                <p>调节模型思考深度，留空表示跟随模型默认策略</p>
              </div>
            </div>

            <div className="settings-chip-bar">
              <span className="settings-chip-bar-label">推理强度预设</span>
              {EFFORT_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  className={`settings-chip ${settings.effort === preset.value ? "active" : ""}`}
                  disabled={disabled}
                  onClick={() => onUpdate("effort", preset.value)}
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <div className="settings-row-2col">
              <label className="settings-field">
                <span>推理强度</span>
                <input aria-label="推理强度" disabled={disabled} placeholder="medium" value={settings.effort} onChange={(e) => onUpdate("effort", e.target.value)} />
              </label>
              <label className="settings-field">
                <span>最大思考 Token</span>
                <input aria-label="最大思考 Token" disabled={disabled} inputMode="numeric" placeholder="auto" value={settings.maxThinkingTokens} onChange={(e) => onUpdate("maxThinkingTokens", e.target.value)} />
              </label>
            </div>

            <div className="settings-chip-bar">
              <span className="settings-chip-bar-label">思考 Token 快捷值</span>
              {[
                { label: "不限", value: "" },
                { label: "4k", value: "4096" },
                { label: "10k", value: "10000" },
                { label: "32k", value: "32000" }
              ].map((item) => (
                <button
                  key={item.label}
                  type="button"
                  className={`settings-chip ${settings.maxThinkingTokens === item.value ? "active" : ""}`}
                  disabled={disabled}
                  onClick={() => onUpdate("maxThinkingTokens", item.value)}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </section>

          <section className="settings-card">
            <div className="settings-card-head">
              <div>
                <h3>费用与任务预算控制</h3>
                <p>为单次运行设置 USD 费用或总 Token 封顶，防止意外超支</p>
              </div>
            </div>
            <div className="settings-row-2col">
              <label className="settings-field">
                <span>最大预算 (USD)</span>
                <input aria-label="最大预算 USD" disabled={disabled} inputMode="decimal" placeholder="不限" value={settings.maxBudgetUsd} onChange={(e) => onUpdate("maxBudgetUsd", e.target.value)} />
              </label>
              <label className="settings-field">
                <span>任务预算 Token</span>
                <input aria-label="任务预算 Token" disabled={disabled} inputMode="numeric" placeholder="不限" value={settings.taskBudgetTotal} onChange={(e) => onUpdate("taskBudgetTotal", e.target.value)} />
              </label>
            </div>
            <div className="settings-chip-bar">
              <span className="settings-chip-bar-label">费用上限预设</span>
              {[
                { label: "不限", value: "" },
                { label: "$0.50", value: "0.5" },
                { label: "$2.00", value: "2" },
                { label: "$10.00", value: "10" }
              ].map((item) => (
                <button
                  key={item.label}
                  type="button"
                  className={`settings-chip ${settings.maxBudgetUsd === item.value ? "active" : ""}`}
                  disabled={disabled}
                  onClick={() => onUpdate("maxBudgetUsd", item.value)}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </section>

          <section className="settings-card">
            <JsonField
              label="Thinking 配置 (JSON)"
              ariaLabel="Thinking JSON"
              value={settings.thinking}
              placeholder='{"type":"enabled","budgetTokens":10000}'
              rows={3}
              disabled={disabled}
              templates={[
                { label: "Adaptive 自适应", value: JSON.stringify({ type: "adaptive" }, null, 2) },
                { label: "Enabled (10k)", value: JSON.stringify({ type: "enabled", budgetTokens: 10000 }, null, 2) },
                { label: "关闭思考", value: JSON.stringify({ type: "disabled" }, null, 2) }
              ]}
              onChange={(val) => onUpdate("thinking", val)}
            />
          </section>
        </>
      )}

      {/* ═══════ 运行环境与调试 ═══════ */}
      {page === "debug" && (
        <>
          <section className="settings-card">
            <div className="settings-card-head">
              <div>
                <h3>调试与事件流开关</h3>
                <p>按需开启底层日志、交互提示建议与 Hook 生命周期事件</p>
              </div>
            </div>
            <div className="settings-switch-grid cols-3">
              <label className="toggle-row">
                <input type="checkbox" aria-label="Debug 日志" checked={settings.debug} disabled={disabled} onChange={(e) => onUpdate("debug", e.target.checked)} />
                <span>
                  <strong>Debug 日志</strong>
                  <small>输出详细诊断日志</small>
                </span>
              </label>
              <label className="toggle-row">
                <input type="checkbox" aria-label="提示建议" checked={settings.promptSuggestions} disabled={disabled} onChange={(e) => onUpdate("promptSuggestions", e.target.checked)} />
                <span>
                  <strong>提示建议</strong>
                  <small>回复后生成后续追问</small>
                </span>
              </label>
              <label className="toggle-row">
                <input type="checkbox" aria-label="Hook 事件" checked={settings.includeHookEvents} disabled={disabled} onChange={(e) => onUpdate("includeHookEvents", e.target.checked)} />
                <span>
                  <strong>Hook 事件</strong>
                  <small>在事件流中记录 Hook</small>
                </span>
              </label>
            </div>
          </section>

          <section className="settings-card">
            <div className="settings-card-head">
              <div>
                <h3>运行时与可执行文件</h3>
                <p>指定 JS 运行时引擎、CLI 路径与实验性 Beta 开关</p>
              </div>
            </div>
            <div className="settings-row-2col">
              <label className="settings-field">
                <span>JS Runtime</span>
                <select aria-label="JS Runtime" disabled={disabled} value={settings.executable} onChange={(e) => onUpdate("executable", e.target.value)}>
                  <option value="">自动检测</option>
                  <option value="node">Node</option>
                  <option value="bun">Bun</option>
                  <option value="deno">Deno</option>
                </select>
              </label>
              <label className="settings-field">
                <span>Runtime 参数</span>
                <input aria-label="Runtime 参数" disabled={disabled} placeholder="如 --no-warnings" value={settings.executableArgs} onChange={(e) => onUpdate("executableArgs", e.target.value)} />
              </label>
            </div>
            <div className="settings-field wide">
              <span className="settings-field-bar"><span>Claude Code 可执行文件</span></span>
              <div className="settings-path-row">
                <input aria-label="Claude Code 可执行文件" disabled={disabled} placeholder="留空=自动查找" value={settings.pathToClaudeCodeExecutable} onChange={(e) => onUpdate("pathToClaudeCodeExecutable", e.target.value)} />
                <button
                  type="button"
                  className="settings-mini-btn"
                  disabled={disabled}
                  onClick={() => void pickPath(false, "选择 Claude Code 可执行文件").then((path) => { if (path) onUpdate("pathToClaudeCodeExecutable", path); })}
                >
                  选择文件
                </button>
              </div>
            </div>
            <div className="settings-row-2col">
              <label className="settings-field">
                <span>Debug 文件路径</span>
                <input aria-label="Debug 文件" disabled={disabled} placeholder="可选，日志输出文件路径" value={settings.debugFile} onChange={(e) => onUpdate("debugFile", e.target.value)} />
              </label>
              <label className="settings-field">
                <span>Betas</span>
                <input aria-label="Betas" disabled={disabled} placeholder="逗号分隔" value={settings.betas} onChange={(e) => onUpdate("betas", e.target.value)} />
              </label>
            </div>
          </section>
        </>
      )}

      {/* ═══════ Skills 技能 ═══════ */}
      {page === "skills" && (
        <section className="settings-card">
          <div className="settings-card-head">
            <div>
              <h3>Skills 能力管理</h3>
              <p>选择运行期间加载的技能范围，或从技能目录一键添加</p>
            </div>
            <div className="settings-card-actions">
              <button type="button" disabled={disabled} className="settings-mini-btn accent" onClick={() => setShowSkillCatalog(true)}>
                浏览目录
              </button>
              <div className="settings-segmented" role="group" aria-label="Skills 模式">
                <button className={skillEditorMode === "all" ? "active" : ""} type="button"
                  onClick={() => { setSkillEditorMode("all"); onUpdate("skills", "all"); }}>全部</button>
                <button className={skillEditorMode === "list" ? "active" : ""} type="button"
                  onClick={() => { setSkillEditorMode("list"); onUpdate("skills", skillItems.filter((i) => i !== "all").join("\n")); }}>指定列表</button>
                <button className={skillEditorMode === "off" ? "active" : ""} type="button"
                  onClick={() => { setSkillEditorMode("off"); onUpdate("skills", ""); }}>关闭</button>
              </div>
            </div>
          </div>

          <div className="helper-card-meta">
            <span className="profile-badge">{skillEditorMode === "all" ? "全部技能" : skillEditorMode === "off" ? "未启用" : `已选 ${skillItems.length} 个`}</span>
          </div>

          {skillEditorMode === "list" ? (
            <>
              {skillItems.length > 0 && (
                <div className="settings-tag-list" aria-label="已选技能标签">
                  {skillItems.map((id) => (
                    <span className="settings-tag-chip" key={id}>
                      {id}
                      <button type="button" disabled={disabled} aria-label={`移除技能 ${id}`} onClick={() => removeSkill(id)}>×</button>
                    </span>
                  ))}
                </div>
              )}
              <label className="settings-field wide">
                <span>Skills 列表（每行一个 ID）</span>
                <textarea className="helper-textarea" aria-label="Skills 列表" disabled={disabled} placeholder={"每行一个 skill id\nopenai-docs\nbrowser:control"} rows={4}
                  value={settings.skills} onChange={(e) => onUpdate("skills", e.target.value)} />
              </label>
            </>
          ) : (
            <div className="settings-note-box">
              {skillEditorMode === "all" ? "运行时将自动加载全部已安装的 Skills 能力。" : "当前不会显式传入 skills 配置。如需按需启用，可切换至「指定列表」或点击「浏览目录」。"}
            </div>
          )}
        </section>
      )}

      {/* ═══════ 插件 ═══════ */}
      {page === "plugins" && (
        <section className="settings-card">
          <div className="settings-card-head">
            <div>
              <h3>Plugins 插件管理</h3>
              <p>挂载本地插件目录，或切换至 Raw JSON 编辑自定义插件声明</p>
            </div>
            <div className="settings-card-actions">
              {pluginEditorMode === "paths" && (
                <button
                  type="button"
                  className="settings-mini-btn accent"
                  disabled={disabled}
                  onClick={() => void pickPath(true, "选择本地插件目录").then((path) => {
                    if (!path) return;
                    const existing = pluginPathsDraft.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
                    if (existing.includes(path)) return;
                    const nextText = [...existing, path].join("\n");
                    setPluginPathsDraft(nextText);
                    onUpdate("plugins", formatLocalPlugins(nextText));
                  })}
                >
                  ＋ 添加插件目录
                </button>
              )}
              <div className="settings-segmented" role="group" aria-label="Plugins 模式">
                <button className={pluginEditorMode === "paths" ? "active" : ""} type="button"
                  onClick={() => { setPluginEditorMode("paths"); setPluginPathsDraft((localPluginPaths(settings.plugins) ?? []).join("\n")); }}>本地路径</button>
                <button className={pluginEditorMode === "json" ? "active" : ""} type="button" onClick={() => setPluginEditorMode("json")}>Raw JSON</button>
              </div>
            </div>
          </div>

          <div className="helper-card-meta">
            <span className="profile-badge">{pluginCount} 个插件</span>
            {parsedPluginPaths === undefined && <span className="profile-badge warning">非纯本地格式</span>}
          </div>

          {pluginEditorMode === "paths" ? (
            <label className="settings-field wide">
              <span>本地插件目录（每行一个绝对路径）</span>
              <textarea className="helper-textarea" aria-label="本地 Plugins 路径" disabled={disabled} placeholder={"/path/to/plugin-a\n/path/to/plugin-b"} rows={4}
                value={pluginPathsDraft} onChange={(e) => { setPluginPathsDraft(e.target.value); onUpdate("plugins", formatLocalPlugins(e.target.value)); }} />
            </label>
          ) : (
            <JsonField
              label="Plugins JSON"
              ariaLabel="Plugins JSON"
              value={settings.plugins}
              placeholder='[{"type":"local","path":"/path/to/plugin"}]'
              rows={5}
              disabled={disabled}
              expectArray
              onChange={(val) => onUpdate("plugins", val)}
            />
          )}
        </section>
      )}

      {/* ═══════ 高级配置 ═══════ */}
      {page === "advanced" && (
        <>
          <section className="settings-card">
            <div className="settings-card-head">
              <div>
                <h3>Claude SDK 原始参数</h3>
                <p>仅在需要覆盖 SDK 默认行为时填写；所有 JSON 参数实时校验并支持一键格式化</p>
              </div>
            </div>
            <JsonOptions disabled={disabled} settings={settings} onUpdate={onUpdate} />
          </section>

          <section className="settings-card">
            <div className="settings-card-head">
              <div>
                <h3>其他底层覆盖项</h3>
                <p>控制设置读取来源、Plan 模式附加指令与自定义审批工具</p>
              </div>
            </div>
            <div className="settings-row-2col">
              <label className="settings-field">
                <span>Skills (raw)</span>
                <input aria-label="Skills" disabled={disabled} placeholder="all 或每行一个 id" value={settings.skills} onChange={(e) => onUpdate("skills", e.target.value)} />
              </label>
              <label className="settings-field">
                <span>设置来源</span>
                <input aria-label="设置来源" disabled={disabled} placeholder="user,project" value={settings.settingSources} onChange={(e) => onUpdate("settingSources", e.target.value)} />
              </label>
            </div>
            <label className="settings-field wide">
              <span>权限提示 MCP 工具名</span>
              <input aria-label="权限提示 MCP 工具" disabled={disabled} placeholder="mcp__approval__prompt" value={settings.permissionPromptToolName} onChange={(e) => onUpdate("permissionPromptToolName", e.target.value)} />
            </label>
            <label className="settings-field wide">
              <span>Plan 模式说明</span>
              <textarea aria-label="Plan 模式说明" disabled={disabled} rows={2} placeholder="仅计划模式生效" value={settings.planModeInstructions} onChange={(e) => onUpdate("planModeInstructions", e.target.value)} />
            </label>
          </section>
        </>
      )}

      {showSkillCatalog ? (
        <SkillsCatalog
          onClose={() => setShowSkillCatalog(false)}
          onAddSkill={addSkill}
          existingIds={skillItems}
        />
      ) : null}
    </div>
  );
}

import { useEffect, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import type { RunSettings } from "../../types/app";
import { PERMISSION_MODE_OPTIONS } from "../../constants";
import { JsonOptions } from "./JsonOptions";
import { JsonField } from "./JsonField";
import { localPluginPaths, pluginsMode, formatLocalPlugins } from "./shared";
import {
  EDITOR_OPTIONS,
  TERMINAL_OPTIONS,
  getPreferredEditor,
  setPreferredEditor,
  getPreferredTerminal,
  setPreferredTerminal,
  type PreferredEditor,
  type PreferredTerminal
} from "../../utils/toolPreferences";
import {
  addPromptTemplate,
  deletePromptTemplate,
  loadPromptTemplates,
  resetPromptTemplates,
  type PromptTemplate
} from "../../utils/promptTemplates";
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
  const [pluginEditorMode, setPluginEditorMode] = useState<"paths" | "json">(() => pluginsMode(settings.plugins));
  const [pluginPathsDraft, setPluginPathsDraft] = useState(() => (localPluginPaths(settings.plugins) ?? []).join("\n"));
  const [toolChipTarget, setToolChipTarget] = useState<"allowedTools" | "disallowedTools">("allowedTools");

  useEffect(() => {
    setPluginEditorMode(pluginsMode(settings.plugins));
    setPluginPathsDraft((localPluginPaths(settings.plugins) ?? []).join("\n"));
  }, [settings.plugins]);

  const parsedPluginPaths = localPluginPaths(settings.plugins);
  const pluginCount = parsedPluginPaths?.length ?? 0;

  const [maxTurnsDraft, setMaxTurnsDraft] = useState<string | null>(null);
  const [preferredEditor, setEditorState] = useState<PreferredEditor>(() => getPreferredEditor());
  const [preferredTerminal, setTerminalState] = useState<PreferredTerminal>(() => getPreferredTerminal());
  const [templates, setTemplates] = useState<PromptTemplate[]>(() => loadPromptTemplates());
  const [tplCmd, setTplCmd] = useState("");
  const [tplTitle, setTplTitle] = useState("");
  const [tplContent, setTplContent] = useState("");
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
                <small>{PERMISSION_MODE_OPTIONS.find(mode => mode.value === settings.permissionMode)?.description}</small>
              </label>
              <label className="settings-field">
                <span>最大轮次</span>
                <input
                  aria-label="最大轮次"
                  disabled={disabled}
                  inputMode="numeric"
                  placeholder="默认 1000"
                  value={maxTurnsDraft ?? (settings.maxTurns > 0 ? String(settings.maxTurns) : "")}
                  onChange={(e) => {
                    const text = e.target.value;
                    setMaxTurnsDraft(text);
                    if (text === "" || /^[1-9]\d*$/.test(text)) onUpdate("maxTurns", Number(text));
                  }}
                  onBlur={() => setMaxTurnsDraft(null)}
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
                  onClick={() => { setMaxTurnsDraft(null); onUpdate("maxTurns", turns); }}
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

          <section className="settings-card">
            <div className="settings-card-head">
              <div>
                <h3>外部工具</h3>
                <p>自定义会话内一键打开的编辑器与终端</p>
              </div>
            </div>

            <div className="settings-row-2col">
              <label className="settings-field">
                <span>默认外部编辑器</span>
                <select
                  aria-label="默认外部编辑器"
                  value={preferredEditor}
                  onChange={(e) => {
                    const next = e.target.value as PreferredEditor;
                    setEditorState(next);
                    setPreferredEditor(next);
                  }}
                >
                  {EDITOR_OPTIONS.map(option => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </select>
                <small>点击预览栏或底栏编辑器按钮时优先调用</small>
              </label>

              <label className="settings-field">
                <span>默认终端</span>
                <select
                  aria-label="默认终端"
                  value={preferredTerminal}
                  onChange={(e) => {
                    const next = e.target.value as PreferredTerminal;
                    setTerminalState(next);
                    setPreferredTerminal(next);
                  }}
                >
                  {TERMINAL_OPTIONS.map(option => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </select>
                <small>点击「打开终端」时进入当前项目或隔离工作区</small>
              </label>
            </div>

          </section>

          <section className="settings-card">
            <div className="settings-card-head">
              <div>
                <h3>快捷指令与提示词模板（/）</h3>
                <p>在任意会话输入框键入 <code>/</code> 快速插入常用提示词，无需重复手打</p>
              </div>
              <button
                type="button"
                className="settings-inline-link"
                onClick={() => setTemplates(resetPromptTemplates())}
              >
                恢复默认
              </button>
            </div>

            <div className="settings-template-list">
              {templates.map(item => (
                <div className="settings-template-row" key={item.id}>
                  <div className="settings-template-info">
                    <strong>/{item.command}</strong>
                    <span>{item.title}</span>
                  </div>
                  <button
                    type="button"
                    className="settings-inline-link"
                    aria-label={`删除模板 ${item.command}`}
                    onClick={() => setTemplates(current => deletePromptTemplate(current, item.id))}
                  >
                    删除
                  </button>
                </div>
              ))}
            </div>

            <div className="settings-template-add">
              <div className="settings-row-2col">
                <input
                  aria-label="模板指令名"
                  placeholder="指令名（如：refactor）"
                  value={tplCmd}
                  onChange={e => setTplCmd(e.target.value)}
                />
                <input
                  aria-label="模板标题"
                  placeholder="简短说明（如：结构重构建议）"
                  value={tplTitle}
                  onChange={e => setTplTitle(e.target.value)}
                />
              </div>
              <textarea
                aria-label="模板提示词正文"
                rows={2}
                placeholder="输入模板提示词正文…"
                value={tplContent}
                onChange={e => setTplContent(e.target.value)}
              />
              <div>
                <button
                  type="button"
                  className="settings-mini-btn"
                  disabled={!tplCmd.trim() || !tplContent.trim()}
                  onClick={() => {
                    setTemplates(current => addPromptTemplate(current, { command: tplCmd, title: tplTitle, content: tplContent }));
                    setTplCmd("");
                    setTplTitle("");
                    setTplContent("");
                  }}
                >
                  ＋ 添加快捷指令
                </button>
              </div>
            </div>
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
                <p>快速勾选免审批或禁用的内置工具，也可手动填写 MCP 工具名</p>
              </div>
              <div className="settings-segmented" role="group" aria-label="快捷工具写入目标">
                <button type="button" className={toolChipTarget === "allowedTools" ? "active" : ""} onClick={() => setToolChipTarget("allowedTools")}>
                  添加到免审批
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
                onClick={() => {
                  onUpdate("allowedTools", "Read, Glob, Grep");
                  onUpdate("disallowedTools", [...new Set([...parseCsvList(settings.disallowedTools), "Edit", "Write", "NotebookEdit", "Bash"])].join(", "));
                }}
              >
                只读预设
              </button>
            </div>

            <div className="settings-row-2col">
              <label className="settings-field">
                <span>免审批工具</span>
                <input aria-label="免审批工具" disabled={disabled} placeholder="逗号分隔" value={settings.allowedTools} onChange={(e) => onUpdate("allowedTools", e.target.value)} />
                <small>这些工具无需确认即可执行；不会限制其他工具</small>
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
              kind="object"
              onCommit={(val) => onUpdate("toolAliases", val)}
            />
            <JsonField
              label="自定义 Agents (JSON)"
              ariaLabel="Agents JSON"
              value={settings.agents}
              placeholder='{"planner":{"description":"架构规划","prompt":"先读代码再给方案"}}'
              rows={3}
              disabled={disabled}
              kind="object"
              onCommit={(val) => onUpdate("agents", val)}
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
                <p>控制 SDK 会话续接与分支恢复</p>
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
            </div>
          </section>

          <section className="settings-card">
            <div className="settings-card-head">
              <div>
                <h3>沙箱隔离</h3>
                <p>配置命令执行沙箱策略</p>
              </div>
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
              kind="object"
              onCommit={(val) => onUpdate("sandbox", val)}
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
              kind="object"
              onCommit={(val) => onUpdate("thinking", val)}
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
                <h3>调试开关</h3>
                <p>按需开启底层日志</p>
              </div>
            </div>
            <div className="settings-switch-grid">
              <label className="toggle-row">
                <input type="checkbox" aria-label="Debug 日志" checked={settings.debug} disabled={disabled} onChange={(e) => onUpdate("debug", e.target.checked)} />
                <span>
                  <strong>Debug 日志</strong>
                  <small>输出详细诊断日志</small>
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
                <span>JS 运行时</span>
                <select aria-label="JS 运行时" disabled={disabled} value={settings.executable} onChange={(e) => onUpdate("executable", e.target.value)}>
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
                <span>Beta 功能</span>
                <input aria-label="Beta 功能" disabled={disabled} placeholder="逗号分隔" value={settings.betas} onChange={(e) => onUpdate("betas", e.target.value)} />
              </label>
            </div>
          </section>
        </>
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
                            kind="array"
              onCommit={(val) => onUpdate("plugins", val)}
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
                <p>控制设置读取来源与 Plan 模式附加指令</p>
              </div>
            </div>
            <div className="settings-row-2col">
              <label className="settings-field">
                <span>设置来源</span>
                <input aria-label="设置来源" disabled={disabled} placeholder="user,project" value={settings.settingSources} onChange={(e) => onUpdate("settingSources", e.target.value)} />
              </label>
            </div>
            <label className="settings-field wide">
              <span>Plan 模式说明</span>
              <textarea aria-label="Plan 模式说明" disabled={disabled} rows={2} placeholder="仅计划模式生效" value={settings.planModeInstructions} onChange={(e) => onUpdate("planModeInstructions", e.target.value)} />
            </label>
          </section>
        </>
      )}
    </div>
  );
}

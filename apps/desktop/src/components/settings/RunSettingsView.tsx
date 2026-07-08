import { useEffect, useState } from "react";
import type { RunSettings } from "../../types/app";
import { skillsMode, localPluginPaths, pluginsMode, formatLocalPlugins } from "./shared";
import { SkillsCatalog } from "./SkillsCatalog";

/* ── Collapsible section ─────────────────────────────────── */

function Section({
  defaultOpen = true,
  title,
  children,
}: {
  defaultOpen?: boolean;
  title: string;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className={`run-section ${open ? "" : "collapsed"}`}>
      <button className="run-section-header" type="button" onClick={() => setOpen((v) => !v)}>
        <span className="run-section-chevron">{open ? "▾" : "▸"}</span>
        <strong>{title}</strong>
      </button>
      {open && <div className="run-section-body">{children}</div>}
    </div>
  );
}

/* ── Component ───────────────────────────────────────────── */

export function RunSettingsView({
  disabled,
  settings,
  onUpdate,
}: {
  disabled: boolean;
  settings: RunSettings;
  onUpdate: (key: keyof RunSettings, value: string | boolean) => void;
}) {
  // Skills editor state
  const [skillEditorMode, setSkillEditorMode] = useState<"all" | "list" | "off">(() => skillsMode(settings.skills));
  // Plugin editor state
  const [pluginEditorMode, setPluginEditorMode] = useState<"paths" | "json">(() => pluginsMode(settings.plugins));
  const [pluginPathsDraft, setPluginPathsDraft] = useState(() => (localPluginPaths(settings.plugins) ?? []).join("\n"));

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

  return (
    <div className="settings-stack run-settings-stack">
      {/* ═══════ 常用设置（默认展开）══════ */}
      <Section title="基础运行">
        <label className="settings-field wide">
          <span>工作目录</span>
          <input aria-label="工作目录" disabled={disabled} value={settings.cwd} onChange={(e) => onUpdate("cwd", e.target.value)} />
        </label>
        <div className="settings-row-2col">
          <label className="settings-field">
            <span>权限模式</span>
            <select
              aria-label="权限模式"
              disabled={disabled}
              value={settings.permissionMode}
              onChange={(e) => onUpdate("permissionMode", e.target.value)}
            >
              <option value="default">默认审批</option>
              <option value="acceptEdits">自动接受编辑</option>
              <option value="bypassPermissions">跳过权限</option>
              <option value="plan">计划模式</option>
              <option value="dontAsk">不询问</option>
              <option value="auto">自动</option>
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
              onChange={(e) => onUpdate("maxTurns" as keyof RunSettings, e.target.value)}
            />
          </label>
        </div>
        <label className="settings-field wide">
          <span>附加系统提示</span>
          <textarea
            aria-label="附加系统提示"
            disabled={disabled}
            rows={3}
            placeholder="可选，追加到系统提示末尾"
            value={settings.systemPrompt}
            onChange={(e) => onUpdate("systemPrompt", e.target.value)}
          />
        </label>
      </Section>

      {/* ═══════ 工具控制（常用）══════ */}
      <Section title="工具与权限">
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

        {/* Toggle switches — compact inline grid */}
        <div className="toggle-grid">
          <label className="toggle-row-sm">
            <input type="checkbox" checked={settings.continueSession} disabled={disabled} onChange={(e) => onUpdate("continueSession", e.target.checked)} />
            <span>继续最近会话</span>
          </label>
          <label className="toggle-row-sm">
            <input type="checkbox" checked={settings.persistSession} disabled={disabled} onChange={(e) => onUpdate("persistSession", e.target.checked)} />
            <span>持久化会话</span>
          </label>
          <label className="toggle-row-sm">
            <input type="checkbox" checked={settings.enableFileCheckpointing} disabled={disabled} onChange={(e) => onUpdate("enableFileCheckpointing", e.target.checked)} />
            <span>文件 Checkpoint</span>
          </label>
          <label className="toggle-row-sm">
            <input type="checkbox" checked={settings.forwardSubagentText} disabled={disabled} onChange={(e) => onUpdate("forwardSubagentText", e.target.checked)} />
            <span>转发子 Agent 文本</span>
          </label>
        </div>
      </Section>

      {/* ═══════ Skills & Plugins（常用）══════ */}
      <Section title="Skills 与插件">
        {/* Skills helper card */}
        <div className="helper-card">
          <div className="helper-card-header">
            <strong>Skills 能力</strong>
            <div className="helper-card-actions">
              <button type="button" disabled={disabled} className="helper-catalog-btn" onClick={() => setShowSkillCatalog(true)}>浏览目录</button>
              <div className="helper-mode-toggle" role="group" aria-label="Skills 模式">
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
            <span className="profile-badge">{skillEditorMode === "all" ? "全部技能" : skillEditorMode === "off" ? "未启用" : `${skillItems.length} 个`}</span>
          </div>
          {skillEditorMode === "list" ? (
            <textarea className="helper-textarea" disabled={disabled} placeholder={"每行一个 skill id\nopenai-docs\nbrowser:control"} rows={3}
              value={settings.skills} onChange={(e) => onUpdate("skills", e.target.value)} />
          ) : (
            <div className="helper-card-note">{skillEditorMode === "all" ? "运行时将使用全部已安装 skills。" : "当前不会显式传入 skills 配置。"}</div>
          )}
        </div>

        {/* Plugins helper card */}
        <div className="helper-card">
          <div className="helper-card-header">
            <strong>Plugins 插件</strong>
            <div className="helper-mode-toggle" role="group" aria-label="Plugins 模式">
              <button className={pluginEditorMode === "paths" ? "active" : ""} type="button"
                onClick={() => { setPluginEditorMode("paths"); setPluginPathsDraft((localPluginPaths(settings.plugins) ?? []).join("\n")); }}>本地路径</button>
              <button className={pluginEditorMode === "json" ? "active" : ""} type="button" onClick={() => setPluginEditorMode("json")}>Raw JSON</button>
            </div>
          </div>
          <div className="helper-card-meta">
            <span className="profile-badge">{pluginCount} 个插件</span>
            {parsedPluginPaths === undefined && <span className="profile-badge warning">非纯本地格式</span>}
          </div>
          {pluginEditorMode === "paths" ? (
            <textarea className="helper-textarea" disabled={disabled} placeholder={"/path/to/plugin-a\n/path/to/plugin-b"} rows={3}
              value={pluginPathsDraft} onChange={(e) => { setPluginPathsDraft(e.target.value); onUpdate("plugins", formatLocalPlugins(e.target.value)); }} />
          ) : (
            <textarea className="code-textarea helper-textarea" disabled={disabled} rows={3}
              value={settings.plugins} onChange={(e) => onUpdate("plugins", e.target.value)} />
          )}
        </div>
      </Section>

      {/* ═══════ 推理与预算（中等频率）══════ */}
      <Section title="推理与预算" defaultOpen={false}>
        <p className="settings-hint">留空表示不限制。</p>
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
        <label className="settings-field wide">
          <span>Thinking 配置 (JSON)</span>
          <textarea className="code-textarea" disabled={disabled} rows={2} placeholder='{"type":"enabled","budgetTokens":10000}'
            value={settings.thinking} onChange={(e) => onUpdate("thinking", e.target.value)} />
        </label>
      </Section>

      {/* ═══════ 会话恢复（中等频率）══════ */}
      <Section title="会话恢复" defaultOpen={false}>
        <div className="settings-row-2col">
          <label className="settings-field">
            <span>Fork 恢复</span>
            <select aria-label="Fork 恢复" disabled={disabled} value={settings.forkSession ? "true" : "false"}
              onChange={(e) => onUpdate("forkSession", e.target.value === "true")}>
              <option value="true">启用</option>
              <option value="false">关闭</option>
            </select>
          </label>
          <label className="settings-field">
            <span>恢复到消息 ID</span>
            <input aria-label="恢复到消息 ID" disabled={disabled} placeholder="msg_..." value={settings.resumeSessionAt} onChange={(e) => onUpdate("resumeSessionAt", e.target.value)} />
          </label>
        </div>
        <label className="settings-field wide">
          <span>Sandbox 配置 (JSON)</span>
          <textarea className="code-textarea" disabled={disabled} rows={2} placeholder='{"type":"command"}'
            value={settings.sandbox} onChange={(e) => onUpdate("sandbox", e.target.value)} />
        </label>
      </Section>

      {/* ═══════ 高级 / 开发者（默认折叠）══════ */}
      <Section title="高级 · 开发者" defaultOpen={false}>
        <p className="settings-hint">以下为原始 SDK 参数，一般无需修改。</p>

        <h4 className="run-subheader">Agent &amp; 工具</h4>
        <div className="settings-row-2col">
          <label className="settings-field"><span>主 Agent</span><input aria-label="主Agent" disabled={disabled} value={settings.agent} onChange={(e) => onUpdate("agent", e.target.value)} /></label>
          <label className="settings-field"><span>内置工具集</span><input aria-label="内置工具集" disabled={disabled} value={settings.tools} onChange={(e) => onUpdate("tools", e.target.value)} /></label>
        </div>
        <label className="settings-field wide"><span>附加目录</span><textarea disabled={disabled} rows={2} value={settings.additionalDirectories} onChange={(e) => onUpdate("additionalDirectories", e.target.value)} /></label>
        <label className="settings-field wide"><span>工具别名 (JSON)</span><textarea className="code-textarea" disabled={disabled} rows={2} value={settings.toolAliases} onChange={(e) => onUpdate("toolAliases", e.target.value)} /></label>
        <label className="settings-field wide"><span>自定义 Agents (JSON)</span><textarea className="code-textarea" disabled={disabled} rows={3} value={settings.agents} onChange={(e) => onUpdate("agents", e.target.value)} /></label>

        <h4 className="run-subheader">调试 &amp; 扩展</h4>
        <div className="toggle-grid">
          <label className="toggle-row-sm"><input type="checkbox" checked={settings.debug} disabled={disabled} onChange={(e) => onUpdate("debug", e.target.checked)} /><span>Debug 日志</span></label>
          <label className="toggle-row-sm"><input type="checkbox" checked={settings.promptSuggestions} disabled={disabled} onChange={(e) => onUpdate("promptSuggestions", e.target.checked)} /><span>提示建议</span></label>
          <label className="toggle-row-sm"><input type="checkbox" checked={settings.includeHookEvents} disabled={disabled} onChange={(e) => onUpdate("includeHookEvents", e.target.checked)} /><span>Hook 事件</span></label>
          <label className="toggle-row-sm"><input type="checkbox" checked={settings.agentProgressSummaries} disabled={disabled} onChange={(e) => onUpdate("agentProgressSummaries", e.target.checked)} /><span>子 Agent 进度摘要</span></label>
        </div>
        <div className="settings-row-2col">
          <label className="settings-field"><span>Debug 文件路径</span><input aria-label="Debug 文件" disabled={disabled} value={settings.debugFile} onChange={(e) => onUpdate("debugFile", e.target.value)} /></label>
          <label className="settings-field"><span>Betas</span><input aria-label="Betas" disabled={disabled} value={settings.betas} onChange={(e) => onUpdate("betas", e.target.value)} /></label>
        </div>

        <h4 className="run-subheader">Runtime</h4>
        <div className="settings-row-2col">
          <label className="settings-field">
            <span>JS Runtime</span>
            <select disabled={disabled} value={settings.executable} onChange={(e) => onUpdate("executable", e.target.value)}>
              <option value="">自动</option><option value="node">Node</option><option value="bun">Bun</option><option value="deno">Deno</option>
            </select>
          </label>
          <label className="settings-field"><span>Runtime 参数</span><input disabled={disabled} value={settings.executableArgs} onChange={(e) => onUpdate("executableArgs", e.target.value)} /></label>
        </div>
        <label className="settings-field"><span>Claude Code 可执行文件</span><input disabled={disabled} value={settings.pathToClaudeCodeExecutable} onChange={(e) => onUpdate("pathToClaudeCodeExecutable", e.target.value)} /></label>

        <h4 className="run-subheader">原始 JSON（透传 SDK）</h4>
        <label className="settings-field wide"><span>Plugins JSON</span><textarea className="code-textarea" disabled={disabled} rows={2} value={settings.plugins} onChange={(e) => onUpdate("plugins", e.target.value)} /></label>
        <label className="settings-field wide"><span>Skills (raw)</span><input disabled={disabled} value={settings.skills} onChange={(e) => onUpdate("skills", e.target.value)} /></label>
        <label className="settings-field wide"><span>Settings JSON</span><textarea className="code-textarea" disabled={disabled} rows={2} value={settings.settingsJson} onChange={(e) => onUpdate("settingsJson", e.target.value)} /></label>
        <label className="settings-field wide"><span>Managed Settings JSON</span><textarea className="code-textarea" disabled={disabled} rows={2} value={settings.managedSettingsJson} onChange={(e) => onUpdate("managedSettingsJson", e.target.value)} /></label>
        <label className="settings-field wide"><span>Output Format JSON</span><textarea className="code-textarea" disabled={disabled} rows={2} value={settings.outputFormat} onChange={(e) => onUpdate("outputFormat", e.target.value)} /></label>
        <label className="settings-field wide"><span>Tool Config JSON</span><textarea className="code-textarea" disabled={disabled} rows={2} value={settings.toolConfig} onChange={(e) => onUpdate("toolConfig", e.target.value)} /></label>
        <label className="settings-field wide"><span>Plan Mode 说明</span><textarea disabled={disabled} rows={2} value={settings.planModeInstructions} onChange={(e) => onUpdate("planModeInstructions", e.target.value)} /></label>
        <label className="settings-field wide"><span>Extra Args JSON</span><textarea className="code-textarea" disabled={disabled} rows={2} value={settings.extraArgs} onChange={(e) => onUpdate("extraArgs", e.target.value)} /></label>
        <label className="settings-field wide"><span>权限提示 MCP 工具名</span><input disabled={disabled} value={settings.permissionPromptToolName} onChange={(e) => onUpdate("permissionPromptToolName", e.target.value)} /></label>
        <label className="settings-field wide"><span>设置来源</span><input disabled={disabled} value={settings.settingSources} onChange={(e) => onUpdate("settingSources", e.target.value)} /></label>
        <label className="settings-field wide"><span>Raw SDK Options JSON</span><textarea className="code-textarea" disabled={disabled} rows={3} value={settings.sdkOptionsJson} onChange={(e) => onUpdate("sdkOptionsJson", e.target.value)} /></label>
      </Section>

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

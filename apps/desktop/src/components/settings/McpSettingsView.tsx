import { useEffect, useRef, useState } from "react";
import type { McpServerConfig } from "../../types/app";
import type { McpDraft, McpEditorState } from "./shared";
import { parseMcpCommandLine, parseMcpEnv, formatMcpCommand, invalidEnvLines, redactedEnvKeys } from "../../utils/mcp";
import { probeMcpServer, type McpProbeResult } from "../../utils/mcpProbe";
import { McpCatalog } from "./McpCatalog";
import { type McpTemplate } from "../../data/mcpCatalog";

export function McpSettingsView({
  disabled,
  draft,
  editor,
  servers,
  onCancelEdit,
  onDelete,
  onDraftChange,
  onEdit,
  onNew,
  onSave,
  onToggle,
  onUseTemplate
}: {
  disabled: boolean;
  draft: McpDraft;
  editor: McpEditorState;
  servers: McpServerConfig[];
  onCancelEdit: () => void;
  onDelete: (serverId: string) => void;
  onDraftChange: (key: keyof McpDraft, value: string) => void;
  onEdit: (server: McpServerConfig) => void;
  onNew: () => void;
  onSave: () => void;
  onToggle: (serverId: string) => void;
  onUseTemplate: (template: McpTemplate) => void;
}) {
  const [showCatalog, setShowCatalog] = useState(false);
  const [probeState, setProbeState] = useState<Record<string, McpProbeResult & { testing?: boolean }>>({});
  const nameInput = useRef<HTMLInputElement>(null);
  const [focusRequest, setFocusRequest] = useState(0);
  useEffect(() => {
    if (!focusRequest) return;
    nameInput.current?.scrollIntoView?.({ block: "center" });
    nameInput.current?.focus();
  }, [focusRequest]);
  const focusName = () => setFocusRequest((count) => count + 1);
  const invalidLines = invalidEnvLines(draft.env);
  const enabledCount = servers.filter((server) => server.enabled).length;
  const trimmedArgs = draft.args
    .split(/\r?\n/)
    .map((value) => value.trim())
    .filter(Boolean);
  const commandPreview = draft.command.trim() ? formatMcpCommand(draft.command, draft.args) : "先填写可执行命令";

  const handleTest = async (server: McpServerConfig) => {
    const parsed = parseMcpCommandLine(server.command);
    if (!parsed) return;
    setProbeState((current) => ({ ...current, [server.id]: { ok: false, toolCount: 0, testing: true } }));
    const result = await probeMcpServer({
      command: parsed.command,
      args: parsed.args,
      env: parseMcpEnv(server.env)
    });
    setProbeState((current) => ({ ...current, [server.id]: { ...result } }));
  };

  return (
    <>
      <div className="settings-stack">
      <section className="settings-card">
        <div className="settings-group-heading">
          <h3>{editor.mode === "edit" ? "编辑 MCP Server" : "新增 MCP Server"}</h3>
          <div className="mcp-inline-actions">
            {editor.mode === "edit" ? (
              <button type="button" disabled={disabled} onClick={onCancelEdit}>取消编辑</button>
            ) : (
              <button type="button" disabled={disabled} onClick={onNew}>清空表单</button>
            )}
          </div>
        </div>
        <div className="mcp-overview">
          <span className="profile-badge">{servers.length} 个配置</span>
          <span className="profile-badge muted">{enabledCount} 个启用中</span>
          <span className={`profile-badge ${invalidLines.length > 0 ? "warning" : "muted"}`}>{invalidLines.length > 0 ? `${invalidLines.length} 行环境变量格式有误` : "环境变量格式正常"}</span>
        </div>
        <div className="settings-form-grid mcp-form-grid">
          <label className="settings-field">
            <span>名称</span>
            <input ref={nameInput} aria-label="MCP 名称" disabled={disabled} placeholder="例如 filesystem" value={draft.name} onChange={(event) => onDraftChange("name", event.target.value)} />
          </label>
          <label className="settings-field">
            <span>可执行命令</span>
            <input
              aria-label="MCP 可执行命令"
              disabled={disabled}
              placeholder="npx"
              value={draft.command}
              onChange={(event) => onDraftChange("command", event.target.value)}
            />
          </label>
        </div>
        <div className="mcp-dual-textarea-grid">
          <label className="settings-field">
            <span>启动参数（每行一个）</span>
            <textarea
              aria-label="MCP 启动参数"
              className="mcp-args-textarea"
              disabled={disabled}
              placeholder={"-y\n@modelcontextprotocol/server-filesystem\n/tmp/project"}
              rows={4}
              value={draft.args}
              onChange={(event) => onDraftChange("args", event.target.value)}
            />
          </label>
          <label className="settings-field">
            <span>环境变量（KEY=VALUE）</span>
            <textarea
              aria-label="MCP 环境变量"
              disabled={disabled}
              placeholder={"ROOT=/Users/dev/project\nAPI_TOKEN=..."}
              rows={4}
              value={draft.env}
              onChange={(event) => onDraftChange("env", event.target.value)}
            />
          </label>
        </div>
        <div className="mcp-command-preview" aria-label="MCP 命令预览">
          <strong>启动预览</strong>
          <code>{commandPreview}</code>
          <small>{trimmedArgs.length > 0 ? `${trimmedArgs.length} 个参数` : "未填写参数"}</small>
        </div>
        <div className="mcp-editor-actions">
          <button className="save-profile mcp-save" disabled={disabled || !draft.name.trim() || !draft.command.trim()} type="button" onClick={onSave}>
            {editor.mode === "edit" ? "保存修改" : "保存 MCP"}
          </button>
        </div>
      </section>

      <section className="settings-card">
        <div className="settings-group-heading">
          <h3>MCP Servers</h3>
          <div className="mcp-inline-actions">
            <button type="button" disabled={disabled} onClick={() => setShowCatalog(true)}>浏览目录</button>
            <button type="button" disabled={disabled} onClick={() => { onNew(); focusName(); }}>新增 MCP Server</button>
          </div>
        </div>
        {servers.length === 0 ? (
          <p className="empty-state">还没有配置 MCP Server。先填可执行命令，再补参数和环境变量。</p>
        ) : (
          <div className="mcp-server-list">
            {servers.map((server) => {
              const parsed = parseMcpCommandLine(server.command);
              const envCount = server.env
                .split(/\r?\n/)
                .map((line) => line.trim())
                .filter(Boolean)
                .length;

              return (
                <article className="mcp-server-card" key={server.id}>
                  <div className="mcp-server-card-main">
                    <div className="mcp-server-card-heading">
                      <strong>{server.name}</strong>
                      <div className="mcp-server-card-badges">
                        <span className={`profile-badge ${server.enabled ? "" : "muted"}`}>{server.enabled ? "已启用" : "已停用"}</span>
                        <span className="profile-badge muted">{parsed?.args.length ?? 0} 个参数</span>
                        <span className="profile-badge muted">{envCount} 个环境变量</span>
                      </div>
                    </div>
                    <small>{parsed?.command ?? server.command}</small>
                    {parsed?.args.length ? (
                      <div className="mcp-command-chips" aria-label={`${server.name} 参数`}>
                        {parsed.args.map((arg) => <span key={`${server.id}-${arg}`}>{arg}</span>)}
                      </div>
                    ) : null}
                  </div>
                  {redactedEnvKeys(server.env).length > 0 && (
                    <div className="mcp-probe-result err">密钥需要重新填写：{redactedEnvKeys(server.env).join("、")}</div>
                  )}
                  <div className="mcp-server-card-actions">
                    <button type="button" disabled={disabled || probeState[server.id]?.testing} onClick={() => handleTest(server)}>
                      {probeState[server.id]?.testing ? "测试中…" : "测试连接"}
                    </button>
                    <button type="button" disabled={disabled} onClick={() => { onEdit(server); focusName(); }}>编辑</button>
                    <button type="button" disabled={disabled} onClick={() => onToggle(server.id)}>{server.enabled ? "停用" : "启用"}</button>
                    <button type="button" disabled={disabled} onClick={() => onDelete(server.id)}>删除</button>
                  </div>
                  {probeState[server.id] ? (
                    <div className={`mcp-probe-result ${probeState[server.id].ok ? "ok" : "err"}`}>
                      {probeState[server.id].testing ? (
                        <span>正在拉起进程并握手…</span>
                      ) : probeState[server.id].ok ? (
                        <span>✓ 连接成功 · {probeState[server.id].toolCount} 个工具可用</span>
                      ) : (
                        <span>✗ 连接失败：{probeState[server.id].error ?? probeState[server.id].stderr ?? "未知错误"}</span>
                      )}
                    </div>
                  ) : null}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>

    {showCatalog ? (
      <McpCatalog onClose={() => setShowCatalog(false)} onUseTemplate={(template) => { onUseTemplate(template); focusName(); }} />
    ) : null}
    </>
  );
}

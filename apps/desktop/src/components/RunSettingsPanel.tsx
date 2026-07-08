import { useState } from "react";
import type { ModelProfile, RunSettings, RunSettingsUpdater } from "../types/app";
import type { DialogState, McpDraft, McpEditorState, ProfileDraft } from "./settings/shared";
import { emptyDraft, emptyMcpDraft, draftFromProfile, profileFromDraft, pages } from "./settings/shared";
import { ModelsSettings } from "./settings/ModelsSettings";
import { AppearanceSettings } from "./settings/AppearanceSettings";
import { RunSettingsView } from "./settings/RunSettingsView";
import { McpSettingsView } from "./settings/McpSettingsView";
import { formatMcpCommand, parseMcpCommandLine } from "../utils/mcp";

type RunSettingsPanelProps = {
  settings: RunSettings;
  disabled?: boolean;
  onClose?: () => void;
  onChange: (updater: RunSettingsUpdater) => void;
};

function profileLabel(profile: ModelProfile): string {
  return profile.name.trim() || profile.model.trim() || "未命名模型";
}

export function RunSettingsPanel({ settings, disabled = false, onClose, onChange }: RunSettingsPanelProps) {
  const [activePage, setActivePage] = useState<"models" | "appearance" | "run" | "mcp">("models");
  const [dialog, setDialog] = useState<DialogState>(null);
  const [mcpDraft, setMcpDraft] = useState<McpDraft>(emptyMcpDraft);
  const [mcpEditor, setMcpEditor] = useState<McpEditorState>({ mode: "create" });

  function openAddDialog() {
    setDialog({ mode: "add", draft: emptyDraft });
  }

  function openEditDialog(profile: ModelProfile) {
    setDialog({ mode: "edit", profileId: profile.id, draft: draftFromProfile(profile) });
  }

  function closeDialog() {
    setDialog(null);
  }

  function updateDraft(key: keyof ProfileDraft, value: string) {
    setDialog((current) => current ? { ...current, draft: { ...current.draft, [key]: value } } : current);
  }

  function saveDialog() {
    if (!dialog) return;

    if (dialog.mode === "add") {
      const profile = profileFromDraft(dialog.draft, `profile-${Date.now()}-${Math.random().toString(16).slice(2)}`);

      onChange((current) => ({
        ...current,
        activeModelProfileId: profile.id,
        modelProfiles: [...current.modelProfiles, profile]
      }));
      closeDialog();
      return;
    }

    onChange((current) => ({
      ...current,
      modelProfiles: current.modelProfiles.map((profile) =>
        profile.id === dialog.profileId ? profileFromDraft(dialog.draft, profile.id) : profile
      )
    }));
    closeDialog();
  }

  function selectModelProfile(profileId: string) {
    onChange((current) => ({ ...current, activeModelProfileId: profileId }));
  }

  function duplicateProfile(profileId: string) {
    onChange((current) => {
      const sourceProfile = current.modelProfiles.find((profile) => profile.id === profileId);
      if (!sourceProfile) return current;
      const profile: ModelProfile = {
        ...sourceProfile,
        id: `profile-${Date.now()}-${Math.random().toString(16).slice(2)}`,
        name: `${profileLabel(sourceProfile)} Copy`,
        apiKey: ""
      };

      return {
        ...current,
        activeModelProfileId: profile.id,
        modelProfiles: [...current.modelProfiles, profile]
      };
    });
  }

  function deleteProfile(profileId: string) {
    onChange((current) => {
      if (current.modelProfiles.length <= 1) return current;
      const remainingProfiles = current.modelProfiles.filter((profile) => profile.id !== profileId);

      return {
        ...current,
        activeModelProfileId: current.activeModelProfileId === profileId ? remainingProfiles[0].id : current.activeModelProfileId,
        modelProfiles: remainingProfiles
      };
    });
  }

  function updateAppearance(updater: RunSettingsUpdater) {
    onChange(updater);
  }

  function updateRunField(key: keyof RunSettings, value: string | boolean) {
    onChange((current) => ({ ...current, [key]: value }));
  }

  function saveMcpServer() {
    const name = mcpDraft.name.trim();
    const command = mcpDraft.command.trim();
    if (!name || !command) return;

    const serverCommand = formatMcpCommand(command, mcpDraft.args);

    if (mcpEditor.mode === "edit") {
      onChange((current) => ({
        ...current,
        mcpServers: current.mcpServers.map((server) => server.id === mcpEditor.serverId ? {
          ...server,
          name,
          command: serverCommand,
          env: mcpDraft.env.trim()
        } : server)
      }));
    } else {
      const server = {
        id: `mcp-${Date.now()}-${Math.random().toString(16).slice(2)}`,
        name,
        command: serverCommand,
        env: mcpDraft.env.trim(),
        enabled: true
      };

      onChange((current) => ({ ...current, mcpServers: [...current.mcpServers, server] }));
    }

    setMcpEditor({ mode: "create" });
    setMcpDraft(emptyMcpDraft);
  }

  function startCreateMcpServer() {
    setMcpEditor({ mode: "create" });
    setMcpDraft(emptyMcpDraft);
  }

  function useMcpTemplate(template: { name: string; command: string; args: string; env: string }) {
    setMcpEditor({ mode: "create" });
    setMcpDraft({
      name: template.name,
      command: template.command,
      args: template.args,
      env: template.env
    });
  }

  function startEditMcpServer(server: { id: string; name: string; command: string; env: string }) {
    const parsed = parseMcpCommandLine(server.command);
    setMcpEditor({ mode: "edit", serverId: server.id });
    setMcpDraft({
      name: server.name,
      command: parsed?.command ?? server.command,
      args: parsed?.args.join("\n") ?? "",
      env: server.env
    });
  }

  function toggleMcpServer(serverId: string) {
    onChange((current) => ({
      ...current,
      mcpServers: current.mcpServers.map((server) => server.id === serverId ? { ...server, enabled: !server.enabled } : server)
    }));
  }

  function deleteMcpServer(serverId: string) {
    onChange((current) => ({ ...current, mcpServers: current.mcpServers.filter((server) => server.id !== serverId) }));
  }

  return (
    <div className="settings-center-backdrop" role="presentation" onMouseDown={onClose}>
      <section
        aria-label="设置中心"
        className="settings-center"
        role="dialog"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <aside className="settings-center-nav">
          <header>
            <span>Settings</span>
            <strong>设置中心</strong>
          </header>
          <nav aria-label="设置分类" role="tablist">
            {pages.map((page) => (
              <button
                aria-label={page.label}
                aria-selected={activePage === page.id}
                className={activePage === page.id ? "active" : ""}
                key={page.id}
                role="tab"
                type="button"
                onClick={() => setActivePage(page.id)}
              >
                <strong>{page.label}</strong>
                <small>{page.description}</small>
              </button>
            ))}
          </nav>
        </aside>

        <main className="settings-center-content">
          <header className="settings-header">
            <div>
              <span>{pages.find((page) => page.id === activePage)?.description}</span>
              <h2>{pages.find((page) => page.id === activePage)?.label}</h2>
            </div>
            {onClose ? (
              <button type="button" aria-label="关闭运行设置" onClick={onClose}>×</button>
            ) : null}
          </header>

          {activePage === "models" ? (
            <ModelsSettings
              disabled={disabled}
              settings={settings}
              onAdd={openAddDialog}
              onDelete={deleteProfile}
              onDuplicate={duplicateProfile}
              onEdit={openEditDialog}
              onSelect={selectModelProfile}
            />
          ) : null}

          {activePage === "appearance" ? (
            <AppearanceSettings settings={settings} onChange={updateAppearance} />
          ) : null}

          {activePage === "run" ? (
            <RunSettingsView disabled={disabled} settings={settings} onUpdate={updateRunField} />
          ) : null}

          {activePage === "mcp" ? (
            <McpSettingsView
              disabled={disabled}
              draft={mcpDraft}
              editor={mcpEditor}
              servers={settings.mcpServers}
              onCancelEdit={startCreateMcpServer}
              onDelete={deleteMcpServer}
              onDraftChange={(key, value) => setMcpDraft((current) => ({ ...current, [key]: value }))}
              onEdit={startEditMcpServer}
              onNew={startCreateMcpServer}
              onSave={saveMcpServer}
              onToggle={toggleMcpServer}
              onUseTemplate={useMcpTemplate}
            />
          ) : null}
        </main>

        {dialog ? (
          <div className="nested-dialog-backdrop settings-dialog-backdrop" role="presentation" onMouseDown={closeDialog}>
            <form
              aria-label={dialog.mode === "add" ? "新增模型配置" : "编辑模型配置"}
              className="add-profile-dialog"
              role="dialog"
              onMouseDown={(event) => event.stopPropagation()}
              onSubmit={(event) => {
                event.preventDefault();
                saveDialog();
              }}
            >
              <header className="add-profile-header">
                <div>
                  <strong>{dialog.mode === "add" ? "新增模型配置" : "编辑模型配置"}</strong>
                  <small>{dialog.mode === "add" ? "创建一个可快速切换的模型端点" : "修改当前模型端点信息"}</small>
                </div>
                <button type="button" aria-label="关闭模型配置弹框" onClick={closeDialog}>×</button>
              </header>

              <div className="add-profile-body">
                <label className="add-profile-field">
                  <span>配置名称</span>
                  <input
                    aria-label={dialog.mode === "add" ? "新配置名称" : "编辑配置名称"}
                    autoFocus
                    placeholder="SSSAiCode"
                    value={dialog.draft.name}
                    onChange={(event) => updateDraft("name", event.target.value)}
                  />
                </label>
                <label className="add-profile-field">
                  <span>模型 ID</span>
                  <input
                    aria-label={dialog.mode === "add" ? "新模型 ID" : "编辑模型 ID"}
                    placeholder="claude-* 或自定义模型名"
                    value={dialog.draft.model}
                    onChange={(event) => updateDraft("model", event.target.value)}
                  />
                </label>
                <label className="add-profile-field">
                  <span>备用模型</span>
                  <input
                    aria-label={dialog.mode === "add" ? "新备用模型" : "编辑备用模型"}
                    placeholder="可选"
                    value={dialog.draft.fallbackModel}
                    onChange={(event) => updateDraft("fallbackModel", event.target.value)}
                  />
                </label>
                <label className="add-profile-field">
                  <span>API 地址</span>
                  <input
                    aria-label={dialog.mode === "add" ? "新 API 地址" : "编辑 API 地址"}
                    placeholder="https://api.anthropic.com"
                    value={dialog.draft.baseUrl}
                    onChange={(event) => updateDraft("baseUrl", event.target.value)}
                  />
                </label>
                <label className="add-profile-field">
                  <span>API Key</span>
                  <input
                    aria-label={dialog.mode === "add" ? "新 API Key" : "编辑 API Key"}
                    type="password"
                    value={dialog.draft.apiKey}
                    onChange={(event) => updateDraft("apiKey", event.target.value)}
                  />
                </label>
              </div>

              <footer className="add-profile-actions">
                <button type="button" onClick={closeDialog}>取消</button>
                <button type="submit" className="save-profile" disabled={disabled}>
                  {dialog.mode === "add" ? "保存并启用" : "保存修改"}
                </button>
              </footer>
            </form>
          </div>
        ) : null}
      </section>
    </div>
  );
}

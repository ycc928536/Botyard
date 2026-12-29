import { ModelReliability } from "./ModelReliability";
import { AgentsSettings } from "./settings/AgentsSettings";
import type { AgentClient } from "../services/agentClient";
import { SkillsSettings } from "./settings/SkillsSettings";
import { TeamSettings } from "./settings/TeamSettings";
import { ShortcutSettings } from "./settings/ShortcutSettings";
import type { Bot } from "../utils/bots";
import type { SettingsPage } from "./settings/shared";
import { FileIcon, FolderIcon, SearchIcon, PaletteIcon, PlugIcon, BotIcon, UsersIcon, KeyboardIcon, WrenchIcon, ClockIcon, WalletIcon, BugIcon } from "./Icons";
import { Fragment, useEffect, useRef, useState } from "react";
import { confirmAction } from "../utils/confirm";
import type { ModelProfile, RunSettings, RunSettingsUpdater } from "../types/app";
import type { DialogState, McpDraft, McpEditorState, ProfileDraft } from "./settings/shared";
import {
  emptyDraft,
  emptyMcpDraft,
  draftFromProfile,
  editProfile,
  profileLabel,
  selectProfile,
  duplicateProfile,
  deleteProfile,
  addProfile,
  selectModel,
  removeModel,
  pages, settingsFields
} from "./settings/shared";
import { ModelsSettings } from "./settings/ModelsSettings";
import { AppearanceSettings } from "./settings/AppearanceSettings";
import { GeneralSettings } from "./settings/GeneralSettings";
import { RunSettingsView } from "./settings/RunSettingsView";
import { McpSettingsView } from "./settings/McpSettingsView";
import { ModelCombobox } from "./ModelCombobox";
import { ProfileModelsField } from "./ProfileModels";
import { fetchModelList } from "../services/modelList";
import { formatMcpCommand, parseMcpCommandLine } from "../utils/mcp";

import { SlidersIcon, ActivityIcon, GearIcon, SparkleIcon, XIcon } from "./Icons";
import "./settings/settingsLayout.css";

export const pageIcons = { general: SlidersIcon, models: SparkleIcon, appearance: PaletteIcon, run: ActivityIcon, mcp: PlugIcon,
  agents: BotIcon, team: UsersIcon, shortcuts: KeyboardIcon, tools: WrenchIcon,
  session: ClockIcon, budget: WalletIcon, skills: FileIcon, plugins: FolderIcon,
  debug: BugIcon, advanced: GearIcon };

type RunSettingsPanelProps = {
  bots: Bot[];
  client: AgentClient;
  /** Project directory of the current conversation. */
  cwd?: string;
  settings: RunSettings;
  disabled?: boolean;
  onClose?: () => void;
  onChange: (updater: RunSettingsUpdater) => void;
};

export function RunSettingsPanel({ bots, client, cwd, settings, disabled = false, onClose, onChange }: RunSettingsPanelProps) {
  const [activePage, setActivePage] = useState<SettingsPage>("models");
  const [query, setQuery] = useState("");
  const content = useRef<HTMLElement>(null);
  const [target, setTarget] = useState<{ field: string }>();
  const terms = query.trim().toLowerCase().split(/\s+/);
  const matches = pages.flatMap(page => {
    const metadata = [page.label, page.keywords, page.description, page.group, page.id].join(" ").toLowerCase();
    const missing = terms.filter(term => !metadata.includes(term));
    const field = missing.length ? settingsFields[page.id]?.find(name =>
      missing.every(term => name.toLowerCase().includes(term))) : undefined;
    return !missing.length || field ? [{ ...page, field }] : [];
  });
  useEffect(() => {
    if (!target) return;
    const field = content.current?.querySelector<HTMLElement>(`[aria-label="${target.field}"]`);
    if (field) {
      field.closest("details")?.setAttribute("open", "");
      field.focus({ preventScroll: true });
      field.scrollIntoView?.({ block: "center" });
    }
    setTarget(undefined);
  }, [target]);
  const [dialog, setDialog] = useState<DialogState>(null);
  const [showKey, setShowKey] = useState(false);
  const [mcpDraft, setMcpDraft] = useState<McpDraft>(emptyMcpDraft);
  const [mcpEditor, setMcpEditor] = useState<McpEditorState>({ mode: "create" });

  const [teamDirty, setTeamDirty] = useState(false);

  /** Runs `then` right away, or after the user agrees to drop unsaved team defaults. */
  function leaveTeam(then: () => void) {
    if (!teamDirty) return then();
    void confirmAction("群聊默认设置尚未保存，放弃修改吗？").then((ok) => {
      if (!ok) return;
      setTeamDirty(false);
      then();
    });
  }

  const openPage = (page: SettingsPage) => {
    const field = matches.find(item => item.id === page)?.field;
    const open = () => {
      setActivePage(page);
      if (field) setTarget({ field });
    };
    if (page === activePage) open();
    else leaveTeam(open);
  };
  const close = () => leaveTeam(() => onClose?.());

  const onEscapeKey = useRef<() => void>(() => {});
  onEscapeKey.current = () => (dialog ? closeDialog() : close());
  useEffect(() => {
    const handle = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing || event.defaultPrevented) return;
      event.preventDefault();
      onEscapeKey.current();
    };
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  }, []);

  function removeProfile(profileId: string) {
    const profile = settings.modelProfiles.find((item) => item.id === profileId);
    if (!profile) return;
    void confirmAction(`删除模型配置「${profileLabel(profile)}」？保存的密钥会一起删除。`).then((ok) => {
      if (ok) onChange((current) => deleteProfile(current, profileId));
    });
  }

  function copyProfile(profileId: string) {
    const newId = `profile-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const copy = duplicateProfile(settings, profileId, newId).modelProfiles.find((item) => item.id === newId);
    if (!copy) return;
    onChange((current) => duplicateProfile(current, profileId, newId));
    openEditDialog(copy);
  }

  const [modelOptions, setModelOptions] = useState<string[]>([]);
  const [modelFetch, setModelFetch] = useState<{ busy: boolean; message?: string }>({ busy: false });

  async function loadModels() {
    if (!dialog) return;
    setModelFetch({ busy: true });
    try {
      const models = await fetchModelList(dialog.draft.baseUrl, dialog.draft.apiKey);
      setModelOptions(models);
      setModelFetch({ busy: false, message: `已获取 ${models.length} 个模型，可在“模型 ID”或“备用模型”的下拉里选择，也可手动输入` });
    } catch (error) {
      setModelFetch({ busy: false, message: "获取失败：" + (error instanceof Error ? error.message : String(error)) });
    }
  }

  function openAddDialog() {
    setModelOptions([]);
    setModelFetch({ busy: false });
    setDialog({ mode: "add", draft: emptyDraft });
  }

  function openEditDialog(profile: ModelProfile) {
    setModelOptions([]);
    setModelFetch({ busy: false });
    setDialog({ mode: "edit", profileId: profile.id, draft: draftFromProfile(profile) });
  }

  function closeDialog() {
    setDialog(null);
    setShowKey(false);
  }

  function updateDraft(key: keyof ProfileDraft, value: string) {
    setDialog((current) => current ? { ...current, draft: { ...current.draft, [key]: value } } : current);
  }

  function saveDialog() {
    if (!dialog) return;

    if (dialog.mode === "add") {
      onChange((current) => addProfile(current, dialog.draft, `profile-${Date.now()}-${Math.random().toString(16).slice(2)}`));
      closeDialog();
      return;
    }

    onChange(current=>editProfile(current,dialog.draft,dialog.profileId));
    closeDialog();
  }

  function updateAppearance(updater: RunSettingsUpdater) {
    onChange(updater);
  }

  function updateRunField(key: keyof RunSettings, value: string | boolean | number) {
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
    const server = settings.mcpServers.find((item) => item.id === serverId);
    if (!server) return;
    void confirmAction(`删除 MCP Server「${server.name}」？保存的密钥会一起删除。`).then((ok) => {
      if (!ok) return;
      onChange((current) => ({ ...current, mcpServers: current.mcpServers.filter((item) => item.id !== serverId) }));
      if (mcpEditor.mode === "edit" && mcpEditor.serverId === serverId) startCreateMcpServer();
    });
  }

  return (
    <div className="settings-center-backdrop" role="presentation" onMouseDown={close}>
      <section
        aria-label="设置中心"
        className="settings-center"
        role="dialog"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <aside className="settings-center-nav">
          <header>
            <strong>设置</strong>
          </header>
          <label className="setting-search"><SearchIcon size={14} />
            <input type="search" aria-label="搜索设置" placeholder="搜索设置项…" value={query}
              onChange={event => setQuery(event.target.value)}
              onKeyDown={event => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === "Enter" && matches[0]) {
                  event.preventDefault();
                  openPage(matches[0].id);
                }
                if (event.key === "Escape") { event.stopPropagation(); setQuery(""); }
              }} />
          </label>
          {!matches.length && <p className="settings-hint">没有匹配的设置</p>}
          <nav aria-label="设置分类" role="tablist">
            {matches.map((page, index) => {
              const PageIcon = pageIcons[page.id];
              return (
                <Fragment key={page.id}>
                {matches[index - 1]?.group !== page.group && <span className="nav-group">{page.group}</span>}
                <button
                  aria-label={page.label}
                  aria-selected={activePage === page.id}
                  className={activePage === page.id ? "active" : ""}
                  key={page.id}
                  role="tab"
                  type="button"
                  onClick={() => openPage(page.id)}
                >
                  <PageIcon size={16} aria-hidden="true" />
                  <strong>{page.label}</strong>
                  {page.field && <small>{page.field}</small>}
                </button>
                </Fragment>
              );
            })}
          </nav>
        </aside>

        <main key={activePage} ref={content} className="settings-center-content">
          <header className="settings-header">
            <div>
              <h2>{pages.find((page) => page.id === activePage)?.label}</h2>
              <span>{pages.find((page) => page.id === activePage)?.description}</span>
            </div>
            {onClose ? (
              <button type="button" aria-label="关闭运行设置" onClick={close}><XIcon size={16} /></button>
            ) : null}
          </header>

          {activePage === "models" ? (
            <ModelsSettings
              disabled={disabled}
              settings={settings}
              onAdd={openAddDialog}
              onQuickAdd={({ name, baseUrl, apiKey, model, models }) => {
                const newId = `profile-${Date.now()}-${Math.random().toString(16).slice(2)}`;
                onChange(current => addProfile(current, {
                  ...emptyDraft,
                  name,
                  baseUrl,
                  apiKey,
                  model,
                  models
                }, newId));
              }}
              onDelete={removeProfile}
              onDuplicate={copyProfile}
              onEdit={openEditDialog}
              onSelect={(id) => onChange((current) => selectProfile(current, id))}
              onSelectModel={(id, model) => onChange((current) => selectModel(current, id, model))}
              onRemoveModel={(id, model) => onChange((current) => removeModel(current, id, model))}
            />
          ) : null}

          {activePage === "appearance" ? (
            <AppearanceSettings
              settings={settings}
              onChange={updateAppearance}
              searchField={matches.find(page => page.id === "appearance")?.field}
            />
          ) : null}

          {activePage === "agents" && <AgentsSettings settings={settings} onModels={() => { setQuery(""); openPage("models"); }} />}
          {activePage === "general" && <GeneralSettings />}
          {activePage === "shortcuts" && <ShortcutSettings />}
          {activePage === "skills" && <SkillsSettings bots={bots} client={client} cwd={cwd} settings={settings} disabled={disabled} onUpdate={updateRunField} />}
          {activePage === "team" && <TeamSettings bots={bots} onDirtyChange={setTeamDirty} />}
          {["run", "tools", "session", "budget", "plugins", "debug", "advanced"].includes(activePage) ? (
            <RunSettingsView page={activePage} disabled={disabled} settings={settings} onUpdate={updateRunField} />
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
                <button type="button" aria-label="关闭模型配置弹框" onClick={closeDialog}><XIcon size={16} /></button>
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
                <fieldset className="add-profile-section">
                  <legend>连接</legend>
                  <label className="add-profile-field">
                    <span>API 地址</span>
                    <input
                      aria-label={dialog.mode === "add" ? "新 API 地址" : "编辑 API 地址"}
                      placeholder="https://api.anthropic.com"
                      inputMode="url"
                      spellCheck={false}
                      value={dialog.draft.baseUrl}
                      onChange={(event) => updateDraft("baseUrl", event.target.value)}
                    />
                    <small>留空则使用 Claude SDK 默认端点</small>
                  </label>
                  <label className="add-profile-field">
                    <span>API Key</span>
                    <div className="secret-input">
                      <input
                        aria-label={dialog.mode === "add" ? "新 API Key" : "编辑 API Key"}
                        type={showKey ? "text" : "password"}
                        autoComplete="off"
                        spellCheck={false}
                        placeholder="sk-…"
                        value={dialog.draft.apiKey}
                        onChange={(event) => updateDraft("apiKey", event.target.value)}
                      />
                      <button type="button" aria-pressed={showKey} aria-label={showKey ? "隐藏 API Key" : "显示 API Key"}
                        onClick={() => setShowKey(value => !value)}>{showKey ? "隐藏" : "显示"}</button>
                    </div>
                    <small>桌面端使用系统钥匙串保存密钥</small>
                  </label>
                </fieldset>
                <fieldset className="add-profile-section">
                  <legend>模型</legend>
                <ModelCombobox
                  label="模型 ID"
                  ariaLabel={dialog.mode === "add" ? "新模型 ID" : "编辑模型 ID"}
                  placeholder="claude-* 或自定义模型名"
                  value={dialog.draft.model}
                  options={modelOptions}
                  onChange={(value) => updateDraft("model", value)}
                  action={{ label: "获取模型列表", busy: modelFetch.busy, disabled, onClick: () => void loadModels() }}
                  hint={modelFetch.message ?? "填好地址和 Key 后可获取列表"}
                />
                <ProfileModelsField draft={dialog.draft} disabled={disabled}
                  onChange={patch => setDialog(current => current ? { ...current, draft: { ...current.draft, ...patch } } : current)} />
                <ModelCombobox
                  label="备用模型"
                  ariaLabel={dialog.mode === "add" ? "新备用模型" : "编辑备用模型"}
                  placeholder="可选"
                  dropUp
                  value={dialog.draft.fallbackModel}
                  options={modelOptions}
                  onChange={(value) => updateDraft("fallbackModel", value)}
                  hint="同一地址和密钥，由 SDK 调度"
                />
                </fieldset>
                <ModelReliability draft={dialog.draft} profiles={settings.modelProfiles} disabled={disabled}
                  editing={dialog.mode==="edit"?dialog.profileId:undefined} select={id=>updateDraft("failoverId",id)} />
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

import { usePeerChannel } from "./utils/usePeerChannel";
import { peerLimit } from "./utils/peerChannel";
import { isTauriRuntime } from "./utils/botStore";
import { ActivityList } from "./components/ActivityMenu";
import { botRuntime } from "./utils/botPolicy";
import { notifyTask } from "./services/taskNotifications";
import { invoke } from "@tauri-apps/api/core";
import { TasksPage } from "./components/TasksPage";
import { attentionItems, type AttentionItem } from "./utils/attention";
import { ContextIndicator } from "./components/ContextPanel";

export type Tab = "任务中心" | "定时自动化" | "用量统计";
import { restoreCheckpoint } from "./services/checkpoints";
import { canResume, resumeDescription, resumeLabel, resumeTurn } from "./utils/taskRecovery";
import { advance, enqueueTurn } from "./utils/workbench";
import { deleteProject, deleteProjectSession, deleteGroup, deleteGroupSession, groupThreads, withoutSessions } from "./utils/groupActions";
import { changeProject, hasWork, visibleProjects, type ProjectAction } from "./utils/projectActions";
import { useWorkbenchShortcuts } from "./components/settings/ShortcutSettings";
import { useColorMode } from "./hooks/useColorMode";

import { createCodexClient } from "./services/codexClient";
import { createAgyClient } from "./services/agyClient";
import { loadAgyModels } from "./services/agyModels";
import { TeamDialog } from "./components/TeamDialog";
import { TeamPanel, type TeamProgress } from "./components/TeamPanel";
import type { Assignment, Team } from "./utils/team";
import { loadLastThreads, type SidebarMode, modeOfThread, rememberThread, threadForMode } from "./utils/sidebarModel";
import { SplitThreadPane } from "./components/SplitThreadPane";
import { BotAvatar } from "./components/BotAvatar";
import { GroupAvatar } from "./components/GroupAvatar";
import { ChevronDownIcon, FileDiffIcon, FolderIcon, SearchIcon } from "./components/Icons";
import { BotPicker } from "./components/BotPicker";
import { TeamSteps } from "./components/TeamPanel";
import { BotItemsTab } from "./components/BotItemsTab";
import { BotMemoryEditor } from "./components/BotMemoryEditor";
import { BotSettingsTab } from "./components/BotSettingsTab";
import { RightPanel } from "./components/RightPanel";
import { panelTabs, loadPanelState, savePanelState, resolveTab, type PanelTab, type PanelState } from "./utils/panelTabs";
import { deleteBot, initBots, loadBots, saveBot, saveBuiltinPolicy, type Bot } from "./utils/bots";
import { loadAllItems, updateItemStatus } from "./utils/botItemsStore";
import type { BotItem } from "@app/protocol";
import { SearchDialog, type SearchCommand } from "./components/SearchDialog";
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Composer } from "./components/Composer";
import { QueuePanel, type QueuedPrompt } from "./components/QueuePanel";
import { runTask } from "./services/taskRunner";
import { DiffCard, DiffSummary } from "./components/DiffCard";
import { isPastedImage } from "./utils/chatImages";
import { ModelSwitchDialog } from "./components/ModelSwitchDialog";
import { profileLabel, selectProfile } from "./components/settings/shared";
import { RunSettingsPanel } from "./components/RunSettingsPanel";
import { Welcome, StarterActions, useGitBranch } from "./components/Welcome";
import { Sidebar } from "./components/Sidebar";
import { ThreadTopbar } from "./components/ThreadTopbar";

import { ConversationHistory } from "./components/ConversationHistory";
import { ConversationOutline } from "./components/ConversationOutline";
import { QuoteSelectionPopover } from "./components/QuoteSelectionPopover";
import { TaskChecklist } from "./components/TaskChecklist";
import { activityFor } from "./utils/activity";
import { RunProgress, RunSummary } from "./components/RunFooter";
import { ApprovalPromptCard } from "./components/ApprovalPromptCard";
import { FileEditorPanel } from "./components/FileEditorPanel";
import { FilePreviewPanel } from "./components/FilePreviewPanel";
import { findReadPath } from "./utils/readPaths";
import { useStableCallback } from "./utils/useStableCallback";
import { applyUiScale, uiScale } from "./utils/uiScale";
import { RunDetailsPanel } from "./components/RunDetailsPanel";
import { createAgentClient, unknownErrorMessage } from "./services/agentClient";
import { commitGitChanges, createTaskWorktree, loadGitDiffSummary, loadGitFilePatch, mergeTaskWorktree, removeTaskWorktree, restoreGitChanges } from "./services/gitDiff";
import { loadRunSettingsFallback, loadRunSettings, persistRunSettings } from "./services/settingsStore";
import { loadWorkspaceState, loadWorkspaceStateFallback, persistWorkspaceState } from "./services/workspaceStore";
import { applyAgentEvent, createMessage, createUserMessage, displayTextFromPrompt, splitPromptContext, expireApprovals, promptWithContext, resolveApproval } from "./utils/transcript";
import { confirmAction } from "./utils/confirm";
import { trimmedOrUndefined } from "./utils/sdkOptions";
import { activeModelProfile, findProjectByThread, findThread, getStatusLabel, modelLabel, projectIdFromPath, projectNameFromPath, selectedDialogPath, withTimeout } from "./utils/misc";
import { createStreamControl } from "./utils/streamControl";
import { excerpt } from "./utils/turnRequest";
import { appendToClaudeMd, discardKnowledgeNote, pendingKnowledgeNotes, type PendingKnowledge } from "./utils/knowledgeMigration";
import { findEmptyThread, touchThread } from "./utils/threads";
import { createTaskQueue, taskQueueKey } from "./utils/taskQueue";
import { createCloseHandler, createWorkspacePersistence } from "./utils/workspacePersistence";
import { openInTerminal, openWorkspaceInEditor, revealDirectory, type FileReference } from "./utils/openEditor";
import { getSoundNotifyEnabled } from "./utils/toolPreferences";
import { playNotificationChime } from "./utils/soundNotify";
import { predictFollowUps } from "./utils/followUpSuggestions";
import { approvalSignature, approvalSignatureLabel } from "./utils/approvalAllowlist";
import {
  isRuleDue, isRuleProjectUnavailable, loadAutomations, markRuleProjectUnavailable, markRuleRan,
  saveAutomations, type AutomationRule
} from "./utils/automations";
import { recordUsageEntry } from "./utils/usageStats";

const LazyTerminalPane = lazy(() => import("./components/TerminalPane").then(m => ({ default: m.TerminalPane })));
import { APPROVAL_DECISION_STALLED_MESSAGE, APPROVAL_DECISION_TIMEOUT_MESSAGE, APPROVAL_DECISION_TIMEOUT_MS, defaultRunSettings, defaultWorkspaceState, PERMISSION_MODE_OPTIONS } from "./constants";
import type { AgentClient } from "./services/agentClient";
import type { PermissionMode } from "@app/protocol";
import type { ApprovalState, ChangedFile, Project, RunSettings, RunSettingsUpdater, RunState, TaskRun, ThreadItem, TranscriptItem, WorkspaceState } from "./types/app";

type AppProps = {
  agentClient?: AgentClient;
};

export function App({ agentClient }: AppProps = {}) {
  const clientRef = useRef<AgentClient>(agentClient ?? createAgentClient());
  const codexRef = useRef(createCodexClient());
  const agyRef = useRef(createAgyClient());
  const plans = useRef(new Map<string, Assignment[]>());
  const [progress, setProgress] = useState<Record<string, TeamProgress | undefined>>({});
  const saveProjectImmediately = useRef(false);
  // Per-task persistence barriers so concurrent threads never overwrite each other.
  const saveBarriers = useRef(new Map<string, {
    snapshot?:TaskRun["teamRecovery"]; resolve:()=>void; reject:(error:unknown)=>void
  }>());
  function waitForTaskSave(id:string,snapshot?:TaskRun["teamRecovery"]) {
    return new Promise<void>((resolve,reject)=>{
      // A newer wait supersedes the old one, but earlier callers still wait for the real flush.
      const previous = saveBarriers.current.get(id);
      saveBarriers.current.set(id,{
        snapshot,
        resolve: () => { resolve(); previous?.resolve(); },
        reject: (error) => { reject(error); previous?.reject(error); }
      });
    });
  }
  const [workspaceReady, setWorkspaceReady] = useState(false);
  const conversationRef = useRef<HTMLElement | null>(null);
  // Whether the user is "pinned" to the bottom; if they scroll up, we stop auto-following.
  const stickToBottomRef = useRef(true);
  const [isPinned, setIsPinned] = useState(true);
  const loadedPages = useRef(new Map<string, number>());
  const [searchRevision, setSearchRevision] = useState(0);
  const [jump, setJump] = useState<{threadId: string; index: number}>();
  const readingPositions = useRef(new Map<string, number>());

  const scrollConversationToBottom = () => {
    const el = conversationRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  };

  const handleConversationScroll = () => {
    const el = conversationRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const pinned = distanceFromBottom < 80;
    if (pinned) readingPositions.current.delete(activeThreadId);
    else readingPositions.current.set(activeThreadId, el.scrollTop);
    stickToBottomRef.current = pinned;
    setIsPinned((current) => (current === pinned ? current : pinned));
  };

  const [workspaceState, setWorkspaceState] = useState<WorkspaceState>(() => loadWorkspaceStateFallback(defaultWorkspaceState));
  const [sidebarHidden, setSidebarHidden] = useState(false);
  const [sidebarPeek, setSidebarPeek] = useState(false);
  const peekTimer = useRef<number | undefined>(undefined);
  const [navOpen, setNavOpen] = useState(false);
  const [sidebarMode, setSidebarMode] = useState<SidebarMode>("projects");
  const [splitThreadId, setSplitThreadId] = useState<string | undefined>(undefined);
  const [tab,setTab] = useState<Tab>();
  const [keyPrompt, setKeyPrompt] = useState<string>();
  const [isModelSwitchOpen, setIsModelSwitchOpen] = useState(false);
  const [modelSwitchAnchor, setModelSwitchAnchor] = useState<DOMRect | null>(null);
  function openModelSwitch(anchor?: HTMLElement | null) {
    const rect = anchor?.getBoundingClientRect();
    setModelSwitchAnchor(rect && rect.width > 0 && rect.height > 0 ? rect : null);
    setIsModelSwitchOpen(true);
  }

  const [promptSuggestions, setPromptSuggestions] = useState<Record<string, string>>({});
  const [automations, setAutomations] = useState<AutomationRule[]>(() => loadAutomations());
  const sessionAllowlistRef = useRef(new Map<string, Set<string>>());
  const retryAfterModelSwitchRef = useRef(false);
  const [codexDefault, setCodexDefault] = useState<string>();
  useEffect(() => {
    return clientRef.current.onPromptSuggestion?.((threadId, suggestion) => {
      setPromptSuggestions(current => ({ ...current, [threadId]: suggestion }));
    });
  }, []);

  useEffect(() => {
    if (!workspaceReady) return;
    let active = true;
    void invoke<string | null>("codex_config_model").then(model => {
      if (active) setCodexDefault(model || undefined);
    }).catch(() => { if (active) setCodexDefault(undefined); });
    return () => { active = false; };
  }, [workspaceReady]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchInitialQuery, setSearchInitialQuery] = useState<string>();
  const [tasksInitialTab, setTasksInitialTab] = useState<"tasks" | "automations" | "usage">("tasks");
  const [unread,setUnread] = useState(new Set<string>());
  const lastTasks = useRef<WorkspaceState["taskRunsById"] | undefined>(undefined);
  const drafts = workspaceState.drafts ?? {};
  const attachments = workspaceState.attachments ?? {};
  function setDrafts(fn:(d:Record<string,string>)=>Record<string,string>) {
    setWorkspaceState(s=>({...s,drafts:fn(s.drafts??{})}));
  }
  function setAttachments(fn:(d:Record<string,string[]>)=>Record<string,string[]>) {
    setWorkspaceState(s=>({...s,attachments:fn(s.attachments??{})}));
  }

  const composerValue = drafts[workspaceState.activeThreadId] ?? "";

  function setComposerValue(value: string) {
    setDrafts(current => ({ ...current, [activeThreadId]: value }));
  }
  function setComposerReferences(update: string[] | ((current: string[]) => string[])) {
    setAttachments(current => ({ ...current, [activeThreadId]:
      typeof update === "function" ? update(current[activeThreadId] ?? []) : update }));
  }
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);

  const [isContextOpen, setIsContextOpen] = useState(false);
  const [manualProjectTarget, setManualProjectTarget] = useState<{ forChat: boolean; error?: string } | null>(null);
  const [manualProjectPath, setManualProjectPath] = useState("");
  const [pendingNotes, setPendingNotes] = useState<PendingKnowledge[]>([]);
  const [noteMigrationError, setNoteMigrationError] = useState("");
  const lastEventAt = useRef(new Map<string, number>());
  const liveRequests = useRef(new Map<string, { permissionMode?: PermissionMode }>());
  const [runSettings, setRunSettingsState] = useState<RunSettings>(() => loadRunSettingsFallback(defaultRunSettings));
  const colorMode = useColorMode(runSettings.appearance.colorMode);
  useEffect(() => { void applyUiScale(runSettings.appearance.fontSize).catch(() => {}); }, [runSettings.appearance.fontSize]);
  const [streamPhaseByThread, setStreamPhaseByThread] = useState<Record<string, "idle" | "thinking" | "generating">>({});
  const streamControlRef = useRef(createStreamControl());
  const workspacePersistenceRef = useRef(createWorkspacePersistence(persistWorkspaceState, 600));
  const workspaceStateRef = useRef(workspaceState);
  const runSettingsRef = useRef(runSettings);
  const runSettingsLoadedRef = useRef(false);
  const pendingRunSettingsUpdatesRef = useRef<Array<(settings: RunSettings) => RunSettings>>([]);
  const scheduledTaskRunIdsRef = useRef(new Set<string>());
  const taskQueueRef = useRef<ReturnType<typeof createTaskQueue<string>> | null>(null);
  if (!taskQueueRef.current) {
    taskQueueRef.current = createTaskQueue(
      executeTaskRun,
      id => taskQueueKey(workspaceStateRef.current.taskRunsById[id], id)
    );
  }
  const { activeThreadId, projects: allProjects, runStateByThread } = workspaceState;
  const projects = useMemo(() => visibleProjects(allProjects), [allProjects]);
  const waitingThreads = useMemo(() => new Set(Object.keys(progress).filter(id => progress[id]?.phase === "waiting")), [progress]);
  const peer = usePeerChannel(workspaceState, setWorkspaceState, waitingThreads, clientRef.current);
  const blockedProjectIds = projects.filter(project => hasWork(workspaceState, project, waitingThreads) || project.threads.some(t=>workspaceState.outbox?.[t.id]?.length)).map(project => project.id);
  const chats = workspaceState.chats ?? [];
  const chat = chats.find(item => item.id === activeThreadId);
  const linked = chat && projects.find(project => project.id === chat.projectId && project.path);
  const standalone = !!chat && !linked;
  const emptyWorkspace = !projects.length && !chat;
  const emptyProject: Project = { id: "", name: "", threads: [{ id: "", title: "", age: "", status: "idle" }] };
  // Tasks/search replace the conversation area; the composer and split pane stay mounted
  // underneath (draft, queued messages and a running turn keep going) but must not show.
  const mainPageOpen = tab === "任务中心";


  const activeThread = chat ?? (emptyWorkspace ? emptyProject.threads[0] : findThread(projects, activeThreadId));
  const [bots, setBots] = useState(loadBots);
  const botEmoji = useMemo(() => Object.fromEntries(
    bots.flatMap(bot => bot.emoji ? [[bot.id, bot.emoji] as const] : [])), [bots]);
  const [botItems, setBotItems] = useState<Record<string, BotItem[]>>({});
  const [panel, setPanel] = useState<PanelState>(loadPanelState);
  const [preview, setPreview] = useState<{ threadId: string; fileRef: FileReference } | undefined>(undefined);
  const [terminalCwds, setTerminalCwds] = useState<string[]>([]);
  const [dirtySettings,setDirtySettings] = useState(false);
  const [dirtyFile,setDirtyFile] = useState(false);
  const [editorEpoch,setEditorEpoch] = useState(0);
  // Unsaved text stays tied to the directory it was opened in, so it can never be written elsewhere.
  const editorCwd = useRef("");
  useEffect(()=>{
    savePanelState(panel);
  },[panel]);

  /** Nothing unsaved → undefined, so callers stay synchronous; otherwise the user's answer. */
  function leaveGuard(): Promise<boolean> | undefined {
    if (!dirtySettings && !dirtyFile) return undefined;
    const what = dirtySettings && dirtyFile ? "Bot 设置和打开的文件都" : dirtySettings ? "Bot 设置" : "打开的文件";
    return confirmAction(`${what}尚未保存，放弃修改吗？`).then(ok => {
      // Remount the editor so the discarded text does not linger.
      if (ok && dirtyFile) { setEditorEpoch(epoch => epoch + 1); setDirtyFile(false); }
      return ok;
    });
  }
  function whenLeaving(action: () => void) {
    const leave = leaveGuard();
    if (!leave) return action();
    void leave.then(ok => { if (ok) action(); });
  }

  const activeBot = bots.find(bot => bot.id === activeThread.botId);
  // Chat-only shows just the pasted images; other references stay stored for when a project is linked.
  const chatOnlyComposer = standalone || !!activeBot?.noTools;
  const composerReferences = (attachments[activeThreadId] ?? []).filter(item => !chatOnlyComposer || isPastedImage(item));
  const clearSent = () => setComposerReferences(current => current.filter(item => !composerReferences.includes(item)));
  const botNamesByThread = useMemo(() => {
    const names = new Map(bots.map(bot => [bot.id, bot.name]));
    return Object.fromEntries(projects.flatMap(project => project.threads.flatMap(thread =>
      thread.team ? [[thread.id, "群聊 · " + thread.team.name]] : thread.botId ? [[thread.id, names.get(thread.botId) ?? "Bot 已丢失"]] : [])));
  }, [bots, projects]);
  const needsYouByBot = useMemo(() => Object.fromEntries(Object.entries(botItems)
    .map(([id, items]) => [id, items.filter(item => item.status === "needs_you").length] as const)
    .filter(([, count]) => count > 0)), [botItems]);
  const needsYouByThread = useMemo(() => Object.fromEntries(projects.flatMap(project => project.threads.flatMap(thread =>
    thread.botId && needsYouByBot[thread.botId] ? [[thread.id, needsYouByBot[thread.botId]] as const] : []))), [needsYouByBot, projects]);

  // Disk-backed bots load asynchronously (and migrate the old localStorage list once).
  async function syncBots() {
    const next = await initBots();
    setBots(next);
    setBotItems(await loadAllItems(next));
  }
  useEffect(() => { void syncBots().catch(() => undefined); }, []);

  const emptyRunState = useMemo<RunState>(() => ({
    transcript: [
      createMessage(
        "这个线程还没有运行记录。输入一个任务后，桌面端会连接 Claude Agent SDK sidecar 并流式显示结果。",
        `empty-${activeThreadId}`
      )
    ],
    events: [],
    changedFiles: [],
    approval: "pending" as ApprovalState,
    approvalActionPending: false,
    approvalActionError: undefined,
    pendingApprovalId: undefined,
    pendingApprovalMessage: undefined,
    pendingApprovalToolName: undefined,
    expandedFiles: false,
    status: "idle"
  }), [activeThreadId]);
  const runState = runStateByThread[activeThreadId] ?? emptyRunState;
  const team = activeThread.team;
  const botPanel = !team && !!activeBot;
  const drawerBreakpoint = 940;
  function toggleSidebar() {
    window.clearTimeout(peekTimer.current);
    if (!autoCollapse) setSidebarPeek(false);
    if (window.innerWidth <= drawerBreakpoint) setNavOpen(value => !value);
    else if (autoCollapse) setSidebarPeek(value => !value);
    else setSidebarHidden(value => !value);
  }
  function openSidebarPeek() {
    if (!hideSidebar || window.innerWidth <= drawerBreakpoint) return;
    window.clearTimeout(peekTimer.current);
    peekTimer.current = window.setTimeout(() => setSidebarPeek(true), 90);
  }
  function closeSidebarPeek() {
    window.clearTimeout(peekTimer.current);
    if (!sidebarPeek) return;
    peekTimer.current = window.setTimeout(() => setSidebarPeek(false), 160);
  }
  useEffect(() => () => window.clearTimeout(peekTimer.current), []);
  useEffect(() => {
    setNavOpen(false);
    setSidebarPeek(false);
    const closeDrawer = () => { if (window.innerWidth > drawerBreakpoint) setNavOpen(false); };
    window.addEventListener("resize", closeDrawer);
    return () => window.removeEventListener("resize", closeDrawer);
  }, [drawerBreakpoint, activeThreadId, isSettingsOpen]);
  const groupId = team ? activeThread.groupId ?? activeThread.id : undefined;
  const sessions = groupId ? chats.filter(item => item.team && (item.groupId ?? item.id) === groupId) : [];
  const groupBusy = sessions.some(item => waitingThreads.has(item.id) ||
    ["running", "queued"].includes(runStateByThread[item.id]?.status));
  const busy = runState.status === "running" || runState.status === "queued" ||
    Object.values(workspaceState.taskRunsById).some(task=>task.threadId===activeThreadId && task.status==="running");
  const waiting = progress[activeThreadId]?.phase === "waiting";
  const runtime = botRuntime(activeBot, standalone ? "sdk" : activeThread.runtime);
  const selectedProfile = runSettings.modelProfiles.find(p => p.id === activeBot?.policy?.profileId) ?? activeModelProfile(runSettings);
  const displayModel = runtime === "codex" ? (activeBot?.policy?.codexModel || workspaceState.codexModel || "Codex")
    : runtime === "agy" ? (workspaceState.agyModel || "Antigravity")
    : activeBot?.sdkModel || (activeBot?.policy?.profileId ? selectedProfile.name : modelLabel(runSettings));
  const activeProject = chat ? linked ?? { ...emptyProject, name: team ? "独立群聊" : "Bot 私聊" }
    : emptyWorkspace ? emptyProject : findProjectByThread(projects, activeThreadId);
  const isChatThread = !!chat;
  const hasActiveProject = projects.some(project => project.id === activeProject.id);
  useEffect(() => {
    if (isChatThread) setSidebarMode(modeOfThread(projects, chats, activeThreadId));
    else if (hasActiveProject) setSidebarMode("projects");
  }, [isChatThread, hasActiveProject, activeProject.id, activeThreadId]);
  const activeCwd = standalone ? undefined : trimmedOrUndefined(activeThread.cwd ?? activeProject.path ?? runSettings.cwd);
  const panelKind: "thread" | "team" | "bot" = team ? "team" : botPanel ? "bot" : "thread";
  const panelTabsList = useMemo(() => emptyWorkspace ? ["run" as const] : panelTabs({
    kind: panelKind,
    hasProject: !!activeCwd,
    changedFiles: runState.changedFiles.length,
    hasItems: botPanel ? !activeBot.builtin : undefined,
    hasMemory: botPanel ? (!activeBot.builtin || !!activeBot.firstRunDone) : undefined
  }), [emptyWorkspace, panelKind, activeCwd, runState.changedFiles.length, botPanel, activeBot]);
  const activePreview = preview && preview.threadId === activeThreadId ? preview : undefined;
  const panelVisible = panel.open && !emptyWorkspace;
  const displayedTab = resolveTab(panelTabsList, panel.tab);
  const [narrow, setNarrow] = useState(() => window.innerWidth <= 1180);
  useEffect(() => {
    const resize = () => setNarrow(window.innerWidth <= 1180);
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  const splitThread = useMemo(() => {
    if (!splitThreadId || splitThreadId === activeThreadId) return undefined;
    return chats.find(item => item.id === splitThreadId)
      ?? projects.flatMap(project => project.threads).find(item => item.id === splitThreadId);
  }, [splitThreadId, activeThreadId, chats, projects]);

  const autoCollapse = (narrow && panelVisible) || (!!splitThread && !mainPageOpen && (narrow || panelVisible));
  const hideSidebar = sidebarHidden || autoCollapse;
  const docked = panelVisible;
  const changesDocked = panelVisible && !activePreview && displayedTab === "changes";
  const filesDocked = panelVisible && !activePreview && displayedTab === "files";
  const runDocked = panelVisible && !activePreview && displayedTab === "run";
  const terminalDocked = panelVisible && !activePreview && displayedTab === "terminal";
  useEffect(() => {
    if (!terminalDocked || !activeCwd) return;
    setTerminalCwds(current => current.includes(activeCwd) ? current : [...current, activeCwd]);
  }, [terminalDocked, activeCwd]);
  // agy needs over ten seconds before its first answer: start while the user is still reading or typing.
  const prepareAgyIn = workspaceReady && isTauriRuntime() && runtime === "agy" && !team ? activeCwd : undefined;
  const hasDraft = !!drafts[activeThreadId];
  useEffect(() => {
    if (!prepareAgyIn) return;
    void agyRef.current.prepare?.(prepareAgyIn);
    // The model dialog reports a failure; here it is only a head start.
    void loadAgyModels().catch(() => {});
  }, [prepareAgyIn, activeThreadId, hasDraft]);
  const activeTaskRun = useMemo(() => Object.values(workspaceState.taskRunsById)
    .filter((taskRun) => taskRun.threadId === activeThreadId)
    .sort((left, right) => right.createdAt - left.createdAt)[0], [workspaceState.taskRunsById, activeThreadId]);
  const canRestoreChanges = activeThread.workspaceMode === "isolated" && !busy;

  useEffect(() => {
    let isMounted = true;
    loadRunSettings(defaultRunSettings).then((settings) => {
      if (!isMounted) return;
      const pending = pendingRunSettingsUpdatesRef.current;
      pendingRunSettingsUpdatesRef.current = [];
      runSettingsLoadedRef.current = true;
      if (pending.length === 0) {
        setRunSettingsState(settings);
        return;
      }
      // Replay what the user changed before the load finished, on top of the settings that
      // just loaded, so neither side is lost; then save that merged result exactly once.
      const merged = pending.reduce((current, updater) => updater(current), settings);
      setRunSettingsState(merged);
      void persistRunSettings(merged);
    });
    return () => { isMounted = false; };
  }, []);

  useEffect(() => {
    workspaceStateRef.current = workspaceState;
  }, [workspaceState]);

  useEffect(() => {
    runSettingsRef.current = runSettings;
  }, [runSettings]);

  useEffect(() => {
    let isMounted = true;
    loadWorkspaceState(defaultWorkspaceState).then((state) => {
      if (isMounted) {
        setWorkspaceReady(true);
        setWorkspaceState(state);
      }
    }, error => {
      // Not marked ready, so nothing is saved over what is still on disk.
      console.error("读取工作区失败", error);
      if (isMounted) window.alert("无法读取聊天记录，本次的改动不会保存。请重新打开应用再试，原有记录没有被改动。");
    });
    return () => { isMounted = false; };
  }, []);

  // Project notes were removed in favour of CLAUDE.md. Offer to move any leftover
  // notes across rather than dropping them; declining keeps them for the next start.
  useEffect(() => {
    if (!workspaceReady) return;
    setPendingNotes(pendingKnowledgeNotes(projects));
  }, [workspaceReady]);

  // Stream updates are coalesced without allowing a continuous stream to starve
  // persistence indefinitely. Only one workspace write may be in flight.
  useEffect(() => {
    if (!workspaceReady) return;
    workspacePersistenceRef.current.schedule(workspaceState);
    const ready: Array<{ resolve: () => void; reject: (error: unknown) => void }> = [];
    for (const [id, barrier] of saveBarriers.current) {
      const task = workspaceState.taskRunsById[id];
      if (task?.status !== "queued" &&
          (task?.status !== "running" || !barrier.snapshot || task.teamRecovery === barrier.snapshot)) {
        saveBarriers.current.delete(id);
        ready.push(barrier);
      }
    }
    if (ready.length) {
      void workspacePersistenceRef.current.flush().then(
        () => ready.forEach(barrier => barrier.resolve()),
        error => ready.forEach(barrier => barrier.reject(error))
      );
    } else if (saveProjectImmediately.current) {
      saveProjectImmediately.current = false;
      void workspacePersistenceRef.current.flush().catch(error => console.error("保存工作区失败", error));
    }
  }, [workspaceState]);

  useEffect(() => {
    const persistence = workspacePersistenceRef.current;
    const listener = Boolean(window.__TAURI_INTERNALS__) && import("@tauri-apps/api/window").then(({ getCurrentWindow }) => {
      const current = getCurrentWindow();
      return current.onCloseRequested(createCloseHandler(persistence.flush, () => current.destroy()));
    }).catch(error => console.error("注册关窗保存失败", error));
    return () => {
      if (listener) void listener.then(unlisten => unlisten?.());
      void persistence.dispose().catch(error => console.error("保存工作区失败", error));
    };
  }, []);

  useEffect(() => {
    if (!workspaceReady) return;
    for (const taskRun of Object.values(workspaceState.taskRunsById)) {
      if (taskRun.status === "queued" && !scheduledTaskRunIdsRef.current.has(taskRun.id)) {
        scheduledTaskRunIdsRef.current.add(taskRun.id);
        void taskQueueRef.current?.enqueue(taskRun.id);
      }
      if (taskRun.status === "complete" || taskRun.status === "error" || taskRun.status === "cancelled") {
        scheduledTaskRunIdsRef.current.delete(taskRun.id);
      }
    }
  }, [workspaceState.taskRunsById, workspaceReady]);

  useEffect(() => {
    if (!workspaceReady) return;
    const previous = lastTasks.current;
    lastTasks.current = workspaceState.taskRunsById;
    for (const task of Object.values(workspaceState.taskRunsById)) {
      if (!previous?.[task.id] || previous[task.id].status === task.status || !["complete","error"].includes(task.status)) continue;
      const runSnapshot = workspaceState.runStateByThread[task.threadId];
      const threadItem = [...workspaceState.projects.flatMap(p => p.threads), ...(workspaceState.chats ?? [])].find(t => t.id === task.threadId);
      const projectItem = workspaceState.projects.find(p => p.threads.some(t => t.id === task.threadId) || p.id === threadItem?.projectId);
      const usageBot = (task.botId ?? threadItem?.botId) ? loadBots().find(item => item.id === (task.botId ?? threadItem?.botId)) : undefined;
      const usageEngine = botRuntime(usageBot, threadItem?.runtime);
      recordUsageEntry({
        id: task.id,
        timestamp: task.completedAt ?? Date.now(),
        threadId: task.threadId,
        projectName: projectItem?.name ?? (threadItem?.team ? "群聊" : "未关联项目"),
        engine: usageEngine === "codex" ? "Codex" : usageEngine === "agy" ? "Antigravity" : "Claude SDK",
        model: runSnapshot?.contextUsage?.model
          ?? (usageEngine === "codex" ? (workspaceState.codexModel || "Codex")
            : usageEngine === "agy" ? (workspaceState.agyModel || "Antigravity")
            : activeModelProfile(runSettingsRef.current).model || "Claude"),
        durationMs: runSnapshot?.lastRun?.durationMs ?? (task.completedAt && task.startedAt ? Math.max(0, task.completedAt - task.startedAt) : 0),
        // lastRun.tokens is this turn's actual consumption; undefined means unknown — never
        // record 0 or fall back to context occupancy, which would misrepresent real usage.
        tokens: runSnapshot?.lastRun?.tokens,
        tokensBasis: "turn",
        tools: runSnapshot?.lastRun?.tools ?? 0,
        files: runSnapshot?.lastRun?.files ?? runSnapshot?.changedFiles.length ?? 0,
        failed: task.status === "error"
      });
      if (task.threadId === activeThreadId && document.hasFocus()) continue;
      setUnread(old => new Set([...old,task.threadId]));
      if (getSoundNotifyEnabled()) {
        playNotificationChime(task.status === "complete" ? "complete" : "error");
      }
      try {
        if (localStorage.getItem("am.notify") === "1") {
          void notifyTask(task.status === "complete", () => {
            window.focus();
            selectConversation(task.threadId);
          }).catch(error => console.warn("任务通知发送失败", error));
        }
      } catch (error) { console.warn("任务提醒不可用",error); }
    }
    if (workspaceState.outbox) setWorkspaceState(state=>advance(state,waitingThreads));
  },[workspaceReady,workspaceState.taskRunsById,waitingThreads]);
  useEffect(()=>{
    const read=()=>setUnread(old=>{ if(!old.has(activeThreadId)) return old; const next=new Set(old);next.delete(activeThreadId);return next; });
    read();
    window.addEventListener("focus",read);
    return ()=>window.removeEventListener("focus",read);
  },[activeThreadId,tab]);

  useLayoutEffect(() => {
    if (!chat && activeThreadId && activeProject.lastThreadId !== activeThreadId) {
      setWorkspaceState(current => ({ ...current, projects: current.projects.map(project =>
        project.id === activeProject.id ? { ...project, lastThreadId: activeThreadId } : project) }));
    }
    const top = readingPositions.current.get(activeThreadId);
    stickToBottomRef.current = top === undefined;
    setIsPinned(top === undefined);
    if (conversationRef.current && top !== undefined) conversationRef.current.scrollTop = top;
  }, [activeThreadId]);

  useLayoutEffect(() => {
    if (!jump || jump.threadId !== activeThreadId) return;
    const row = conversationRef.current?.querySelector<HTMLElement>(`[data-message-index="${jump.index}"]`);
    if (row) {
      row.querySelector<HTMLButtonElement>(".fold-toggle[aria-expanded=false]")?.click();
      stickToBottomRef.current = false;
      row.scrollIntoView?.({ block: "center" });
      row.animate?.([{backgroundColor: "var(--accent-soft)"}, {backgroundColor: "transparent"}], 1600);
      handleConversationScroll();
    }
    setJump(undefined);
  }, [jump, activeThreadId]);

  // Auto-scroll to the bottom as new content streams in — but only while the
  // user is already pinned to the bottom, so we don't yank them up while reading.
  useEffect(() => {
    if (stickToBottomRef.current) scrollConversationToBottom();
  }, [runState.transcript, runState.status, runState.events, runState.changedFiles, activeThreadId]);

  // Reflow can move the last reply when a panel opens or a draft grows.
  useLayoutEffect(() => {
    const el = conversationRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (stickToBottomRef.current) scrollConversationToBottom();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [emptyWorkspace]);


  function setRunSettings(updater: RunSettingsUpdater) {
    const apply = typeof updater === "function" ? updater : () => updater;
    if (!runSettingsLoadedRef.current) {
      // The initial load hasn't resolved yet: show the change, but save it once that
      // settles, replayed on the real settings instead of the fallback used for display.
      pendingRunSettingsUpdatesRef.current.push(apply);
      setRunSettingsState((current) => apply(current));
      return;
    }
    setRunSettingsState((current) => {
      const next = apply(current);
      void persistRunSettings(next);
      return next;
    });
  }

  function updateRunStateFor(threadId: string, updater: (state: RunState) => RunState) {
    setWorkspaceState((current) => {
      const previous = current.runStateByThread[threadId] ?? emptyRunState;
      const next = updater(previous);
      if (next === previous) return current;
      return {
        ...current,
        runStateByThread: {
          ...current.runStateByThread,
          [threadId]: next
        }
      };
    });
  }

  function updateRunState(updater: (state: RunState) => RunState) {
    setWorkspaceState((current) => {
      const previous = current.runStateByThread[current.activeThreadId] ?? emptyRunState;
      return {
        ...current,
        runStateByThread: {
          ...current.runStateByThread,
          [current.activeThreadId]: updater(previous)
        }
      };
    });
  }

  function executeTaskRun(taskRunId: string) {
    return runTask({
      peerRef: peer.ref,
      workspaceStateRef, runSettingsRef, streamControlRef, clientRef, codexRef, agyRef, plans, liveRequests, lastEventAt,
      emptyRunState, setWorkspaceState, setStreamPhaseByThread, setProgress, updateRunStateFor, waitForTaskSave,
      onSettled: id => {
        scheduledTaskRunIdsRef.current.delete(id);
        // The bot may have written memory, SOUL.md or items during the run.
        void syncBots().catch(() => undefined);
      }
    }, taskRunId);
  }

  function configureThread(patch: Partial<ThreadItem>, label: string) {
    if (busy || waiting) return;
    const boundary = createMessage(label + " · 开始新上下文", undefined, "subtle");
    setProgress(current => ({ ...current, [activeThreadId]: undefined }));
    setWorkspaceState(current => {
      const previous = current.runStateByThread[activeThreadId] ?? emptyRunState;
      return { ...current,
        chats: current.chats?.map(item => {
          if (item.id === activeThreadId) return { ...item, summary:undefined, ...patch, contextStart: boundary.id };
          if (patch.team && item.team && (item.groupId ?? item.id) === groupId) return { ...item, team: patch.team };
          return item;
        }),
        projects: current.projects.map(project => ({ ...project, threads: project.threads.map(thread =>
          thread.id === activeThreadId ? { ...thread, summary:undefined, ...patch, contextStart: boundary.id } : thread) })),
        runStateByThread: { ...current.runStateByThread, [activeThreadId]: {
          ...previous, changedFiles: [], selectedPatch: undefined, sessionId: undefined, contextUsage: undefined, transcript: [...previous.transcript, boundary]
        }}
      };
    });
  }

  function decidePlan(accept: boolean) {
    if (!activeTaskRun || !waiting || busy || !plans.current.has(activeTaskRun.id)) return;
    if (!accept) plans.current.delete(activeTaskRun.id);
    setProgress(current => ({ ...current, [activeThreadId]: {
      ...current[activeThreadId]!, phase: accept ? "working" : "stopped"
    }}));
    setWorkspaceState(current => ({ ...current,
      taskRunsById: { ...current.taskRunsById, [activeTaskRun.id]: {
        ...activeTaskRun, teamRecovery: accept && activeTaskRun.teamRecovery
          ? {...activeTaskRun.teamRecovery,pending:false} : undefined,
        recoveryBlocked: !accept, status: accept ? "queued" : "cancelled", completedAt: accept ? undefined : Date.now()
      }},
      runStateByThread: { ...current.runStateByThread, [activeThreadId]: {
        ...runState, status: accept ? "queued" : "cancelled",
        transcript: [...runState.transcript, createMessage(accept ? "已确认分工" : "已拒绝计划，未执行成员任务。", undefined, "subtle")]
      }}
    }));
  }

  function bindBot(id: string, deletedId?: string, savedName?: string) {
    setWorkspaceState(current => {
      const nextRuns = { ...current.runStateByThread };
      const nextProjects = current.projects.map(project => ({
        ...project,
        threads: project.threads.map(thread => {
          if (deletedId ? thread.botId !== deletedId : thread.id !== activeThreadId) return thread;
          if ((thread.botId ?? "") === id) return thread;
          const previous = nextRuns[thread.id];
          let contextStart = thread.contextStart;
          if (previous) {
            const name = savedName ?? bots.find(bot => bot.id === id)?.name ?? (id ? "新 Bot" : "默认助手");
            const marker = createMessage("已切换至" + name + "，下次运行将使用新上下文。", undefined, "subtle");
            contextStart = previous.transcript.length ? marker.id : undefined;
            nextRuns[thread.id] = {
              ...previous, sessionId: undefined, contextUsage: undefined,
              transcript: !previous.transcript.length ? [] : [...previous.transcript, marker]
            };
          }
          return { ...thread, contextStart, botId: id || undefined };
        })
      }));
      return { ...current, projects: nextProjects, runStateByThread: nextRuns };
    });
  }

  async function updateBot(id: string, replacement?: Bot) {
    if (chats.some(thread => thread.team?.memberIds.includes(id)
      && (!replacement || progress[thread.id]?.phase === "waiting" || ["running","queued"].includes(runStateByThread[thread.id]?.status)))) {
      throw new Error("该成员已加入群聊，请先结束任务或从群聊移除。");
    }
    if (Object.values(workspaceState.taskRunsById).some(task =>
      task.botId === id && (task.status === "queued" || task.status === "running"))) {
      throw new Error("该 Bot 仍有排队或运行中的任务，请完成后再修改。");
    }
    if (replacement?.builtin) {
      await saveBuiltinPolicy(replacement);
    } else if (replacement) await saveBot(replacement);
    else await deleteBot(id);
    setBots(loadBots());
    if (!replacement) {
      bindBot("", id);
      setBotItems(current => {
        const next={...current};
        delete next[id];
        return next;
      });
    }
  }

  async function createBot(bot:Bot) {
    const leave = leaveGuard();
    if (leave && !(await leave)) throw new Error("已取消新建 Bot。");
    await updateBot(bot.id,bot);
    openBot(bot.id,bot);
    openPanel("botSettings");
  }

  async function showBotPanel(id:string, tab:PanelTab) {
    const leave = leaveGuard();
    if (leave && !(await leave)) return;
    openBot(id);
    openPanel(tab);
  }

  const pickerProps = {
    bots, client:clientRef.current, skillsMode:runSettings.skillsMode, needsYou:needsYouByBot, onSave:createBot, onSettings:(id:string)=>showBotPanel(id,"botSettings")
  };

  async function selectConversation(threadId: string, checked=false) {
    const leave = !checked && threadId!==activeThreadId ? leaveGuard() : undefined;
    if (leave && !(await leave)) return;
    setNavOpen(false);
    setTab(undefined);
    rememberThread(modeOfThread(projects, chats, threadId), threadId);
    setWorkspaceState(current => ({ ...current, activeThreadId: threadId }));
  }

  function createChat(fields: Partial<ThreadItem>) {
    const id = crypto.randomUUID();
    const item: ThreadItem = { id, title: "主聊天", age: "刚刚", updatedAt: Date.now(), status: "active", ...fields };
    setNavOpen(false);
    setTab(undefined);
    saveProjectImmediately.current = true;
    setWorkspaceState(current => ({ ...current, activeThreadId: id, chats: [item, ...current.chats ?? []],
      runStateByThread: { ...current.runStateByThread, [id]: { ...emptyRunState, transcript: [] } }
    }));
    return id;
  }

  async function createGroup(value: Team) {
    const leave = leaveGuard();
    if (leave && !(await leave)) return;
    createChat({ title: "会话 1", team: value });
  }

  async function startGroupSession(source: ThreadItem) {
    const leave = leaveGuard();
    if (leave && !(await leave)) return;
    if (!source.team) return;
    const id = source.groupId ?? source.id;
    const existing = groupThreads(workspaceState, id);
    let count = existing.length;
    while (existing.some(item => item.title === "会话 " + (count + 1))) count++;
    createChat({ title: "会话 " + (count + 1), groupId: id, team: source.team,
      projectId: source.projectId, runtime: source.projectId ? source.runtime : "sdk" });
  }

  function newSession() {
    if (team) startGroupSession(activeThread);
    else handleNewThread();
  }

  async function removeGroup(id: string, single = false) {
    const ids = single ? new Set([id]) : new Set(groupThreads(workspaceState, id).map(item => item.id));
    const freshId = crypto.randomUUID();
    const remove = (state: WorkspaceState) => single
      ? (chats.some(chat=>chat.id===id) ? deleteGroupSession : deleteProjectSession)(state, id, waitingThreads, freshId, emptyRunState)
      : deleteGroup(state, id, waitingThreads);
    const next = remove(workspaceState);
    if (next === workspaceState) return;
    if (ids.has(activeThreadId)) {
      const leave = leaveGuard();
      if (leave && !(await leave)) return;
      setPreview(undefined);
      setPanel(current => ({ ...current, open: false }));
      setIsModelSwitchOpen(false);
      setJump(undefined);
    }
    clearSessionViews(ids);
    setWorkspaceState(remove);
  }

  function clearSessionViews(ids:Set<string>) {
    for (const key of ids) {
      loadedPages.current.delete(key);
      readingPositions.current.delete(key);
    }
    setDrafts(current => withoutSessions(current, ids));
    setAttachments(current => withoutSessions(current, ids));
    setProgress(current => withoutSessions(current, ids));
    setStreamPhaseByThread(current => withoutSessions(current, ids));
    saveProjectImmediately.current = true;
    setUnread(current => new Set([...current].filter(key => !ids.has(key))));
  }

  function sessionTitle(item: ThreadItem) {
    return item.title === item.team?.name || item.title === "新对话" ? "会话 1" : item.title;
  }

  function openBot(botId: string, created?:Bot) {
    const existing = chats.find(thread => thread.botMain && thread.botId === botId);
    if (existing) {
      selectConversation(existing.id,true);
      return existing.id;
    }
    const bot = created ?? bots.find(item => item.id === botId);
    // A bound bot works inside its project; the identity (SOUL/MEMORY/skills) still lives in its home.
    const boundPath = bot?.projectPath;
    const known = boundPath ? allProjects.find(project => project.path === boundPath) : undefined;
    if (boundPath && !known) {
      // The folder is not registered yet; add it so the chat has a cwd from the first turn.
      const baseId = projectIdFromPath(boundPath);
      const projectId = allProjects.some(item => item.id === baseId) ? "project-" + crypto.randomUUID() : baseId;
      setWorkspaceState(current => ({ ...current, projects: [
        { id: projectId, name: projectNameFromPath(boundPath), path: boundPath, threads: [] },
        ...current.projects
      ]}));
      return createChat({ botId, botMain: true, title: bot?.name ?? "主聊天", projectId, runtime: "sdk" });
    }
    if (known?.archived) {
      // Opening a bound bot brings its project back rather than silently running without a cwd.
      setWorkspaceState(current => ({ ...current,
        projects: current.projects.map(item => item.id === known.id ? { ...item, archived: false } : item) }));
    }
    return createChat({ botId, botMain: true, title: bot?.name ?? "主聊天",
      ...(known ? { projectId: known.id, runtime: "sdk" as const } : {}) });
  }

  const previewByThread = useMemo(() => Object.fromEntries(chats.flatMap(thread => {
    if (!thread.team && !thread.botMain) return [];
    const id = thread.id;
    const state = runStateByThread[id];
    if (!state) return [];
    let cursor = state.transcript.length - 1;
    while (cursor >= 0) {
      const item = state.transcript[cursor];
      if (item.tone !== "subtle" && item.tone !== "tool" && item.text.trim()) break;
      cursor--;
    }
    const last = state.transcript[cursor];
    return last ? [[id, (last.author ? last.author + ": " : "") + last.text.replace(/\s+/gu, " ").slice(0, 40)] as const] : [];
  })), [chats, runStateByThread]);

  async function replyToItem(item: BotItem, text: string) {
    const botId = activeBot?.id;
    if (!botId || busy || waiting || team) return;
    const next = await updateItemStatus(botId, item.id, "active");
    setBotItems(current => ({ ...current, [botId]: next }));

    handleSubmit(text);
  }

  async function editMessage(message: TranscriptItem) {
    if (composerValue || composerReferences.length) {
      if (!(await confirmAction("用这条消息替换当前草稿和附件？"))) return;
    }
    setComposerValue(message.text);
    const restored = runState.transcript.indexOf(message) <= boundaryIndex ? []
      : (message.contextReferences ?? []).filter(item => !chatOnlyComposer || isPastedImage(item));
    setComposerReferences(current => [...current.filter(item => !composerReferences.includes(item)), ...restored]);
    document.querySelector<HTMLTextAreaElement>(".composer-stack textarea")?.focus();
  }

  const outbox = workspaceState.outbox?.[activeThreadId] ?? [];
  const permissionClient = runtime === "codex" ? codexRef.current : runtime === "agy" ? agyRef.current : clientRef.current;
  // Group, comparison and access-limited Bot runs keep the mode they were started with.
  const canSwitchPermission = runState.status === "running" && !team && !activeThread.comparison && !!activeCwd &&
    !activeBot?.noTools && !activeBot?.policy?.access &&
    typeof permissionClient.setPermissionMode === "function";

  async function changePermissionMode(permissionMode: PermissionMode) {
    setRunSettings(current => ({ ...current, permissionMode }));
    if (!canSwitchPermission) return;
    const threadId = activeThreadId;
    const note = (text: string) => updateRunStateFor(threadId, state => ({
      ...state, transcript: [...state.transcript, createMessage(text, undefined, "subtle")] }));
    try {
      if (!await permissionClient.setPermissionMode!(threadId, permissionMode)) return;
      // A backup-model retry rebuilds the run from this request.
      const request = liveRequests.current.get(threadId);
      if (request) request.permissionMode = permissionMode;
      note(`本轮权限已切换为「${PERMISSION_MODE_OPTIONS.find(mode => mode.value === permissionMode)?.label ?? permissionMode}」`);
    } catch (error) {
      note("切换权限失败，本轮仍按原模式运行：" + unknownErrorMessage(error, "未知错误"));
    }
  }

  const canSteer = runState.status === "running" && !team && botRuntime(activeBot, runtime) === "sdk" && typeof clientRef.current.sendPromptToThread === "function";
  const steerDraft = canSteer && !(chatOnlyComposer && composerReferences.some(isPastedImage));
  function changeQueue(edit:(items:typeof outbox)=>typeof outbox, threadId = activeThreadId) {
    setWorkspaceState(s=>({...s,outbox:{...s.outbox,[threadId]:edit(s.outbox?.[threadId]??[])}}));
  }
  function sendQueuedNow(item: QueuedPrompt) {
    const threadId = activeThreadId;
    changeQueue(items => items.filter(other => other !== item), threadId);
    const putBack = () => changeQueue(items => [item, ...items], threadId);
    void clientRef.current.sendPromptToThread?.(threadId, item.prompt)
      .then(sentId => sentId ? addSteeredMessage(threadId, item.prompt) : putBack())
      .catch(putBack);
  }
  function addSteeredMessage(threadId: string, prompt: string) {
    updateRunStateFor(threadId, previous => ({
      ...previous, transcript: [...previous.transcript, createUserMessage(prompt)], status: "running"
    }));
  }
  function submitComposer(interrupt?:boolean) {
    if (!busy || (interrupt && runState.status==="running")) return handleSubmit();
    const prompt = promptWithContext(composerValue.trim(),composerReferences);
    if (!prompt || waiting || runState.pendingApprovalId) return;
    const submittedThreadId = activeThreadId;
    const submittedCwd = activeCwd;
    setComposerValue(""); clearSent();
    // A steered message is text only, so one with an image waits its turn.
    if (!interrupt && steerDraft && clientRef.current.sendPromptToThread) {
      stickToBottomRef.current = true;
      setIsPinned(true);
      void clientRef.current.sendPromptToThread(submittedThreadId, prompt).then((sentId) => {
        if (sentId) {
          addSteeredMessage(submittedThreadId, prompt);
          return;
        }
        changeQueue(items => [...items, { prompt, cwd: submittedCwd }], submittedThreadId);
        setWorkspaceState(s => advance(s, waitingThreads, submittedThreadId));
      }).catch(() => {
        changeQueue(items => [...items, { prompt, cwd: submittedCwd }], submittedThreadId);
      });
      return;
    }
    changeQueue(items=>interrupt?[{prompt,cwd:submittedCwd},...items]:[...items,{prompt,cwd:submittedCwd}], submittedThreadId);
    if (interrupt) { handleCancelRun(); setWorkspaceState(s=>advance(s,waitingThreads,submittedThreadId)); }
  }

  function handleSubmit(override?: string, retry?: TranscriptItem) {
    const userText = (override ?? composerValue).trim();
    const prompt = promptWithContext(userText, retry ? retry.contextReferences ?? [] : composerReferences);
    if (emptyWorkspace || (chat?.botMain && !activeBot) || waiting || !prompt || runState.status === "queued" || runState.pendingApprovalId) return;
    const selected = selectedProfile;
    if (!team && runtime === "sdk" && /^https:\/\/open\.bigmodel\.cn(?:\/|$)/i.test(selected.baseUrl.trim()) && !selected.apiKey.trim()) {
      setKeyPrompt(selected.id);
      setIsModelSwitchOpen(true);
      return;
    }
    if (runState.status === "running") handleCancelRun();

    const submittedThreadId = activeThreadId;
    setPromptSuggestions(current => {
      if (!(submittedThreadId in current)) return current;
      const next = { ...current };
      delete next[submittedThreadId];
      return next;
    });
    const taskRun: TaskRun = {
      id: `run-${Date.now()}-${Math.random().toString(16).slice(2)}`,
      threadId: submittedThreadId,
      ...(activeThread.botId ? { botId: activeThread.botId } : {}),
      prompt,
      ...(activeCwd ? { cwd: activeCwd } : {}),
      ...(runState.sessionId ? { sessionId: runState.sessionId } : {}),
      status: "queued",
      createdAt: Date.now()
    };
    stickToBottomRef.current = true;
    setIsPinned(true);
    setWorkspaceState((state) => {
      const current = touchThread(state, submittedThreadId);
      const previous = current.runStateByThread[submittedThreadId] ?? emptyRunState;
      const thread = chat ?? findThread(current.projects, submittedThreadId);
      const firstLine = displayTextFromPrompt(prompt).split(/\r?\n/)[0].trim();
      const title = firstLine.length > 30 ? `${firstLine.slice(0, 30)}…` : firstLine;
      return {
        ...current,
        chats: thread.team && title && /^会话 [0-9]+$/.test(thread.title) && !previous.transcript.some(row => row.tone === "user")
          ? current.chats?.map(item => item.id === submittedThreadId ? { ...item, title } : item) : current.chats,
        projects: thread.title === "新对话" && title ? current.projects.map((project) => ({
          ...project,
          threads: project.threads.map((item) => item.id === submittedThreadId ? { ...item, title } : item)
        })) : current.projects,
        taskRunsById: { ...current.taskRunsById, [taskRun.id]: taskRun },
        runStateByThread: {
          ...current.runStateByThread,
          [submittedThreadId]: {
            transcript: [...previous.transcript, createUserMessage(prompt)],
            events: [],
            changedFiles: [],
            approval: "pending",
            pendingApprovalId: undefined,
            pendingApprovalMessage: undefined,
            pendingApprovalToolName: undefined,
            expandedFiles: false,
            selectedPatch: undefined,
            selectedPatchError: undefined,
            selectedPatchPath: undefined,
            status: "queued",
            error: undefined,
            mcpActivity: {}
          }
        }
      };
    });
    if (!retry) {
      setComposerValue("");
      clearSent();
    }
  }

  async function handleResume(task: TaskRun) {
    const thread=threads.find(t=>t.id===task.threadId);
    if (!thread || waitingThreads.has(thread.id)) return;
    const leave = thread.id!==activeThreadId ? leaveGuard() : undefined;
    if (leave && !(await leave)) return;
    const cwd=resumeCwd(thread);
    if (!canResume(task,thread,runStateByThread[thread.id],cwd)) return;
    setTab(undefined);
    stickToBottomRef.current=true;
    setIsPinned(true);
    setProgress(current=>({...current,[thread.id]:undefined}));
    setWorkspaceState(current=>resumeTurn(current,thread,task.id,cwd));
  }

  function handleCancelRun(activeThreadId = workspaceState.activeThreadId) {

    const activeTaskRun = Object.values(workspaceStateRef.current.taskRunsById)
      .find((taskRun) => taskRun.threadId === activeThreadId && (taskRun.status === "queued" || taskRun.status === "running"));
    if (!activeTaskRun) return;

    if (activeTaskRun.status === "queued") {
      taskQueueRef.current?.cancel(activeTaskRun.id);
      plans.current.delete(activeTaskRun.id);
      setProgress(current => ({ ...current, [activeThreadId]: undefined }));
    }
    if (activeTaskRun.status === "running") {
      streamControlRef.current.cancel(activeThreadId);
      const stoppedAt=Date.now();
      setProgress(current => {
        const value=current[activeThreadId];
        if(!value) return current;
        return {...current,[activeThreadId]:{...value,phase:"stopped",running:[],
          steps:value.steps.map(step=>step.startedAt && !step.finishedAt ? {...step,finishedAt:stoppedAt} : step)}};
      });
      void Promise.all([codexRef.current.cancel?.(activeThreadId),agyRef.current.cancel?.(activeThreadId),clientRef.current.cancel?.(activeThreadId)])
        .catch(error => console.warn("停止请求失败", error));
    }
    setStreamPhaseByThread((current) => ({ ...current, [activeThreadId]: "idle" }));
    setWorkspaceState((current) => {
      const previous = current.runStateByThread[activeThreadId] ?? emptyRunState;
      const currentTaskRun = current.taskRunsById[activeTaskRun.id];
      return {
        ...touchThread(current, activeThreadId),
        taskRunsById: currentTaskRun ? {
          ...current.taskRunsById,
          [activeTaskRun.id]: { ...currentTaskRun, status: "cancelled", completedAt: Date.now() }
        } : current.taskRunsById,
        runStateByThread: {
          ...current.runStateByThread,
          [activeThreadId]: expireApprovals({
            ...previous,
            transcript: [...previous.transcript, { ...createMessage("运行已取消。"), tone: "subtle" }],
            status: "cancelled"
          })
        }
      };
    });
  }

  async function handleNewThread(projectId = activeProject.id, patch: Partial<ThreadItem> = {}) {
    const leave = leaveGuard();
    if (leave && !(await leave)) return;
    setNavOpen(false);
    setTab(undefined);
    const project = projects.find((item) => item.id === projectId);
    if (!project?.path) {
      void handleOpenProject();
      return;
    }

    // A patch asks for a particular kind of chat; a plain "new chat" can reuse an untouched one.
    const empty = Object.keys(patch).length ? undefined : findEmptyThread(project, workspaceStateRef.current);
    if (empty) {
      setWorkspaceState(current => ({
        ...current,
        activeThreadId: empty.id,
        projects: current.projects.map(item => item.id !== projectId ? item : {
          ...item, threads: item.threads.map((thread): ThreadItem => ({ ...thread, status: thread.id === empty.id ? "active" : "idle" }))
        })
      }));
      return;
    }

    const newThreadId = `thread-local-${Date.now()}`;
    const newThread: ThreadItem = {
      id: newThreadId,
      title: "新对话",
      age: "刚刚",
      updatedAt: Date.now(),
      status: "active",
      ...patch
    };

    setWorkspaceState((current) => ({
      ...current,
      projects: current.projects.map((project): Project => {
        if (project.id !== projectId) return project;
        return {
          ...project,
          threads: [newThread, ...project.threads.map((thread): ThreadItem => ({ ...thread, status: "idle" }))]
        };
      }),
      activeThreadId: newThreadId,
      runStateByThread: {
        ...current.runStateByThread,
        [newThreadId]: {
          transcript: [],
          events: [],
          changedFiles: [],
          approval: "pending",
          expandedFiles: false,
          status: "idle"
        }
      }
    }));
  }

  async function handleNewIsolatedTask(projectId = activeProject.id) {
    const leave = leaveGuard();
    if (leave && !(await leave)) return;
    setTab(undefined);
    const project = projects.find((item) => item.id === projectId);
    const sourceCwd = trimmedOrUndefined(project?.path ?? "");
    if (!sourceCwd) {
      void handleOpenProject();
      return;
    }

    const newThreadId = `task-${Date.now()}`;
    try {
      const worktree = await createTaskWorktree(sourceCwd, newThreadId);
      const newThread: ThreadItem = {
        id: newThreadId,
        title: "隔离任务",
        age: "刚刚",
        updatedAt: Date.now(),
        status: "active",
        cwd: worktree.cwd,
        branch: worktree.branch,
        workspaceMode: "isolated"
      };
      setWorkspaceState((current) => ({
        ...current,
        activeThreadId: newThreadId,
        projects: current.projects.map((project) => project.id === projectId ? {
          ...project,
          threads: [newThread, ...project.threads.map((thread): ThreadItem => ({ ...thread, status: "idle" }))]
        } : project),
        runStateByThread: {
          ...current.runStateByThread,
          [newThreadId]: {
            transcript: [createMessage(`已创建隔离工作区：${worktree.cwd}`)],
            events: [],
            changedFiles: [],
            approval: "pending",
            expandedFiles: false,
            status: "idle"
          }
        }
      }));
    } catch (error) {
      updateRunState((state) => applyAgentEvent(state, {
        type: "error",
        message: unknownErrorMessage(error, "创建隔离工作区失败")
      }));
    }
  }

  async function handleProjectAction(action: ProjectAction | {type:"delete"; id:string}) {
    const apply = (state:WorkspaceState) => action.type === "delete"
      ? deleteProject(state,action.id,waitingThreads) : changeProject(state,action,waitingThreads);
    const next = apply(workspaceState);
    if (next === workspaceState) return;
    const leave = next.activeThreadId !== activeThreadId ? leaveGuard() : undefined;
    if (leave && !(await leave)) return;
    if (action.type === "archive" || action.type === "delete") {
      if (action.type === "delete") clearSessionViews(new Set(projects.find(p=>p.id===action.id)?.threads.map(t=>t.id)));
      const detached = chats.filter(item => item.projectId === action.id);
      if (detached.length) {
        setAttachments(current => {
          const next = { ...current };
          for (const item of detached) delete next[item.id];
          return next;
        });
        if (chat?.projectId === action.id) { setPreview(undefined); setPanel(current => ({ ...current, open: false })); }
      }
    }
    if (next.activeThreadId !== activeThreadId) {
      setPreview(undefined);
      setPanel(current => ({ ...current, open: false }));
      setIsModelSwitchOpen(false);
      const selected = next.projects.find(project => project.threads.some(thread => thread.id === next.activeThreadId));
      setRunSettings(current => ({ ...current, cwd: selected?.path ?? "" }));
      setNavOpen(false);
    }
    saveProjectImmediately.current = true;
    setWorkspaceState(apply);
  }

  async function handleSelectProject(projectId: string) {
    const project = projects.find((item) => item.id === projectId);
    const nextThreadId = project?.lastThreadId ?? project?.threads[0]?.id;
    if (!project || !nextThreadId) return;
    const leave = nextThreadId!==activeThreadId ? leaveGuard() : undefined;
    if (leave && !(await leave)) return;
    setTab(undefined);

    if (project.path) {
      setRunSettings((current) => ({ ...current, cwd: project.path ?? current.cwd }));
    }

    setWorkspaceState((current) => ({
      ...current,
      activeThreadId: nextThreadId,
      projects: current.projects.map((item): Project => ({
        ...item,
        threads: item.threads.map((thread, index): ThreadItem => ({
          ...thread,
          status: item.id === projectId && thread.id === nextThreadId ? "active" : "idle"
        }))
      }))
    }));
  }

  function linkChatProject(project?: Project) {
    if (!chat || busy || waiting || project?.id === linked?.id) return;
    if (project) {
      setWorkspaceState(current => ({ ...current,
        projects: current.projects.some(item => item.id === project.id)
          ? current.projects.map(item => item.id === project.id ? { ...item, archived: false } : item)
          : [project, ...current.projects]
      }));
    }
    setPreview(undefined);
    setPanel(current => ({ ...current, open: false }));
    saveProjectImmediately.current = true;
    configureThread({ projectId: project?.id, runtime: project ? runtime : "sdk" },
      project ? "已关联 " + project.name : "已取消项目关联");
  }

  function handleOpenProject() {
    return chooseProjectFolder(false);
  }

  async function applyProjectPath(rawPath: string, forChat: boolean) {
    const trimmed = rawPath.trim();
    const selected = trimmed.length > 1 ? trimmed.replace(/[\\/]+$/, "") : trimmed;
    if (!selected) return;
    const leave = forChat ? undefined : leaveGuard();
    if (leave && !(await leave)) return;

    const currentProjects = workspaceStateRef.current.projects;
    const name = projectNameFromPath(selected);
    const existingProject = currentProjects.find((project) => project.path === selected);
    const baseId = projectIdFromPath(selected);
    const projectId = currentProjects.some(item => item.id === baseId) ? "project-" + crypto.randomUUID() : baseId;
    if (forChat) {
      const current = workspaceStateRef.current;
      const status = current.runStateByThread[activeThreadId]?.status;
      if (current.activeThreadId !== activeThreadId || status === "queued" || status === "running") return;
      linkChatProject(existingProject ?? {
        id: projectId, name, path: selected,
        threads: [{ id: crypto.randomUUID(), title: "新对话", age: "刚刚", updatedAt: Date.now(), status: "idle" }]
      });
      return;
    }
    if (existingProject?.archived) {
      setIsSettingsOpen(false);
      handleProjectAction({type: "restore", id: existingProject.id});
      return;
    }
    const nextThreadId = existingProject?.lastThreadId ?? existingProject?.threads[0]?.id ?? `thread-local-${Date.now()}`;
    const newThread: ThreadItem = {
      id: nextThreadId,
      title: "新对话",
      age: "刚刚",
      updatedAt: Date.now(),
      status: "active"
    };

    setIsSettingsOpen(false);
    saveProjectImmediately.current = true;
    setRunSettings((current) => ({ ...current, cwd: selected }));
    setWorkspaceState((current) => {
      const hasProject = current.projects.some((project) => project.path === selected);
      if (hasProject) {
        return {
          ...current,
          activeThreadId: nextThreadId,
          projects: current.projects.map((project) => ({
            ...project,
            threads: project.threads.map((thread): ThreadItem => ({
              ...thread,
              status: project.path === selected && thread.id === nextThreadId ? "active" : "idle"
            }))
          }))
        };
      }

      return {
        ...current,
        activeThreadId: nextThreadId,
        projects: [
          {
            id: projectId,
            name,
            path: selected,
            threads: [newThread]
          },
          ...current.projects.map((project): Project => ({
            ...project,
            threads: project.threads.map((thread): ThreadItem => ({ ...thread, status: "idle" }))
          }))
        ],
        runStateByThread: {
          ...current.runStateByThread,
          [nextThreadId]: current.runStateByThread[nextThreadId] ?? {
            transcript: [createMessage(`已打开项目：${selected}`)],
            events: [],
            changedFiles: [],
            approval: "pending",
            expandedFiles: false,
            status: "idle"
          }
        }
      };
    });
  }

  async function chooseProjectFolder(forChat: boolean) {
    try {
      const { open } = await import("@tauri-apps/plugin-dialog");
      const selected = selectedDialogPath(await open({
        directory: true,
        multiple: false,
        title: forChat ? "选择要关联的项目文件夹" : "打开项目文件夹"
      }));
      if (!selected) return;
      applyProjectPath(selected, forChat);
    } catch (error) {
      setManualProjectPath(runSettingsRef.current.cwd || "");
      setManualProjectTarget({ forChat, error: unknownErrorMessage(error, "系统文件夹选择器不可用，请手动输入项目目录路径") });
    }
  }

  function handleAddContext(reference: string) {
    const trimmedReference = reference.trim();
    if (!trimmedReference) return;
    setComposerReferences((current) => {
      if (current.includes(trimmedReference)) return current;
      return [...current, trimmedReference];
    });
  }

  function handleRemoveContext(reference: string) {
    setComposerReferences((current) => current.filter((item) => item !== reference));
  }

  async function handleApprovalDecisionFor(threadId: string, approvalId: string | undefined, behavior: "allow" | "deny", autoNote?: string) {
    const currentRun = workspaceStateRef.current.runStateByThread[threadId];
    if (currentRun?.approvalActionPending) return;

    updateRunStateFor(threadId, (state) => ({
      ...state,
      approvalActionPending: true,
      approvalActionError: undefined,
      approvalActionStalled: undefined
    }));

    if (approvalId) {
      try {
        const approveClient = approvalId.startsWith("agy:") ? agyRef.current : clientRef.current;
        await withTimeout(
          approveClient.approve?.({
            type: "approval_decision",
            approvalId,
            behavior
          }) ?? Promise.resolve(),
          APPROVAL_DECISION_TIMEOUT_MS,
          APPROVAL_DECISION_TIMEOUT_MESSAGE
        );
      } catch (error) {
        // A timeout means the decision may already be on the sidecar; a rejection means it is not.
        const stalled = error instanceof Error && error.message === APPROVAL_DECISION_TIMEOUT_MESSAGE;
        updateRunStateFor(threadId, (state) => ({
          ...state,
          approvalActionPending: false,
          approvalActionStalled: stalled,
          approvalActionError: stalled
            ? APPROVAL_DECISION_STALLED_MESSAGE
            : unknownErrorMessage(error, "审批提交失败")
        }));
        return;
      }
    }
    updateRunStateFor(threadId, (state) => {
      const resolved = approvalId ? resolveApproval(state, approvalId, behavior === "allow" ? "allowed" : "denied") : state;
      return {
        ...resolved,
        ...(autoNote ? { transcript: [...resolved.transcript, createMessage(autoNote, undefined, "subtle")] } : {}),
        approvalActionPending: false,
        approvalActionError: undefined,
        approvalActionStalled: undefined
      };
    });
  }

  async function handleApprovalDecision(behavior: "allow" | "deny") {
    await handleApprovalDecisionFor(activeThreadId, runState.pendingApprovalId, behavior);
  }

  function handleAllowSessionApproval() {
    const sig = approvalSignature(runState.pendingApprovalToolName, runState.pendingApprovalInput);
    if (sig) {
      const set = sessionAllowlistRef.current.get(activeThreadId) ?? new Set<string>();
      set.add(sig);
      sessionAllowlistRef.current.set(activeThreadId, set);
    }
    void handleApprovalDecision("allow");
  }

  useEffect(() => {
    for (const [threadId, state] of Object.entries(runStateByThread)) {
      if (!state.pendingApprovalId || state.approvalActionPending || state.approvalActionStalled) continue;
      const allowed = sessionAllowlistRef.current.get(threadId);
      if (!allowed?.size) continue;
      const sig = approvalSignature(state.pendingApprovalToolName, state.pendingApprovalInput);
      if (sig && allowed.has(sig)) {
        void handleApprovalDecisionFor(
          threadId,
          state.pendingApprovalId,
          "allow",
          `已按本会话白名单自动允许 · ${approvalSignatureLabel(sig)}`
        );
      }
    }
  }, [runStateByThread]);

  function handleReviewChanges() {
    updateRunState((state) => ({
      ...state,
      approval: "approved",
      approvalActionError: undefined
    }));
  }

  async function handleSelectChangedFile(file: ChangedFile) {
    const cwd = activeCwd;
    if (!cwd) return;
    const selectedThreadId = activeThreadId;
    updateRunState((state) => ({
      ...state,
      selectedPatchPath: file.path,
      selectedPatch: undefined,
      selectedPatchError: undefined
    }));

    try {
      const patch = await loadGitFilePatch(cwd, file.path, file.status);
      updateRunStateFor(selectedThreadId, state => state.selectedPatchPath !== file.path ? state : {
        ...state,
        selectedPatch: patch.sections.length > 0
          ? patch
          : { sections: [{ title: "变更", patch: "这个文件当前没有可显示的 patch。" }] },
        selectedPatchError: undefined
      });
    } catch (error) {
      updateRunStateFor(selectedThreadId, state => state.selectedPatchPath !== file.path ? state : {
        ...state,
        selectedPatch: undefined,
        selectedPatchError: error instanceof TypeError && !isTauriRuntime()
          ? "请在 Botyard 桌面端查看本地文件变更。"
          : unknownErrorMessage(error, "无法读取文件 patch")
      });
    }
  }

  async function restoreTurn(task:TaskRun) {
    if (Object.values(workspaceState.taskRunsById).some(t=>t.cwd===task.cwd && ["running","queued"].includes(t.status))) return window.alert("该目录仍有运行中或排队中的任务。");
    if(!task.cwd || !task.checkpoint || !(await confirmAction("回退本轮文件和暂存区变更？后续改动存在时会拒绝回退。"))) return;
    try {
      await restoreCheckpoint(task.cwd,task.checkpoint);
      const changedFiles=await loadGitDiffSummary(task.cwd);
      setWorkspaceState(s=>{
        const run=s.runStateByThread[task.threadId];
        return {...s,taskRunsById:{...s.taskRunsById,[task.id]:{...task,checkpoint:undefined,recoveryBlocked:true}},
          runStateByThread:{...s.runStateByThread,[task.threadId]:{...run,changedFiles,
            approval: changedFiles.length === 0 ? "reverted" : "pending",
            selectedPatch:undefined,selectedPatchPath:undefined,selectedPatchError:undefined,
            sessionId:undefined,contextUsage:undefined,transcript:[...run.transcript,createMessage("已回退本轮文件变更",undefined,"subtle")]}}};
      });
      jumpTo(task.threadId);
    } catch(error) {window.alert(String(error));}

  }

  async function handleRestoreChanges() {
    if (activeTaskRun?.checkpoint && canRestoreChanges) return restoreTurn(activeTaskRun);
    const cwd = activeCwd;
    if (!canRestoreChanges || !cwd || runState.changedFiles.length === 0) return;
    if (!(await confirmAction(`将恢复 ${runState.changedFiles.length} 个文件到 HEAD，已暂存和未暂存改动都会丢失。是否继续？`))) return;

    try {
      await restoreGitChanges(cwd, runState.changedFiles);
      updateRunState((state) => ({
        ...state,
        transcript: [...state.transcript, { ...createMessage("已恢复这组 Git 变更。"), tone: "subtle" }],
        changedFiles: [],
        approval: "reverted",
        selectedPatch: undefined,
        selectedPatchError: undefined,
        selectedPatchPath: undefined
      }));
    } catch (error) {
      updateRunState((state) => applyAgentEvent(state, {
        type: "error",
        message: unknownErrorMessage(error, "恢复 Git 变更失败")
      }));
    }
  }

  async function handleRestoreSingleFile(file: ChangedFile) {
    const cwd = activeCwd;
    if (!canRestoreChanges || !cwd) return;
    if (!(await confirmAction(`将恢复 ${file.path} 到 HEAD，该文件的已暂存和未暂存改动都会丢失。是否继续？`))) return;

    try {
      await restoreGitChanges(cwd, [file]);
      const nextFiles = await loadGitDiffSummary(cwd);
      updateRunState((state) => {
        const stillSelected = state.selectedPatchPath && nextFiles.some((item) => item.path === state.selectedPatchPath);
        return {
          ...state,
          transcript: [...state.transcript, { ...createMessage(`已撤销 ${file.path} 的变更。`), tone: "subtle" }],
          changedFiles: nextFiles,
          approval: nextFiles.length === 0 ? "reverted" : state.approval,
          selectedPatch: stillSelected ? state.selectedPatch : undefined,
          selectedPatchError: stillSelected ? state.selectedPatchError : undefined,
          selectedPatchPath: stillSelected ? state.selectedPatchPath : undefined
        };
      });
    } catch (error) {
      updateRunState((state) => applyAgentEvent(state, {
        type: "error",
        message: unknownErrorMessage(error, `恢复 ${file.path} 失败`)
      }));
    }
  }

  async function handleCommitChanges(message: string) {
    const cwd = activeCwd;
    if (!cwd || busy) return;
    const listedPaths = runState.changedFiles.map(file => file.path);
    const summary = await commitGitChanges(cwd, message, listedPaths);
    let nextFiles = await loadGitDiffSummary(cwd);
    if (activeThread.workspaceMode !== "isolated") {
      // Committing must not pull the user's other changes into the card.
      const listed = new Set(listedPaths);
      nextFiles = nextFiles.filter(file => listed.has(file.path));
    }
    updateRunState(state => ({
      ...state,
      transcript: [...state.transcript, createMessage(summary, undefined, "subtle")],
      changedFiles: nextFiles,
      approval: nextFiles.length === 0 ? "approved" : state.approval,
      selectedPatch: undefined,
      selectedPatchError: undefined,
      selectedPatchPath: undefined
    }));
  }

  async function handleMergeWorktree(cleanup: boolean) {
    const cwd = activeCwd;
    if (!cwd || busy || activeThread.workspaceMode !== "isolated") return;
    const summary = await mergeTaskWorktree(cwd, cleanup);
    const nextFiles = cleanup ? [] : await loadGitDiffSummary(cwd);
    setWorkspaceState(current => {
      const previous = current.runStateByThread[activeThreadId] ?? emptyRunState;
      return {
        ...current,
        projects: cleanup ? current.projects.map(project => ({
          ...project,
          threads: project.threads.map(thread => thread.id === activeThreadId
            ? { ...thread, cwd: undefined, branch: undefined, workspaceMode: undefined }
            : thread)
        })) : current.projects,
        runStateByThread: {
          ...current.runStateByThread,
          [activeThreadId]: {
            ...previous,
            transcript: [...previous.transcript, createMessage(summary, undefined, "subtle")],
            changedFiles: nextFiles,
            approval: "approved",
            selectedPatch: undefined,
            selectedPatchError: undefined,
            selectedPatchPath: undefined
          }
        }
      };
    });
  }

  async function handleCleanupWorktree() {
    const cwd = activeCwd;
    if (!cwd || busy || activeThread.workspaceMode !== "isolated") return;
    if (!(await confirmAction("将强制删除当前隔离工作树目录（未合并的改动会丢失），确定继续？"))) return;
    await removeTaskWorktree(cwd);
    setWorkspaceState(current => {
      const previous = current.runStateByThread[activeThreadId] ?? emptyRunState;
      return {
        ...current,
        projects: current.projects.map(project => ({
          ...project,
          threads: project.threads.map(thread => thread.id === activeThreadId
            ? { ...thread, cwd: undefined, branch: undefined, workspaceMode: undefined }
            : thread)
        })),
        runStateByThread: {
          ...current.runStateByThread,
          [activeThreadId]: {
            ...previous,
            transcript: [...previous.transcript, createMessage("已清理隔离任务工作树。", undefined, "subtle")],
            changedFiles: [],
            selectedPatch: undefined,
            selectedPatchError: undefined,
            selectedPatchPath: undefined
          }
        }
      };
    });
  }

  function updateAutomations(next: AutomationRule[] | ((prev: AutomationRule[]) => AutomationRule[])) {
    setAutomations(prev => {
      const resolved = typeof next === "function" ? next(prev) : next;
      saveAutomations(resolved);
      return resolved;
    });
  }

  const runAutomationRule = useStableCallback((rule: AutomationRule) => {
    if (isRuleProjectUnavailable(rule, projects)) {
      updateAutomations(prev => markRuleProjectUnavailable(prev, rule.id));
      return;
    }
    const now = Date.now();
    const targetProject = rule.projectId
      ? projects.find(p => p.id === rule.projectId)
      : projects.find(p => !p.archived && p.path);
    const cwd = targetProject?.path;
    const threadId = `auto-thread-${now}-${Math.random().toString(16).slice(2, 6)}`;
    const newThread: ThreadItem = {
      id: threadId,
      title: `定时 · ${rule.name}`,
      age: "刚刚",
      updatedAt: now,
      status: "idle",
      ...(rule.botId ? { botId: rule.botId } : {}),
      ...(targetProject ? { projectId: targetProject.id } : {})
    };
    setWorkspaceState(current => {
      const withThread: WorkspaceState = targetProject ? {
        ...current,
        projects: current.projects.map(p => p.id === targetProject.id ? { ...p, threads: [newThread, ...p.threads] } : p),
        runStateByThread: { ...current.runStateByThread, [threadId]: { ...emptyRunState, transcript: [] } }
      } : {
        ...current,
        chats: [newThread, ...(current.chats ?? [])],
        runStateByThread: { ...current.runStateByThread, [threadId]: { ...emptyRunState, transcript: [] } }
      };
      return enqueueTurn(withThread, newThread, rule.prompt, cwd);
    });
    updateAutomations(prev => markRuleRan(prev, rule.id, now));
  });

  useEffect(() => {
    if (!workspaceReady || automations.length === 0) return;
    const check = () => {
      const now = Date.now();
      for (const rule of automations) {
        if (isRuleDue(rule, now)) {
          runAutomationRule(rule);
        }
      }
    };
    const timer = window.setInterval(check, 30_000);
    return () => window.clearInterval(timer);
  }, [workspaceReady, automations, runAutomationRule]);

  useEffect(() => {
    const onTerminalShortcut = (event: KeyboardEvent) => {
      if (event.ctrlKey && !event.metaKey && !event.altKey && event.key === "`" && activeCwd) {
        event.preventDefault();
        toggleTerminal();
      }
    };
    window.addEventListener("keydown", onTerminalShortcut);
    return () => window.removeEventListener("keydown", onTerminalShortcut);
  }, [activeCwd, panelVisible, !!activePreview, displayedTab]);

  async function handleRefreshChanges() {
    const cwd = activeCwd;
    if (!cwd || busy) return;
    const selectedThreadId = activeThreadId;
    let nextFiles = await loadGitDiffSummary(cwd);
    if (activeThread.workspaceMode !== "isolated") {
      // Refreshing must not pull the user's earlier changes back into the card.
      const listed = new Set(workspaceStateRef.current.runStateByThread[selectedThreadId]?.changedFiles.map(file => file.path));
      nextFiles = nextFiles.filter(file => listed.has(file.path));
    }
    const currentSelected = workspaceStateRef.current.runStateByThread[selectedThreadId]?.selectedPatchPath;
    const matched = currentSelected ? nextFiles.find((file) => file.path === currentSelected) : undefined;
    setWorkspaceState((current) => {
      const previous = current.runStateByThread[selectedThreadId] ?? emptyRunState;
      return {
        ...current,
        runStateByThread: {
          ...current.runStateByThread,
          [selectedThreadId]: {
            ...previous,
            changedFiles: nextFiles,
            ...(matched ? {} : { selectedPatch: undefined, selectedPatchError: undefined, selectedPatchPath: undefined })
          }
        }
      };
    });
    if (matched) {
      await handleSelectChangedFile(matched);
    }
  }

  function closePatch() {
    updateRunState(state => ({
      ...state,
      selectedPatch: undefined,
      selectedPatchError: undefined,
      selectedPatchPath: undefined
    }));
  }

  /** The single entry point for panel state changes: resolves tab fallbacks, keeps the diff
   *  patch selection in sync with whether "changes" is actually shown, and clears any preview. */
  function applyPanel(next: PanelState) {
    const wasChanges = panelVisible && !activePreview && displayedTab === "changes";
    const nextDisplayed = resolveTab(panelTabsList, next.tab);
    const willShowChanges = next.open && !emptyWorkspace && nextDisplayed === "changes";
    if (wasChanges && !willShowChanges) closePatch();
    if (willShowChanges && runState.changedFiles.length && !runState.selectedPatchPath) {
      void handleSelectChangedFile(runState.changedFiles[0]);
    }
    setPreview(undefined);
    setPanel(next);
  }

  function openPanel(tab: PanelTab) {
    if (panelVisible && !activePreview && displayedTab === tab) return;
    whenLeaving(() => applyPanel({ open: true, tab }));
  }

  function closePanel() {
    if (!panel.open && !activePreview) return;
    whenLeaving(() => applyPanel({ ...panel, open: false }));
  }

  function togglePanel() {
    if (panelVisible || activePreview) closePanel();
    else openPanel(resolveTab(panelTabsList, panel.tab));
  }

  function toggleTerminal() {
    if (!activeCwd) return;
    if (panelVisible && !activePreview && displayedTab === "terminal") closePanel();
    else openPanel("terminal");
  }

  function closePreview() {
    setPreview(undefined);
  }

  function handleToggleFileEditor() {
    if (panelVisible && (activePreview || displayedTab === "files")) closePanel();
    else openPanel("files");
  }

  function handleToggleRunDetails(open = !(panelVisible && !activePreview && displayedTab === "run")) {
    if (open) openPanel("run"); else closePanel();
  }

  useWorkbenchShortcuts({
    palette: () => { setSearchInitialQuery(undefined); setSearchOpen(true); },
    newChat: newSession,
    settings: () => setIsSettingsOpen(value => !value),
    sidebar: toggleSidebar,
    panel: togglePanel,
    details: () => void handleToggleRunDetails()
  });
  const threads=[...projects.flatMap(p=>p.threads),...chats];
  const threadActivity: Record<string, string> = {};
  for (const { id } of threads) {
    const run = runStateByThread[id];
    if (run?.pendingApprovalId) threadActivity[id] = "待审批";
    else if (waitingThreads.has(id)) threadActivity[id] = "待确认";
    else if (run?.status === "error") threadActivity[id] = "失败";
    else if (run?.status === "running") threadActivity[id] = "运行中";
    else if (run?.status === "queued") threadActivity[id] = "排队中";
  }
  function resumeCwd(thread:ThreadItem) {
    const project=projects.find(p=>p.threads.includes(thread)||p.id===thread.projectId);
    if (!project && chats.includes(thread)) return undefined;
    return trimmedOrUndefined(thread.cwd ?? project?.path ?? runSettings.cwd);
  }
  const resumable=!busy && !waiting && activeTaskRun && canResume(activeTaskRun,activeThread,runState,activeCwd)
    ? activeTaskRun : undefined;
  function jumpTo(threadId:string,index?:number) {
    setTab(undefined); setIsSettingsOpen(false);
    if(index!==undefined) {
      loadedPages.current.set(threadId,Math.max(0,index-12));
      setSearchRevision(n=>n+1);
      setJump({threadId,index});
    }
    selectConversation(threadId);
  }

  const boundaryIndex = activeThread.contextStart ? runState.transcript.findIndex(row => row.id === activeThread.contextStart) : -1;
  const lastPrompt = !busy && !waiting && activeTaskRun && runState.transcript.some((message, index) => index > boundaryIndex && message.tone === "user")
    ? createUserMessage(activeTaskRun.prompt) : undefined;
  const modelDetail = runtime === "codex" ? "Codex · " + (activeBot?.policy?.codexModel || workspaceState.codexModel || codexDefault || "默认")
    : runtime === "agy" ? "Antigravity · " + (workspaceState.agyModel || "默认")
    : "SDK · " + (activeBot?.sdkModel || selectedProfile.model || displayModel);
  // Stable identities: with a new function each render, every keystroke and streamed batch would re-render all messages.
  const previousApprovalsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const currentIds = new Set<string>();
    let hasNewApproval = false;
    for (const state of Object.values(runStateByThread)) {
      if (state.pendingApprovalId) {
        currentIds.add(state.pendingApprovalId);
        if (!previousApprovalsRef.current.has(state.pendingApprovalId)) {
          hasNewApproval = true;
        }
      }
    }
    previousApprovalsRef.current = currentIds;
    if (hasNewApproval && getSoundNotifyEnabled()) {
      playNotificationChime("attention");
    }
  }, [runStateByThread]);

  const stableEditMessage = useStableCallback(editMessage);
  const retryLastPrompt = useStableCallback(() => { if (lastPrompt) handleSubmit(lastPrompt.text, lastPrompt); });
  const failoverProfile = runtime === "sdk" && selectedProfile.failoverId
    ? runSettings.modelProfiles.find(item => item.id === selectedProfile.failoverId && item.id !== selectedProfile.id)
    : undefined;
  const switchModelLabel = failoverProfile
    ? `改用 ${failoverProfile.name.trim() || failoverProfile.model.trim() || "备用配置"} 继续`
    : "换模型继续";
  const switchModelAndRetry = useStableCallback(() => {
    if (!lastPrompt) return;
    if (failoverProfile) {
      const nextSettings = selectProfile(runSettingsRef.current, failoverProfile.id);
      runSettingsRef.current = nextSettings;
      setRunSettings(nextSettings);
      handleSubmit(lastPrompt.text, lastPrompt);
      return;
    }
    retryAfterModelSwitchRef.current = true;
    setIsModelSwitchOpen(true);
  });
  const quoteToComposer = useStableCallback((quoted: string) => {
    setComposerValue(composerValue.trim() ? `${composerValue.trimEnd()}\n\n${quoted}` : quoted);
    window.requestAnimationFrame(() => {
      const input = document.querySelector<HTMLTextAreaElement>(".thread-view .composer-stack .composer textarea");
      if (!input) return;
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    });
  });
  const launchDirectoryAction = useStableCallback((cwd: string | undefined, action: "terminal" | "editor" | "finder") => {
    if (!cwd) return;
    const task = action === "terminal"
      ? openInTerminal(cwd)
      : action === "editor"
        ? openWorkspaceInEditor(cwd)
        : revealDirectory(cwd);
    void task.catch(error => {
      const message = error instanceof TypeError && !isTauriRuntime()
        ? "请在 Botyard 桌面端打开本地终端或编辑器。"
        : String(error);
      window.alert(message);
    });
  });
  async function forkConversation(source: ThreadItem, index: number) {
    const leave = leaveGuard();
    if (leave && !(await leave)) return;
    const project = projects.find(p => p.threads.includes(source) || p.id === source.projectId);
    const transcript = (runStateByThread[source.id]?.transcript ?? []).slice(0, index + 1);
    const id = crypto.randomUUID();
    const boundary = transcript.findIndex(row => row.id === source.contextStart);
    const summary = transcript
      .slice(boundary + 1)
      .filter(row => row.tone !== "tool")
      .map(row => (row.tone === "user" ? "用户" : "助手") + "：" + row.text)
      .join("\n")
      .slice(-12000);
    const thread: ThreadItem = {
      ...source,
      id,
      title: "分支 · " + source.title,
      age: "刚刚",
      updatedAt: Date.now(),
      comparison: undefined,
      contextStart: transcript.at(-1)?.id,
      summary
    };
    if (chats.includes(source)) {
      thread.groupId = source.groupId ?? source.id;
      thread.botMain = source.botMain;
    }
    setWorkspaceState(s => ({
      ...s,
      activeThreadId: id,
      ...(chats.includes(source)
        ? { chats: [thread, ...(s.chats ?? [])] }
        : { projects: s.projects.map(p => p.id === project?.id ? { ...p, threads: [thread, ...p.threads] } : p) }),
      runStateByThread: { ...s.runStateByThread, [id]: { ...emptyRunState, transcript } }
    }));
    setTab(undefined);
  }
  const forkActiveMessage = useStableCallback((index: number) => { void forkConversation(activeThread, index); });
  const jumpInActiveThread = useStableCallback((index: number) => {
    const loaded = loadedPages.current.get(activeThreadId);
    const first = Math.min(loaded ?? Infinity, Math.max(0, runState.transcript.length - 80));
    if (index < first) {
      loadedPages.current.set(activeThreadId, Math.max(0, index - 12));
      setSearchRevision(n => n + 1);
      setJump({ threadId: activeThreadId, index });
      return;
    }
    const node = conversationRef.current?.querySelector<HTMLElement>(`[data-message-index="${index}"]`);
    node?.scrollIntoView?.({ behavior: "smooth", block: "center" });
    setJump({ threadId: activeThreadId, index });
  });
  const showRunDetails = useStableCallback(() => { void handleToggleRunDetails(true); });
  const rememberPage = useStableCallback((first: number) => { loadedPages.current.set(activeThreadId, first); });
  const openFilePreview = useStableCallback((ref: FileReference) => {
    whenLeaving(() => {
      applyPanel({ open: true, tab: "files" });
      setPreview({ threadId: activeThreadId, fileRef: { ...ref, knownPath: findReadPath(runState.transcript, ref.path, activeCwd) } });
    });
  });
  const welcome = runState.status === "idle" && runState.transcript.length <= 1 && !runState.transcript.some(item => item.tone === "user");
  const currentBranch = useGitBranch(activeCwd, activeThread.branch);
  const botPicker = !team && <BotPicker {...pickerProps} activeId={activeBot?.id ?? ""}
    label={activeBot ? undefined : "切换 Bot"} disabled={busy}
    onSelect={id => chat && !id ? handleNewThread() : whenLeaving(() => chat ? openBot(id) : bindBot(id))} />;
  const panelBadges = { todo: !team && activeBot ? needsYouByBot[activeBot.id] : 0, changes: runState.changedFiles.length };
  const activity = <button type="button" className={`panel-toggle-btn ${panelVisible ? "active" : ""}`}
    aria-pressed={panelVisible} aria-label="右侧面板" title="右侧面板" onClick={togglePanel}>
    <FileDiffIcon size={16} aria-hidden="true" />
    <span className="activity-status">{runState.status === "idle" ? "子任务" : getStatusLabel(runState.status)}</span>
    {!!panelBadges.todo && <em className="rail-badge">{panelBadges.todo}</em>}
  </button>;
  if (!dirtyFile) editorCwd.current = activeCwd ?? "";
  const changes = runState.changedFiles.length > 0 && (
    <DiffCard
      docked={changesDocked} branch={currentBranch}
      onDock={changesDocked ? undefined : () => openPanel("changes")}
      approval={runState.approval}
      changedFiles={runState.changedFiles}
      expanded={runState.expandedFiles}
      checkpoint={!!activeTaskRun?.checkpoint}
      cumulative={activeThread.workspaceMode === "isolated"}
      revertDisabled={!canRestoreChanges}
      selectedPatch={runState.selectedPatch}
      selectedPatchError={runState.selectedPatchError}
      selectedPatchPath={runState.selectedPatchPath}
      onReview={handleReviewChanges}
      onSelectFile={(file) => { void handleSelectChangedFile(file); }}
      onClosePatch={closePatch}
      onRevert={() => { void handleRestoreChanges(); }}
      onRevertFile={(file) => { void handleRestoreSingleFile(file); }}
      onRefresh={() => { void handleRefreshChanges(); }}
      onCommit={activeCwd && !busy ? handleCommitChanges : undefined}
      onMergeWorktree={activeThread.workspaceMode === "isolated" && activeCwd && !busy ? handleMergeWorktree : undefined}
      onCleanupWorktree={activeThread.workspaceMode === "isolated" && activeCwd && !busy ? handleCleanupWorktree : undefined}
      onToggleExpanded={() => updateRunState((state) => ({ ...state, expandedFiles: !state.expandedFiles }))}
    />
  );

  const ghostSuggestion = useMemo(() => {
    if (welcome || busy || waiting || !!runState.pendingApprovalId) return undefined;
    const native = promptSuggestions[activeThreadId]?.trim();
    if (native) return native;
    return predictFollowUps({
      messages: runState.transcript,
      changedFiles: runState.changedFiles,
      status: runState.status,
      hasCwd: !!activeCwd
    })[0]?.prompt;
  }, [welcome, busy, waiting, runState.pendingApprovalId, promptSuggestions, activeThreadId, runState.transcript, runState.changedFiles, runState.status, activeCwd]);

  const attentionThreadIds = threads.map(thread => thread.id).filter(id =>
    waitingThreads.has(id) || runStateByThread[id]?.pendingApprovalId || runStateByThread[id]?.status === "error");
  const attentionSet = new Set(attentionThreadIds);
  const botAttentionCount = Object.values(needsYouByBot).reduce((sum, count) => sum + count, 0)
    + chats.filter(item => attentionSet.has(item.id)).length;
  const projectAttentionCount = projects.reduce((sum, project) =>
    sum + project.threads.filter(thread => !thread.botMain && !thread.team && attentionSet.has(thread.id)).length, 0);

  function handleSidebarModeChange(mode: SidebarMode) {
    if (mode === sidebarMode) return;
    whenLeaving(() => {
      window.clearTimeout(peekTimer.current);
      setSidebarPeek(false);
      setTab(undefined);
      setSidebarMode(mode);
      rememberThread(modeOfThread(projects, chats, activeThreadId), activeThreadId);
      const id = threadForMode(mode, loadLastThreads()[mode], projects, chats);
      if (id) void selectConversation(id, true);
    });
  }

  const splitChat = splitThread && chats.some(item => item.id === splitThread.id) ? splitThread : undefined;
  const splitLinked = splitChat && projects.find(project => project.id === splitChat.projectId && project.path);
  const splitStandalone = !!splitChat && !splitLinked;
  const splitProject = splitThread
    ? (splitChat ? splitLinked ?? { ...emptyProject, name: splitThread.team ? "独立群聊" : "Bot 私聊" } : findProjectByThread(projects, splitThread.id))
    : undefined;
  const splitCwd = splitThread && !splitStandalone
    ? trimmedOrUndefined(splitThread.cwd ?? splitProject?.path ?? runSettings.cwd)
    : undefined;
  const splitBot = splitThread ? bots.find(bot => bot.id === splitThread.botId) : undefined;
  const splitRuntime = splitThread ? botRuntime(splitBot, splitStandalone ? "sdk" : splitThread.runtime) : "sdk";
  const splitProfile = runSettings.modelProfiles.find(p => p.id === splitBot?.policy?.profileId) ?? activeModelProfile(runSettings);
  const splitDisplayModel = splitRuntime === "codex"
    ? (splitBot?.policy?.codexModel || workspaceState.codexModel || "Codex")
    : splitRuntime === "agy"
      ? (workspaceState.agyModel || "Antigravity")
      : splitBot?.sdkModel || (splitBot?.policy?.profileId ? splitProfile.name : modelLabel(runSettings));
  const splitModelDetail = splitRuntime === "codex"
    ? "Codex · " + (splitBot?.policy?.codexModel || workspaceState.codexModel || codexDefault || "默认")
    : splitRuntime === "agy"
      ? "Antigravity · " + (workspaceState.agyModel || "默认")
      : "SDK · " + (splitBot?.sdkModel || splitProfile.model || splitDisplayModel);

  function toggleSplitView() {
    if (splitThread) {
      setSplitThreadId(undefined);
      return;
    }
    const candidate = [...projects.flatMap(p => p.threads), ...chats]
      .filter(item => item.id !== activeThreadId)
      .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))[0];
    if (candidate) {
      setSplitThreadId(candidate.id);
      return;
    }
    const hostProject = linked ?? projects[0];
    if (!hostProject) return;
    const id = crypto.randomUUID();
    const fresh: ThreadItem = { id, title: "分屏会话", age: "刚刚", updatedAt: Date.now(), status: "idle" };
    saveProjectImmediately.current = true;
    setWorkspaceState(current => ({
      ...current,
      projects: current.projects.map(p => p.id === hostProject.id ? { ...p, threads: [fresh, ...p.threads] } : p),
      runStateByThread: { ...current.runStateByThread, [id]: { ...emptyRunState, transcript: [] } }
    }));
    setSplitThreadId(id);
  }

  function openSplitThread(threadId: string) {
    if (threadId === activeThreadId) return;
    setSplitThreadId(current => current === threadId ? undefined : threadId);
  }

  function submitSplitThread() {
    if (!splitThread) return;
    const text = (drafts[splitThread.id] ?? "").trim();
    const refs = (attachments[splitThread.id] ?? []).filter(item => !(splitStandalone || splitBot?.noTools) || isPastedImage(item));
    const prompt = promptWithContext(text, refs);
    if (!prompt) return;
    setDrafts(current => ({ ...current, [splitThread.id]: "" }));
    setAttachments(current => ({ ...current, [splitThread.id]: [] }));
    setWorkspaceState(state => enqueueTurn(state, splitThread, prompt, splitCwd));
  }

  const isTauriMac = isTauriRuntime() && typeof navigator !== "undefined" && /Mac/i.test(navigator.platform || navigator.userAgent);

  function isTaskResumable(task: TaskRun) {
    const thread = threads.find(t => t.id === task.threadId);
    const run = runStateByThread[task.threadId];
    if (!thread || !run || waitingThreads.has(thread.id)) return false;
    return canResume(task, thread, run, resumeCwd(thread));
  }

  const attentionList = useMemo(() => attentionItems({
    state: workspaceState, threads, waiting: waitingThreads, resumable: isTaskResumable, bots, botItems
  }), [workspaceState, threads, waitingThreads, bots, botItems]);

  function handleOpenAttentionItem(item: AttentionItem) {
    setTab(undefined);
    if (item.kind === "botItem") {
      if (item.botId) void showBotPanel(item.botId, "todo");
      return;
    }
    if (item.threadId) jumpTo(item.threadId);
  }

  const searchThreads = [...projects, { id: "bots", name: "Bots", threads: chats }].flatMap(project =>
    project.threads.map(thread => ({
      id: thread.id, title: thread.team ? sessionTitle(thread) : thread.title, group: thread.team?.name ?? project.name
    }))
  );
  function searchMessages(terms: string[]) {
    return threads.flatMap(thread => {
      const run = runStateByThread[thread.id];
      return (run?.transcript ?? []).flatMap((row, index) => {
        const paths = index === run.transcript.length - 1 ? run.changedFiles.map(file => file.path) : [];
        const text = [row.text, ...row.contextReferences ?? [], ...paths].join(" ");
        const lower = text.toLowerCase();
        if (!terms.every(term => lower.includes(term))) return [];
        const start = Math.max(0, lower.indexOf(terms[0]!) - 30);
        return [{ threadId: thread.id, index, title: thread.team ? sessionTitle(thread) : thread.title, excerpt: text.slice(start, start + 180) }];
      }).reverse();
    });
  }

  const searchCommands: SearchCommand[] = [
    { label: "任务", group: "工作台", run: () => { setTasksInitialTab("tasks"); setTab("任务中心"); } },
    { label: "定时", group: "工作台", run: () => { setTasksInitialTab("automations"); setTab("任务中心"); } },
    { label: "用量", group: "工作台", run: () => { setTasksInitialTab("usage"); setTab("任务中心"); } },
    { label: "上下文", group: "工作台", run: () => setIsContextOpen(true) },
    ...(activeCwd ? [{ label: "终端", group: "工作区", run: toggleTerminal }] : []),
    ...(standalone ? [] : [
      { label: "文件", group: "视图", run: handleToggleFileEditor },
      { label: "变更", group: "视图", run: () => openPanel("changes") }
    ]),
    { label: "运行", group: "视图", run: () => void handleToggleRunDetails() },
    { label: "右侧面板", group: "视图", run: togglePanel },
    { label: "切换 Bot", group: "工作区", run: () => document.querySelector<HTMLButtonElement>(".bot-trigger")?.click() },
    { label: "新建会话", group: team?.name ?? activeProject.name, run: newSession },
    ...(standalone ? [] : [{ label: "新建隔离任务", group: activeProject.name, run: () => void handleNewIsolatedTask(activeProject.id) }]),
    { label: "打开项目文件夹", group: "工作区", run: handleOpenProject },
    ...(activeCwd ? [
      { label: "在终端中打开目录", group: "工作区", run: () => launchDirectoryAction(activeCwd, "terminal") },
      { label: "在外部编辑器中打开", group: "工作区", run: () => launchDirectoryAction(activeCwd, "editor") }
    ] : []),
    { label: "切换模型", group: "配置", run: () => setIsModelSwitchOpen(true) },
    { label: "打开设置", group: "配置", run: () => setIsSettingsOpen(true) },
  ];

  return (
    <div
      inert={!workspaceReady}
      className="codex-window"
      data-tauri-mac={isTauriMac || undefined}
      data-sidebar-toggled={hideSidebar}
      data-sidebar-peek={hideSidebar && sidebarPeek}
      data-docked={docked}
      data-nav-open={navOpen}
      onKeyDown={event => {
        if (event.key !== "Escape") return;
        if (navOpen) setNavOpen(false);
        else if (tab === "任务中心") setTab(undefined);
      }}
      data-accent={runSettings.appearance.accentColor}
      data-color-mode={colorMode}
      data-density={runSettings.appearance.compactMode ? "compact" : "comfortable"}
      data-text-weight={runSettings.appearance.thinText ? "light" : "regular"}
      data-font-family={runSettings.appearance.fontFamily}
      data-font-size={runSettings.appearance.fontSize}
      data-theme={runSettings.appearance.theme}
      style={{
        "--ui-zoom": uiScale(runSettings.appearance.fontSize),
        fontFamily: runSettings.appearance.fontFamily !== "sans" &&
        runSettings.appearance.fontFamily !== "serif" &&
        runSettings.appearance.fontFamily !== "mono"
          ? `"${runSettings.appearance.fontFamily.replace(/"/g, "")}", "PingFang SC", system-ui, sans-serif`
          : undefined
      } as React.CSSProperties}
    >
      {navOpen && <button className="nav-scrim" aria-label="关闭导航" onClick={() => setNavOpen(false)} />}
      <Sidebar
        tasksOpen={mainPageOpen}
        mode={sidebarMode}
        onModeChange={handleSidebarModeChange}
        onCollapseSidebar={toggleSidebar}
        onPointerEnter={openSidebarPeek}
        onPointerLeave={closeSidebarPeek}
        onOpenSearch={() => { setSearchInitialQuery(undefined); setSearchOpen(true); }}
        attentionCount={attentionList.length}
        onOpenTasks={() => { setTasksInitialTab("tasks"); setTab(current => current === "任务中心" ? undefined : "任务中心"); }}
        onOpenSplit={id => setSplitThreadId(id)}
        onOpenBotSettings={id => void showBotPanel(id, "botSettings")}
        chats={chats}
        botActions={<>
          <BotPicker {...pickerProps} createOnly activeId="" disabled={false} onSelect={id => id && whenLeaving(() => openBot(id))} />
          <TeamDialog createOnly bots={bots} disabled={false} onSave={createGroup} />
        </>}

        blockedProjectIds={blockedProjectIds}
        onDeleteProject={id => handleProjectAction({type:"delete", id})}
        onArchiveProject={id => handleProjectAction({type: "archive", id})}
        onRenameProject={(id, name) => handleProjectAction({type: "rename", id, name})}
        onPinProject={id => handleProjectAction({type: "pin", id})}
        botNamesByThread={botNamesByThread}
        needsYouByThread={needsYouByThread}
        bots={[
          ...bots.filter(bot => !bot.builtin || chats.some(item => item.botId === bot.id)),
          ...chats.flatMap(item => item.botMain && item.botId && !bots.some(bot => bot.id === item.botId)
            ? [{ id: item.botId, name: item.title + "（Bot 已移除）" }] : [])
        ]}
        memberBots={bots}
        needsYouByBot={needsYouByBot}
        unread={unread}
        previewByThread={previewByThread}
        onOpenBot={id=>whenLeaving(() => openBot(id))}
        onOpenItems={id=>showBotPanel(id,"todo")}
        threadActivity={threadActivity}
        attentionThreadIds={attentionThreadIds}
        activeProjectId={chat ? "" : activeProject.id}
        activeThreadId={activeThreadId}
        isSettingsOpen={isSettingsOpen}
        onNewIsolatedTask={(projectId) => { void handleNewIsolatedTask(projectId); }}
        onNewThread={id => handleNewThread(id || linked?.id || projects[0]?.id)}
        onNewGroupSession={startGroupSession}
        onDeleteGroup={removeGroup}
        onDeleteSession={id => removeGroup(id, true)}
        blockedChatIds={[...chats,...projects.flatMap(p=>p.threads)].filter(item => {
          const run = runStateByThread[item.id];
          return workspaceState.outbox?.[item.id]?.length || waitingThreads.has(item.id) || run?.pendingApprovalId || run?.status === "running" || run?.status === "queued";
        }).map(item => item.id)}
        onOpenProject={handleOpenProject}
        onSelectProject={handleSelectProject}
        onToggleSettings={() => setIsSettingsOpen((value) => !value)}
        onSelectThread={selectConversation}
        projects={projects}
      />

      <div className="chat-layout" data-tauri-drag-region="">
      <main data-runtime={runtime} data-welcome={welcome} className={`thread-view ${isSettingsOpen ? "with-settings" : ""}`} aria-label="对话工作区">

        {tab === "任务中心" ? (
        <TasksPage
          state={workspaceState} threads={threads}
          projects={projects} bots={bots} automations={automations}
          onSaveAutomations={updateAutomations}
          onRunAutomation={rule => { runAutomationRule(rule); setTab(undefined); }}
          unread={unread} waiting={waitingThreads} stop={handleCancelRun}
          jump={jumpTo}
          resume={handleResume} resumeCwd={resumeCwd}
          retry={task=>{
            const thread=threads.find(t=>t.id===task.threadId);
            if (!thread) return;
            const cwd=thread.cwd??projects.find(p=>p.threads.includes(thread)||p.id===thread.projectId)?.path;
            if (task.cwd!==cwd) return window.alert("项目目录已变化，请回到会话核对后再发送。");
            setWorkspaceState(s=>enqueueTurn(s,thread,task.prompt,cwd));
            jumpTo(thread.id);
          }}
          restore={restoreTurn}
          attention={attentionList}
          onOpenItem={handleOpenAttentionItem}
          initialTab={tasksInitialTab}
          onToggleSidebar={toggleSidebar}
        />
        ) : emptyWorkspace ? <div className="empty-projects">
          <FolderIcon size={36}/>
          <h2>选择 Bot 或打开项目</h2>
          <BotPicker {...pickerProps} activeId="" disabled={false} onSelect={id => id && openBot(id)} />
          <button type="button" onClick={handleOpenProject}>选择项目文件夹</button>
          <button type="button" onClick={toggleSidebar}>切换侧栏</button>
        </div> : <>
        <ThreadTopbar
          controls={<>
            <button type="button" className="nav-toggle" onPointerEnter={openSidebarPeek} onPointerLeave={closeSidebarPeek} aria-label="切换侧栏" title="切换侧栏" onClick={toggleSidebar}>
              <svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                <rect x="2" y="3" width="16" height="14" rx="2"/><path d="M8 3v14"/>
              </svg>
            </button>
            {team && <TeamDialog bots={bots} team={team} disabled={groupBusy || busy || waiting}
              onSave={value => configureThread({ team: value }, value.name)} />}
            {chat && activeBot && botPicker}
          </>}
          onRename={name => {
            saveProjectImmediately.current = true;
            setWorkspaceState(current => ({ ...current,
            chats: current.chats?.map(item => item.id !== activeThreadId ? item : {
              ...item, title: name
            }),
            projects: current.projects.map(project => project.id !== activeProject.id ? project : {
              ...project, threads: project.threads.map(thread => thread.id !== activeThreadId ? thread :
                thread.team ? { ...thread, team: { ...thread.team, name } } : { ...thread, title: name })
            })
            }));
          }}
          title={team ? sessionTitle(activeThread) : activeThread.title}
          key={activeThreadId}
          titleSuffix={<>
            {activeThread.workspaceMode === "isolated" && <small className="workspace-isolated">隔离任务</small>}
            {chat ? (
                <span className="chat-project-wrap" data-linked={!!linked}>
                  <FolderIcon size={13} className="chat-project-icon" aria-hidden="true" />
                  <select className="chat-project" aria-label="关联项目" disabled={busy || waiting}
                    title={linked?.path ?? "关联已有项目或选择本地文件夹"}
                    value={linked?.id ?? ""} onChange={event => {
                      const id = event.target.value;
                      if (id === "@folder") void chooseProjectFolder(true);
                      else linkChatProject(allProjects.find(item => item.id === id));
                    }}>
                    <option value="">不关联项目</option>
                    {projects.filter(item => item.path).map(item => <option key={item.id} title={item.path} value={item.id}>{item.name}</option>)}
                    <option value="@folder">＋ 选择项目文件夹…</option>
                  </select>
                  <ChevronDownIcon size={11} className="chat-project-chevron" aria-hidden="true" />
                </span>
            ) : <small className="workspace-label" title={activeProject.name}>{activeProject.name}</small>}
            {activeCwd && currentBranch && <small className="workspace-branch" title={currentBranch}>{currentBranch}</small>}
          </>}
          leading={team ? (
            <GroupAvatar
              className="topbar-avatar group-avatar"
              members={[...new Set([team.coordinatorId, ...team.memberIds])].map(id => bots.find(bot => bot.id === id) ?? { name: id })}
            />
          ) : activeBot ? (
            <BotAvatar name={activeBot.name} emoji={activeBot.emoji} className="topbar-avatar" />
          ) : !standalone ? (
            <FolderIcon size={14} className="topbar-folder-icon" aria-hidden="true" />
          ) : undefined}
          onNewSession={newSession}
          status={runState.status}
          activity={<>
            <ConversationOutline messages={runState.transcript} onJump={jumpInActiveThread} />
            {!!activeCwd && panelBadges.changes > 0 && <button type="button" className="changes-badge"
              onClick={() => openPanel("changes")}>变更 {panelBadges.changes}</button>}
          </>}
          messages={runState.transcript}
          binding={!chat && !emptyWorkspace && botPicker}
          onDirectory={activeCwd ? action => launchDirectoryAction(activeCwd, action) : undefined}
          panel={activity}
          workingDirectory={activeCwd ?? "未关联项目"}
          splitOpen={!!splitThread}
          onToggleSplit={emptyWorkspace ? undefined : toggleSplitView}
        />

        <section
          className={team ? "conversation group-chat" : "conversation"}
          aria-label="对话内容"
          ref={conversationRef}
          onScroll={handleConversationScroll}
        >
          {welcome ? (
            <div className="welcome-stage">
              <Welcome key={activeCwd} title={team?.name ?? activeBot?.name ?? "今天想做点什么？"}
                project={activeProject.name} cwd={activeCwd} branch={currentBranch}
                onOpenTerminal={activeCwd ? () => launchDirectoryAction(activeCwd, "terminal") : undefined}
                onOpenEditor={activeCwd ? () => launchDirectoryAction(activeCwd, "editor") : undefined}
                onRevealDir={activeCwd ? () => launchDirectoryAction(activeCwd, "finder") : undefined} />
              {!team && !chatOnlyComposer && activeCwd && !waiting && !busy && !runState.pendingApprovalId && (
                <StarterActions onPick={prompt => {
                  setComposerValue(composerValue ? composerValue + "\n" + prompt : prompt);
                  document.querySelector<HTMLTextAreaElement>(".composer-stack .composer textarea")?.focus();
                }} />
              )}
            </div>
          ) : null}

          <ConversationHistory key={activeThreadId + ":" + searchRevision}
            initialFirst={loadedPages.current.get(activeThreadId)}
            onPage={rememberPage}
            focusIndex={jump?.threadId===activeThreadId?jump.index:undefined} messages={runState.transcript} running={busy} collapsible={!!team} botEmoji={botEmoji}
            onEdit={waiting || runState.pendingApprovalId ? undefined : stableEditMessage}
            onRetry={lastPrompt ? retryLastPrompt : undefined}
            onFork={waiting || runState.pendingApprovalId ? undefined : forkActiveMessage}
            onSwitchModelRetry={lastPrompt && !team ? switchModelAndRetry : undefined}
            switchModelLabel={switchModelLabel}
            onShowDetails={showRunDetails}
            onOpenFile={openFilePreview} />

          <TaskChecklist tasks={activityFor(runState, progress[activeThreadId]).tasks} />

          {runState.status === "running" && !runState.pendingApprovalId ? (
            <RunProgress key={activeThreadId}
              thinking={(streamPhaseByThread[activeThreadId] ?? "idle") === "thinking"}
              startingLabel={runtime === "agy" && !team && !runState.runStartedAt ? "正在启动 Antigravity…" : undefined}
              since={runState.runStartedAt}
              lastEventAt={() => lastEventAt.current.get(activeThreadId)}
              // Tools of an earlier, cancelled turn keep the status "running" in the transcript.
              toolRunning={runState.transcript.some(item => item.tool?.status === "running" &&
                (item.tool.startedAt ?? 0) >= (runState.runStartedAt ?? 0))}
              onStop={() => handleCancelRun()}
              onShowDetails={showRunDetails} />
          ) : runState.lastRun && runState.status !== "idle" && !busy ? (
            <RunSummary run={runState.lastRun}
              filesListed={activeThread.workspaceMode !== "isolated" && runState.changedFiles.length === runState.lastRun.files} />
          ) : null}

          {changesDocked && runState.changedFiles.length > 0
            ? <DiffSummary key={activeThreadId} files={runState.changedFiles} selectedPath={runState.selectedPatchPath}
                onSelectFile={file => { void handleSelectChangedFile(file); }} />
            : changes}
        </section>

        <QuoteSelectionPopover
          containerRef={conversationRef}
          disabled={emptyWorkspace || waiting || !!runState.pendingApprovalId}
          onQuote={quoteToComposer}
        />

        {!isPinned && (
          <button
            type="button"
            className="scroll-bottom-btn"
            onClick={() => {
              stickToBottomRef.current = true;
              setIsPinned(true);
              scrollConversationToBottom();
            }}
          >
            ↓ 回到底部
          </button>
        )}

        {isModelSwitchOpen ? (
          <ModelSwitchDialog
            anchorRect={modelSwitchAnchor}
            initialEditId={keyPrompt}
            runtime={runtime}
            standalone={standalone}
            team={!!team}
            botModel={activeBot?.sdkModel || (activeBot?.policy?.profileId ? selectedProfile.model : undefined)}
            codexDefault={codexDefault}
            codexModel={workspaceState.codexModel}
            codexEffort={workspaceState.codexEffort}
            onCodexChange={(codexModel, codexEffort) => setWorkspaceState(s => ({ ...s, codexModel, codexEffort }))}
            agyModel={workspaceState.agyModel}
            onAgyChange={agyModel => setWorkspaceState(s => ({ ...s, agyModel }))}
            onRuntimeChange={value => {
              if (value !== runtime) configureThread({ runtime: value }, value === "codex" ? "Codex CLI" : value === "agy" ? "Antigravity" : "Claude SDK");
            }}
            settings={runSettings}
            disabled={runState.status === "queued" || runState.status === "running"}
            onChange={setRunSettings}
            onApplied={() => {
              if (retryAfterModelSwitchRef.current) {
                retryAfterModelSwitchRef.current = false;
                window.setTimeout(() => retryLastPrompt(), 0);
              }
            }}
            onClose={() => { retryAfterModelSwitchRef.current = false; setKeyPrompt(undefined); setModelSwitchAnchor(null); setIsModelSwitchOpen(false); }}
            onManage={() => {
              setIsModelSwitchOpen(false);
              setIsSettingsOpen(true);
            }}
          />
        ) : null}
        </>}

        <div className="composer-stack" hidden={mainPageOpen}>
          <div className="composer-notices">
            {peer.room && peer.room.members.size > 1 && <details className="peer-bar">
              <summary>项目协作 · {[...peer.room.members.values()].filter(m => m.live).length} 个执行中 · 消息 {peer.room.sent.size}/{peerLimit}
                {!!peer.room.conflicts.size && <strong> · {peer.room.conflicts.size} 个文件重叠</strong>}
              </summary>
              {[...peer.room.members].map(([id, member]) => <div key={id}>
                {member.label} · {activeProject.threads.find(t => t.id === id)?.title} · {member.live ? "执行中" : "已结束"}
                {!!member.files.size && <small>{[...member.files].join("、")}</small>}
              </div>)}
            </details>}
            {pendingNotes.length > 0 && (
              <div className="notes-migration" role="status">
                <strong>项目笔记已改用 CLAUDE.md</strong>
                <p>{pendingNotes[0].projectName} 还有一段旧的项目笔记。可以写入该项目的 CLAUDE.md，之后由 Claude 自动读取。</p>
                {noteMigrationError && <p className="notes-migration-error" role="alert">{noteMigrationError}</p>}
                <div>
                  <button type="button" onClick={() => {
                    const entry = pendingNotes[0];
                    setNoteMigrationError("");
                    void appendToClaudeMd(entry)
                      .then(() => setPendingNotes(current => current.filter(item => item.projectId !== entry.projectId)))
                      .catch(error => setNoteMigrationError("写入失败：" + (error instanceof Error ? error.message : String(error))));
                  }}>写入 CLAUDE.md</button>
                  <button type="button" onClick={() => {
                    const entry = pendingNotes[0];
                    discardKnowledgeNote(entry.projectId);
                    setPendingNotes(current => current.filter(item => item.projectId !== entry.projectId));
                  }}>丢弃这段笔记</button>
                  <button type="button" onClick={() => setPendingNotes([])}>稍后再说</button>
                </div>
              </div>
            )}
            {runState.pendingApprovalId && runState.pendingApprovalMessage ? (
              <div className="approval-dock">
                {(() => {
                  const sig = approvalSignature(runState.pendingApprovalToolName, runState.pendingApprovalInput);
                  return (
                    <ApprovalPromptCard
                      error={runState.approvalActionError}
                      message={runState.pendingApprovalMessage}
                      pending={runState.approvalActionPending}
                      stalled={runState.approvalActionStalled}
                      toolName={runState.pendingApprovalToolName}
                      input={runState.pendingApprovalInput}
                      details={runState.pendingApprovalDetails}
                      onAllow={() => { void handleApprovalDecision("allow"); }}
                      onAllowSession={sig ? handleAllowSessionApproval : undefined}
                      allowSessionLabel={sig ? approvalSignatureLabel(sig) : undefined}
                      onDeny={() => { void handleApprovalDecision("deny"); }}
                    />
                  );
                })()}
              </div>
            ) : null}

            {team && <TeamSteps progress={progress[activeThreadId]} busy={busy}
              onConfirm={() => decidePlan(true)} onReject={() => decidePlan(false)} />}

            {resumable && <div className="resume-turn">
              <div><strong>{resumable.teamRecovery?.pending ? "待确认分工" : resumable.interrupted ? "上次运行中断" : "任务未完成"}</strong>
                <span>{resumeDescription(resumable,runState)}</span></div>
              <button type="button" onClick={()=>handleResume(resumable)}>{resumeLabel(resumable)}</button>
            </div>}
            {outbox.length > 0 && <QueuePanel key={`queue-${activeThreadId}`} items={outbox}
              onChange={edit => changeQueue(edit, activeThreadId)}
              onSendNow={canSteer ? sendQueuedNow : undefined}
              canSendNow={item => !(chatOnlyComposer && splitPromptContext(item.prompt).references.some(isPastedImage))}
              onResume={!busy && !waiting ? () => setWorkspaceState(s => advance(s, waitingThreads, activeThreadId)) : undefined}
              blocked={outbox[0].cwd !== activeCwd} />}
          </div>
          <Composer contextIndicator={<ContextIndicator key={activeThreadId} thread={activeThread} run={runState}
                busy={busy||waiting||emptyWorkspace} open={isContextOpen} onOpenChange={setIsContextOpen}
                onReset={summary=>configureThread({summary},summary?"已压缩":"已清空")}/>}
            queueEnabled steerEnabled={steerDraft} key={activeThreadId}
            cwd={activeCwd}
            skillContext={isTauriRuntime() && !team && !standalone && !activeBot?.noTools && !activeThread.comparison &&
              botRuntime(activeBot, runtime) === "sdk" ? {
                client: clientRef.current, settings: runSettings, cwd: activeCwd,
                bot: activeBot?.home ? { id: activeBot.id, name: activeBot.name, home: activeBot.home } : undefined,
                personalPlugin: !!(selectedProfile.apiKey.trim() || selectedProfile.baseUrl.trim())
              } : undefined}
            members={team && bots.filter(b => team.memberIds.includes(b.id)).map(({id,name,emoji}) => ({id,name,emoji,lead:id === team.coordinatorId}))}
            value={composerValue}
            contextReferences={composerReferences}
            disabled={!!chat?.botMain && !activeBot || waiting || !!runState.pendingApprovalId}
            stopLabel={runState.status==="queued"?"取消排队":"停止生成"}
            onStop={busy ? ()=>handleCancelRun() : undefined}
            modelLabel={displayModel}
            modelDetail={modelDetail}
            runtime={runtime}
            effort={runtime === "sdk" ? runSettings.effort : runtime === "codex" ? (workspaceState.codexEffort || "") : ""}
            effortMaxKey={runtime === "codex" ? "xhigh" : "max"}
            onEffortChange={runtime === "sdk"
              ? effort => setRunSettings(current => ({ ...current, effort }))
              : runtime === "codex"
                ? codexEffort => setWorkspaceState(s => ({ ...s, codexEffort }))
                : undefined}
            chatOnly={standalone || activeBot?.noTools}
            permissionMode={runSettings.permissionMode}
            livePermission={canSwitchPermission}
            onChange={setComposerValue}
            onAddContext={handleAddContext}
            onRemoveContext={handleRemoveContext}
            onOpenModelSwitch={openModelSwitch}
            onPermissionModeChange={(permissionMode) => { void changePermissionMode(permissionMode); }}
            onSubmit={submitComposer}
            ghostSuggestion={ghostSuggestion}
          />
        </div>
      </main>
      {splitThread && splitProject && !mainPageOpen && (
        <SplitThreadPane
          thread={splitThread}
          workspaceName={splitThread.team?.name ?? splitProject.name}
          cwd={splitCwd}
          branch={splitThread.branch}
          runtime={splitRuntime}
          modelLabel={splitDisplayModel}
          modelDetail={splitModelDetail}
          runState={runStateByThread[splitThread.id] ?? { ...emptyRunState, transcript: [] }}
          progress={progress[splitThread.id]}
          streamPhase={streamPhaseByThread[splitThread.id] ?? "idle"}
          lastEventAt={() => lastEventAt.current.get(splitThread.id)}
          bot={splitBot}
          bots={bots}
          botEmoji={botEmoji}
          standalone={splitStandalone}
          draft={drafts[splitThread.id] ?? ""}
          references={(attachments[splitThread.id] ?? []).filter(item => !(splitStandalone || splitBot?.noTools) || isPastedImage(item))}
          permissionMode={runSettings.permissionMode}
          onDraftChange={value => setDrafts(current => ({ ...current, [splitThread.id]: value }))}
          onAddContext={ref => setAttachments(current => ({
            ...current,
            [splitThread.id]: current[splitThread.id]?.includes(ref) ? current[splitThread.id]! : [...(current[splitThread.id] ?? []), ref]
          }))}
          onRemoveContext={ref => setAttachments(current => ({
            ...current,
            [splitThread.id]: (current[splitThread.id] ?? []).filter(item => item !== ref)
          }))}
          onPermissionModeChange={permissionMode => { void changePermissionMode(permissionMode); }}
          onOpenModelSwitch={openModelSwitch}
          onSubmit={submitSplitThread}
          onStop={() => handleCancelRun(splitThread.id)}
          onPromote={() => {
            const prevActive = activeThreadId;
            setSplitThreadId(prevActive);
            void selectConversation(splitThread.id);
          }}
          onClose={() => setSplitThreadId(undefined)}
          onResetContext={summary => {
            const boundary = createMessage((summary ? "已压缩" : "已清空") + " · 开始新上下文", undefined, "subtle");
            setWorkspaceState(current => {
              const previous = current.runStateByThread[splitThread.id] ?? emptyRunState;
              return {
                ...current,
                chats: current.chats?.map(item => item.id === splitThread.id ? { ...item, summary, contextStart: boundary.id } : item),
                projects: current.projects.map(project => ({
                  ...project,
                  threads: project.threads.map(item => item.id === splitThread.id ? { ...item, summary, contextStart: boundary.id } : item)
                })),
                runStateByThread: {
                  ...current.runStateByThread,
                  [splitThread.id]: { ...previous, sessionId: undefined, contextUsage: undefined, transcript: [...previous.transcript, boundary] }
                }
              };
            });
          }}
          onOpenFile={openFilePreview}
          onOpenTerminal={splitCwd ? () => launchDirectoryAction(splitCwd, "terminal") : undefined}
          onOpenEditor={splitCwd ? () => launchDirectoryAction(splitCwd, "editor") : undefined}
        />
      )}
      {(panelVisible || terminalCwds.length > 0) && (
        <RightPanel
          tabs={panelTabsList}
          tab={displayedTab}
          badges={panelBadges}
          hidden={!panelVisible}
          title={activePreview ? (activePreview.fileRef.path.split("/").pop() || activePreview.fileRef.path) : undefined}
          onBack={activePreview ? closePreview : undefined}
          onTab={openPanel}
          onClose={closePanel}
          persistent={terminalCwds.map(cwd => (
            <div key={cwd} hidden={!(cwd === activeCwd && terminalDocked)} style={{ height: "100%" }}>
              <Suspense fallback={null}>
                <LazyTerminalPane cwd={cwd} active={cwd === activeCwd && terminalDocked}
                  onClose={closePanel} onOpenExternal={() => launchDirectoryAction(cwd, "terminal")} />
              </Suspense>
            </div>
          ))}
        >
          {panelVisible && !activePreview && displayedTab === "changes" && (
            runState.changedFiles.length > 0 ? changes : (
              <div className="tool-empty"><FileDiffIcon size={28} />本轮暂无文件变更</div>
            )
          )}
          {filesDocked && <FileEditorPanel key={`${editorCwd.current}:${editorEpoch}`}
            cwd={editorCwd.current} onDirtyChange={setDirtyFile} />}
          {runDocked && <>
            {Object.entries(runState.mcpActivity ?? {}).map(([server, count]) => count > 0 &&
              <div key={server} className="mcp-live-chip">MCP · {server} × {count}</div>)}
            <RunDetailsPanel key={activeThreadId} cwd={activeCwd ?? "未关联项目"}
              modelLabel={modelDetail} runState={runState} taskRun={activeTaskRun} title={activeThread.title} />
            {!team && <ActivityList state={runState} progress={progress[activeThreadId]} />}
          </>}
          {panelVisible && !activePreview && displayedTab === "team" && team && (
            <>
              <TeamPanel key={activeThreadId} team={team} bots={bots} progress={progress[activeThreadId]}
                busy={busy}
                onMention={name => {
                  setComposerValue("@" + name + " " + composerValue);
                  document.querySelector<HTMLTextAreaElement>(".composer-stack textarea")?.focus();
                }}
                onKeep={bot => {
                  try {
                    void saveBot({ ...bot, firstRunDone: true }).then(() => setBots(loadBots()), error =>
                      updateRunState(state => ({ ...state, transcript: [...state.transcript,
                        createMessage(unknownErrorMessage(error, "保存成员失败"), undefined, "error")] })));
                  } catch (error) {
                    updateRunState(state => ({ ...state, transcript: [...state.transcript,
                      createMessage(unknownErrorMessage(error, "保存成员失败"), undefined, "error")] }));
                  }
                }} />
              <TeamDialog bots={bots} team={team} disabled={groupBusy || busy || waiting}
                onSave={value => configureThread({ team: value }, value.name)} />
              <ActivityList state={runState} progress={progress[activeThreadId]} />
            </>
          )}
          {panelVisible && !activePreview && displayedTab === "todo" && (
            <BotItemsTab key={activeThreadId + ":" + (activeBot?.id ?? "")} items={activeBot ? botItems[activeBot.id] ?? [] : []} disabled={busy || waiting}
              onReply={(item, text) => void replyToItem(item, text).catch(error => window.alert(String(error)))} />
          )}
          {panelVisible && !activePreview && displayedTab === "memory" && activeBot && (
            <div className="bot-home">
              <BotMemoryEditor key={activeThreadId + ":" + activeBot.id} botId={activeBot.id} memory={activeBot.memory} onChange={() => void syncBots().catch(() => undefined)} />
            </div>
          )}
          {panelVisible && !activePreview && displayedTab === "botSettings" && activeBot && (
            <BotSettingsTab key={activeThreadId + ":" + activeBot.id} bots={bots} settings={runSettings} client={clientRef.current}
              onSave={bot => updateBot(bot.id, bot)} onCreate={createBot} onDelete={id => updateBot(id)} onDirty={setDirtySettings}
              bot={activeBot} disabled={runState.status === "running" || runState.status === "queued"} />
          )}
          {panelVisible && activePreview && (
            <FilePreviewPanel
              cwd={activeCwd ?? ""}
              fileRef={activePreview.fileRef}
              onOpenFile={openFilePreview}
              onQuoteFile={path => {
                handleAddContext(path);
                document.querySelector<HTMLTextAreaElement>(".thread-view .composer-stack .composer textarea")?.focus();
              }}
            />
          )}
        </RightPanel>
      )}
      </div>
      {isSettingsOpen ? (
        <RunSettingsPanel
          bots={bots}
          client={clientRef.current}
          cwd={activeCwd}
          settings={runSettings}
          disabled={runState.status === "queued" || runState.status === "running"}
          onClose={() => setIsSettingsOpen(false)}
          onChange={setRunSettings}
        />
      ) : null}
      <SearchDialog open={searchOpen} onClose={() => setSearchOpen(false)} commands={searchCommands}
        threads={searchThreads} searchMessages={searchMessages} onOpenThread={jumpTo} initialQuery={searchInitialQuery} />
      {manualProjectTarget ? (
        <div className="context-dialog-backdrop" role="presentation" onMouseDown={() => setManualProjectTarget(null)}>
          <div className="context-dialog" role="dialog" aria-modal="true" aria-label="打开项目文件夹" onMouseDown={(event) => event.stopPropagation()}>
            <div className="context-dialog-header">
              <strong>{manualProjectTarget.forChat ? "关联项目文件夹" : "新增项目"}</strong>
              <button type="button" aria-label="关闭新增项目" onClick={() => setManualProjectTarget(null)}>×</button>
            </div>
            <form
              className="context-dialog-body"
              onKeyDown={(event) => { if (event.key === "Escape") setManualProjectTarget(null); }}
              onSubmit={(event) => {
                event.preventDefault();
                if (!manualProjectPath.trim()) return;
                const target = manualProjectTarget;
                setManualProjectTarget(null);
                applyProjectPath(manualProjectPath, target.forChat);
              }}
            >
              <label>
                <span>项目目录绝对路径</span>
                <input
                  autoFocus
                  placeholder="/Users/yourname/projects/my-app"
                  value={manualProjectPath}
                  onChange={(event) => setManualProjectPath(event.target.value)}
                />
              </label>
              <div className="context-dialog-actions">
                <button type="button" onClick={() => setManualProjectTarget(null)}>取消</button>
                <button type="submit" disabled={!manualProjectPath.trim()}>打开项目</button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}

import { ActivityMenu } from "./components/ActivityMenu";
import { botRuntime, configureBotTurn } from "./utils/botPolicy";
import { learnOnSuccess, mergeDecisions } from "./utils/botLearning";
import { notifyTask } from "./services/taskNotifications";
import { invoke } from "@tauri-apps/api/core";
import { Workbench, type Tab } from "./components/Workbench";
import { ContextIndicator } from "./components/ContextPanel";
import { beginCheckpoint, finishCheckpoint, restoreCheckpoint } from "./services/checkpoints";
import { canResume, resumeContext, resumeDescription, resumeLabel, resumeTurn } from "./utils/taskRecovery";
import { advance, enqueueTurn } from "./utils/workbench";
import { deleteProject, deleteProjectSession, deleteGroup, deleteGroupSession, groupThreads, withoutSessions } from "./utils/groupActions";
import { changeProject, hasWork, visibleProjects, type ProjectAction } from "./utils/projectActions";
import { useWorkbenchShortcuts } from "./components/settings/ShortcutSettings";

import { withBackup } from "./services/modelReliability";
import { createCodexClient } from "./services/codexClient";
import { TeamDialog } from "./components/TeamDialog";
import { TeamPanel, type TeamProgress } from "./components/TeamPanel";
import { runTeam } from "./utils/teamRun";
import type { Assignment, Team } from "./utils/team";
import { ChevronDownIcon, FolderIcon, TasksIcon } from "./components/Icons";
import { BotPicker } from "./components/BotPicker";
import { TeamSteps } from "./components/TeamPanel";
import { SidePanel, loadPanel, type PanelTab } from "./components/SidePanel";
import { buildBotPreamble } from "./utils/botPreamble";
import { deleteBot, initBots, loadBots, saveBot, saveBuiltinPolicy, type Bot } from "./utils/bots";
import { loadAllItems, loadItems, updateItemStatus } from "./utils/botItemsStore";
import type { BotItem } from "@app/protocol";
import { CommandPalette } from "./components/CommandPalette";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Composer } from "./components/Composer";
import { DiffCard } from "./components/DiffCard";
import { ModelSwitchDialog } from "./components/ModelSwitchDialog";
import { RunSettingsPanel } from "./components/RunSettingsPanel";
import { Sidebar } from "./components/Sidebar";
import { ThreadTopbar } from "./components/ThreadTopbar";
import { ConversationHistory } from "./components/ConversationHistory";
import { RunElapsed, RunSummary } from "./components/RunFooter";
import { createStreamBatch } from "./utils/streamBatch";
import { ApprovalPromptCard } from "./components/ApprovalPromptCard";
import { FileEditorPanel } from "./components/FileEditorPanel";
import { RunDetailsPanel } from "./components/RunDetailsPanel";
import { createAgentClient, unknownErrorMessage } from "./services/agentClient";
import { createTaskWorktree, loadGitDiffSummary, loadGitFilePatch, restoreGitChanges } from "./services/gitDiff";
import { loadRunSettingsFallback, loadRunSettings, persistRunSettings } from "./services/settingsStore";
import { loadWorkspaceState, loadWorkspaceStateFallback, persistWorkspaceState } from "./services/workspaceStore";
import { applyAgentEvent, createMessage, createUserMessage, displayTextFromPrompt, promptWithContext } from "./utils/transcript";
import { sdkOptionsFromSettings, trimmedOrUndefined, toolList } from "./utils/sdkOptions";
import { mcpServersForSdk } from "./utils/mcp";
import { activeModelProfile, findProjectByThread, findThread, modelLabel, projectIdFromPath, projectNameFromPath, selectedDialogPath, withTimeout } from "./utils/misc";
import { createStreamControl } from "./utils/streamControl";
import { collectHistory, excerpt, HISTORY_LIMIT } from "./utils/turnRequest";
import { appendToClaudeMd, discardKnowledgeNote, pendingKnowledgeNotes, type PendingKnowledge } from "./utils/knowledgeMigration";
import { settleTaskRun } from "./utils/taskSettlement";
import { createTaskQueue } from "./utils/taskQueue";
import { createCloseHandler, createWorkspacePersistence } from "./utils/workspacePersistence";
import { APPROVAL_DECISION_STALLED_MESSAGE, APPROVAL_DECISION_TIMEOUT_MESSAGE, APPROVAL_DECISION_TIMEOUT_MS, composeSystemPrompt, defaultRunSettings, defaultWorkspaceState } from "./constants";
import type { AgentClient } from "./services/agentClient";
import type { PermissionMode } from "@app/protocol";
import type { ApprovalState, ChangedFile, Project, RunSettings, RunSettingsUpdater, RunState, TaskRun, ThreadItem, TranscriptItem, WorkspaceState } from "./types/app";

type AppProps = {
  agentClient?: AgentClient;
};

export function App({ agentClient }: AppProps = {}) {
  const clientRef = useRef<AgentClient>(agentClient ?? createAgentClient());
  const codexRef = useRef(createCodexClient());
  const plans = useRef(new Map<string, Assignment[]>());
  const [progress, setProgress] = useState<Record<string, TeamProgress | undefined>>({});
  const saveProjectImmediately = useRef(false);
  // The queue runs one task at a time and team members serialize checkpoint writes.
  const saveBarrier = useRef<{
    id:string; snapshot?:TaskRun["teamRecovery"]; resolve:()=>void; reject:(error:unknown)=>void
  } | undefined>(undefined);
  function waitForTaskSave(id:string,snapshot?:TaskRun["teamRecovery"]) {
    return new Promise<void>((resolve,reject)=>{ saveBarrier.current={id,snapshot,resolve,reject}; });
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
  const [sidebarToggled, setSidebarToggled] = useState(false);
  const [tab,setTab] = useState<Tab>();
  const [keyPrompt, setKeyPrompt] = useState<string>();
  const [isModelSwitchOpen, setIsModelSwitchOpen] = useState(false);
  const [codexDefault, setCodexDefault] = useState<string>();
  useEffect(() => {
    if (!workspaceReady) return;
    let active = true;
    void invoke<string | null>("codex_config_model").then(model => {
      if (active) setCodexDefault(model || undefined);
    }).catch(() => { if (active) setCodexDefault(undefined); });
    return () => { active = false; };
  }, [workspaceReady]);
  const [messageSearch,setMessageSearch] = useState("");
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

  const [editingQueue, setEditingQueue] = useState<{ threadId: string; index: number; text: string; refs: string[] } | null>(null);
  const composerValue = drafts[workspaceState.activeThreadId] ?? "";

  function setComposerValue(value: string) {
    setDrafts(current => ({ ...current, [activeThreadId]: value }));
  }
  function setComposerReferences(update: string[] | ((current: string[]) => string[])) {
    setAttachments(current => ({ ...current, [activeThreadId]:
      typeof update === "function" ? update(current[activeThreadId] ?? []) : update }));
  }
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);

  const [isFileEditorOpen, setIsFileEditorOpen] = useState(false);
  const [isContextOpen, setIsContextOpen] = useState(false);
  const [manualProjectTarget, setManualProjectTarget] = useState<{ forChat: boolean; error?: string } | null>(null);
  const [manualProjectPath, setManualProjectPath] = useState("");
  const [pendingNotes, setPendingNotes] = useState<PendingKnowledge[]>([]);
  const [noteMigrationError, setNoteMigrationError] = useState("");
  const [isRunDetailsOpen, setIsRunDetailsOpen] = useState(false);
  const [runSettings, setRunSettingsState] = useState<RunSettings>(() => loadRunSettingsFallback(defaultRunSettings));
  const [streamPhaseByThread, setStreamPhaseByThread] = useState<Record<string, "idle" | "thinking" | "generating">>({});
  const streamControlRef = useRef(createStreamControl());
  const workspacePersistenceRef = useRef(createWorkspacePersistence(persistWorkspaceState, 600));
  const workspaceStateRef = useRef(workspaceState);
  const runSettingsRef = useRef(runSettings);
  const scheduledTaskRunIdsRef = useRef(new Set<string>());
  const taskQueueRef = useRef<ReturnType<typeof createTaskQueue<string>> | null>(null);
  if (!taskQueueRef.current) taskQueueRef.current = createTaskQueue(executeTaskRun);
  const { activeThreadId, projects: allProjects, runStateByThread } = workspaceState;
  const projects = useMemo(() => visibleProjects(allProjects), [allProjects]);
  const waitingThreads = useMemo(() => new Set(Object.keys(progress).filter(id => progress[id]?.phase === "waiting")), [progress]);
  const blockedProjectIds = projects.filter(project => hasWork(workspaceState, project, waitingThreads) || project.threads.some(t=>workspaceState.outbox?.[t.id]?.length)).map(project => project.id);
  const chats = workspaceState.chats ?? [];
  const chat = chats.find(item => item.id === activeThreadId);
  const linked = chat && projects.find(project => project.id === chat.projectId && project.path);
  const standalone = !!chat && !linked;
  const composerReferences = standalone ? [] : attachments[activeThreadId] ?? [];
  const emptyWorkspace = !projects.length && !chat;
  const emptyProject: Project = { id: "", name: "", threads: [{ id: "", title: "", age: "", status: "idle" }] };


  const activeThread = chat ?? (emptyWorkspace ? emptyProject.threads[0] : findThread(projects, activeThreadId));
  const [bots, setBots] = useState(loadBots);
  const botEmoji = useMemo(() => Object.fromEntries(
    bots.flatMap(bot => bot.emoji ? [[bot.id, bot.emoji] as const] : [])), [bots]);
  const [botItems, setBotItems] = useState<Record<string, BotItem[]>>({});
  const [sidePanel,setSidePanel] = useState(loadPanel);
  const [dirtySettings,setDirtySettings] = useState(false);
  useEffect(()=>{
    try { localStorage.setItem("am.sidePanel",JSON.stringify(sidePanel)); } catch { /* Storage unavailable */ }
  },[sidePanel]);

  function canLeave() {
    return !dirtySettings || window.confirm("Bot 设置尚未保存，放弃修改吗？");
  }

  const activeBot = bots.find(bot => bot.id === activeThread.botId);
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
    : activeBot?.sdkModel || (activeBot?.policy?.profileId ? selectedProfile.name : modelLabel(runSettings));
  const activeProject = chat ? linked ?? { ...emptyProject, name: team ? "独立群聊" : "Bot 私聊" }
    : emptyWorkspace ? emptyProject : findProjectByThread(projects, activeThreadId);
  const activeCwd = standalone ? undefined : trimmedOrUndefined(activeThread.cwd ?? activeProject.path ?? runSettings.cwd);
  const activeTaskRun = useMemo(() => Object.values(workspaceState.taskRunsById)
    .filter((taskRun) => taskRun.threadId === activeThreadId)
    .sort((left, right) => right.createdAt - left.createdAt)[0], [workspaceState.taskRunsById, activeThreadId]);
  const canRestoreChanges = activeThread.workspaceMode === "isolated" && !busy;

  useEffect(() => {
    let isMounted = true;
    loadRunSettings(defaultRunSettings).then((settings) => {
      if (isMounted) setRunSettingsState(settings);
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
    const barrier=saveBarrier.current;
    const task=barrier && workspaceState.taskRunsById[barrier.id];
    if (barrier && task?.status!=="queued" &&
        (task?.status!=="running" || !barrier.snapshot || task.teamRecovery===barrier.snapshot)) {
      saveBarrier.current=undefined;
      void workspacePersistenceRef.current.flush().then(barrier.resolve,barrier.reject);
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
      if (task.threadId === activeThreadId && document.hasFocus()) continue;
      setUnread(old => new Set([...old,task.threadId]));
      try {
        if (localStorage.getItem("am.notify") === "1") {
          void notifyTask(task.status === "complete", () => {
            window.focus();
            selectConversation(task.threadId);
          }).catch(error => console.warn("任务通知发送失败", error));
        }
        if (localStorage.getItem("am.sound")==="1" && window.AudioContext) {
          const audio=new AudioContext(), sound=audio.createOscillator(), volume=audio.createGain();
          volume.gain.value=0.06;
          sound.connect(volume).connect(audio.destination);
          sound.onended=()=>void audio.close();
          sound.start(); sound.stop(audio.currentTime+0.16);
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


  function setRunSettings(updater: RunSettingsUpdater) {
    setRunSettingsState((current) => {
      const next = typeof updater === "function" ? updater(current) : updater;
      void persistRunSettings(next);
      return next;
    });
  }

  function updateRunStateFor(threadId: string, updater: (state: RunState) => RunState) {
    setWorkspaceState((current) => {
      const previous = current.runStateByThread[threadId] ?? emptyRunState;
      return {
        ...current,
        runStateByThread: {
          ...current.runStateByThread,
          [threadId]: updater(previous)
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

  async function executeTaskRun(taskRunId: string) {
    const taskRun = workspaceStateRef.current.taskRunsById[taskRunId];
    if (!taskRun || taskRun.status !== "queued") return;

    const submittedThreadId = taskRun.threadId;
    const submittedCwd = taskRun.cwd;
    const sessionId = taskRun.sessionId;
    const started = waitForTaskSave(taskRunId);
    setWorkspaceState((current) => {
      const currentTaskRun = current.taskRunsById[taskRunId];
      if (!currentTaskRun || currentTaskRun.status !== "queued") return current;
      const previous = current.runStateByThread[submittedThreadId] ?? emptyRunState;
      return {
        ...current,
        taskRunsById: {
          ...current.taskRunsById,
          [taskRunId]: { ...currentTaskRun, status: "running", startedAt: Date.now() }
        },
        runStateByThread: {
          ...current.runStateByThread,
          [submittedThreadId]: { ...previous, status: "running" }
        }
      };
    });
    streamControlRef.current.start(submittedThreadId);
    setStreamPhaseByThread((current) => ({ ...current, [submittedThreadId]: "thinking" }));
    const settings = runSettingsRef.current;
    const profile = activeModelProfile(settings);

    try {
      await started;
      if (streamControlRef.current.isCancelled(submittedThreadId) ||
          workspaceStateRef.current.taskRunsById[taskRunId]?.status!=="running") return;
      const bot = taskRun.botId ? loadBots().find(item => item.id === taskRun.botId) : undefined;
      if (taskRun.botId && !bot) throw new Error("找不到任务绑定的 Bot，请重新选择后再提交。");
      const state = workspaceStateRef.current;
      const direct = state.chats?.find(item => item.id === submittedThreadId);
      const thread = direct ?? findThread(state.projects, submittedThreadId);
      const chatOnly = !!bot?.noTools || (!!direct && !submittedCwd);
      if (direct && submittedCwd !== state.projects.find(item => !item.archived && item.id === direct.projectId)?.path) {
        throw new Error("关联项目已变化，请重新发送。");
      }

      const engine = botRuntime(bot, thread.runtime);
      const client = engine === "codex" ? codexRef.current : clientRef.current;
      const transcript = workspaceStateRef.current.runStateByThread[submittedThreadId]?.transcript ?? [];
      const resuming=!!taskRun.resumedFrom;
      const includeHistory = resuming || chatOnly || !!bot?.policy || (!sessionId && transcript.some(item => item.tone==="subtle" && (item.text==="运行已取消。" || item.text.startsWith("备用配置 · "))));
      const budget = bot?.policy?.inputLimit ?? 32000;
      const prior = Math.min(HISTORY_LIMIT,Math.max(0,Math.floor((budget-taskRun.prompt.length)/2)));
      const hint = resuming && !taskRun.teamRecovery?.pending
        ? resumeContext(state.runStateByThread[submittedThreadId],Math.min(5000,Math.floor(prior/2))) : "";
      const summary = excerpt(thread.summary ?? "",Math.floor(prior/3));
      const history = includeHistory || thread.team || profile.failoverId ? collectHistory(transcript, thread.contextStart, Math.max(0,prior-summary.length-hint.length)) : "";
      const request = {
        prompt: [summary && "历史摘要（仅作参考）\n"+summary,taskRun.prompt].filter(Boolean).join("\n\n"),
        threadId: submittedThreadId,
        apiKey: trimmedOrUndefined(profile.apiKey),
        baseUrl: trimmedOrUndefined(profile.baseUrl),
        cwd: chatOnly ? undefined : submittedCwd,
        fallbackModel: trimmedOrUndefined(profile.fallbackModel),
        maxTurns: Number.isFinite(settings.maxTurns) && settings.maxTurns > 0 ? settings.maxTurns : 1000,
        model: bot?.sdkModel || trimmedOrUndefined(profile.model),
        permissionMode: trimmedOrUndefined(settings.permissionMode) as PermissionMode | undefined,
        allowedTools: toolList(settings.allowedTools),
        disallowedTools: toolList(settings.disallowedTools),
        sessionId: chatOnly || bot?.policy ? undefined : sessionId,
        systemPrompt: bot || thread.team
          ? ["按所分配的角色和用户目标工作，使用用户的语言。说明信息缺口，保护隐私，未经授权不执行外部操作。", settings.systemPrompt, buildBotPreamble(bot,{project:submittedCwd,query:taskRun.prompt})].filter(Boolean).join("\n\n")
          : composeSystemPrompt(settings.systemPrompt),
        ...(bot?.home && !bot.noTools ? { botHome: bot.home } : {}),
        mcpServers: mcpServersForSdk(settings.mcpServers),
        ...(chatOnly ? {
          tools: [], allowedTools: [], mcpServers: {}, permissionMode: "plan" as const, settingSources: []
        } : sdkOptionsFromSettings(settings)),
        ...(engine==="codex" && !thread.team ? {model:state.codexModel || undefined,effort:state.codexEffort || undefined,workspaceMode:thread.workspaceMode} : {}),
        ...(resuming ? {continue:false,resumeSessionAt:undefined,forkSession:false} : {}),
        ...(thread.comparison ? {permissionMode:"plan" as const, tools:[], allowedTools:[], mcpServers:{}, sdkOptions:undefined} : {})
      };
      const approved = plans.current.get(taskRunId);
      plans.current.delete(taskRunId);
      const batch = createStreamBatch(reduce => {
        if (streamControlRef.current.isCancelled(submittedThreadId)) return;
        setWorkspaceState(current => ({ ...current, runStateByThread: {
          ...current.runStateByThread,
          [submittedThreadId]: reduce(current.runStateByThread[submittedThreadId] ?? emptyRunState)
        }}));
      }, bot?.name ?? (!chatOnly && thread.runtime === "codex" ? "Codex" : profile.baseUrl.trim() ? modelLabel(settings) : "Claude"), bot?.id);
      let checkpoint: string | undefined;
      const recordCheckpoint = (patch: Partial<TaskRun>) => setWorkspaceState(s=>({
        ...s,taskRunsById:{...s.taskRunsById,[taskRunId]:{...s.taskRunsById[taskRunId],...patch}}
      }));
      if (!chatOnly && submittedCwd && thread.workspaceMode==="isolated" && window.__TAURI_INTERNALS__) {
        try { checkpoint=await beginCheckpoint(submittedCwd); }
        catch (error) { recordCheckpoint({checkpointError:"未创建检查点："+String(error)}); }
        if(streamControlRef.current.isCancelled(submittedThreadId)) return;
      }
      const single = includeHistory && (history || hint)
        ? { ...request, prompt: [history && "最近会话记录（供参考）\n"+history,hint,"当前任务："+request.prompt].filter(Boolean).join("\n") } : request;
      const cancelled=()=>streamControlRef.current.isCancelled(submittedThreadId);
      function sdkClient(member?:Bot, switched?:()=>void) {
        return withBackup(clientRef.current,settings,member?.policy?.profileId,cancelled,(backup,reason)=>{
          switched?.();
          const label=(backup.name.trim() || "备用配置")+" · "+backup.model;
          const notice="备用配置 · "+(member ? member.name+" · " : "")+reason+"，本次改用 "+label;
          batch.flush();
          if (!thread.team) batch.speaker(member?.name || label,member?.id);
          updateRunStateFor(submittedThreadId,previous=>({...previous,sessionId:undefined,
            transcript:[...previous.transcript,createMessage(notice,undefined,"subtle")]}));
        },!thread.team && !includeHistory ? history : "");
      }
      const stream = thread.team ? runTeam({
        recovery: taskRun.teamRecovery,
        resumeHint: hint,
        save: teamRecovery => {
          if (streamControlRef.current.isCancelled(submittedThreadId)) return;
          const saved=waitForTaskSave(taskRunId,teamRecovery);
          recordCheckpoint({teamRecovery});
          return saved;
        },
        route: (member, input, readOnly, switched) => {
          const cli = botRuntime(member, thread.runtime) === "codex";
          return { client: cli ? codexRef.current : sdkClient(member,switched),
            request: configureBotTurn(member, input, settings, cli, state, readOnly) };
        },
        remember: facts => setWorkspaceState(current => ({
          ...current, chats: current.chats?.map(item => {
            if (!item.team?.learnDecisions || !item.team.review ||
                (item.groupId ?? item.id) !== (thread.groupId ?? thread.id)) return item;
            return {...item,team:{...item.team,memory:mergeDecisions(item.team.memory,facts)}};
          })
        })),
        team: thread.team, codex: thread.runtime === "codex", bots: loadBots(), client, request, history, approved,
        cancelled: () => streamControlRef.current.isCancelled(submittedThreadId),
        defer: plan => plans.current.set(taskRunId, plan),
        progress: value => {
          if (!streamControlRef.current.isCancelled(submittedThreadId)) setProgress(current => ({ ...current, [submittedThreadId]: value }));
        },
        note: (text, author, noteBotId, tone = "subtle") => {
          batch.speaker(author, noteBotId);
          setWorkspaceState(current => {
            const previous = current.runStateByThread[submittedThreadId];
            return { ...current, runStateByThread: { ...current.runStateByThread,
              [submittedThreadId]: { ...previous, transcript: [...previous.transcript, createMessage(text, undefined, tone)] }
            }};
          });
        }
      }) : learnOnSuccess(bot, taskRun.prompt, submittedCwd,
        (engine==="codex" ? client : sdkClient(bot)).submit(bot ? configureBotTurn(bot, single, settings, engine === "codex", state) : single),
        () => streamControlRef.current.isCancelled(submittedThreadId));
      try {
        for await (const event of stream) {
          if (streamControlRef.current.isCancelled(submittedThreadId)) continue;
          if (event.type === "text_delta" && streamControlRef.current.markFirstDelta(submittedThreadId)) {
            setStreamPhaseByThread(current => ({ ...current, [submittedThreadId]: "generating" }));
          }
          batch.push(event);
        }
      } finally {
        batch.flush();
        if (checkpoint && submittedCwd) {
          try { await finishCheckpoint(submittedCwd,checkpoint); recordCheckpoint({checkpoint}); }
          catch(error) { recordCheckpoint({checkpointError:"检查点不可用："+String(error)}); }
        }
      }
      if (streamControlRef.current.isCancelled(submittedThreadId)) return;
      if (!chatOnly && submittedCwd && !plans.current.has(taskRunId)) {
        const changedFiles = await loadGitDiffSummary(submittedCwd);
        if (streamControlRef.current.isCancelled(submittedThreadId)) return;
        if (changedFiles.length > 0) {
          setWorkspaceState((current) => {
            const previous = current.runStateByThread[submittedThreadId] ?? emptyRunState;
            return {
              ...current,
              runStateByThread: {
                ...current.runStateByThread,
                [submittedThreadId]: previous.changedFiles.length === 0 ? {
                  ...previous,
                  changedFiles,
                  selectedPatch: undefined,
                  selectedPatchError: undefined,
                  selectedPatchPath: undefined
                } : previous
              }
            };
          });
        }
      }
      setWorkspaceState(current => settleTaskRun(current, {
        taskRunId, threadId: submittedThreadId, outcome: { type: "complete" }, emptyRunState
      }));
    } catch (error) {
      if (streamControlRef.current.isCancelled(submittedThreadId)) return;
      const message = unknownErrorMessage(error, "Agent stream failed");
      setWorkspaceState(current => settleTaskRun(current, {
        taskRunId, threadId: submittedThreadId, outcome: { type: "error", message }, emptyRunState
      }));
    } finally {
      scheduledTaskRunIdsRef.current.delete(taskRunId);
      setStreamPhaseByThread((current) => ({ ...current, [submittedThreadId]: "idle" }));
      // The bot may have written memory, SOUL.md or items during the run.
      void syncBots().catch(() => undefined);
    }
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
    if (!canLeave()) throw new Error("已取消新建 Bot。");
    await updateBot(bot.id,bot);
    openBot(bot.id,bot);
    openSidePanel("settings");
  }

  function showBotPanel(id:string, tab:PanelTab) {
    if (!canLeave()) return;
    openBot(id);
    openSidePanel(tab);
  }

  const pickerProps = {
    bots, needsYou:needsYouByBot, onSave:createBot, onSettings:(id:string)=>showBotPanel(id,"settings")
  };

  function selectConversation(threadId: string, checked=false) {
    if (!checked && threadId!==activeThreadId && !canLeave()) return;
    if (window.innerWidth <= 940) setSidebarToggled(false);
    setWorkspaceState(current => ({ ...current, activeThreadId: threadId }));
  }

  function createChat(fields: Partial<ThreadItem>) {
    const id = crypto.randomUUID();
    const item: ThreadItem = { id, title: "主聊天", age: "刚刚", status: "active", ...fields };
    if (window.innerWidth <= 940) setSidebarToggled(false);
    saveProjectImmediately.current = true;
    setWorkspaceState(current => ({ ...current, activeThreadId: id, chats: [item, ...current.chats ?? []],
      runStateByThread: { ...current.runStateByThread, [id]: { ...emptyRunState, transcript: [] } }
    }));
    return id;
  }

  function createGroup(value: Team) {
    if (!canLeave()) return;
    createChat({ title: "会话 1", team: value });
  }

  function startGroupSession(source: ThreadItem) {
    if (!canLeave()) return;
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

  function removeGroup(id: string, single = false) {
    const ids = single ? new Set([id]) : new Set(groupThreads(workspaceState, id).map(item => item.id));
    const freshId = crypto.randomUUID();
    const remove = (state: WorkspaceState) => single
      ? (chats.some(chat=>chat.id===id) ? deleteGroupSession : deleteProjectSession)(state, id, waitingThreads, freshId, emptyRunState)
      : deleteGroup(state, id, waitingThreads);
    const next = remove(workspaceState);
    if (next === workspaceState) return;
    if (ids.has(activeThreadId)) {
      if (!canLeave()) return;
      setIsFileEditorOpen(false);
      setIsRunDetailsOpen(false);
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

  function editMessage(message: TranscriptItem) {
    if (composerValue || composerReferences.length) {
      if (!window.confirm("用这条消息替换当前草稿和附件？")) return;
    }
    setComposerValue(message.text);
    setComposerReferences(standalone || runState.transcript.indexOf(message) <= boundaryIndex ? [] : message.contextReferences ?? []);
    document.querySelector<HTMLTextAreaElement>(".composer-stack textarea")?.focus();
  }

  const outbox = workspaceState.outbox?.[activeThreadId] ?? [];
  const canSteer = runState.status === "running" && !team && botRuntime(activeBot, runtime) === "sdk" && typeof clientRef.current.sendPromptToThread === "function";
  function changeQueue(edit:(items:typeof outbox)=>typeof outbox, threadId = activeThreadId) {
    setWorkspaceState(s=>({...s,outbox:{...s.outbox,[threadId]:edit(s.outbox?.[threadId]??[])}}));
  }
  function submitComposer(interrupt?:boolean) {
    if (!busy || (interrupt && runState.status==="running")) return handleSubmit();
    const prompt = promptWithContext(composerValue.trim(),composerReferences);
    if (!prompt || waiting || runState.pendingApprovalId) return;
    const submittedThreadId = activeThreadId;
    const submittedCwd = activeCwd;
    setComposerValue(""); setComposerReferences([]);
    if (!interrupt && canSteer && clientRef.current.sendPromptToThread) {
      stickToBottomRef.current = true;
      setIsPinned(true);
      void clientRef.current.sendPromptToThread(submittedThreadId, prompt).then((sentId) => {
        if (sentId) {
          setWorkspaceState(s => {
            const prev = s.runStateByThread[submittedThreadId] ?? emptyRunState;
            return {
              ...s,
              runStateByThread: {
                ...s.runStateByThread,
                [submittedThreadId]: {
                  ...prev,
                  transcript: [...prev.transcript, createUserMessage(prompt)],
                  status: "running"
                }
              }
            };
          });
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
    setWorkspaceState((current) => {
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
      setComposerReferences([]);
    }
  }

  function handleResume(task: TaskRun) {
    const thread=threads.find(t=>t.id===task.threadId);
    if (!thread || waitingThreads.has(thread.id) || (thread.id!==activeThreadId && !canLeave())) return;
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
      void Promise.all([codexRef.current.cancel?.(activeThreadId),clientRef.current.cancel?.(activeThreadId)])
        .catch(error => console.warn("停止请求失败", error));
    }
    setStreamPhaseByThread((current) => ({ ...current, [activeThreadId]: "idle" }));
    setWorkspaceState((current) => {
      const previous = current.runStateByThread[activeThreadId] ?? emptyRunState;
      const currentTaskRun = current.taskRunsById[activeTaskRun.id];
      return {
        ...current,
        taskRunsById: currentTaskRun ? {
          ...current.taskRunsById,
          [activeTaskRun.id]: { ...currentTaskRun, status: "cancelled", completedAt: Date.now() }
        } : current.taskRunsById,
        runStateByThread: {
          ...current.runStateByThread,
          [activeThreadId]: {
            ...previous,
            transcript: [...previous.transcript, { ...createMessage("运行已取消。"), tone: "subtle" }],
            status: "cancelled",
            pendingApprovalId: undefined,
            pendingApprovalMessage: undefined,
            pendingApprovalToolName: undefined
          }
        }
      };
    });
  }

  function handleNewThread(projectId = activeProject.id, patch: Partial<ThreadItem> = {}) {
    if (!canLeave()) return;
    if (window.innerWidth <= 940) setSidebarToggled(false);
    const project = projects.find((item) => item.id === projectId);
    if (!project?.path) {
      void handleOpenProject();
      return;
    }

    const newThreadId = `thread-local-${Date.now()}`;
    const newThread: ThreadItem = {
      id: newThreadId,
      title: "新对话",
      age: "刚刚",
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
    if (!canLeave()) return;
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

  function handleProjectAction(action: ProjectAction) {
    const apply = (state:WorkspaceState) => action.type === "archive"
      ? deleteProject(state,action.id,waitingThreads) : changeProject(state,action,waitingThreads);
    const next = apply(workspaceState);
    if (next === workspaceState || (next.activeThreadId !== activeThreadId && !canLeave())) return;
    if (action.type === "archive") {
      clearSessionViews(new Set(projects.find(p=>p.id===action.id)?.threads.map(t=>t.id)));
      const detached = chats.filter(item => item.projectId === action.id);
      if (detached.length) {
        setAttachments(current => {
          const next = { ...current };
          for (const item of detached) delete next[item.id];
          return next;
        });
        if (chat?.projectId === action.id) setIsFileEditorOpen(false);
      }
    }
    if (next.activeThreadId !== activeThreadId) {
      setIsFileEditorOpen(false);
      setIsRunDetailsOpen(false);
      setIsModelSwitchOpen(false);
      const selected = next.projects.find(project => project.threads.some(thread => thread.id === next.activeThreadId));
      setRunSettings(current => ({ ...current, cwd: selected?.path ?? "" }));
      if (window.innerWidth <= 940) setSidebarToggled(false);
    }
    saveProjectImmediately.current = true;
    setWorkspaceState(apply);
  }

  function handleSelectProject(projectId: string) {
    const project = projects.find((item) => item.id === projectId);
    const nextThreadId = project?.lastThreadId ?? project?.threads[0]?.id;
    if (!project || !nextThreadId || (nextThreadId!==activeThreadId && !canLeave())) return;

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
    setComposerReferences([]);
    setIsFileEditorOpen(false);
    saveProjectImmediately.current = true;
    configureThread({ projectId: project?.id, runtime: project ? runtime : "sdk" },
      project ? "已关联 " + project.name : "已取消项目关联");
  }

  function handleOpenProject() {
    return chooseProjectFolder(false);
  }

  function applyProjectPath(rawPath: string, forChat: boolean) {
    const trimmed = rawPath.trim();
    const selected = trimmed.length > 1 ? trimmed.replace(/[\\/]+$/, "") : trimmed;
    if (!selected || (!forChat && !canLeave())) return;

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
        threads: [{ id: crypto.randomUUID(), title: "新对话", age: "刚刚", status: "idle" }]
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

  async function handleApprovalDecision(behavior: "allow" | "deny") {
    // Capture the thread up front: the user may switch away while approve() is in flight,
    // and the decision plus every state write must stay with the thread that asked.
    const threadId = activeThreadId;
    const approvalId = runState.pendingApprovalId;
    if (runState.approvalActionPending) return;

    updateRunStateFor(threadId, (state) => ({
      ...state,
      approvalActionPending: true,
      approvalActionError: undefined,
      approvalActionStalled: undefined
    }));

    if (approvalId) {
      try {
        await withTimeout(
          clientRef.current.approve?.({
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
    updateRunStateFor(threadId, (state) => ({
      ...state,
      approvalActionPending: false,
      approvalActionError: undefined,
      approvalActionStalled: undefined,
      pendingApprovalId: undefined,
      pendingApprovalMessage: undefined,
      pendingApprovalToolName: undefined
    }));
  }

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
      setWorkspaceState((current) => {
        const previous = current.runStateByThread[selectedThreadId] ?? emptyRunState;
        return {
          ...current,
          runStateByThread: {
            ...current.runStateByThread,
            [selectedThreadId]: {
              ...previous,
              selectedPatchPath: file.path,
              selectedPatch: patch.sections.length > 0
                ? patch
                : { sections: [{ title: "变更", patch: "这个文件当前没有可显示的 patch。" }] },
              selectedPatchError: undefined
            }
          }
        };
      });
    } catch (error) {
      setWorkspaceState((current) => {
        const previous = current.runStateByThread[selectedThreadId] ?? emptyRunState;
        return {
          ...current,
          runStateByThread: {
            ...current.runStateByThread,
            [selectedThreadId]: {
              ...previous,
              selectedPatchPath: file.path,
              selectedPatch: undefined,
              selectedPatchError: unknownErrorMessage(error, "无法读取文件 patch")
            }
          }
        };
      });
    }
  }

  async function restoreTurn(task:TaskRun) {
    if (Object.values(workspaceState.taskRunsById).some(t=>t.cwd===task.cwd && ["running","queued"].includes(t.status))) return window.alert("该目录仍有运行中或排队中的任务。");
    if(!task.cwd || !task.checkpoint || !window.confirm("回退本轮文件和暂存区变更？后续改动存在时会拒绝回退。")) return;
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
    if (!window.confirm(`将恢复 ${runState.changedFiles.length} 个文件到 HEAD，已暂存和未暂存改动都会丢失。是否继续？`)) return;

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
    if (!window.confirm(`将恢复 ${file.path} 到 HEAD，该文件的已暂存和未暂存改动都会丢失。是否继续？`)) return;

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

  async function handleRefreshChanges() {
    const cwd = activeCwd;
    if (!cwd || busy) return;
    const selectedThreadId = activeThreadId;
    const nextFiles = await loadGitDiffSummary(cwd);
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

  function openSidePanel(tab:PanelTab) {
    setIsFileEditorOpen(false);
    setIsRunDetailsOpen(false);
    setSidePanel({open:true,tab});
  }

  function togglePanel() {
    if (!botPanel) return;
    if (!sidePanel.open) openSidePanel(sidePanel.tab);
    else if (canLeave()) setSidePanel({...sidePanel,open:false});
  }

  function handleToggleFileEditor() {
    if (!canLeave()) return;
    setSidePanel({...sidePanel,open:false});
    setIsRunDetailsOpen(false);
    setIsFileEditorOpen(!isFileEditorOpen);
  }

  function handleToggleRunDetails() {
    if (!canLeave()) return;
    setSidePanel({...sidePanel,open:false});
    setIsFileEditorOpen(false);
    setIsRunDetailsOpen(!isRunDetailsOpen);
  }

  useWorkbenchShortcuts({
    newChat: newSession,
    settings: () => setIsSettingsOpen(value => !value),
    sidebar: () => setSidebarToggled(value => !value),
    panel: togglePanel,
    details: handleToggleRunDetails
  });
  const threads=[...projects.flatMap(p=>p.threads),...chats];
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
  const welcome = runState.status === "idle" && runState.transcript.length <= 1 && !runState.transcript.some(item => item.tone === "user");
  return (
    <div
      inert={!workspaceReady}
      className="codex-window"
      data-sidebar-toggled={sidebarToggled}
      onKeyDown={event => { if (event.key === "Escape" && window.innerWidth <= 940) setSidebarToggled(false); }}
      data-accent={runSettings.appearance.accentColor}
      data-density={runSettings.appearance.compactMode ? "compact" : "comfortable"}
      data-font-size={runSettings.appearance.fontSize}
      data-theme={runSettings.appearance.theme}
    >
      {sidebarToggled && <button className="nav-scrim" aria-label="关闭导航" onClick={() => setSidebarToggled(false)} />}
      {workspaceReady && <Workbench query={messageSearch} setQuery={setMessageSearch} tab={tab} setTab={setTab} state={workspaceState} threads={threads}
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
        fork={(source,index)=>{
          if(!canLeave()) return;
          const project=projects.find(p=>p.threads.includes(source)||p.id===source.projectId);
          const transcript=runStateByThread[source.id].transcript.slice(0,index+1);
          const id=crypto.randomUUID();
          const boundary=transcript.findIndex(row=>row.id===source.contextStart);
          const summary=transcript.slice(boundary+1).filter(row=>row.tone!=="tool").map(row=>(row.tone==="user"?"用户":"助手")+"："+row.text).join("\n").slice(-12000);
          const thread:ThreadItem={...source,id,title:"分支 · "+source.title,age:"刚刚",comparison:undefined,
            contextStart:transcript.at(-1)?.id,summary};
          if(chats.includes(source)){
            thread.groupId=source.groupId??source.id;
            thread.botMain=source.botMain;
          }
          setWorkspaceState(s=>({...s,activeThreadId:id,
            ...(chats.includes(source)?{chats:[thread,...s.chats??[]]}:{projects:s.projects.map(p=>p.id===project?.id?{...p,threads:[thread,...p.threads]}:p)}),
            runStateByThread:{...s.runStateByThread,[id]:{...emptyRunState,transcript}}
          }));
          setTab(undefined);
        }}
      />}
      <Sidebar
        workbench={<button className="wb-tasks" aria-label="任务中心" title="任务中心" onClick={()=>setTab("任务中心")}>
          <TasksIcon size={15} aria-hidden="true" />任务{unread.size ? <em aria-label={`${unread.size} 条未读`}>{unread.size}</em> : null}</button>}
        onSearchMessages={text=>{setMessageSearch(text);setTab("全文搜索");}}
        chats={chats}
        botActions={<>
          {team && <BotPicker {...pickerProps} activeId="" disabled={false} onSelect={id => id && openBot(id)} />}
          <TeamDialog createOnly bots={bots} disabled={false} onSave={createGroup} />
        </>}

        blockedProjectIds={blockedProjectIds}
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
        previewByThread={previewByThread}
        onOpenBot={id=>canLeave() && openBot(id)}
        onOpenItems={id=>showBotPanel(id,"items")}
        attentionThreadIds={[...chats.map(item => item.id), ...projects.flatMap(project => project.threads.map(thread => thread.id))].filter(id =>
          waitingThreads.has(id) || runStateByThread[id]?.pendingApprovalId || runStateByThread[id]?.status === "error")}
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

      <div className="chat-layout">
      <main data-runtime={runtime} data-welcome={welcome} className={`thread-view ${isSettingsOpen ? "with-settings" : ""}`} aria-label="Agent Console">
        {isSettingsOpen ? (
          <RunSettingsPanel
            bots={bots}
            settings={runSettings}
            disabled={runState.status === "queued" || runState.status === "running"}
            onClose={() => setIsSettingsOpen(false)}
            onChange={setRunSettings}
          />
        ) : null}

        {emptyWorkspace ? <div className="empty-projects">
          <FolderIcon size={36}/>
          <h2>选择 Bot 或打开项目</h2>
          <BotPicker {...pickerProps} activeId="" disabled={false} onSelect={id => id && openBot(id)} />
          <button type="button" onClick={handleOpenProject}>选择项目文件夹</button>
          <button type="button" onClick={() => setSidebarToggled(value => !value)}>切换侧栏</button>
        </div> : <>
        <ThreadTopbar
          controls={<>
            <button type="button" className="nav-toggle" aria-label="切换侧栏" title="切换侧栏" onClick={() => setSidebarToggled(value => !value)}>
              <svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                <rect x="2" y="3" width="16" height="14" rx="2"/><path d="M8 3v14"/>
              </svg>
            </button>
            {team && <TeamDialog bots={bots} team={team} disabled={groupBusy || busy || waiting}
              onSave={value => configureThread({ team: value }, value.name)} />}
            {!team && <BotPicker {...pickerProps} activeId={activeBot?.id ?? ""}
              disabled={runState.status === "running" || runState.status === "queued"}
              onSelect={id => chat && !id ? handleNewThread() : canLeave() && (chat ? openBot(id) : bindBot(id))} />}
            <CommandPalette commands={[
              ...(["任务中心","全文搜索"] as const).map(name=>({label:name,group:"工作台",run:()=>setTab(name)})),
              { label: "上下文", group: "工作台", run: () => setIsContextOpen(true) },
              ...(team || busy ? [] : bots.map(bot => ({
                label: bot.name, group: "切换 Bot", run: () => canLeave() && (chat ? openBot(bot.id) : bindBot(bot.id))
              }))),
              { label: "新建会话", group: team?.name ?? activeProject.name, run: newSession },
              ...(standalone ? [] : [{ label: "新建隔离任务", group: activeProject.name, run: () => void handleNewIsolatedTask(activeProject.id) }]),
              { label: "打开项目文件夹", group: "工作区", run: handleOpenProject },
              { label: "切换模型", group: "配置", run: () => setIsModelSwitchOpen(true) },
              { label: "打开设置", group: "配置", run: () => setIsSettingsOpen(true) },
              { label: "切换右侧面板", group:"视图", run:togglePanel },
              { label: "切换运行详情", group: "视图", run: handleToggleRunDetails },
              ...(standalone ? [] : [{ label: "切换文件编辑器", group: "视图", run: handleToggleFileEditor }]),
              ...[...projects, { name: "Bots", threads: chats }].flatMap(project => project.threads.map(thread => ({
                label: thread.team ? sessionTitle(thread) : thread.title, group: thread.team?.name ?? project.name,
                search: (terms: string[]) => {
                  const messages = runStateByThread[thread.id]?.transcript ?? [];
                  for (let i = messages.length - 1; i >= 0; i--) {
                    const row = messages[i];
                    if (row.tone === "tool" || row.tone === "subtle") continue;
                    const text = row.text.toLowerCase();
                    if (!terms.every(term => text.includes(term))) continue;
                    const start = Math.max(0, text.indexOf(terms[0]) - 18);
                    return { excerpt: (start ? "…" : "") + row.text.slice(start, start + 90), jump: () => {
                      loadedPages.current.set(thread.id, Math.max(0, i - 12));
                      setSearchRevision(value => value + 1);
                      setJump({ threadId: thread.id, index: i });
                      selectConversation(thread.id);
                    }};
                  }
                },
                run: () => selectConversation(thread.id)
              })))
            ]} />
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
          workspaceName={team?.name ?? activeProject.name}
          status={runState.status}
          activity={<ActivityMenu key={activeThreadId} popover={!botPanel} open={sidePanel.open} onToggle={togglePanel} needs={!team && activeBot ? needsYouByBot[activeBot.id] : 0} state={runState} progress={progress[activeThreadId]} />}
          workingDirectory={activeCwd ?? "未关联项目"}
          isFileEditorOpen={isFileEditorOpen}
          isRunDetailsOpen={isRunDetailsOpen}
          onToggleFileEditor={standalone ? undefined : handleToggleFileEditor}
          onToggleRunDetails={handleToggleRunDetails}
          mcpActivity={runState.mcpActivity}
        />

        {team && <TeamPanel key={activeThreadId} team={team} bots={bots} progress={progress[activeThreadId]}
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
          }} />}
        <section
          className={team ? "conversation group-chat" : "conversation"}
          aria-label="Conversation"
          ref={conversationRef}
          onScroll={handleConversationScroll}
        >
          {welcome ? (
            <section className="empty-workbench" aria-label="空工作台">
              <img width="56" height="56" src="/agentmatrix.png" alt="" />
              <strong>{team?.name ?? activeBot?.name ?? "今天想做点什么？"}</strong>
              <div className="launch-context">
                <span title={activeCwd}>{activeProject.name}</span>
              </div>
            </section>
          ) : null}

          <ConversationHistory key={activeThreadId + ":" + searchRevision}
            initialFirst={loadedPages.current.get(activeThreadId)}
            onPage={first => loadedPages.current.set(activeThreadId, first)}
            focusIndex={jump?.threadId===activeThreadId?jump.index:undefined} messages={runState.transcript} running={busy} collapsible={!!team} botEmoji={botEmoji}
            onEdit={waiting || runState.pendingApprovalId ? undefined : editMessage}
            onRetry={lastPrompt ? () => handleSubmit(lastPrompt.text, lastPrompt) : undefined} />

          {runState.status === "running" && !runState.pendingApprovalId ? (
            <div className="thinking-indicator">
              <span className="thinking-dots">
                <span />
                <span />
                <span />
              </span>
              <span className="thinking-label">{(streamPhaseByThread[activeThreadId] ?? "idle") === "thinking" ? "思考中…" : "生成中…"}</span>
              <RunElapsed since={runState.runStartedAt} />
            </div>
          ) : runState.lastRun && runState.status !== "idle" && !busy ? <RunSummary run={runState.lastRun} /> : null}

          {runState.changedFiles.length > 0 ? (
            <DiffCard
              approval={runState.approval}
              changedFiles={runState.changedFiles}
              expanded={runState.expandedFiles}
              checkpoint={!!activeTaskRun?.checkpoint}
              revertDisabled={!canRestoreChanges}
              selectedPatch={runState.selectedPatch}
              selectedPatchError={runState.selectedPatchError}
              selectedPatchPath={runState.selectedPatchPath}
              onReview={handleReviewChanges}
              onSelectFile={(file) => { void handleSelectChangedFile(file); }}
              onClosePatch={() => updateRunState((state) => ({
                ...state,
                selectedPatch: undefined,
                selectedPatchError: undefined,
                selectedPatchPath: undefined
              }))}
              onRevert={() => { void handleRestoreChanges(); }}
              onRevertFile={(file) => { void handleRestoreSingleFile(file); }}
              onRefresh={() => { void handleRefreshChanges(); }}
              onToggleExpanded={() => updateRunState((state) => ({ ...state, expandedFiles: !state.expandedFiles }))}
            />
          ) : null}

        </section>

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
            initialEditId={keyPrompt}
            runtime={runtime}
            standalone={standalone}
            botModel={activeBot?.sdkModel || (activeBot?.policy?.profileId ? selectedProfile.model : undefined)}
            codexDefault={codexDefault}
            codexModel={workspaceState.codexModel}
            codexEffort={workspaceState.codexEffort}
            onCodexChange={(codexModel, codexEffort) => setWorkspaceState(s => ({ ...s, codexModel, codexEffort }))}
            onRuntimeChange={value => {
              if (value !== runtime) configureThread({ runtime: value }, value === "codex" ? "Codex CLI" : "Claude SDK");
            }}
            settings={runSettings}
            disabled={runState.status === "queued" || runState.status === "running"}
            onChange={setRunSettings}
            onClose={() => { setKeyPrompt(undefined); setIsModelSwitchOpen(false); }}
            onManage={() => {
              setIsModelSwitchOpen(false);
              setIsSettingsOpen(true);
            }}
          />
        ) : null}

        {isFileEditorOpen && !standalone ? (
          <FileEditorPanel
            cwd={activeCwd ?? ""}
            onClose={() => setIsFileEditorOpen(false)}
          />
        ) : null}

        {isRunDetailsOpen ? (
          <RunDetailsPanel
            cwd={activeCwd ?? "未关联项目"}
            modelLabel={modelLabel(runSettings)}
            runState={runState}
            taskRun={activeTaskRun}
            title={activeThread.title}
            onClose={() => setIsRunDetailsOpen(false)}
          />
        ) : null}

        <div className="composer-stack">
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
              <ApprovalPromptCard
                error={runState.approvalActionError}
                message={runState.pendingApprovalMessage}
                pending={runState.approvalActionPending}
                stalled={runState.approvalActionStalled}
                toolName={runState.pendingApprovalToolName}
                onAllow={() => { void handleApprovalDecision("allow"); }}
                onDeny={() => { void handleApprovalDecision("deny"); }}
              />
            </div>
          ) : null}

          {team && <TeamSteps progress={progress[activeThreadId]} busy={busy}
            onConfirm={() => decidePlan(true)} onReject={() => decidePlan(false)} />}

          {resumable && <div className="resume-turn">
            <div><strong>{resumable.teamRecovery?.pending ? "待确认分工" : resumable.interrupted ? "上次运行中断" : "任务未完成"}</strong>
              <span>{resumeDescription(resumable,runState)}</span></div>
            <button type="button" onClick={()=>handleResume(resumable)}>{resumeLabel(resumable)}</button>
          </div>}
          {outbox.length>0 && <div className="wb-queue-list">
            {outbox.map((item,i)=>{
              const isEditing = editingQueue?.threadId === activeThreadId && editingQueue.index === i;
              const saveEdit = () => {
                if (!editingQueue) return;
                const trimmed = editingQueue.text.trim();
                if (trimmed) {
                  changeQueue(items => items.map((v, k) => k === i ? { ...v, prompt: promptWithContext(trimmed, editingQueue.refs) } : v));
                }
                setEditingQueue(null);
              };
              return <div className="wb-queue" key={i}>
                {isEditing ? (
                  <>
                    <input
                      className="wb-queue-input"
                      aria-label="编辑待发送消息"
                      autoFocus
                      value={editingQueue.text}
                      onChange={event => setEditingQueue(current => current ? { ...current, text: event.target.value } : null)}
                      onKeyDown={event => {
                        if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); saveEdit(); }
                        else if (event.key === "Escape") { event.preventDefault(); setEditingQueue(null); }
                      }}
                    />
                    <button type="button" onClick={saveEdit}>保存</button>
                    <button type="button" onClick={() => setEditingQueue(null)}>取消</button>
                  </>
                ) : (
                  <>
                    <span title={item.prompt}>待发送 {i+1} · {displayTextFromPrompt(item.prompt)}</span>
                    {canSteer && <button type="button" onClick={()=>{
                      const submittedThreadId = activeThreadId;
                      changeQueue(items=>items.filter((_,k)=>k!==i), submittedThreadId);
                      void clientRef.current.sendPromptToThread?.(submittedThreadId, item.prompt).then(sentId => {
                        if (sentId) {
                          setWorkspaceState(s => {
                            const prev = s.runStateByThread[submittedThreadId] ?? emptyRunState;
                            return { ...s, runStateByThread: { ...s.runStateByThread, [submittedThreadId]: { ...prev, transcript: [...prev.transcript, createUserMessage(item.prompt)], status: "running" } } };
                          });
                          return;
                        }
                        changeQueue(items => [item, ...items], submittedThreadId);
                      }).catch(() => changeQueue(items => [item, ...items], submittedThreadId));
                    }}>立即发送</button>}
                    {i>0 && <button type="button" onClick={()=>{ setEditingQueue(null); changeQueue(items=>{const next=items.slice();next.splice(i-1,0,...next.splice(i,1));return next;}); }}>上移</button>}
                    <button type="button" onClick={()=>{
                      const msg=createUserMessage(item.prompt);
                      setEditingQueue({ threadId: activeThreadId, index: i, text: msg.text, refs: msg.contextReferences ?? [] });
                    }}>编辑</button>
                    <button type="button" onClick={()=>{ setEditingQueue(null); changeQueue(items=>items.filter((_,k)=>k!==i)); }}>移除</button>
                  </>
                )}
              </div>;
            })}
            {!busy && !waiting && <button type="button" disabled={outbox[0].cwd!==activeCwd} onClick={()=>setWorkspaceState(s=>advance(s,waitingThreads,activeThreadId))}>{outbox[0].cwd!==activeCwd?"请恢复原项目后继续":"继续队列"}</button>}
          </div>}
          <Composer queueEnabled steerEnabled={canSteer} key={activeThreadId}
            members={team && bots.filter(b => team.memberIds.includes(b.id)).map(({id,name,emoji}) => ({id,name,emoji,lead:id === team.coordinatorId}))}
            contextButton={<ContextIndicator key={activeThreadId} thread={activeThread} run={runState}
              busy={busy||waiting||emptyWorkspace} open={isContextOpen} onOpenChange={setIsContextOpen}
              onReset={summary=>configureThread({summary},summary?"已压缩":"已清空")}/>}
            value={composerValue}
            contextReferences={composerReferences}
            disabled={!!chat?.botMain && !activeBot || waiting || !!runState.pendingApprovalId}
            stopLabel={runState.status==="queued"?"取消排队":"停止生成"}
            onStop={busy ? ()=>handleCancelRun() : undefined}
            modelLabel={displayModel}
            modelDetail={runtime === "codex" ? "Codex · " + (activeBot?.policy?.codexModel || workspaceState.codexModel || codexDefault || "默认") : "SDK · " + (activeBot?.sdkModel || selectedProfile.model || displayModel)}
            chatOnly={standalone || activeBot?.noTools}
            projectPicker={chat && (
              <span className="chat-project-wrap" data-linked={!!linked}>
                <FolderIcon size={14} className="chat-project-icon" aria-hidden="true" />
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
                <ChevronDownIcon size={12} className="chat-project-chevron" aria-hidden="true" />
              </span>
            )}
            permissionMode={runSettings.permissionMode}
            onChange={setComposerValue}
            onAddContext={handleAddContext}
            onRemoveContext={handleRemoveContext}
            onOpenModelSwitch={() => setIsModelSwitchOpen(true)}
            onPermissionModeChange={(permissionMode) => setRunSettings((current) => ({ ...current, permissionMode }))}
            onSubmit={submitComposer}
          />
        </div>
        </>}
      </main>
      {botPanel && sidePanel.open && !emptyWorkspace && <SidePanel key={activeThreadId+":"+activeBot?.id}
        state={runState} progress={progress[activeThreadId]} bot={team ? undefined : activeBot}
        bots={bots} settings={runSettings} items={activeBot ? botItems[activeBot.id] ?? [] : []}
        tab={sidePanel.tab} onClose={togglePanel} onTab={tab=>{
          if(tab===sidePanel.tab) return true;
          if(!canLeave()) return false;
          openSidePanel(tab);
          return true;
        }}
        disabled={busy || waiting} onDirty={setDirtySettings}
        onMemoryChange={()=>void syncBots().catch(()=>undefined)}
        onReply={(item,text)=>void replyToItem(item,text).catch(error=>window.alert(String(error)))}
        onCreate={createBot} onSave={bot=>updateBot(bot.id,bot)} onDelete={id=>updateBot(id)}
      />}
      </div>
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

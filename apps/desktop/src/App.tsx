import { useEffect, useMemo, useRef, useState } from "react";
import { Composer } from "./components/Composer";
import { DiffCard } from "./components/DiffCard";
import { ModelSwitchDialog } from "./components/ModelSwitchDialog";
import { RunSettingsPanel } from "./components/RunSettingsPanel";
import { Sidebar } from "./components/Sidebar";
import { ThreadTopbar } from "./components/ThreadTopbar";
import { TranscriptMessage } from "./components/TranscriptMessage";
import { ApprovalPromptCard } from "./components/ApprovalPromptCard";
import { FileEditorPanel } from "./components/FileEditorPanel";
import { createAgentClient, unknownErrorMessage } from "./services/agentClient";
import { loadGitDiffSummary, loadGitFilePatch } from "./services/gitDiff";
import { loadRunSettingsFallback, loadRunSettings, persistRunSettings } from "./services/settingsStore";
import { loadWorkspaceState, loadWorkspaceStateFallback, persistWorkspaceState } from "./services/workspaceStore";
import { applyAgentEvent, createMessage, createUserMessage, promptWithContext } from "./utils/transcript";
import { sdkOptionsFromSettings, trimmedOrUndefined, toolList } from "./utils/sdkOptions";
import { mcpServersForSdk } from "./utils/mcp";
import { activeModelProfile, findProjectByThread, findThread, modelLabel, projectIdFromPath, projectNameFromPath, selectedDialogPath, withTimeout } from "./utils/misc";
import { APPROVAL_DECISION_TIMEOUT_MS, composeSystemPrompt, defaultRunSettings, defaultWorkspaceState } from "./constants";
import type { AgentClient } from "./services/agentClient";
import type { ApprovalState, ChangedFile, Project, RunSettings, RunSettingsUpdater, RunState, ThreadItem, WorkspaceState } from "./types/app";

type AppProps = {
  agentClient?: AgentClient;
};

export function App({ agentClient }: AppProps = {}) {
  const clientRef = useRef<AgentClient>(agentClient ?? createAgentClient());
  const workspaceHydratedRef = useRef(false);
  const conversationRef = useRef<HTMLElement | null>(null);
  // Whether the user is "pinned" to the bottom; if they scroll up, we stop auto-following.
  const stickToBottomRef = useRef(true);
  const [isPinned, setIsPinned] = useState(true);

  const scrollConversationToBottom = () => {
    const el = conversationRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  };

  const handleConversationScroll = () => {
    const el = conversationRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const pinned = distanceFromBottom < 80;
    stickToBottomRef.current = pinned;
    setIsPinned(pinned);
  };

  const [workspaceState, setWorkspaceState] = useState<WorkspaceState>(() => loadWorkspaceStateFallback(defaultWorkspaceState));
  const [composerValue, setComposerValue] = useState("");
  const [composerReferences, setComposerReferences] = useState<string[]>([]);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isModelSwitchOpen, setIsModelSwitchOpen] = useState(false);
  const [isFileEditorOpen, setIsFileEditorOpen] = useState(false);
  const [runSettings, setRunSettingsState] = useState<RunSettings>(() => loadRunSettingsFallback(defaultRunSettings));
  const { activeThreadId, projects, runStateByThread } = workspaceState;

  const activeThread = useMemo(() => findThread(projects, activeThreadId), [activeThreadId, projects]);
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
  const activeProject = useMemo(() => findProjectByThread(projects, activeThreadId), [activeThreadId, projects]);

  useEffect(() => {
    let isMounted = true;
    loadRunSettings(defaultRunSettings).then((settings) => {
      if (isMounted) setRunSettingsState(settings);
    });
    return () => { isMounted = false; };
  }, []);

  useEffect(() => {
    let isMounted = true;
    loadWorkspaceState(defaultWorkspaceState).then((state) => {
      if (isMounted) {
        workspaceHydratedRef.current = true;
        setWorkspaceState(state);
      }
    });
    return () => { isMounted = false; };
  }, []);

  useEffect(() => {
    if (!workspaceHydratedRef.current) return;
    void persistWorkspaceState(workspaceState);
  }, [workspaceState]);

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

  async function handleSubmit() {
    const userText = composerValue.trim();
    const prompt = promptWithContext(userText, composerReferences);
    if (!prompt || runState.status === "running") return;

    const userMessage = createUserMessage(prompt);
    const submittedThreadId = activeThreadId;

    // Auto-name a brand-new thread from its first user question (instead of the
    // default "新对话"): take the first line, trimmed, capped at 30 chars.
    const currentThread = findThread(projects, submittedThreadId);
    if (currentThread && currentThread.title === "新对话") {
      const firstLine = userText.split(/\r?\n/)[0].trim();
      const derivedTitle = firstLine
        ? firstLine.length > 30
          ? `${firstLine.slice(0, 30)}…`
          : firstLine
        : "新对话";
      setWorkspaceState((current) => ({
        ...current,
        projects: current.projects.map((project) => ({
          ...project,
          threads: project.threads.map((thread) =>
            thread.id === submittedThreadId ? { ...thread, title: derivedTitle } : thread
          )
        }))
      }));
    }

    // Pin back to the bottom when a new run starts.
    stickToBottomRef.current = true;
    setIsPinned(true);

    updateRunState((state) => ({
      transcript: [...state.transcript, userMessage],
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
      status: "running",
      error: undefined,
      mcpActivity: {}
    }));
    setComposerValue("");
    setComposerReferences([]);
    const profile = activeModelProfile(runSettings);
    const submittedCwd = trimmedOrUndefined(activeProject.path ?? runSettings.cwd);

    try {
      await Promise.resolve();
      for await (const event of clientRef.current.submit({
        prompt,
        threadId: submittedThreadId,
        apiKey: trimmedOrUndefined(profile.apiKey),
        baseUrl: trimmedOrUndefined(profile.baseUrl),
        cwd: submittedCwd,
        fallbackModel: trimmedOrUndefined(profile.fallbackModel),
        maxTurns: Number.isFinite(runSettings.maxTurns) && runSettings.maxTurns > 0 ? runSettings.maxTurns : 1000,
        model: trimmedOrUndefined(profile.model),
        permissionMode: trimmedOrUndefined(runSettings.permissionMode),
        allowedTools: toolList(runSettings.allowedTools),
        disallowedTools: toolList(runSettings.disallowedTools),
        sessionId: runState.sessionId,
        systemPrompt: composeSystemPrompt(runSettings.systemPrompt),
        mcpServers: mcpServersForSdk(runSettings.mcpServers),
        ...sdkOptionsFromSettings(runSettings)
      })) {
        setWorkspaceState((current) => {
          const previous = current.runStateByThread[submittedThreadId] ?? emptyRunState;
          return {
            ...current,
            runStateByThread: {
              ...current.runStateByThread,
              [submittedThreadId]: applyAgentEvent(previous, event)
            }
          };
        });
      }
      if (submittedCwd) {
        const changedFiles = await loadGitDiffSummary(submittedCwd);
        if (changedFiles.length > 0) {
          setWorkspaceState((current) => {
            const previous = current.runStateByThread[submittedThreadId] ?? emptyRunState;
            return {
              ...current,
              runStateByThread: {
                ...current.runStateByThread,
                [submittedThreadId]: {
                  ...previous,
                  changedFiles,
                  selectedPatch: undefined,
                  selectedPatchError: undefined,
                  selectedPatchPath: undefined
                }
              }
            };
          });
        }
      }
      setWorkspaceState((current) => {
        const previous = current.runStateByThread[submittedThreadId] ?? emptyRunState;
        return {
          ...current,
          runStateByThread: {
            ...current.runStateByThread,
            [submittedThreadId]: previous.status === "running" ? { ...previous, status: "complete" } : previous
          }
        };
      });
    } catch (error) {
      const message = unknownErrorMessage(error, "Agent stream failed");
      setWorkspaceState((current) => {
        const previous = current.runStateByThread[submittedThreadId] ?? emptyRunState;
        return {
          ...current,
          runStateByThread: {
            ...current.runStateByThread,
            [submittedThreadId]: applyAgentEvent(previous, { type: "error", message })
          }
        };
      });
    }
  }

  async function handleCancelRun() {
    if (runState.status !== "running") return;
    updateRunState((state) => ({
      ...state,
      transcript: [...state.transcript, { ...createMessage("运行已取消。"), tone: "subtle" }],
      status: "cancelled",
      pendingApprovalId: undefined,
      pendingApprovalMessage: undefined,
      pendingApprovalToolName: undefined
    }));
    void clientRef.current.cancel?.();
  }

  function handleNewThread() {
    if (!activeProject.path) {
      void handleOpenProject();
      return;
    }

    const newThreadId = `thread-local-${Date.now()}`;
    const newThread: ThreadItem = {
      id: newThreadId,
      title: "新对话",
      age: "刚刚",
      status: "active"
    };

    setWorkspaceState((current) => ({
      ...current,
      projects: current.projects.map((project, index): Project => {
        if (project.id !== activeProject.id && index !== 0) return project;
        return {
          ...project,
          threads: [newThread, ...project.threads.map((thread): ThreadItem => ({ ...thread, status: "idle" }))]
        };
      }),
      activeThreadId: newThreadId,
      runStateByThread: {
        ...current.runStateByThread,
        [newThreadId]: {
          transcript: [createMessage("新线程已创建。输入任务后会连接 Claude Agent SDK sidecar 运行。")],
          events: [],
          changedFiles: [],
          approval: "pending",
          expandedFiles: false,
          status: "idle"
        }
      }
    }));
  }

  function handleSelectProject(projectId: string) {
    const project = projects.find((item) => item.id === projectId);
    const nextThreadId = project?.threads[0]?.id;
    if (!project || !nextThreadId) return;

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
          status: item.id === projectId && index === 0 ? "active" : "idle"
        }))
      }))
    }));
  }

  async function handleOpenProject() {
    try {
      const { open } = await import("@tauri-apps/plugin-dialog");
      const selected = selectedDialogPath(await open({
        directory: true,
        multiple: false,
        title: "打开项目文件夹"
      }));
      if (!selected) return;

      const name = projectNameFromPath(selected);
      const existingProject = projects.find((project) => project.path === selected);
      const nextThreadId = existingProject?.threads[0]?.id ?? `thread-local-${Date.now()}`;
      const newThread: ThreadItem = {
        id: nextThreadId,
        title: "新对话",
        age: "刚刚",
        status: "active"
      };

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
              id: projectIdFromPath(selected),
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
    } catch (error) {
      updateRunState((state) => applyAgentEvent(state, {
        type: "error",
        message: unknownErrorMessage(error, "打开项目文件夹失败")
      }));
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
    const approvalId = runState.pendingApprovalId;
    if (runState.approvalActionPending) return;

    updateRunState((state) => ({
      ...state,
      approvalActionPending: true,
      approvalActionError: undefined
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
          "审批指令未及时发送到 sidecar。通常是当前会话已卡住，先停止运行再重试。"
        );
      } catch (error) {
        updateRunState((state) => ({
          ...state,
          approvalActionPending: false,
          approvalActionError: unknownErrorMessage(error, "审批提交失败")
        }));
        return;
      }
    }
    updateRunState((state) => ({
      ...state,
      approval: behavior === "allow" ? "approved" : "reverted",
      approvalActionPending: false,
      approvalActionError: undefined,
      pendingApprovalId: undefined,
      pendingApprovalMessage: undefined,
      pendingApprovalToolName: undefined
    }));
  }

  async function handleSelectChangedFile(file: ChangedFile) {
    const cwd = trimmedOrUndefined(activeProject.path ?? runSettings.cwd);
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

  return (
    <div
      className="codex-window"
      data-accent={runSettings.appearance.accentColor}
      data-density={runSettings.appearance.compactMode ? "compact" : "comfortable"}
      data-font-size={runSettings.appearance.fontSize}
      data-theme={runSettings.appearance.theme}
    >
      <Sidebar
        activeProjectId={activeProject.id}
        activeThreadId={activeThreadId}
        isSettingsOpen={isSettingsOpen}
        onNewThread={handleNewThread}
        onOpenProject={handleOpenProject}
        onSelectProject={handleSelectProject}
        onToggleSettings={() => setIsSettingsOpen((value) => !value)}
        onSelectThread={(threadId) => setWorkspaceState((current) => ({ ...current, activeThreadId: threadId }))}
        projects={projects}
      />

      <main className={`thread-view ${isSettingsOpen ? "with-settings" : ""}`} aria-label="Agent Console">
        <ThreadTopbar
          title={activeThread.title}
          workspaceName={activeProject.name}
          isFileEditorOpen={isFileEditorOpen}
          isRunning={runState.status === "running"}
          onCancelRun={handleCancelRun}
          onToggleFileEditor={() => setIsFileEditorOpen((value) => !value)}
          mcpActivity={runState.mcpActivity}
        />

        <section
          className="conversation"
          aria-label="Conversation"
          ref={conversationRef}
          onScroll={handleConversationScroll}
        >
          {runState.transcript.map((message, index) => (
            <TranscriptMessage index={index} key={message.id} message={message} />
          ))}

          {runState.status === "running" && !runState.pendingApprovalId ? (
            <div className="thinking-indicator">
              <span className="thinking-dots">
                <span />
                <span />
                <span />
              </span>
              <span className="thinking-label">思考中…</span>
            </div>
          ) : null}

          {runState.changedFiles.length > 0 ? (
            <DiffCard
              approval={runState.approval}
              changedFiles={runState.changedFiles}
              expanded={runState.expandedFiles}
              selectedPatch={runState.selectedPatch}
              selectedPatchError={runState.selectedPatchError}
              selectedPatchPath={runState.selectedPatchPath}
              onApprove={() => { void handleApprovalDecision("allow"); }}
              onSelectFile={(file) => { void handleSelectChangedFile(file); }}
              onRevert={() => { void handleApprovalDecision("deny"); }}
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

        {isSettingsOpen ? (
          <RunSettingsPanel
            settings={runSettings}
            disabled={runState.status === "running"}
            onClose={() => setIsSettingsOpen(false)}
            onChange={setRunSettings}
          />
        ) : null}

        {isModelSwitchOpen ? (
          <ModelSwitchDialog
            settings={runSettings}
            disabled={runState.status === "running"}
            onChange={setRunSettings}
            onClose={() => setIsModelSwitchOpen(false)}
            onManage={() => {
              setIsModelSwitchOpen(false);
              setIsSettingsOpen(true);
            }}
          />
        ) : null}

        {isFileEditorOpen ? (
          <FileEditorPanel
            cwd={trimmedOrUndefined(activeProject.path ?? runSettings.cwd) ?? ""}
            onClose={() => setIsFileEditorOpen(false)}
          />
        ) : null}

        <div className="composer-stack">
          {runState.pendingApprovalId && runState.pendingApprovalMessage ? (
            <div className="approval-dock">
              <ApprovalPromptCard
                error={runState.approvalActionError}
                message={runState.pendingApprovalMessage}
                pending={runState.approvalActionPending}
                toolName={runState.pendingApprovalToolName}
                onAllow={() => { void handleApprovalDecision("allow"); }}
                onDeny={() => { void handleApprovalDecision("deny"); }}
              />
            </div>
          ) : null}

          <Composer
            value={composerValue}
            contextReferences={composerReferences}
            disabled={runState.status === "running"}
            modelLabel={modelLabel(runSettings)}
            permissionMode={runSettings.permissionMode}
            onChange={setComposerValue}
            onAddContext={handleAddContext}
            onRemoveContext={handleRemoveContext}
            onOpenModelSwitch={() => setIsModelSwitchOpen(true)}
            onPermissionModeChange={(permissionMode) => setRunSettings((current) => ({ ...current, permissionMode }))}
            onSubmit={handleSubmit}
          />
        </div>
      </main>
    </div>
  );
}

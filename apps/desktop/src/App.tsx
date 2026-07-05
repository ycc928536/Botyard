import { useMemo, useState } from "react";
import { Composer } from "./components/Composer";
import { DiffCard } from "./components/DiffCard";
import { Sidebar } from "./components/Sidebar";
import { ThreadTopbar } from "./components/ThreadTopbar";
import { initialChangedFiles, initialTranscript, nextRunFiles, projects as initialProjects } from "./data/mockData";
import type { ApprovalState, Project, RunState, ThreadItem, TranscriptItem } from "./types/app";

const initialRunState: RunState = {
  transcript: initialTranscript,
  changedFiles: initialChangedFiles,
  approval: "pending",
  expandedFiles: false
};

function findThread(projects: Project[], threadId: string): ThreadItem {
  return projects.flatMap((project) => project.threads).find((thread) => thread.id === threadId) ?? projects[0].threads[0];
}

function createMessage(text: string, id?: string): TranscriptItem {
  return {
    id: id ?? `message-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    text
  };
}

export function App() {
  const [projects, setProjects] = useState<Project[]>(initialProjects);
  const [activeThreadId, setActiveThreadId] = useState(initialProjects[0].threads[0].id);
  const [composerValue, setComposerValue] = useState("");
  const [runStateByThread, setRunStateByThread] = useState<Record<string, RunState>>({
    [initialProjects[0].threads[0].id]: initialRunState
  });

  const activeThread = useMemo(() => findThread(projects, activeThreadId), [activeThreadId, projects]);
  const emptyRunState = useMemo<RunState>(() => ({
    transcript: [
      createMessage(
        "这个线程还没有运行记录。输入一个任务后，MVP 会模拟 Claude Code 的响应、工具调用和 diff 结果。",
        `empty-${activeThreadId}`
      )
    ],
    changedFiles: [],
    approval: "pending" as ApprovalState,
    expandedFiles: false
  }), [activeThreadId]);
  const runState = runStateByThread[activeThreadId] ?? emptyRunState;

  function updateRunState(updater: (state: RunState) => RunState) {
    setRunStateByThread((current) => {
      const previous = current[activeThreadId] ?? emptyRunState;
      return {
        ...current,
        [activeThreadId]: updater(previous)
      };
    });
  }

  function handleSubmit() {
    const prompt = composerValue.trim();
    if (!prompt) return;

    const userMessage = createMessage(prompt);
    const assistantMessage = createMessage("我会按 Codex 风格处理这个请求：先读取上下文，再生成变更摘要，并把需要审核的 diff 放在下方。");

    updateRunState((state) => ({
      transcript: [...state.transcript, userMessage, assistantMessage],
      changedFiles: nextRunFiles,
      approval: "pending",
      expandedFiles: false
    }));
    setComposerValue("");
  }

  function handleNewThread() {
    const newThreadId = `thread-local-${Date.now()}`;
    const newThread: ThreadItem = {
      id: newThreadId,
      title: "新对话",
      age: "刚刚",
      status: "active"
    };

    setProjects((current) => current.map((project, index): Project => {
      if (index !== 0) return project;
      return {
        ...project,
        threads: [newThread, ...project.threads.map((thread): ThreadItem => ({ ...thread, status: "idle" }))]
      };
    }));
    setActiveThreadId(newThreadId);
    setRunStateByThread((current) => ({
      ...current,
      [newThreadId]: {
        transcript: [createMessage("新线程已创建。这个 MVP 现在会保留当前线程的本地假运行状态。")],
        changedFiles: [],
        approval: "pending",
        expandedFiles: false
      }
    }));
  }

  return (
    <div className="codex-window">
      <Sidebar
        activeThreadId={activeThreadId}
        onNewThread={handleNewThread}
        onSelectThread={setActiveThreadId}
        projects={projects}
      />

      <main className="thread-view">
        <ThreadTopbar title={activeThread.title} />

        <section className="conversation" aria-label="Conversation">
          {runState.transcript.map((message, index) => (
            <p className={index % 2 === 0 ? "agent-line" : "agent-line subtle"} key={message.id}>
              {message.text}
            </p>
          ))}

          {runState.changedFiles.length > 0 ? (
            <DiffCard
              approval={runState.approval}
              changedFiles={runState.changedFiles}
              expanded={runState.expandedFiles}
              onApprove={() => updateRunState((state) => ({ ...state, approval: "approved" }))}
              onRevert={() => updateRunState((state) => ({ ...state, approval: "reverted" }))}
              onToggleExpanded={() => updateRunState((state) => ({ ...state, expandedFiles: !state.expandedFiles }))}
            />
          ) : null}

          <div className="message-tools">
            <button aria-label="Copy">▢</button>
            <button aria-label="Open externally">↗</button>
          </div>
        </section>

        <Composer value={composerValue} onChange={setComposerValue} onSubmit={handleSubmit} />
      </main>
    </div>
  );
}

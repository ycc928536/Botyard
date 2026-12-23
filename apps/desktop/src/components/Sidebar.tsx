import "./sidebar.css";
import { Fragment, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { Project, ThreadItem } from "../types/app";
import { GroupAvatar } from "./GroupAvatar";
import { BotAvatar } from "./BotAvatar";
import { relativeTime } from "../utils/relativeTime";
import { FolderIcon, GearIcon, PlusIcon, SearchIcon, ChevronRightIcon, XIcon } from "./Icons";

type SidebarProps = {
  activeProjectId: string;
  activeThreadId: string;
  isSettingsOpen: boolean;
  onNewIsolatedTask: (projectId: string) => void;
  onNewThread: (projectId: string) => void;
  onOpenProject: () => void;
  onSelectProject: (projectId: string) => void;
  onToggleSettings: () => void;
  onSelectThread: (threadId: string) => void;
  projects: Project[];
  blockedProjectIds?: string[];
  onArchiveProject?: (id: string) => void;
  onRenameProject?: (id: string, name: string) => void;
  onPinProject?: (id: string) => void;
  botNamesByThread?: Record<string, string>;
  attentionThreadIds?: string[];
  /** Number of items waiting on the user, per thread (taken from the thread's bot). */
  needsYouByThread?: Record<string, number>;
  /** Persistent bots listed in their own section, separate from project threads. */
  chats?: ThreadItem[];
  onNewGroupSession?: (thread: ThreadItem) => void;
  onDeleteSession?: (id: string) => void;
  onDeleteGroup?: (groupId: string) => void;
  blockedChatIds?: string[];
  workbench?: ReactNode;
  onSearchMessages?: (text:string)=>void;
  botActions?: ReactNode;
  bots?: { id: string; name: string; emoji?: string }[];
  /** Every bot, including unused built-ins, to resolve group member avatars. */
  memberBots?: { id: string; name: string; emoji?: string }[];
  needsYouByBot?: Record<string, number>;
  /** Last message per thread, shown under bot and group rows. */
  previewByThread?: Record<string, string>;
  onOpenItems?: (id:string)=>void;
  onOpenBot?: (botId: string) => void;
};

export function Sidebar({
  activeProjectId,
  activeThreadId,
  isSettingsOpen,
  onNewIsolatedTask,
  onNewThread,
  onOpenProject,
  onSelectProject,
  onToggleSettings,
  onSelectThread,
  projects,
  blockedProjectIds = [],
  onArchiveProject,
  onPinProject,
  onRenameProject,
  botNamesByThread,
  attentionThreadIds,
  needsYouByThread,
  bots,
  memberBots,
  chats = [], onNewGroupSession, onDeleteGroup, onDeleteSession, blockedChatIds = [],
  botActions, workbench, onSearchMessages,
  needsYouByBot,
  previewByThread,
  onOpenBot, onOpenItems,
}: SidebarProps) {
  // Track which projects are expanded — a Set so multiple can stay open at once
  const [expandedIds, setExpandedIds] = useState<Set<string>>(
    () => new Set(activeProjectId ? [activeProjectId] : [])
  );
  const dialog = useRef<HTMLDialogElement>(null);
  // Relative times are computed while rendering, so render again as they age.
  const [, setClock] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setClock(value => value + 1), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const [menu, setMenu] = useState("");
  useEffect(() => {
    if (!menu) return;
    function dismiss(event: PointerEvent) {
      if (!(event.target instanceof Element) || !event.target.closest(".sidebar .project-line")) setMenu("");
    }
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [menu]);
  const [action, setAction] = useState<"rename" | "archive">("rename");
  const [targetId, setTargetId] = useState("");
  const target = projects.find(project => project.id === targetId);
  const [name, setName] = useState("");
  const [copyStatus, setCopyStatus] = useState("");
  function editProject(project: Project, operation: "rename" | "archive") {
    setTargetId(project.id);
    setName(project.name);
    setAction(operation);
    setMenu("");
    dialog.current?.showModal();
  }
  const [searchValue, setSearchValue] = useState("");
  const [filter, setFilter] = useState<"all" | "isolated" | "attention">("all");
  const isActiveBotOrGroup = chats.some(item => item.id === activeThreadId);
  const hasActiveProject = projects.some(project => project.id === activeProjectId);
  const [sidebarTab, setSidebarTab] = useState<"projects" | "bots">(() =>
    isActiveBotOrGroup || (!hasActiveProject && ((bots?.length ?? 0) > 0 || chats.length > 0 || !!botActions))
      ? "bots"
      : "projects"
  );
  useEffect(() => {
    if (isActiveBotOrGroup) setSidebarTab("bots");
    else if (hasActiveProject) setSidebarTab("projects");
  }, [isActiveBotOrGroup, hasActiveProject, activeProjectId, activeThreadId]);
  const attention = useMemo(() => new Set(attentionThreadIds), [attentionThreadIds]);
  const isolatedOnly = filter === "isolated";
  const hasIsolated = projects.some(p => p.threads.some(t => t.workspaceMode === "isolated"));
  const hasAttention = attention.size > 0 || Object.values(needsYouByBot ?? {}).some(Boolean);
  useEffect(() => {
    if (activeProjectId) setExpandedIds(prev => new Set(prev).add(activeProjectId));
  }, [activeProjectId, activeThreadId]);
  const normalizedSearch = normalizeSearch(searchValue);
  const isSearching = normalizedSearch.length > 0 || filter !== "all";
  const visibleProjects = useMemo(
    () => {
      const results = projectsForSearch(projects, normalizedSearch, botNamesByThread)
        .sort((a, b) => Number(!!b.project.pinned) - Number(!!a.project.pinned));
      if (filter === "all") return results;
      return results.map(({ project, threads }) => ({
        project,
        threads: threads.filter(thread => filter === "isolated" ? thread.workspaceMode === "isolated" : attention.has(thread.id))
      })).filter(result => result.threads.length);
    },
    [projects, normalizedSearch, filter, attention, botNamesByThread]
  );

  const botRows = useMemo(() => (bots ?? [])
    .filter(bot => !normalizedSearch || searchText(bot.name).includes(normalizedSearch))
    .map(bot => ({ bot, thread: chats.find(thread => thread.botMain && thread.botId === bot.id) }))
    .filter(({ bot, thread }) => filter !== "attention" || needsYouByBot?.[bot.id] || (thread && attention.has(thread.id))),
    [bots, chats, normalizedSearch, filter, needsYouByBot, attention]);
  const deleteDialog = useRef<HTMLDialogElement>(null);
  const [deleteId, setDeleteId] = useState<string>();
  const [foldedGroups, setFoldedGroups] = useState<Set<string>>(new Set());
  const [single, setSingle] = useState(false);
  const owner = single ? projects.find(project => project.threads.some(t=>t.id===deleteId)) : undefined;
  const deleting = owner ? owner.threads.filter(t=>t.id===deleteId) : chats.filter(item => item.team && (single ? item.id : item.groupId ?? item.id) === deleteId);
  const sessionTarget = deleting[0];
  const lastSession = owner ? owner.threads.length === 1 : single && sessionTarget && !chats.some(item => item.team && item.id !== sessionTarget.id &&
    (item.groupId ?? item.id) === (sessionTarget.groupId ?? sessionTarget.id));
  const blocked = deleting.some(item => blockedChatIds.includes(item.id));
  const groupRows = useMemo(() => {
    const rows = new Map<string, ThreadItem>();
    for (const item of chats) {
      if (!item.team || (filter === "attention" && !attention.has(item.id))) continue;
      if (normalizedSearch && !searchText(item.team.name, item.title).includes(normalizedSearch)) continue;
      const id = item.groupId ?? item.id;
      if (!rows.has(id) || item.id === activeThreadId) rows.set(id, item);
    }
    return [...rows.values()];
  }, [chats, normalizedSearch, filter, attention, activeThreadId]);
  const hasBotResults = !isolatedOnly && (botRows.length > 0 || groupRows.length > 0);
  const showAllSections = normalizedSearch.length > 0 || filter === "attention";
  const showBots = (showAllSections || sidebarTab === "bots") && (hasBotResults || (!!botActions && !isolatedOnly && sidebarTab === "bots"));
  const showProjects = showAllSections || sidebarTab === "projects";
  const botTotalCount = (bots?.length ?? 0) + new Set(chats.filter(item => item.team).map(item => item.groupId ?? item.id)).size;
  const botAttentionCount = Object.values(needsYouByBot ?? {}).reduce((sum, count) => sum + count, 0)
    + chats.filter(item => attention.has(item.id)).length;
  const projectAttentionCount = projects.reduce((sum, project) =>
    sum + project.threads.filter(thread => inProject(thread) && attention.has(thread.id)).length, 0);

  const handleToggleProject = (projectId: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(projectId)) {
        next.delete(projectId);
      } else {
        next.add(projectId);
      }
      return next;
    });
    if (projectId !== activeProjectId && (isSearching || !expandedIds.has(projectId))) onSelectProject(projectId);
  };

  return (
    <aside className="sidebar" aria-label="会话侧栏">
      <div className="app-mark">
        <span aria-hidden="true">
          <img src="/agentmatrix.png" width="28" height="28" alt="" />
        </span>
        <strong>Botyard</strong>
        {workbench}
      </div>

      <button type="button" className="sidebar-new-chat" aria-label="当前工作区对话"
        title="在工作区新建对话"
        onClick={() => {
          setSidebarTab("projects");
          setFilter("all");
          setSearchValue("");
          onNewThread(activeProjectId);
        }}>
        <PlusIcon size={17} />新建对话
      </button>

      <div className="workspace-tools">
        <div className="sidebar-search">
          <SearchIcon size={14} />
          <input
            aria-label="搜索项目或线程"
            value={searchValue}
            onChange={(event) => setSearchValue(event.target.value)}
            placeholder="搜索项目、Bot 或消息"
            onKeyDown={event => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing && onSearchMessages) {
                event.preventDefault();
                onSearchMessages(searchValue.trim());
                setSearchValue("");
              }
              if (event.key === "Escape") {
                setSearchValue("");
                setFilter("all");
              }
            }}
            type="search"
          />
          {searchValue ? (
            <button type="button" aria-label="清空侧栏搜索" onClick={() => setSearchValue("")}>
              <XIcon size={13} />
            </button>
          ) : null}
        </div>

        <button type="button" onClick={onOpenProject} className="workspace-open" aria-label="打开文件夹" title="打开文件夹">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M2 18V6a2 2 0 0 1 2-2h5l3 3h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2ZM12 10v7m-3.5-3.5h7" />
          </svg>
        </button>
      </div>

      {searchValue.trim() && onSearchMessages && <button type="button" className="wb-search-more" onClick={()=>{
        onSearchMessages(searchValue.trim());
        setSearchValue("");
      }}>搜索聊天内容 <kbd>↵</kbd></button>}

      <div className="sidebar-mode-tabs" role="group" aria-label="会话分类">
        <button
          type="button"
          aria-pressed={sidebarTab === "projects"}
          onClick={() => setSidebarTab("projects")}
        >
          <span>普通对话</span>
          {projectAttentionCount > 0 && <em className="sidebar-tab-badge">{projectAttentionCount}</em>}
        </button>
        <button
          type="button"
          aria-pressed={sidebarTab === "bots"}
          onClick={() => {
            if (filter === "isolated") setFilter("all");
            setSidebarTab("bots");
          }}
        >
          <span>Bot · 群聊</span>
          {botAttentionCount > 0 ? (
            <em className="sidebar-tab-badge alert">{botAttentionCount}</em>
          ) : botTotalCount > 0 ? (
            <small className="sidebar-tab-count">{botTotalCount}</small>
          ) : null}
        </button>
      </div>

      {(hasIsolated || hasAttention || filter !== "all") && <div className="workspace-filters">
        <button type="button" aria-pressed={filter === "all"} onClick={() => setFilter("all")}>全部项目</button>
        {hasIsolated && <button type="button" aria-pressed={isolatedOnly} onClick={() => { setSidebarTab("projects"); setFilter("isolated"); }}>隔离任务</button>}
        {hasAttention && <button type="button" aria-label="待处理" aria-pressed={filter === "attention"} onClick={() => setFilter("attention")}>
          待处理{attention.size > 0 && <b>{attention.size}</b>}
        </button>}
      </div>}
      <div className="project-list">
        {showBots ? (
          <section className="bot-section" aria-label="Bot 列表">
            <div className="bot-section-heading"><h3>Bots</h3><div className="bot-section-actions">{botActions}</div></div>
            {botRows.length === 0 && groupRows.length === 0 && (
              <div className="sidebar-empty-state">
                <strong>暂无 Bot 或群聊</strong>
                <small>点击右上角新建群聊，或在对话顶部选择 Bot 开始主聊天。</small>
              </div>
            )}
            {botRows.map(({ bot, thread }) => (
              <div key={bot.id} className="bot-chat-row">
              <button type="button" className={`bot-row-item ${thread?.id === activeThreadId ? "active" : ""}`}
                aria-current={thread?.id === activeThreadId ? "page" : undefined}
                title={`${bot.name} 的主聊天`} onClick={() => onOpenBot?.(bot.id)}>
                <BotAvatar name={bot.name} emoji={bot.emoji} className="bot-row-avatar" />
                <span className="bot-row-text">
                  <strong>{bot.name}</strong>
                  <small>{previewByThread?.[thread?.id ?? ""] ?? "开始主聊天"}</small>
                </span>
              </button>
              {!!needsYouByBot?.[bot.id] && <button type="button" className="bot-row-badge"
                aria-label={`${needsYouByBot[bot.id]} 个需要你，打开待办`}
                onClick={event => {event.stopPropagation(); onOpenItems?.(bot.id);}}>
                {needsYouByBot[bot.id]}
              </button>}
              </div>
            ))}
            {groupRows.map(thread => (
              <Fragment key={thread.groupId ?? thread.id}>
              <div className="group-line">
              <button type="button" className={`bot-row-item ${thread.id === activeThreadId ? "active" : ""}`}
                aria-current={thread.id === activeThreadId ? "page" : undefined}
                onClick={() => onSelectThread(thread.id)}>
                <GroupAvatar className="bot-row-avatar group-avatar" members={[...new Set([thread.team!.coordinatorId, ...thread.team!.memberIds])]
                  .map(id => (memberBots ?? bots)?.find(bot => bot.id === id) ?? { name: id })} />
                <span className="bot-row-text">
                  <strong>{thread.team!.name}</strong>
                  <small>群聊 · {thread.team!.memberIds.length} 人{previewByThread?.[thread.id] ? ` · ${previewByThread[thread.id]}` : ""}</small>
                </span>
                {attention.has(thread.id) && <i className="attention-dot" role="img" aria-label="待处理" />}
              </button>
              {chats.filter(item => item.team && (item.groupId ?? item.id) === (thread.groupId ?? thread.id)).length > 1 && (() => {
                const key = thread.groupId ?? thread.id;
                const folded = foldedGroups.has(key);
                return <button type="button" className="group-action group-fold" aria-expanded={!folded}
                  title={folded ? "展开会话" : "收起会话"} aria-label={`${folded ? "展开" : "收起"}${thread.team!.name}的会话`}
                  onClick={() => setFoldedGroups(prev => { const next = new Set(prev); if (next.has(key)) next.delete(key); else next.add(key); return next; })}>
                  <ChevronRightIcon size={15} />
                </button>;
              })()}
              {onNewGroupSession && <button type="button" className="group-action" title="新开会话"
                aria-label={`为${thread.team!.name}新开会话`} onClick={() => {
                  setFilter("all");
                  setSearchValue("");
                  onNewGroupSession(thread);
                }}><PlusIcon size={16} /></button>}
              {onDeleteGroup && <button type="button" className="group-action delete" title="删除群聊"
                aria-label={`删除群聊 ${thread.team!.name}`} onClick={() => {
                  setSingle(false);
                  setDeleteId(thread.groupId ?? thread.id);
                  deleteDialog.current?.showModal();
                }}>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true">
                  <path d="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7"/>
                </svg>
              </button>}
              </div>
              {(() => {
                const sessions = chats.filter(item => item.team && (item.groupId ?? item.id) === (thread.groupId ?? thread.id));
                if (sessions.length > 1 && foldedGroups.has(thread.groupId ?? thread.id)) return null;
                return <div className="group-sessions-list" role="group" aria-label={`${thread.team!.name} 的会话`}>
                  {sessions.map(item => {
                    const title = item.title === item.team?.name || item.title === "新对话" ? "会话 1" : item.title;
                    return <div className="group-session-row" key={item.id}>
                      <button type="button" data-thread-id={item.id}
                        aria-current={item.id === activeThreadId ? "page" : undefined}
                        onClick={() => onSelectThread(item.id)}>
                        <span>{title}</span>
                        {attention.has(item.id) && <i className="attention-dot" role="img" aria-label="待处理" />}
                      </button>
                      {onDeleteSession && <button type="button" className="session-delete" title="删除会话"
                        aria-label={`删除会话 ${title}`} onClick={() => {
                          setSingle(true);
                          setDeleteId(item.id);
                          deleteDialog.current?.showModal();
                        }}>
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true">
                          <path d="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7"/>
                        </svg>
                      </button>}
                    </div>;
                  })}
                </div>;
              })()}
              </Fragment>
            ))}
          </section>
        ) : null}

        {showProjects && (
          <div className="project-section-heading">
            <h3>项目</h3>
            <button type="button" className="project-add-btn" onClick={onOpenProject} title="打开项目文件夹">
              <PlusIcon size={13} />新增项目
            </button>
          </div>
        )}
        {showProjects && visibleProjects.length === 0 && (!showAllSections || !hasBotResults) ? (
          <div className="sidebar-empty-state">
            <strong>{!projects.length ? "尚未打开项目" : filter === "attention" ? "没有匹配的待处理任务" : isolatedOnly ? "没有匹配的隔离任务" : "没有匹配的项目或线程"}</strong>
            <small>{filter === "attention" ? "待审批或运行出错的任务会显示在这里。" : isolatedOnly ? "切回全部项目即可新建隔离任务。" : "打开项目文件夹，或尝试其他关键词。"}</small>
          </div>
        ) : null}
        {showProjects && visibleProjects.map(({ project, threads }) => {
          const isActive = project.id === activeProjectId;
          const isExpanded = isSearching || expandedIds.has(project.id);

          return (
            <div
              className={`project-card ${isActive ? "active" : ""} ${isExpanded ? "expanded" : ""}`}
              key={project.id}
            >
              <div className="project-line" onBlur={event => {
                if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget) && menu === project.id) setMenu("");
              }} onKeyDown={event => { if (event.key === "Escape") setMenu(""); }}>
              <button
                className="project-header"
                aria-expanded={isExpanded}
                type="button"
                onClick={() => handleToggleProject(project.id)}
              >
                <span className={`project-chevron ${isExpanded ? "open" : ""}`}>
                  <ChevronRightIcon size={14} />
                </span>
                <span className="project-icon" aria-hidden="true">
                  <FolderIcon size={16} />
                </span>
                <div className="project-info">
                  <strong>{project.pinned && <span className="pin-label">置顶</span>}{project.name}</strong>
                  <small title={project.path}>{project.path ?? "未绑定目录"}</small>
                </div>
                {threads.length > 0 && <span className="project-count" aria-hidden="true">{threads.length}</span>}
              </button>
              <button className="project-more" type="button" aria-label={`${project.name} 的更多操作`}
                title="项目操作" aria-expanded={menu === project.id}
                onClick={() => { setCopyStatus(""); setMenu(menu === project.id ? "" : project.id); }}>•••</button>
              {menu === project.id && (
                <div className="project-options" role="group" aria-label="项目操作">
                  {onRenameProject && <button type="button" onClick={() => editProject(project, "rename")}>重命名</button>}
                  {onPinProject && <button type="button" onClick={() => {
                    setMenu("");
                    onPinProject(project.id);
                  }}>{project.pinned ? "取消置顶" : "置顶项目"}</button>}
                  <button type="button" disabled={!project.path} onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(project.path!);
                      setCopyStatus("路径已复制");
                    } catch {
                      setCopyStatus("复制失败，请手动复制");
                    }
                  }}>复制路径</button>
                  {onArchiveProject && <button type="button" disabled={blockedProjectIds.includes(project.id)}
                    onClick={() => editProject(project, "archive")}>删除项目</button>}
                  {blockedProjectIds.includes(project.id) && <small>请先结束项目中的任务。</small>}
                  {copyStatus && <small role="status">{copyStatus}</small>}
                  {copyStatus && <input readOnly value={project.path} aria-label="项目路径" onFocus={event => event.target.select()} />}
                </div>
              )}
              </div>

              {/* Expanded content: new thread + threads list */}
              {isExpanded && (
                <div className="project-threads">
                  {/* New conversation button inside this project */}
                  {!isSearching ? (
                    <div className="workspace-actions">
                      <button
                        className="new-thread-in-project"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (!isActive) onSelectProject(project.id);
                          onNewIsolatedTask(project.id);
                        }}
                        disabled={!project.path}
                        title={!project.path ? "请先为项目选择目录" : "创建独立 Git worktree"}
                      >
                        <svg aria-hidden="true" width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                          <path d="M4 2v9m0 0c0-4 8-1 8-6" />
                          <circle cx="12" cy="3" r="2" />
                          <circle cx="4" cy="13" r="2" />
                        </svg>
                        <span>新隔离任务</span>
                      </button>
                      {!isActive && <button
                        className="new-thread-in-project"
                        aria-label={`在 ${project.name} 新建对话`}
                        onClick={(event) => {
                          event.stopPropagation();
                          if (!isActive) onSelectProject(project.id);
                          onNewThread(project.id);
                        }}
                        disabled={!project.path}
                        title={!project.path ? "请先为项目选择目录" : "在当前工作区创建对话"}
                        type="button"
                      >
                        <PlusIcon size={14} />
                        <span>新对话</span>
                      </button>}
                    </div>
                  ) : null}

                  {/* Thread list for this project */}
                  {threads.map((thread) => (
                    <div key={thread.id} className="project-thread-line">
                    <button
                      className={`thread-row ${thread.id === activeThreadId ? "active" : ""}`}
                      aria-current={thread.id === activeThreadId ? "page" : undefined}
                      title={thread.title}
                      type="button"
                      onClick={() => onSelectThread(thread.id)}
                    >
                      <svg aria-hidden="true" width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
                        <path d="M3 16V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H7l-4 3Z" />
                      </svg>
                      <span className="thread-summary">
                        <span className="thread-title">
                          {attention.has(thread.id) && <i className="attention-dot" role="img" aria-label="待处理" />}
                          {thread.title}
                        </span>
                        {botNamesByThread?.[thread.id] && <small className="thread-bot">{botNamesByThread[thread.id]}</small>}
                        {!!needsYouByThread?.[thread.id] && <small className="thread-needs-you">需要你 · {needsYouByThread[thread.id]}</small>}
                        {thread.workspaceMode === "isolated" && (
                          <small aria-hidden="true">
                            <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                              <path d="M4 2v9m0 0c0-4 8-1 8-6" />
                              <circle cx="12" cy="3" r="2" />
                              <circle cx="4" cy="13" r="2" />
                            </svg>{" "}
                            {thread.branch || "隔离工作区"}
                          </small>
                        )}
                      </span>
                      {thread.updatedAt && <time>{updatedLabel(thread)}</time>}
                    </button>
                      {onDeleteSession && <button type="button" className="project-thread-delete" title="删除会话"
                        aria-label={`删除会话 ${thread.title}`} onClick={() => {
                          setSingle(true);
                          setDeleteId(thread.id);
                          deleteDialog.current?.showModal();
                        }}>
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true">
                          <path d="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7"/>
                        </svg>
                      </button>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <dialog ref={deleteDialog} className="project-dialog group-delete-dialog" aria-label={single ? "删除会话" : "删除群聊"} onClose={() => setDeleteId(undefined)}>
        <h3>删除{single ? "会话" : "群聊"}「{single ? sessionTarget?.title : sessionTarget?.team?.name}」？</h3>
        {single ? <p>将永久删除此会话的消息和任务记录，保留{owner ? "本地文件" : "群聊"}和其他会话。{lastSession && "这是最后一个会话，删除后会新建空白会话。"}</p> :
        <p>将永久删除该群的 {deleting.length} 个会话、消息和任务记录。Bot 和项目都会保留。</p>}
        {blocked && <p role="alert">请先结束{single ? "此会话" : "该群所有"}运行中、排队或待确认的任务。</p>}
        <footer>
          <button type="button" autoFocus onClick={() => deleteDialog.current?.close()}>取消</button>
          <button type="button" disabled={blocked || !deleting.length} onClick={() => {
            if (deleteId && !blocked) (single ? onDeleteSession : onDeleteGroup)?.(deleteId);
            deleteDialog.current?.close();
          }}>确认删除</button>
        </footer>
      </dialog>
      <dialog ref={dialog} className="project-dialog" aria-label={action === "rename" ? "重命名项目" : "删除项目"}>
        <form onSubmit={event => {
          event.preventDefault();
          if (!target) return;
          if (action === "rename" && name.trim()) onRenameProject?.(target.id, name.trim());
          if (action === "archive" && !blockedProjectIds.includes(target.id)) onArchiveProject?.(target.id);
          dialog.current?.close();
        }}>
          {action === "rename" ? <>
            <h3>重命名项目</h3>
            <label>项目显示名称<input required value={name} onChange={event => setName(event.target.value)} /></label>
            <p>本地文件夹名称保持不变。</p>
          </> : <>
            <h3>删除项目「{target?.name}」？</h3>
            <p>将永久删除项目内的会话和任务记录，无法恢复。本地文件不会删除，Bot 主聊天和群聊将解除关联并保留。</p>
            {blockedProjectIds.includes(targetId) && <p>请先结束项目中的任务。</p>}
          </>}
          <footer>
            <button type="button" onClick={() => dialog.current?.close()}>取消</button>
            <button type="submit" disabled={!target || (action === "rename" ? !name.trim() : blockedProjectIds.includes(targetId))}>
              {action === "rename" ? "保存名称" : "确认删除项目"}
            </button>
          </footer>
        </form>
      </dialog>

      <button
        aria-label="运行设置"
        className={`settings-row ${isSettingsOpen ? "active" : ""}`}
        type="button"
        onClick={onToggleSettings}
      >
        <span aria-hidden="true"><GearIcon size={16} /></span>
        <strong>设置</strong>
      </button>
    </aside>
  );
}

type SearchProject = {
  project: Project;
  threads: ThreadItem[];
};

function projectsForSearch(projects: Project[], query: string, botNames?: Record<string, string>): SearchProject[] {
  if (!query) {
    return projects.map((project) => ({ project, threads: project.threads.filter(inProject) }));
  }

  return projects.flatMap((project) => {
    const projectMatches = searchText(project.name, project.path ?? "").includes(query);
    const threads = projectMatches
      ? project.threads.filter(inProject)
      : project.threads.filter(inProject).filter((thread) => searchText(thread.title, updatedLabel(thread), thread.branch ?? "", thread.cwd ?? "", botNames?.[thread.id] ?? "").includes(query));

    return projectMatches || threads.length > 0 ? [{ project, threads }] : [];
  });
}

function updatedLabel(thread: ThreadItem) {
  return thread.updatedAt ? relativeTime(new Date(thread.updatedAt).toISOString()) : "";
}

/** Bot main chats and group chats live in the Bots section, not under their project. */
function inProject(thread: ThreadItem): boolean {
  return !thread.botMain && !thread.team;
}

function searchText(...values: string[]): string {
  return normalizeSearch(values.join(" "));
}

function normalizeSearch(value: string): string {
  return value.trim().toLocaleLowerCase();
}

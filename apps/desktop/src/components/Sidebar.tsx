import {createPortal} from "react-dom";
import {sortedRows,useSidebarOrder} from "./sidebarOrder";
import "./sidebar.css";
import { shortcutLabel, useShortcutKeys } from "./settings/ShortcutSettings";
import { looseChats } from "../utils/sidebarModel";
import { PaneDivider } from "./PaneDivider";
import { RowMenu, type RowAction } from "./RowMenu";
import { Fragment, lazy, memo, Suspense, type ReactNode, useEffect, useMemo, useRef, useState } from "react";

const LazySessionManager = lazy(() => import("./SessionManager").then(m => ({ default: m.SessionManager })));
import type { Project, ThreadItem } from "../types/app";
import { GroupAvatar } from "./GroupAvatar";
import { BotAvatar } from "./BotAvatar";
import { relativeTime } from "../utils/relativeTime";
import { ChevronRightIcon, ClockIcon, FolderIcon, GearIcon, PlusIcon, SearchIcon, SidebarIcon, TasksIcon } from "./Icons";

type SidebarProps = {
  hoverInfo?:(id:string)=>string;
  activeProjectId: string;
  activeThreadId: string;
  isSettingsOpen: boolean;
  tasksOpen?: boolean;
  onNewIsolatedTask: (projectId: string) => void;
  onNewThread: (projectId: string) => void;
  onOpenProject: () => void;
  onSelectProject: (projectId: string) => void;
  onToggleSettings: () => void;
  onSelectThread: (threadId: string) => void;
  projects: Project[];
  blockedProjectIds?: string[];
  onDeleteProject?: (id: string) => void;
  onArchiveProject?: (id: string) => void;
  onRenameProject?: (id: string, name: string) => void;
  onPinProject?: (id: string) => void;
  botNamesByThread?: Record<string, string>;
  attentionThreadIds?: string[];
  unread?: ReadonlySet<string>;
  operations?: Record<string,{label:string;detail:string}>;
  threadActivity?: Record<string, string>;
  /** Number of items waiting on the user, per thread (taken from the thread's bot). */
  needsYouByThread?: Record<string, number>;
  /** Persistent bots listed in their own section, separate from project threads. */
  chats?: ThreadItem[];
  onNewGroupSession?: (thread: ThreadItem) => void;
  onDeleteSession?: (id: string) => void;
  onDeleteSessions?: (ids: string[]) => void;
  onDeleteGroup?: (groupId: string) => void;
  onOrganize?: (id: string, patch: Pick<ThreadItem, "pinned" | "favorite" | "tags">) => void;
  onOpenSplit?: (threadId: string) => void;
  blockedChatIds?: string[];
  onOpenSearch?: () => void;
  attentionCount?: number;
  onOpenTasks?: () => void;
  botActions?: ReactNode;
  bots?: { id: string; name: string; emoji?: string }[];
  /** Every bot, including unused built-ins, to resolve group member avatars. */
  memberBots?: { id: string; name: string; emoji?: string }[];
  needsYouByBot?: Record<string, number>;
  /** Last message per thread, shown under bot and group rows. */
  previewByThread?: Record<string, string>;
  mode?: "projects" | "bots";
  onModeChange?: (mode: "projects" | "bots") => void;
  onCollapseSidebar?: () => void;
  onPointerEnter?: () => void;
  onPointerLeave?: () => void;
  onOpenItems?: (id:string)=>void;
  onOpenBotSettings?: (id:string)=>void;
  onOpenBot?: (botId: string) => void;
};

export const Sidebar = memo(function Sidebar({
  activeProjectId,
  activeThreadId,
  isSettingsOpen, tasksOpen = false,
  onNewIsolatedTask,
  onNewThread,
  onOpenProject,
  onSelectProject,
  onToggleSettings,
  onSelectThread,
  projects,
  blockedProjectIds = [],
  onDeleteProject, onArchiveProject,
  onPinProject,
  onRenameProject,
  botNamesByThread,
  attentionThreadIds, threadActivity, operations, unread,
  needsYouByThread,
  bots,
  memberBots,
  chats = [], onNewGroupSession, onDeleteGroup, onDeleteSession, onDeleteSessions, onOpenSplit, blockedChatIds = [],
  botActions,
  onOpenSearch, attentionCount = 0, onOpenTasks,
  needsYouByBot,
  previewByThread, onOrganize,hoverInfo,
  mode,
  onModeChange,
  onCollapseSidebar,
  onPointerEnter,
  onPointerLeave,
  onOpenBot, onOpenItems, onOpenBotSettings,
}: SidebarProps) {
  const shortcuts = useShortcutKeys();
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
  const [copyResult, setCopyResult] = useState<{ ok: boolean; path: string }>();
  useEffect(() => {
    if (!copyResult?.ok) return;
    const timer = window.setTimeout(() => setCopyResult(undefined), 2200);
    return () => window.clearTimeout(timer);
  }, [copyResult]);

  async function copyPath(path: string) {
    try {
      await navigator.clipboard.writeText(path);
      setCopyResult({ ok: true, path });
    } catch {
      setCopyResult({ ok: false, path });
    }
  }

  const [menu, setMenu] = useState("");
  useEffect(() => {
    if (!menu) return;
    function dismiss(event: PointerEvent) {
      if (!(event.target instanceof Element) || !event.target.closest(".sidebar .project-line, .sidebar .project-options")) setMenu("");
    }
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [menu]);
  const [action, setAction] = useState<"rename" | "delete">("rename");
  const [targetId, setTargetId] = useState("");
  const target = projects.find(project => project.id === targetId);
  const [name, setName] = useState("");
  function editProject(project: Project, operation: "rename" | "delete") {
    setTargetId(project.id);
    setName(project.name);
    setAction(operation);
    setMenu("");
    dialog.current?.showModal();
  }
  const hasActiveProject = projects.some(project => project.id === activeProjectId);
  const isActiveBotOrGroup = chats.some(item => item.id === activeThreadId);
  const [internalTab, setInternalTab] = useState<"projects" | "bots">(() =>
    isActiveBotOrGroup || (!hasActiveProject && ((bots?.length ?? 0) > 0 || chats.length > 0 || !!botActions))
      ? "bots"
      : "projects"
  );
  const sidebarTab = mode ?? internalTab;
  const setSidebarTab = (next: "projects" | "bots") => {
    setInternalTab(next);
    onModeChange?.(next);
  };
  useEffect(() => {
    if (mode !== undefined) return;
    if (isActiveBotOrGroup) setInternalTab("bots");
    else if (hasActiveProject) setInternalTab("projects");
  }, [mode, isActiveBotOrGroup, hasActiveProject, activeProjectId, activeThreadId]);
  const attention = useMemo(() => new Set(attentionThreadIds), [attentionThreadIds]);
  useEffect(() => {
    if (activeProjectId) setExpandedIds(prev => new Set(prev).add(activeProjectId));
  }, [activeProjectId, activeThreadId]);
  const order=useSidebarOrder();
  const [manage,setManage]=useState(false);
  const [hover,showHover]=useState<{id:string;y:number;x:number}>();
  const timer=useRef<number>(0);
  function cancelHover(){clearTimeout(timer.current);showHover(undefined)}
  function hovering(id:string){
    return {onMouseEnter:(e:React.MouseEvent)=>{
      if(!id)return;
      const rect=e.currentTarget.getBoundingClientRect();
      cancelHover();timer.current=window.setTimeout(()=>showHover({id,y:Math.max(8,Math.min(innerHeight-230,rect.top)),x:rect.right+10}),480);
    },onMouseLeave:cancelHover,onPointerDownCapture:cancelHover};
  }
  useEffect(()=>()=>clearTimeout(timer.current),[]);
  const visible=(t:ThreadItem)=>!order.layout.archived?.includes(t.id)||t.id===activeThreadId;
  const manageable=[...projects.flatMap(p=>p.threads.filter(inProject)),...chats.filter(t=>!t.botMain&&!t.botId)];

  const orderedProjects=useMemo(()=>sortedRows(projects,order.layout),[projects,order.layout]);
  const visibleProjects=useMemo(()=>orderedProjects.map(project=>({project,
    threads:sortedRows(project.threads.filter(inProject).filter(visible),order.layout)})),[orderedProjects,order.layout,activeThreadId]);

  const botRows = useMemo(() => sortedRows((bots ?? []).map(bot=>{
    const thread=chats.find(t=>t.botMain && t.botId===bot.id);
    return {id:"bot:"+bot.id,pinned:thread?.pinned,bot,thread};
  }),order.layout),[bots,chats,order.layout]);
  const deleteDialog = useRef<HTMLDialogElement>(null);
  const [deleteId, setDeleteId] = useState<string>();
  const [foldedGroups, setFoldedGroups] = useState<Set<string>>(new Set());
  const [single, setSingle] = useState(false);
  const owner = single ? projects.find(project => project.threads.some(t=>t.id===deleteId)) : undefined;
  const deleting = owner ? owner.threads.filter(t=>t.id===deleteId) : chats.filter(item => single ? item.id === deleteId : item.team && (item.groupId ?? item.id) === deleteId);
  const sessionTarget = deleting[0];
  const lastSession = owner ? owner.threads.length === 1 : single && sessionTarget?.team && !chats.some(item => item.team && item.id !== sessionTarget.id &&
    (item.groupId ?? item.id) === (sessionTarget.groupId ?? sessionTarget.id));
  const blocked = deleting.some(item => blockedChatIds.includes(item.id));
  const groupRows = useMemo(() => {
    const rows = new Map<string, ThreadItem>();
    for (const item of chats) {
      if (!item.team) continue;
      const id = item.groupId ?? item.id;
      if (!rows.has(id) || item.id === activeThreadId) rows.set(id, item);
    }
    return sortedRows([...rows].map(([id,thread])=>({id:"group:"+id,thread})),order.layout);
  }, [chats, activeThreadId,order.layout]);
  const hasBotResults = botRows.length > 0 || groupRows.length > 0;
  const showBots = sidebarTab === "bots" && (hasBotResults || !!botActions);
  const loose = sortedRows(looseChats(chats).filter(visible),order.layout);
  const showProjects = sidebarTab === "projects";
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
    if (projectId !== activeProjectId && !expandedIds.has(projectId)) onSelectProject(projectId);
  };

  function openDelete(id: string, isSingle: boolean) {
    setSingle(isSingle);
    setDeleteId(id);
    deleteDialog.current?.showModal();
  }

  const [tagThread, setTagThread] = useState<ThreadItem>();
  function organize(thread: ThreadItem): RowAction[] {
    if (!onOrganize) return [];
    return [
      { label: thread.pinned ? "取消置顶会话" : "置顶会话", run: () => onOrganize(thread.id, { pinned: !thread.pinned }) },
      { label: thread.favorite ? "取消收藏" : "收藏会话", run: () => onOrganize(thread.id, { favorite: !thread.favorite }) },
      { label: "编辑标签", run: () => setTagThread(thread) }
    ];
  }
  function threadRowActions(thread: ThreadItem): RowAction[] {
    return [
      ...organize(thread), order.action(thread.id),
      ...(onOpenSplit ? [{ label: "在分屏中打开", run: () => onOpenSplit(thread.id) }] : []),
      ...(onDeleteSession ? [{ label: "删除会话", run: () => openDelete(thread.id, true), danger: true }] : []),
    ];
  }

  return (
    <aside data-tauri-drag-region="" className="sidebar" aria-label="会话侧栏" onPointerEnter={onPointerEnter} onPointerLeave={onPointerLeave}>
      <PaneDivider side="left" />{order.dialog}{order.paintDialog}
      {manage&&<Suspense fallback={null}><LazySessionManager rows={manageable} layout={order.layout} save={patch=>order.save({...order.layout,...patch})} close={()=>setManage(false)} blocked={[activeThreadId,...blockedChatIds]} remove={onDeleteSession} removeMany={onDeleteSessions}/></Suspense>}
      {hover&&hoverInfo&&createPortal(<div role="tooltip" className="session-hover" style={{left:hover.x,top:hover.y}}>{hoverInfo(hover.id)}</div>,document.querySelector(".codex-window")??document.body)}
      {tagThread && <dialog className="session-tags" ref={el => { if (el && !el.open) el.showModal(); }} onCancel={() => setTagThread(undefined)}>
        <form onSubmit={e => {
          e.preventDefault();
          const tags = String(new FormData(e.currentTarget).get("tags")).split(/[,，\s]+/).filter(Boolean);
          onOrganize?.(tagThread.id, { tags: [...new Set(tags)].slice(0,8) });
          setTagThread(undefined);
        }}>
          <strong>编辑标签 · {tagThread.title}</strong>
          <input name="tags" aria-label="会话标签" maxLength={120} defaultValue={tagThread.tags?.join(" ")} placeholder="空格或逗号分隔，最多 8 个" />
          <small>在搜索中输入标签或“收藏”即可筛选。</small>
          <div><button type="button" onClick={() => setTagThread(undefined)}>取消</button><button>保存</button></div>
        </form>
      </dialog>}
      <div className="app-mark" data-tauri-drag-region="">
        <div className="sidebar-brand-title" data-tauri-drag-region="">
          <img width="24" height="24" src="/agentmatrix.png" alt="" /><strong>Botyard</strong>
          <small className="sidebar-local-status" aria-label="本地工作区">
            <i aria-hidden="true" />本地
          </small>
        </div>
        <div className="sidebar-head-actions">
          <button type="button" className="sidebar-head-btn" aria-label="管理会话" title="管理会话" onClick={()=>setManage(true)}>☷</button>
          {onCollapseSidebar && (
            <button type="button" className="sidebar-head-btn" aria-label="收起列表" title="收起列表" onClick={onCollapseSidebar}>
              <SidebarIcon size={16} strokeWidth={1.7} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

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
          onClick={() => setSidebarTab("bots")}
        >
          <span>Bot · 群聊</span>
          {botAttentionCount > 0 && (
            <em className="sidebar-tab-badge alert">{botAttentionCount}</em>
          )}
        </button>
      </div>

      <div className="sidebar-primary-actions">
        {sidebarTab === "projects" ? (
          <button type="button" className="sidebar-new-chat" aria-label="当前工作区对话"
            title={`新会话 (${shortcutLabel(shortcuts.newChat)})`}
            onClick={() => onNewThread(activeProjectId)}>
            <PlusIcon size={15} /><span>新会话</span><kbd aria-hidden="true">{shortcutLabel(shortcuts.newChat)}</kbd>
          </button>
        ) : botActions}
        {onOpenSearch && (
          <button type="button" className="sidebar-action-btn" aria-label="搜索" title={`搜索 (${shortcutLabel(shortcuts.palette)})`} onClick={onOpenSearch}>
            <SearchIcon size={15} />搜索<kbd aria-hidden="true">{shortcutLabel(shortcuts.palette)}</kbd>
          </button>
        )}
        {onOpenTasks && (
          <button type="button" className="sidebar-action-btn" aria-label="任务" aria-pressed={tasksOpen} title="任务中心" onClick={onOpenTasks}>
            <TasksIcon size={15} />任务
            {attentionCount > 0 && <em className="rail-badge" aria-label={`${attentionCount} 条待处理`}>{attentionCount > 9 ? "9+" : attentionCount}</em>}
          </button>
        )}
      </div>

      <div className="project-list">
        {showBots ? (
          <section className="bot-section" aria-label="Bot 列表">
            {botRows.length === 0 && groupRows.length === 0 && (
              <div className="sidebar-empty-state">
                <strong>暂无 Bot 或群聊</strong>
                <small>从上方新建 Bot 或群聊。</small>
              </div>
            )}
            {botRows.map(({ bot, thread },i) => {
              const botMenuActions: RowAction[] = [order.action(botRows[i].id),
                ...(thread ? organize(thread) : []),
                ...(onOpenItems ? [{ label: "待办", run: () => onOpenItems(bot.id) }] : []),
                ...(onOpenBotSettings ? [{ label: "设置", run: () => onOpenBotSettings(bot.id) }] : []),
              ];
              return (
              <Fragment key={bot.id}>{order.heading(botRows,i)}{!order.folded(botRows[i].id)&&<RowMenu key={bot.id} label={bot.name} actions={botMenuActions} className="bot-chat-row">
                <button {...hovering(thread?.id??"")} {...order.bind(botRows[i],"bots",botRows)} type="button" className={`bot-row-item ${thread?.id === activeThreadId ? "active" : ""}`}
                  aria-current={thread?.id === activeThreadId ? "page" : undefined}
                  title={operations?.[thread?.id??""]?.detail || `${bot.name} 的主聊天`} onClick={() => onOpenBot?.(bot.id)}>
                  <BotAvatar name={bot.name} emoji={bot.emoji} className="bot-row-avatar" />
                  <span className="bot-row-text">
                    <strong>{unread?.has(thread?.id ?? "") && <i className="sidebar-unread" role="img" aria-label="未读" />}{thread?.favorite && "★ "}{thread?.pinned && "↑ "}{bot.name}</strong>
                    <small>{operations?.[thread?.id ?? ""]?.label ?? threadActivity?.[thread?.id ?? ""] ?? previewByThread?.[thread?.id ?? ""] ?? "开始主聊天"}</small>
                  </span>
                </button>
                {!!needsYouByBot?.[bot.id] && <button type="button" className="bot-row-badge"
                  aria-label={`${needsYouByBot[bot.id]} 个需要你，打开待办`}
                  onClick={event => {event.stopPropagation(); onOpenItems?.(bot.id);}}>
                  {needsYouByBot[bot.id]}
                </button>}
              </RowMenu>}</Fragment>
              );
            })}
            {groupRows.map(({thread},i) => {
              const key = thread.groupId ?? thread.id;
              const sessions = sortedRows(chats.filter(item => visible(item) && item.team && (item.groupId ?? item.id) === key),order.layout);
              const folded = sessions.length > 1 && foldedGroups.has(key);
              const current = folded && thread.id === activeThreadId;
              const groupMenuActions: RowAction[] = [order.action(groupRows[i].id),
                ...(onNewGroupSession ? [{ label: "新开会话", run: () => onNewGroupSession(thread) }] : []),
                ...(sessions.length > 1 ? [{
                  label: folded ? "展开会话" : "收起会话",
                  run: () => setFoldedGroups(prev => { const next = new Set(prev); if (next.has(key)) next.delete(key); else next.add(key); return next; })
                }] : []),
                ...(onDeleteGroup ? [{ label: "删除群聊", run: () => openDelete(key, false), danger: true }] : []),
              ];
              return <Fragment key={key}>{order.heading(groupRows,i)}{!order.folded(groupRows[i].id)&&<>
                <RowMenu label={thread.team!.name} actions={groupMenuActions} className="group-line">
                  <button {...hovering(thread.id)} {...order.bind(groupRows[i],"teams",groupRows)} type="button" className="bot-row-item" title={operations?.[thread.id]?.detail}
                    aria-current={current ? "page" : undefined}
                    onClick={() => onSelectThread(thread.id)}>
                    <GroupAvatar className="bot-row-avatar group-avatar" members={[...new Set([thread.team!.coordinatorId, ...thread.team!.memberIds])]
                      .map(id => (memberBots ?? bots)?.find(bot => bot.id === id) ?? { name: id })} />
                    <span className="bot-row-text">
                      <strong>{thread.team!.name}</strong>
                      <small>{unread?.has(thread.id) && <i className="sidebar-unread" role="img" aria-label="未读" />}群聊 · {thread.team!.memberIds.length} 人{previewByThread?.[thread.id] ? ` · ${previewByThread[thread.id]}` : ""}</small>
                    </span>
                    {attention.has(thread.id) && <i className="attention-dot" role="img" aria-label="待处理" />}
                  </button>
                </RowMenu>
                {!folded && <div className="group-sessions-list" role="group" aria-label={`${thread.team!.name} 的会话`}>
                  {sessions.map((item,i) => {
                    const title = item.title === item.team?.name || item.title === "新对话" ? "会话 1" : item.title;
                    return <Fragment key={item.id}>{order.heading(sessions,i)}{!order.folded(item.id)&&<RowMenu key={item.id} label={title} actions={threadRowActions(item)} className="group-session-row">
                      <button {...hovering(item.id)} {...order.bind(item,key,sessions)} title={operations?.[item.id]?.detail} type="button" data-thread-id={item.id}
                        aria-current={item.id === activeThreadId ? "page" : undefined}
                        onClick={() => onSelectThread(item.id)}>
                        <span>{unread?.has(item.id) && <i className="sidebar-unread" role="img" aria-label="未读" />}{item.pinned && "↑ "}{item.favorite && "★ "}{title}</span>
                        {operations?.[item.id] && <small>{operations[item.id].label}</small>}{attention.has(item.id) && <i className="attention-dot" role="img" aria-label="待处理" />}
                      </button>
                    </RowMenu>}</Fragment>;
                  })}
                </div>}
              </>}</Fragment>;
            })}
          </section>
        ) : null}

        {showProjects && (
          <div className="project-section-heading">
            <h3>项目</h3>
            <button type="button" className="project-add-btn" aria-label="新增项目" onClick={onOpenProject} title="打开项目文件夹">
              <PlusIcon size={14} />
            </button>
          </div>
        )}
        {showProjects && visibleProjects.length === 0 && !loose.length ? (
          <div className="sidebar-empty-state">
            <strong>尚未打开项目</strong>
            <small>打开项目文件夹，或新建一个独立对话。</small>
          </div>
        ) : null}
        {showProjects && visibleProjects.map(({ project, threads },pi) => {
          const isActive = project.id === activeProjectId;
          const isExpanded = expandedIds.has(project.id);
          const projectMenuActions: RowAction[] = [{label:"项目外观",run:()=>order.paint(project.id)},order.action(project.id),
            ...(onRenameProject ? [{ label: "重命名", run: () => editProject(project, "rename") }] : []),
            ...(onPinProject ? [{ label: project.pinned ? "取消置顶" : "置顶项目", run: () => onPinProject(project.id) }] : []),
            { label: "复制路径", run: () => { if (project.path) void copyPath(project.path); }, disabled: !project.path },
            ...(onArchiveProject ? [{
              label: "归档项目", run: () => onArchiveProject(project.id),
              disabled: blockedProjectIds.includes(project.id),
              hint: blockedProjectIds.includes(project.id) ? "请先结束项目中的任务" : undefined,
            }] : []),
            ...(onDeleteProject ? [{
              label: "删除项目", run: () => editProject(project, "delete"), danger: true,
              disabled: blockedProjectIds.includes(project.id),
              hint: blockedProjectIds.includes(project.id) ? "请先结束项目中的任务" : undefined,
            }] : []),
          ];

          return (
            <div
              className={`project-card ${isActive ? "active" : ""} ${isExpanded ? "expanded" : ""}`}
              key={project.id}
            >
              {order.heading(orderedProjects,pi)}
              {!order.folded(project.id)&&<><RowMenu label={project.name} actions={projectMenuActions} className="project-line">
              <button
                {...order.bind(project,"projects",orderedProjects)} className="project-header"
                title={project.path ?? "未绑定目录"}
                aria-expanded={isExpanded}
                type="button"
                onClick={() => handleToggleProject(project.id)}
              >
                <span className={`project-chevron ${isExpanded ? "open" : ""}`}>
                  <ChevronRightIcon size={14} />
                </span>
                <span className="project-icon" aria-hidden="true" style={{color:order.layout.paint?.[project.id]?.color}}>
                  {order.layout.paint?.[project.id]?.icon||<FolderIcon size={16} />}
                </span>
                <div className="project-info">
                  <strong>{project.pinned && <span className="pin-label">置顶</span>}{project.name}</strong>
                </div>
              </button>
              <button className="project-create" type="button"
                title="新对话或隔离任务" aria-label={`在 ${project.name} 中新建`}
                aria-expanded={menu === project.id}
                onClick={() => { setMenu(menu === project.id ? "" : project.id); }}>
                <PlusIcon size={15} />
              </button>
              </RowMenu>
              {menu === project.id && (
                <div className="project-options" role="group" aria-label="新建会话">
                  <button type="button" disabled={!project.path} onClick={() => { setMenu(""); onNewThread(project.id); }}>
                    新对话
                  </button>
                  <button type="button" disabled={!project.path} title="创建独立 Git worktree"
                    onClick={() => { setMenu(""); onNewIsolatedTask(project.id); }}>
                    新隔离任务
                  </button>
                  {!project.path && <small>请先为项目选择目录</small>}
                </div>
              )}

              {isExpanded && (
                <div className="project-threads">
                  {threads.map((thread,i) => (<Fragment key={thread.id}>{order.heading(threads,i)}{!order.folded(thread.id)&&
                    <RowMenu key={thread.id} label={thread.title} actions={threadRowActions(thread)} className="project-thread-line">
                    <button
                      {...hovering(thread.id)} data-working={!!operations?.[thread.id]} {...order.bind(thread,project.id,threads)} className={`thread-row ${thread.id === activeThreadId ? "active" : ""}`}
                      aria-current={thread.id === activeThreadId ? "page" : undefined}
                      title={operations?.[thread.id]?.detail || [thread.title, ...thread.tags ?? [],previewByThread?.[thread.id]].filter(Boolean).join(" · ")}
                      type="button"
                      onClick={() => onSelectThread(thread.id)}
                    >
                      <span className="thread-dot-lane" aria-hidden="true">
                        <i className="thread-status-dot" data-state={threadActivity?.[thread.id] ?? (thread.id === activeThreadId ? "active" : "idle")} />
                      </span>
                      <span className="thread-summary">
                        <span className="thread-title">
                          {!threadActivity?.[thread.id] && attention.has(thread.id) && <i className="attention-dot" role="img" aria-label="待处理" />}
                          {unread?.has(thread.id) && <i className="sidebar-unread" role="img" aria-label="未读" />}{thread.pinned && "↑ "}{thread.favorite && "★ "}{thread.title}
                        </span>
                        {(botNamesByThread?.[thread.id] || !!needsYouByThread?.[thread.id] || thread.workspaceMode === "isolated" || (thread.runtime && thread.runtime !== "sdk")) && (
                          <span className="thread-meta-line">
                            {thread.runtime === "codex" && <small className="thread-runtime">Codex</small>}
                            {thread.runtime === "agy" && <small className="thread-runtime">Antigravity</small>}
                            {botNamesByThread?.[thread.id] && <small className="thread-bot">{botNamesByThread[thread.id]}</small>}
                            {!!needsYouByThread?.[thread.id] && <small className="thread-needs-you">需要你 · {needsYouByThread[thread.id]}</small>}
                            {thread.workspaceMode === "isolated" && (
                              <small className="thread-isolated-badge">隔离</small>
                            )}
                          </span>
                        )}
                      </span>
                      {threadActivity?.[thread.id]
                        ? <small className="thread-activity" data-state={threadActivity[thread.id]}>
                            {threadActivity[thread.id] === "排队中" && <ClockIcon size={12} aria-hidden="true" />}
                            {threadActivity[thread.id] === "运行中" && <i className="thread-spinner" aria-hidden="true" />}
                            {operations?.[thread.id]?.label || threadActivity[thread.id]}
                          </small>
                        : thread.updatedAt && <time>{updatedLabel(thread)}</time>}
                    </button>
                    </RowMenu>}</Fragment>
                  ))}
                </div>
              )}</>}
            </div>
          );
        })}
        {showProjects && loose.length > 0 && <>
          <div className="project-section-heading"><h3>无项目</h3></div>
          {loose.map((item,i) => <Fragment key={item.id}>{order.heading(loose,i)}{!order.folded(item.id)&&<RowMenu key={item.id} label={item.title} actions={threadRowActions(item)} className="project-thread-line">
            <button {...hovering(item.id)} data-working={!!operations?.[item.id]} {...order.bind(item,"loose",loose)} title={operations?.[item.id]?.detail} className={`thread-row ${item.id === activeThreadId ? "active" : ""}`} aria-current={item.id === activeThreadId ? "page" : undefined}
              onClick={() => onSelectThread(item.id)}>
              <span className="thread-dot-lane">{unread?.has(item.id) && <i className="sidebar-unread" role="img" aria-label="未读" />}</span>
              <span className="thread-title">{item.pinned && "↑ "}{item.favorite && "★ "}{item.title}</span><small>{operations?.[item.id]?.label || threadActivity?.[item.id]}</small>
            </button>
          </RowMenu>}</Fragment>)}
        </>}
      </div>

      <dialog ref={deleteDialog} className="project-dialog group-delete-dialog" aria-label={single ? "删除会话" : "删除群聊"} onClose={() => setDeleteId(undefined)}>
        <h3>删除{single ? "会话" : "群聊"}「{single ? sessionTarget?.title : sessionTarget?.team?.name}」？</h3>
        {single ? <p>将永久删除此会话的消息和任务记录，保留其他会话。{lastSession && "这是最后一个会话，删除后会新建空白会话。"}</p> :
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
          if (action === "delete" && !blockedProjectIds.includes(target.id)) onDeleteProject?.(target.id);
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

      {copyResult && <div className="sidebar-copy-result">
        <span role="status">{copyResult.ok ? "路径已复制" : "复制失败，请手动复制"}</span>
        {!copyResult.ok && <>
          <button type="button" aria-label="关闭复制提示" onClick={() => setCopyResult(undefined)}>×</button>
          <input readOnly aria-label="项目路径" value={copyResult.path} onFocus={event => event.currentTarget.select()} />
        </>}
      </div>}

      <button
        aria-label="运行设置"
        className={`settings-row ${isSettingsOpen ? "active" : ""}`}
        type="button"
        title="设置 (⌘,)"
        onClick={onToggleSettings}
      >
        <span aria-hidden="true"><GearIcon size={16} /></span>
        <strong>设置</strong><kbd aria-hidden="true">{shortcutLabel(shortcuts.settings)}</kbd>
      </button>
    </aside>
  );
});

function updatedLabel(thread: ThreadItem) {
  return thread.updatedAt ? relativeTime(new Date(thread.updatedAt).toISOString()) : "";
}

/** Bot main chats and group chats live in the Bots section, not under their project. */
function inProject(thread: ThreadItem): boolean {
  return !thread.botMain && !thread.team;
}

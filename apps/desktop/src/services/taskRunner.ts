import {memoryFor} from "../utils/workspaceExtras";
import { webToolsFor } from "./capabilityProbe";
import { retryConnection } from "./modelReliability";
import { type PeerSession, type PeerChannel } from "../utils/peerChannel";
import type { Dispatch, SetStateAction } from "react";
import type { TeamProgress } from "../components/TeamPanel";
import type { createStreamControl } from "../utils/streamControl";
import type { Assignment } from "../utils/team";
import type { createCodexClient } from "./codexClient";
import type { createAgyClient } from "./agyClient";
import { botRuntime, configureBotTurn } from "../utils/botPolicy";
import { learnOnSuccess, mergeDecisions } from "../utils/botLearning";
import { beginCheckpoint, finishCheckpoint } from "./checkpoints";
import { resumeContext } from "../utils/taskRecovery";
import { withBackup } from "./modelReliability";
import { runTeam } from "../utils/teamRun";
import { composeTurnPrompt, promptMode } from "../utils/systemPrompts";
import { loadBots, type Bot } from "../utils/bots";
import { filesChangedBetween } from "../utils/changedFiles";
import { prepareBundledTurn } from "../utils/bundledSkills";
import { planChatHistory, summarizeChat } from "../utils/chatHistory";
import { chatImages, IMAGE_HINT } from "../utils/chatImages";
import { createStreamBatch } from "../utils/streamBatch";
import { turnCostUsd, agyTurnTokens, claudeTurnTokens, codexTurnTokens } from "../utils/usageTokens";
import { unknownErrorMessage, type AgentClient, type AgentEvent } from "./agentClient";
import { loadGitChangeMarks, loadGitDiffSummary } from "./gitDiff";
import { createMessage } from "../utils/transcript";
import { sdkOptionsFromSettings, trimmedOrUndefined, toolList, toolSet, lineList } from "../utils/sdkOptions";
import { mcpServersForSdk } from "../utils/mcp";
import { activeModelProfile, modelLabel } from "../utils/misc";
import { collectHistory, excerpt, HISTORY_LIMIT } from "../utils/turnRequest";
import { settleTaskRun } from "../utils/taskSettlement";
import { shouldContinueSession } from "../utils/threads";
import { IMAGE_READ_ERROR, type PermissionMode } from "@app/protocol";
import type { ChangedFile, RunSettings, RunState, TaskRun, ThreadItem, WorkspaceState } from "../types/app";

type Ref<T> = { readonly current: T };

/** What a run needs from the app: live refs, state setters and the persistence barrier. */
export type TaskRunnerDeps = {
  peerRef?: Ref<PeerChannel | null>;
  workspaceStateRef: Ref<WorkspaceState>;
  runSettingsRef: Ref<RunSettings>;
  streamControlRef: Ref<ReturnType<typeof createStreamControl>>;
  clientRef: Ref<AgentClient>;
  codexRef: Ref<ReturnType<typeof createCodexClient>>;
  agyRef: Ref<ReturnType<typeof createAgyClient>>;
  /** Group plans waiting for, or already given, the user's approval; keyed by task. */
  plans: Ref<Map<string, Assignment[]>>;
  liveRequests: Ref<Map<string, { permissionMode?: PermissionMode }>>;
  /** When each running conversation last received an event. */
  lastEventAt: Ref<Map<string, number>>;
  emptyRunState: RunState;
  setWorkspaceState: Dispatch<SetStateAction<WorkspaceState>>;
  setStreamPhaseByThread: Dispatch<SetStateAction<Record<string, "idle" | "thinking" | "generating">>>;
  setProgress: Dispatch<SetStateAction<Record<string, TeamProgress | undefined>>>;
  updateRunStateFor: (threadId: string, updater: (state: RunState) => RunState) => void;
  /** Resolves once the task is on disk. */
  waitForTaskSave: (id: string, snapshot?: TaskRun["teamRecovery"]) => Promise<void>;
  onSettled: (taskRunId: string) => void;
};

/** An unreadable file is not the model's fault. */
const withHint = (text: string) => text.includes(IMAGE_READ_ERROR) ? text : `${text}\n${IMAGE_HINT}`;

/** Adds the hint to whichever way the stream reports a failed request. */
function withImageHint(event: AgentEvent): AgentEvent {
  const add = withHint;
  if (event.type === "error") return { ...event, message: add(event.message) };
  if (event.type !== "result" || !event.subtype.startsWith("error")) return event;
  if ([event.result, ...(event.errors ?? [])].some(text => text?.includes(IMAGE_READ_ERROR))) return event;
  return { ...event, ...(event.result ? { result: add(event.result) } : {}), errors: event.errors?.length ? event.errors.map(add) : [IMAGE_HINT] };
}

/** Runs one queued task from start to settlement, writing its progress into the workspace state. */
export async function runTask(deps: TaskRunnerDeps, taskRunId: string): Promise<void> {
  const {
    workspaceStateRef, runSettingsRef, streamControlRef, clientRef, codexRef, agyRef, plans, liveRequests, lastEventAt,
    emptyRunState, setWorkspaceState, setStreamPhaseByThread, setProgress, updateRunStateFor, waitForTaskSave, onSettled
  } = deps;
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
        // Cleared here, not left to the "session_start" event: a run that errors before the
        // engine ever starts a session (or whose session_start a group run swallows, see
        // teamRun.ts) must never settle showing an *earlier* run's tokens/duration.
        [submittedThreadId]: { ...previous, status: "running", lastRun: undefined }
      }
    };
  });
  streamControlRef.current.start(submittedThreadId);
  lastEventAt.current.set(submittedThreadId, Date.now());
  setStreamPhaseByThread((current) => ({ ...current, [submittedThreadId]: "thinking" }));
  const settings = runSettingsRef.current;
  const profile = activeModelProfile(settings);
  let hasImages = false;
  // A run that fails before the engine ever reports a session_start never did any work, so its
  // error must not be shown carrying an *earlier* run's leftover changedFiles count (lastRun.files
  // reads state.changedFiles, which this run only refreshes on success).
  let peer: PeerSession | undefined;
  let sawSessionStart = false;

  try {
    await started;
    if (streamControlRef.current.isCancelled(submittedThreadId) ||
        workspaceStateRef.current.taskRunsById[taskRunId]?.status!=="running") return;
    const bot = taskRun.botId ? loadBots().find(item => item.id === taskRun.botId) : undefined;
    if (taskRun.botId && !bot) throw new Error("找不到任务绑定的 Bot，请重新选择后再提交。");
    const state = workspaceStateRef.current;
    const direct = state.chats?.find(item => item.id === submittedThreadId);
    const foundThread = direct ?? state.projects.flatMap(project => project.threads).find(item => item.id === submittedThreadId);
    if (!foundThread) return;
    const thread = foundThread;
    const chatOnly = !!bot?.noTools || (!!direct && !submittedCwd);
    if (direct && submittedCwd !== state.projects.find(item => !item.archived && item.id === direct.projectId)?.path) {
      throw new Error("关联项目已变化，请重新发送。");
    }
    if (thread.team && thread.runtime === "agy") {
      throw new Error("群聊暂不支持 Antigravity，请改用 Claude SDK 或 Codex。");
    }

    const engine = botRuntime(bot, thread.runtime);
    const client = engine === "codex" ? codexRef.current : engine === "agy" ? agyRef.current : clientRef.current;
    const transcript = workspaceStateRef.current.runStateByThread[submittedThreadId]?.transcript ?? [];
    const resuming=!!taskRun.resumedFrom;
    const includeHistory = resuming || chatOnly || !!bot?.policy || (!sessionId && transcript.some(item => item.tone==="subtle" && (item.text==="运行已取消。" || item.text.startsWith("备用配置 · "))));
    const budget = bot?.policy?.inputLimit ?? 32000;
    const prior = Math.min(HISTORY_LIMIT,Math.max(0,Math.floor((budget-taskRun.prompt.length)/2)));
    const hint = resuming && !taskRun.teamRecovery?.pending
      ? resumeContext(state.runStateByThread[submittedThreadId],Math.min(5000,Math.floor(prior/2))) : "";
    const summary = excerpt(thread.summary ?? "",Math.floor(prior/3));
    const history = includeHistory || thread.team || profile.failoverId ? collectHistory(transcript, thread.contextStart, Math.max(0,prior-summary.length-hint.length)) : "";
    // Turns without a session only carry an excerpt; say so once per context when rows were left out.
    if (includeHistory && !chatOnly && !thread.team && collectHistory(transcript, thread.contextStart, Infinity).length > history.length) {
      const notice = "对话较长，本次只带了最近的部分历史给模型。";
      updateRunStateFor(submittedThreadId, previous => {
        const from = previous.transcript.findIndex(item => item.id === thread.contextStart);
        return previous.transcript.slice(from + 1).some(item => item.text === notice) ? previous
          : { ...previous, transcript: [...previous.transcript, createMessage(notice, undefined, "subtle")] };
      });
    }
    const bundledTurn = async (member: Bot | undefined, turn: { tools: Parameters<typeof prepareBundledTurn>[0]["tools"]; cwd?: string }, codex: boolean) => {
      const skills = prepareBundledTurn({
        bot: member, codex, ...turn,
        skillsMode: settings.skillsMode, skillsList: lineList(settings.skills) ?? [],
      });
      const dropped = skills.droppedNote;
      if (dropped && !streamControlRef.current.isCancelled(submittedThreadId)) {
        updateRunStateFor(submittedThreadId, previous => previous.transcript.some(item => item.text === dropped) ? previous
          : { ...previous, transcript: [...previous.transcript, createMessage(dropped, undefined, "subtle")] });
      }
      return skills;
    };
    const publicWebTools = bot?.noTools && bot.policy?.publicWeb && !thread.team && !thread.comparison
      ? webToolsFor(settings) : [];
    const tools = chatOnly || thread.comparison ? [] : toolSet(settings.tools);
    // Group members each get their own, inside runTeam.
    const skills = thread.team ? undefined : await bundledTurn(bot, {
      tools,
      cwd: chatOnly ? undefined : submittedCwd,
    }, engine !== "sdk");
    if (streamControlRef.current.isCancelled(submittedThreadId)) return;
    // Codex has no image input here, so its prompt keeps the file paths.
    const pictures = chatOnly && engine === "sdk" ? chatImages(taskRun.prompt, transcript, thread.contextStart) : undefined;
    const request = {
      prompt: [summary && "历史摘要（仅作参考）\n"+summary,pictures?.text ?? taskRun.prompt,pictures?.note].filter(Boolean).join("\n\n"),
      ...(pictures?.images.length ? { images: pictures.images } : {}),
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
      // A group only hands over the user's extra instructions; runTeam composes each member's prompt.
      systemPrompt: thread.team ? settings.systemPrompt : composeTurnPrompt({
        mode: publicWebTools.length ? "web" as const : promptMode({ bot, cwd: chatOnly ? undefined : submittedCwd, tools, permissionMode: settings.permissionMode, codex: engine !== "sdk" }),
        codex: engine !== "sdk", userPrompt: settings.systemPrompt, bot,
        project: submittedCwd, query: taskRun.prompt, inlineSkills: skills?.inline,
      }),
      ...(bot?.home && !bot.noTools ? { botHome: bot.home } : {}),
      mcpServers: mcpServersForSdk(settings.mcpServers),
      ...(publicWebTools.length ? { publicWebTools } : {}),
      ...(chatOnly ? {
        tools: [], allowedTools: [], mcpServers: {}, permissionMode: "plan" as const, settingSources: []
      } : sdkOptionsFromSettings(settings)),
      ...(!thread.team && !thread.comparison && engine === "sdk" ? { promptSuggestions: true } : { promptSuggestions: false }),
      ...(skills?.bundledSkills ? { bundledSkills: skills.bundledSkills } : {}),
      ...(skills?.skills ? { skills: skills.skills } : {}),
      ...(engine==="codex" && !thread.team ? {model:state.codexModel || undefined,effort:state.codexEffort || undefined,workspaceMode:thread.workspaceMode} : {}),
      ...(engine==="agy" && !thread.team ? {model:state.agyModel || undefined,workspaceMode:thread.workspaceMode} : {}),
      ...(shouldContinueSession({sessionId,team:!!thread.team,policy:!!bot?.policy}) ? {} : {continue:undefined}),
      ...(resuming ? {continue:false,resumeSessionAt:undefined,forkSession:false} : {}),
      ...(thread.comparison ? {permissionMode:"plan" as const, tools:[], allowedTools:[], mcpServers:{}, sdkOptions:undefined} : {})
    };
    hasImages = !!pictures?.images.length;
    const approved = plans.current.get(taskRunId);
    plans.current.delete(taskRunId);
    const turnMeta = !chatOnly && thread.runtime === "codex"
      ? (state.codexEffort ? { effort: state.codexEffort } : undefined)
      : !chatOnly && thread.runtime === "agy"
        ? (state.agyModel ? { profile: state.agyModel } : undefined)
        : (profile.name.trim() || settings.effort.trim()
          ? {
            ...(profile.name.trim() && profile.baseUrl.trim() ? { profile: profile.name.trim() } : {}),
            ...(settings.effort.trim() ? { effort: settings.effort.trim() } : {})
          }
          : undefined);
    const batch = createStreamBatch(reduce => {
      if (streamControlRef.current.isCancelled(submittedThreadId)) return;
      setWorkspaceState(current => ({ ...current, runStateByThread: {
        ...current.runStateByThread,
        [submittedThreadId]: reduce(current.runStateByThread[submittedThreadId] ?? emptyRunState)
      }}));
    }, bot?.name ?? (!chatOnly && thread.runtime === "codex" ? "Codex" : !chatOnly && thread.runtime === "agy" ? "Antigravity" : profile.baseUrl.trim() ? modelLabel(settings) : "Claude"), bot?.id, turnMeta);
    let checkpoint: string | undefined;
    const recordCheckpoint = (patch: Partial<TaskRun>) => setWorkspaceState(s=>({
      ...s,taskRunsById:{...s.taskRunsById,[taskRunId]:{...s.taskRunsById[taskRunId],...patch}}
    }));
    if (!chatOnly && submittedCwd && thread.workspaceMode==="isolated" && window.__TAURI_INTERNALS__) {
      try { checkpoint=await beginCheckpoint(submittedCwd); }
      catch (error) { recordCheckpoint({checkpointError:"未创建检查点："+String(error)}); }
      if(streamControlRef.current.isCancelled(submittedThreadId)) return;
    }
    // In a folder shared with the user's own work, the card only lists what this turn touches.
    const thisTurnOnly = !chatOnly && !!submittedCwd && thread.workspaceMode !== "isolated";
    const marksBefore = thisTurnOnly ? await loadGitChangeMarks(submittedCwd!) : undefined;
    if (thisTurnOnly && streamControlRef.current.isCancelled(submittedThreadId)) return;
    let single = includeHistory && (history || hint)
      ? { ...request, prompt: [history && "最近会话记录（供参考）\n"+history,hint,"当前任务："+request.prompt].filter(Boolean).join("\n") } : request;
    if (chatOnly && !thread.team && !thread.comparison) {
      const stopped = () => streamControlRef.current.isCancelled(submittedThreadId);
      const plan = planChatHistory({ transcript, contextStart: thread.contextStart, chatSummary: thread.chatSummary,
        promptLength: taskRun.prompt.length + summary.length + hint.length, inputLimit: bot?.policy?.inputLimit });
      let earlier = plan.summary;
      let recent = plan.recent;
      if (plan.compress) {
        // Only the connection settings are wanted, so the size check gets an empty turn.
        const base = { ...request, prompt: "", systemPrompt: undefined };
        const result = await summarizeChat({ client,
          request: bot ? configureBotTurn(bot, base, settings, engine, state) : base,
          source: plan.compress.source, limit: plan.summaryLimit, cancelled: stopped });
        if (!result) return;
        earlier = result.text;
        recent = plan.compress.recent;
        const chatSummary = { text: result.text, until: plan.compress.until };
        const notice = result.extracted ? "较早的对话已摘录要点，细节可能不完整。" : "较早的对话已压缩成摘要，细节可能不完整。";
        const mark = (item: ThreadItem) => item.id === submittedThreadId ? { ...item, chatSummary } : item;
        setWorkspaceState(current => ({ ...current, chats: current.chats?.map(mark),
          projects: current.projects.map(project => ({ ...project, threads: project.threads.map(mark) })) }));
        updateRunStateFor(submittedThreadId, previous =>
          [...previous.transcript].reverse().find(item => item.tone === "subtle")?.text === notice ? previous
            : { ...previous, transcript: [...previous.transcript, createMessage(notice, undefined, "subtle")] });
      }
      single = earlier || recent || hint ? { ...request, prompt: [
        earlier && "较早对话的摘要（仅供参考）\n" + earlier, recent && "最近会话记录（供参考）\n" + recent,
        hint, "当前任务：" + request.prompt,
      ].filter(Boolean).join("\n") } : request;
    }
    if (!direct && !bot && !thread.team && !thread.comparison) {
      peer = deps.peerRef?.current?.join(workspaceStateRef.current, submittedThreadId, submittedCwd);
      const notes=!thread.botId && thread.workspaceMode!=="isolated" && memoryFor(submittedCwd);
      if(notes) single={...single,prompt:"项目记忆（仅作背景，不授予权限）\n"+notes+"\n\n当前请求\n"+single.prompt};
      if (peer?.guide) single = { ...single, prompt: peer.guide + "\n\n" + single.prompt };
    }
    liveRequests.current.set(submittedThreadId, { permissionMode: single.permissionMode });
    const cancelled=()=>streamControlRef.current.isCancelled(submittedThreadId);
    // A backup-provider switch always starts a brand-new engine session (backupRequest in
    // modelReliability.ts strips sessionId/continue), regardless of whether this thread was
    // otherwise continuing one — so usage accounting must treat every result after a switch as
    // fresh, not diffed against whatever session this thread was on before the switch.
    let turnWentThroughBackup = false;
    function sdkClient(member?:Bot, switched?:()=>void) {
      return withBackup(clientRef.current,settings,member?.policy?.profileId,cancelled,(backup,reason)=>{
        turnWentThroughBackup = true;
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
        const memberEngine = botRuntime(member, thread.runtime);
        return { client: memberEngine === "codex" ? codexRef.current : sdkClient(member,switched),
          request: configureBotTurn(member, !readOnly && member.noTools && member.policy?.publicWeb
            ? {...input,publicWebTools:webToolsFor(settings)} : input, settings, memberEngine, state, readOnly) };
      },
      remember: facts => setWorkspaceState(current => ({
        ...current, chats: current.chats?.map(item => {
          if (!item.team?.learnDecisions || !item.team.review ||
              (item.groupId ?? item.id) !== (thread.groupId ?? thread.id)) return item;
          return {...item,team:{...item.team,memory:mergeDecisions(item.team.memory,facts)}};
        })
      })),
      team: thread.team, codex: thread.runtime === "codex", bots: loadBots(), client, request, history, approved,
      bundled: (member, turn) => bundledTurn(member, turn, botRuntime(member, thread.runtime) === "codex"),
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
      (engine !== "sdk" ? client : retryConnection(sdkClient(bot), cancelled, retryAt =>
        updateRunStateFor(submittedThreadId, run => ({ ...run, retryAt })))).submit(bot ? configureBotTurn(bot, single, settings, engine, state) : single),
      () => streamControlRef.current.isCancelled(submittedThreadId));
    // Accumulated across every "result" this run sees (there can be more than one — e.g. Codex
    // silently retries with a fresh session when a resume target is gone), so a later segment's
    // tokens add to, rather than replace, an earlier segment's; once any segment is unknown the
    // running total is unknown too, rather than quietly understating it.
    let turnCost: number | undefined = 0;
    let turnTokensSoFar = 0;
    let turnTokensUnknown = false;
    // The SDKs report `modelUsage`/`usage` as cumulative *within one query*, not per result — a
    // steered run (a message sent while the previous one is still running) can yield more than
    // one "result" for the same query. Only the first result seen for a given session key this
    // run may be treated as "fresh" (taking the raw cumulative value); every later result under
    // that same key this run must diff against what the run itself already recorded a moment
    // ago, or its cumulative total would be counted again on top of the first result's.
    const seenSessionKeysThisRun = new Set<string>();
    try {
      for await (const event of stream) {
        if (streamControlRef.current.isCancelled(submittedThreadId)) break;
        lastEventAt.current.set(submittedThreadId, Date.now());
        if (event.type === "session_start") sawSessionStart = true;
        peer?.observe(event);
        let shown = pictures?.images.length ? withImageHint(event) : event;
        if (event.type === "text_delta" && streamControlRef.current.markFirstDelta(submittedThreadId)) {
          setStreamPhaseByThread(current => ({ ...current, [submittedThreadId]: "generating" }));
        }
        // Team runs compute and attach their own aggregated turnTokens in teamRun.ts.
        if (shown.type === "result" && !thread.team) {
          // A real engine session id (when the engine reports one) keys the usage snapshot, not
          // the thread id, so a mid-turn provider switch or an unrelated resumed session never
          // collides with this one.
          const sessionKey = shown.sessionId ? `${engine}:${shown.sessionId}` : `${engine}:thread:${submittedThreadId}`;
          const firstResultForThisKeyThisRun = !seenSessionKeysThisRun.has(sessionKey);
          seenSessionKeysThisRun.add(sessionKey);
          // Codex can silently start a brand-new session when the one that was requested can no
          // longer be resumed; the returned session id then differs from what was requested, and
          // that new session has no history of its own to diff against. Claude's own session-id
          // changes (e.g. forking) are not the same situation — its cumulative usage continues
          // from the original session's total, so this does not generalize to Claude.
          const codexSessionSwitched = engine === "codex" && !!single.sessionId && !!shown.sessionId && shown.sessionId !== single.sessionId;
          // Freshness (no snapshot to diff against) follows what was actually sent to the engine
          // this time, not the sessionId this thread happened to have before the turn started —
          // chatOnly/policy-bot requests never carry one, and a backup-provider switch always
          // starts a new session outright. Only the first result for this key this run is
          // eligible for that: a later result under the same key this run always diffs against
          // the snapshot the run itself just saved, continuing within the same query.
          const freshRequest = firstResultForThisKeyThisRun && (turnWentThroughBackup || !single.sessionId || codexSessionSwitched);
          const delta = engine === "codex" ? codexTurnTokens(sessionKey, shown.usage, freshRequest)
            : engine === "agy" ? agyTurnTokens(shown.usage)
            : claudeTurnTokens(sessionKey, shown.modelUsage, freshRequest);
          const cost = shown.totalCostUsd;
          const costDelta = typeof cost === "number" && Number.isFinite(cost) && cost >= 0
            ? turnCostUsd(sessionKey, cost, freshRequest) : undefined;
          turnCost = turnCost === undefined || costDelta === undefined ? undefined : turnCost + costDelta;
          if (turnCost !== undefined) shown = { ...shown, turnCostUsd: turnCost };
          if (delta === undefined) turnTokensUnknown = true;
          else turnTokensSoFar += delta;
          if (!turnTokensUnknown) shown = { ...shown, turnTokens: turnTokensSoFar };
        }
        batch.push(shown);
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
      let changedFiles: ChangedFile[] = [];
      if (!thisTurnOnly) {
        changedFiles = await loadGitDiffSummary(submittedCwd);
      } else if (marksBefore) {
        const marksAfter = await loadGitChangeMarks(submittedCwd);
        if (marksAfter) changedFiles = filesChangedBetween(await loadGitDiffSummary(submittedCwd), marksBefore, marksAfter);
      }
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
    const failure = unknownErrorMessage(error, "Agent stream failed");
    const message = hasImages ? withHint(failure) : failure;
    setWorkspaceState(current => settleTaskRun(sawSessionStart ? current : {
      ...current, runStateByThread: { ...current.runStateByThread,
        [submittedThreadId]: { ...(current.runStateByThread[submittedThreadId] ?? emptyRunState), changedFiles: [] } }
    }, { taskRunId, threadId: submittedThreadId, outcome: { type: "error", message }, emptyRunState }));
  } finally {
    liveRequests.current.delete(submittedThreadId);
    lastEventAt.current.delete(submittedThreadId);
    setStreamPhaseByThread((current) => ({ ...current, [submittedThreadId]: "idle" }));
    peer?.finish();
    onSettled(taskRunId);
  }
}

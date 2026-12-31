import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { riskyCommand, type ClaudeApprovalDecision, type JsonValue, type PermissionMode } from "@app/protocol";
import type { AgentClient, AgentEvent, AgentSubmitRequest } from "./agentClient";
import { agyEventsFromResult, agyEventsFromUpdate, agyToolCallNameAndInput, createAgyUpdateState, type AgyUpdateState } from "./agyEvents";

type Listen = typeof listen;
type Invoke = typeof invoke;
type SetTimeout = typeof setTimeout;
type ClearTimeout = typeof clearTimeout;

const INIT_TIMEOUT_MS = 60_000;
const SESSION_TIMEOUT_MS = 60_000;
const CONTROL_TIMEOUT_MS = 15_000;
const PROMPT_IDLE_TIMEOUT_MS = 10 * 60_000;
/** Starting again costs the user over ten seconds, so keep the process for a while. */
const IDLE_SHUTDOWN_MS = 60 * 60_000;
const MODEL_RETRY_DELAY_MS = 5_000;
const MODEL_RETRY_ATTEMPTS = 5;
const MAX_DENIAL_CONTINUATIONS = 2;
const PLAN_INSTRUCTIONS = "当前为计划模式。只使用读取、列目录和搜索工具，不运行命令，不写入或修改任何文件。请把完整方案直接写在回复里。";
const NON_PLAN_INSTRUCTIONS = "当前不是计划模式。之前如有只读限制，现已失效；可以按当前权限设置修改文件和运行命令。";
const READ_ONLY_CONTINUATION = "当前权限模式自动拒绝了上一步操作。请继续完成原任务，只使用只读工具（读取、列目录和搜索），不运行命令，不修改文件。请直接在回复中给出方案或结论。";
const MODELS_MISSING_MESSAGE = "Antigravity 没有返回可用模型。请在终端运行 agy 确认已登录、网络正常，然后重试。";
const SESSION_LOST_MARKER = "Failed to read session";
const EXECUTOR_FAILURE_MARKER = "⚠ failed to construct executor";
const UNKNOWN_MODEL_CODE = -32602;
const UNKNOWN_MODEL_PATTERN = /unknown model id/i;
const AUTH_ERROR_CODE = -32000;
const AUTH_ERROR_PATTERN = /auth|log ?in|sign ?in|credential/i;
const AUTH_REQUIRED_MESSAGE = "请先在终端运行 agy 并登录 Google 账号，然后重试。";

const AGY_MODE: Record<string, string> = {
  default: "default",
  acceptEdits: "accept-edits",
  plan: "plan",
  dontAsk: "default",
  auto: "auto",
  bypassPermissions: "auto"
};

function agyModeFor(mode: PermissionMode | undefined): string {
  return AGY_MODE[mode ?? "default"] ?? "default";
}

const PLAN_AUTO_REJECT_KINDS = new Set(["edit", "delete", "move", "execute"]);

type Disposition = "ask" | "allow" | "deny";

function approvalOptionId(options: unknown[], decision: "allow" | "deny"): string | undefined {
  const kind = decision === "allow" ? "allow_once" : "reject_once";
  const id = asRecord(options.find(option => asRecord(option)?.kind === kind))?.optionId;
  return typeof id === "string" && id ? id : undefined;
}

function executeCommand(toolCall: Record<string, unknown> | undefined): string | undefined {
  // A display title can omit arguments, so only the actual command counts.
  const command = toolCall?.kind === "execute" ? asRecord(toolCall.rawInput)?.CommandLine : undefined;
  return typeof command === "string" && command.trim() ? command : undefined;
}

/** Botyard's permission mode, plus whether this turn has no tools (a model-comparison run), to a decision per tool kind. */
function autoDecision(mode: PermissionMode | undefined, modelCompare: boolean, toolCall: Record<string, unknown> | undefined, options: unknown[]): Disposition {
  if (modelCompare) return "deny";
  const toolKind = toolCall?.kind;
  switch (mode ?? "default") {
    case "dontAsk":
      return "deny";
    case "bypassPermissions":
      return "allow";
    case "acceptEdits": {
      const command = executeCommand(toolCall);
      if (!command || riskyCommand(command)) return "ask";
      return approvalOptionId(options, "allow") ? "allow" : "ask";
    }
    case "plan":
      return typeof toolKind === "string" && PLAN_AUTO_REJECT_KINDS.has(toolKind) ? "deny" : "ask";
    default:
      return "ask";
  }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

function errorMessage(value: unknown): string {
  const record = asRecord(value);
  if (record && typeof record.message === "string" && record.message.trim()) return record.message;
  if (typeof value === "string" && value.trim()) return value;
  return "Antigravity 返回了一个未知错误。";
}

type AgyRpcError = Error & { code?: number };

/** Wraps a JSON-RPC error payload, keeping its numeric `code` alongside the message so callers
 * can tell a specific server error (unknown model, needs login) from an ordinary failure. */
function toRpcError(value: unknown): AgyRpcError {
  const error = new Error(errorMessage(value)) as AgyRpcError;
  const code = asRecord(value)?.code;
  if (typeof code === "number") error.code = code;
  return error;
}

/** Recognizes an agy auth/login failure by code or by wording, and swaps in guidance to run
 * `agy` and sign in — the raw server message otherwise means nothing to the user. */
function friendlyErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const code = (error as AgyRpcError | undefined)?.code;
  if (code === AUTH_ERROR_CODE || AUTH_ERROR_PATTERN.test(message)) return AUTH_REQUIRED_MESSAGE;
  return message;
}

type AgyLine = { generation: number; line?: string; exit?: string };

type Deferred<T> = { promise: Promise<T>; resolve(value: T): void; reject(error: unknown): void };

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

type PendingApproval = { id: number | string; options: unknown[]; run: RunInfo };

type RunInfo = {
  runId: string;
  threadId: string;
  sessionId?: string;
  generation: number;
  updateState: AgyUpdateState;
  pendingApprovalIds: Set<string>;
  permissionMode: PermissionMode | undefined;
  modelCompare: boolean;
  autoDenied: boolean;
};

type OpenSession = { generation: number; cwd: string; systemPrompt: string };

const MAX_TRACKED_SESSIONS = 64;

function rememberBounded<K, V>(map: Map<K, V>, key: K, value: V) {
  map.delete(key);
  map.set(key, value);
  while (map.size > MAX_TRACKED_SESSIONS) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

export function createAgyClient(
  deps: { invoke?: Invoke; listen?: Listen; setTimeout?: SetTimeout; clearTimeout?: ClearTimeout } = {}
): AgentClient {
  const call = deps.invoke ?? invoke;
  const subscribe = deps.listen ?? listen;
  const scheduleTimeout = deps.setTimeout ?? setTimeout;
  const cancelTimeout = deps.clearTimeout ?? clearTimeout;

  function delay(ms: number): Promise<void> {
    return new Promise(resolve => scheduleTimeout(resolve, ms));
  }

  let unlisten: (() => void) | undefined;
  let processGeneration: number | undefined;
  let starting: Promise<number> | undefined;
  let idleShutdownTimer: ReturnType<SetTimeout> | undefined;
  /** The process whose slow first session is already behind us. */
  let preparedGeneration: number | undefined;
  let preparing: Promise<void> | undefined;

  const pendingRequests = new Map<number, Deferred<unknown>>();
  let nextRequestId = 1;
  const pendingApprovals = new Map<string, PendingApproval>();
  const openSessions = new Map<string, OpenSession>();
  const activeRuns = new Map<string, RunInfo>();
  const activeRunBySession = new Map<string, RunInfo>();
  /** The still-outstanding `session/prompt` for a session a run abandoned by cancelling. */
  const outstandingPrompts = new Map<string, Promise<unknown>>();
  /** The model id each open session is actually running, as last reported by agy itself. */
  const sessionModel = new Map<string, string>();
  /** agy's own default model for this process, learned only from session/new. */
  let processDefaultModel: string | undefined;

  function clearProcessState() {
    openSessions.clear();
    sessionModel.clear();
    processDefaultModel = undefined;
  }

  function scheduleIdleShutdown() {
    if (activeRuns.size > 0 || processGeneration === undefined) return;
    cancelTimeout(idleShutdownTimer);
    const generation = processGeneration;
    idleShutdownTimer = scheduleTimeout(() => {
      if (activeRuns.size > 0 || processGeneration !== generation) return;
      processGeneration = undefined;
      clearProcessState();
      outstandingPrompts.clear();
      for (const [id, deferred] of pendingRequests) {
        pendingRequests.delete(id);
        deferred.reject(new Error("Antigravity 进程因空闲已停止。"));
      }
      void call("agy_stop", { generation }).catch(() => undefined);
    }, IDLE_SHUTDOWN_MS);
  }

  function failGeneration(generation: number, exitText: string) {
    if (processGeneration !== generation) return;
    processGeneration = undefined;
    clearProcessState();
    const message = exitText.trim() ? `Antigravity 进程已退出：${exitText.trim()}` : "Antigravity 进程已退出。";
    for (const [id, deferred] of pendingRequests) {
      pendingRequests.delete(id);
      deferred.reject(new Error(message));
    }
    for (const run of [...activeRuns.values()]) {
      run.updateState.reasoning = "";
      activeRunBySession.delete(run.sessionId ?? "");
      exitRuns.get(run.runId)?.(message);
    }
  }

  /** Each live run registers how to fail itself here, so `failGeneration` can reach it. */
  const exitRuns = new Map<string, (message: string) => void>();

  async function rpcRequest(generation: number, method: string, params: unknown, timeoutMs: number): Promise<unknown> {
    const id = nextRequestId++;
    const deferred = createDeferred<unknown>();
    pendingRequests.set(id, deferred);
    // 0 means "no timeout" — used for session/prompt, whose own idle watchdog covers it instead.
    const timeoutId = timeoutMs > 0 ? scheduleTimeout(() => {
      if (pendingRequests.delete(id)) deferred.reject(new Error(`Antigravity 请求超时：${method}`));
    }, timeoutMs) : undefined;
    try {
      await call("agy_send", { generation, line: JSON.stringify({ jsonrpc: "2.0", id, method, params }) });
    } catch (error) {
      pendingRequests.delete(id);
      cancelTimeout(timeoutId);
      throw error;
    }
    try {
      return await deferred.promise;
    } finally {
      cancelTimeout(timeoutId);
    }
  }

  function sendNotification(generation: number, method: string, params: unknown) {
    void call("agy_send", { generation, line: JSON.stringify({ jsonrpc: "2.0", method, params }) }).catch(() => undefined);
  }

  async function replyToServer(generation: number, id: number | string, body: { result?: unknown; error?: unknown }) {
    await call("agy_send", { generation, line: JSON.stringify({ jsonrpc: "2.0", id, ...body }) });
  }

  async function resolveApproval(generation: number, id: number | string, options: unknown[], decision: "allow" | "deny") {
    const optionId = approvalOptionId(options, decision);
    const outcome = typeof optionId === "string" ? { outcome: "selected", optionId } : { outcome: "cancelled" };
    await replyToServer(generation, id, { result: { outcome } });
  }

  async function handleServerRequest(generation: number, request: { id: number | string; method: string; params: unknown }) {
    if (request.method !== "session/request_permission") {
      await replyToServer(generation, request.id, { error: { code: -32601, message: "Method not found" } }).catch(() => undefined);
      return;
    }
    const params = asRecord(request.params) ?? {};
    const sessionId = typeof params.sessionId === "string" ? params.sessionId : undefined;
    const run = sessionId ? activeRunBySession.get(sessionId) : undefined;
    const options = Array.isArray(params.options) ? params.options : [];
    if (!run) {
      await replyToServer(generation, request.id, { result: { outcome: { outcome: "cancelled" } } }).catch(() => undefined);
      return;
    }
    const toolCall = asRecord(params.toolCall);
    const decision = autoDecision(run.permissionMode, run.modelCompare, toolCall, options);
    if (decision !== "ask") {
      if (decision === "deny" && !run.modelCompare && (run.permissionMode === "plan" || run.permissionMode === "dontAsk")) {
        run.autoDenied = true;
      }
      // Auto-decided (not the user's own action): best effort, like every other reply agy didn't ask the user for.
      await resolveApproval(generation, request.id, options, decision === "allow" ? "allow" : "deny").catch(() => undefined);
      return;
    }
    const approvalId = `agy:${generation}:${request.id}`;
    pendingApprovals.set(approvalId, { id: request.id, options, run });
    run.pendingApprovalIds.add(approvalId);
    const { name, input } = agyToolCallNameAndInput(toolCall);
    const message = typeof params.explanation === "string" ? params.explanation : undefined;
    // In these modes a command only gets here because something about it needs a second look: say what.
    const command = run.permissionMode === "acceptEdits" || run.permissionMode === "auto" ? executeCommand(toolCall) : undefined;
    const risk = command && riskyCommand(command);
    pushForRun.get(run.runId)?.({ type: "approval_request", approvalId, sessionId: run.sessionId, toolName: name, input,
      ...(message ? { message } : {}), ...(risk ? { details: { decisionReason: risk } } : {}) });
  }

  /** How a run delivers events to its own `submit()` generator; set while that generator is live. */
  const pushForRun = new Map<string, (event: AgentEvent) => void>();
  /** How a run resets its own 10-minute idle watchdog; set while that generator is live. */
  const resetIdleForRun = new Map<string, () => void>();

  function handleNotification(method: string, params: unknown) {
    if (method !== "session/update") return;
    const record = asRecord(params);
    const sessionId = record && typeof record.sessionId === "string" ? record.sessionId : undefined;
    if (!sessionId) return;
    const run = activeRunBySession.get(sessionId);
    if (!run) return;
    // Any update at all — including a thought chunk or usage_update, neither of which
    // produces an event below — means the session is alive, so the watchdog must still reset.
    resetIdleForRun.get(run.runId)?.();
    const push = pushForRun.get(run.runId);
    if (!push) return;
    for (const event of agyEventsFromUpdate(run.updateState, record!.update)) push(event);
  }

  function routeMessage(generation: number, message: unknown) {
    const record = asRecord(message);
    if (!record) return;
    if (typeof record.id !== "undefined" && typeof record.method !== "string") {
      const pending = pendingRequests.get(record.id as number);
      if (!pending) return;
      pendingRequests.delete(record.id as number);
      if ("error" in record && record.error !== undefined && record.error !== null) {
        pending.reject(toRpcError(record.error));
      } else {
        pending.resolve(record.result);
      }
      return;
    }
    if (typeof record.method === "string" && typeof record.id !== "undefined") {
      void handleServerRequest(generation, { id: record.id as number | string, method: record.method, params: record.params });
      return;
    }
    if (typeof record.method === "string") {
      handleNotification(record.method, record.params);
    }
  }

  function handleEvent(payload: AgyLine) {
    if (processGeneration === undefined || payload.generation !== processGeneration) return;
    if (payload.exit !== undefined) {
      failGeneration(payload.generation, payload.exit);
      return;
    }
    if (payload.line === undefined) return;
    let message: unknown;
    try {
      message = JSON.parse(payload.line);
    } catch {
      return;
    }
    routeMessage(payload.generation, message);
  }

  async function ensureStarted(): Promise<number> {
    // `starting` must be checked first: `processGeneration` is set as soon as `agy_start`
    // resolves, well before `initialize` itself is acknowledged, so a concurrent call arriving
    // in that window must still wait on the same in-flight handshake rather than racing ahead.
    if (starting) return starting;
    if (processGeneration !== undefined) {
      cancelTimeout(idleShutdownTimer);
      return processGeneration;
    }
    starting = (async () => {
      if (!unlisten) {
        unlisten = await subscribe<AgyLine>("agy://event", event => handleEvent(event.payload));
      }
      const generation = await call<number>("agy_start");
      // Events (including the initialize reply itself) are only routed for the current
      // `processGeneration`, so it must be set before the handshake request goes out.
      processGeneration = generation;
      try {
        await rpcRequest(generation, "initialize", {
          protocolVersion: 1,
          clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
          clientInfo: { name: "botyard", version: "0.0.0" }
        }, INIT_TIMEOUT_MS);
      } catch (error) {
        if (processGeneration === generation) processGeneration = undefined;
        void call("agy_stop", { generation }).catch(() => undefined);
        throw error;
      }
      return generation;
    })();
    try {
      return await starting;
    } finally {
      starting = undefined;
    }
  }

  function hasAvailableModels(models: unknown): boolean {
    const list = asRecord(models)?.availableModels;
    return Array.isArray(list) && list.length > 0;
  }

  type SessionResult = { sessionId: string; models?: unknown; currentModelId?: string };

  function toSessionResult(raw: unknown): SessionResult {
    const record = asRecord(raw) ?? {};
    const currentModelId = asRecord(record.models)?.currentModelId;
    return {
      sessionId: typeof record.sessionId === "string" ? record.sessionId : "",
      models: record.models,
      currentModelId: typeof currentModelId === "string" ? currentModelId : undefined
    };
  }

  async function withModelRetry(attempt: () => Promise<SessionResult>): Promise<SessionResult> {
    let result = await attempt();
    for (let tries = 1; !hasAvailableModels(result.models) && tries < MODEL_RETRY_ATTEMPTS; tries++) {
      await delay(MODEL_RETRY_DELAY_MS);
      result = await attempt();
    }
    if (!hasAvailableModels(result.models)) throw new Error(MODELS_MISSING_MESSAGE);
    return result;
  }

  /** Opens and closes one session: the first of each process takes over ten seconds, later ones almost none. */
  async function prepareProcess(cwd: string): Promise<void> {
    try {
      const generation = await ensureStarted();
      const session = await withModelRetry(() =>
        rpcRequest(generation, "session/new", { cwd, mcpServers: [] }, SESSION_TIMEOUT_MS).then(toSessionResult)
      );
      if (processGeneration !== generation) return;
      preparedGeneration = generation;
      if (session.currentModelId) processDefaultModel ??= session.currentModelId;
      await rpcRequest(generation, "session/close", { sessionId: session.sessionId }, CONTROL_TIMEOUT_MS);
    } catch {
      // Only a head start: a real message starts the process itself and reports what is wrong.
    } finally {
      scheduleIdleShutdown();
    }
  }

  function systemPromptMeta(systemPrompt: string | undefined) {
    return systemPrompt?.trim() ? { antigravity: { systemPrompt: { append: systemPrompt } } } : {};
  }

  async function waitForSessionFree(sessionId: string, generation: number): Promise<void> {
    const outstanding = outstandingPrompts.get(sessionId);
    if (!outstanding) return;
    const settled = await Promise.race([
      outstanding.then(() => true, () => true),
      delay(5000).then(() => false)
    ]);
    if (settled) return;
    outstandingPrompts.delete(sessionId);
    await rpcRequest(generation, "session/close", { sessionId }, CONTROL_TIMEOUT_MS).catch(() => undefined);
    openSessions.delete(sessionId);
  }

  async function openOrResumeSession(run: RunInfo, request: AgentSubmitRequest, systemPrompt: string, push: (event: AgentEvent) => void): Promise<SessionResult> {
    const generation = run.generation;
    const cwd = request.cwd!;
    const meta = systemPromptMeta(systemPrompt);
    const existing = request.sessionId;

    const openNew = async () => {
      const session = await withModelRetry(() =>
        rpcRequest(generation, "session/new", { cwd, mcpServers: [], _meta: meta }, SESSION_TIMEOUT_MS).then(toSessionResult)
      );
      if (processGeneration === generation && session.currentModelId) processDefaultModel ??= session.currentModelId;
      return session;
    };
    // `session/resume` (not `session/new`) is what keeps a memory-bearing Bot's earlier turns
    // visible to agy when its per-turn system prompt or cwd changes — a fresh session has none of that.
    const resumeOrNew = () => withModelRetry(() =>
      rpcRequest(generation, "session/resume", { sessionId: existing, cwd, mcpServers: [], _meta: meta }, SESSION_TIMEOUT_MS).then(toSessionResult)
    ).catch(error => {
      if (!(error instanceof Error) || !error.message.includes(SESSION_LOST_MARKER)) throw error;
      push({ type: "text_delta", text: "（之前的 Antigravity 会话记录已经找不到，这次开了新会话，它看不到更早的对话。需要的背景请再说一下。）\n\n" });
      return openNew();
    });

    if (!existing) return openNew();

    await waitForSessionFree(existing, generation);
    const openInfo = openSessions.get(existing);
    if (openInfo && openInfo.generation === generation && openInfo.cwd === cwd && openInfo.systemPrompt === systemPrompt) {
      return { sessionId: existing };
    }
    if (openInfo && openInfo.generation === generation) {
      await rpcRequest(generation, "session/close", { sessionId: existing }, CONTROL_TIMEOUT_MS).catch(() => undefined);
      openSessions.delete(existing);
    }
    return resumeOrNew();
  }

  /** Stopping a run cancels its pending approvals outright, rather than routing them through
   * the usual allow/deny option lookup — agy's own "cancelled" outcome, not a selected option. */
  function cancelPendingApprovalsFor(run: RunInfo) {
    for (const approvalId of [...run.pendingApprovalIds]) {
      const pending = pendingApprovals.get(approvalId);
      if (!pending) continue;
      pendingApprovals.delete(approvalId);
      run.pendingApprovalIds.delete(approvalId);
      void replyToServer(run.generation, pending.id, { result: { outcome: { outcome: "cancelled" } } }).catch(() => undefined);
    }
  }

  function endRun(run: RunInfo) {
    activeRuns.delete(run.runId);
    pushForRun.delete(run.runId);
    resetIdleForRun.delete(run.runId);
    exitRuns.delete(run.runId);
    if (run.sessionId && activeRunBySession.get(run.sessionId) === run) activeRunBySession.delete(run.sessionId);
    scheduleIdleShutdown();
  }

  const cancelTrigger = new Map<string, () => void>();

  const client: AgentClient = {
    prepare(cwd) {
      if (processGeneration !== undefined && (preparedGeneration === processGeneration || activeRuns.size > 0)) return Promise.resolve();
      return preparing ??= prepareProcess(cwd).finally(() => { preparing = undefined; });
    },
    async cancelRun(runId) {
      const trigger = cancelTrigger.get(runId);
      if (trigger) trigger();
    },
    async cancel(threadId) {
      const runs = [...activeRuns.values()].filter(run => !threadId || run.threadId === threadId);
      const targets = threadId ? runs : (runs.length ? [runs[runs.length - 1]!] : []);
      for (const run of targets) cancelTrigger.get(run.runId)?.();
    },
    async approve(decision: ClaudeApprovalDecision) {
      const pending = pendingApprovals.get(decision.approvalId);
      if (!pending) return;
      pendingApprovals.delete(decision.approvalId);
      pending.run.pendingApprovalIds.delete(decision.approvalId);
      resetIdleForRun.get(pending.run.runId)?.();
      // The user's own decision: unlike an auto-decided reply, a failed send must surface as
      // an error rather than let the UI believe the approval went through.
      await resolveApproval(pending.run.generation, pending.id, pending.options, decision.behavior === "allow" ? "allow" : "deny");
    },
    async setPermissionMode(threadId, mode) {
      const runs = [...activeRuns.values()].filter(run => run.threadId === threadId);
      if (runs.length === 0) return false;
      await Promise.all(runs.map(async run => {
        if (!run.sessionId) {
          // Still starting up: nothing to tell the server yet, so just remember the choice
          // for the initial session/set_mode once the session opens.
          run.permissionMode = mode;
          return;
        }
        await rpcRequest(run.generation, "session/set_mode", { sessionId: run.sessionId, modeId: agyModeFor(mode) }, CONTROL_TIMEOUT_MS);
        run.permissionMode = mode;
      }));
      return true;
    },
    async *submit(request): AsyncIterable<AgentEvent> {
      const cwd = request.cwd;
      if (!cwd || cwd.includes("\0") || !/^(?:\/|[a-z]:[\\/]|\\\\[^\\]+\\[^\\]+)/i.test(cwd)) {
        yield { type: "error", message: "请为 Antigravity 选择绝对路径的工作目录。" };
        return;
      }
      const runId = request.id || crypto.randomUUID();
      if (activeRuns.has(runId)) {
        yield { type: "error", message: "该 Antigravity 任务正在运行。" };
        return;
      }

      const queue: AgentEvent[] = [];
      let wake: (() => void) | undefined;
      let finished = false;
      let failure: string | undefined;
      // `aborted` stops the loop immediately, without waiting for the stuck session/prompt.
      // `silentAbort` additionally suppresses the closing error — set only for a deliberate cancel.
      let aborted = false;
      let silentAbort = false;
      // Holds back text_delta chunks only while the text accumulated so far (leading whitespace
      // aside) could still turn into EXECUTOR_FAILURE_MARKER — a known-garbled failure that must
      // never reach the transcript. Any other event type (session_start, usage) bypasses this
      // entirely, so it can never short-circuit the hold the way it used to.
      let textBuffer: string[] = [];
      let holdingText = true;

      const deliver = (event: AgentEvent) => { queue.push(event); wake?.(); };
      function resetIdle() {
        cancelTimeout(idleWatchdog);
        idleWatchdog = scheduleTimeout(onIdleTimeout, PROMPT_IDLE_TIMEOUT_MS);
      }
      const push = (event: AgentEvent) => {
        resetIdle();
        if (event.type !== "text_delta" || !holdingText) {
          deliver(event);
          return;
        }
        textBuffer.push(event.text);
        const combined = textBuffer.join("").replace(/^\s+/, "");
        const stillPossible = combined === "" || EXECUTOR_FAILURE_MARKER.startsWith(combined) || combined.startsWith(EXECUTOR_FAILURE_MARKER);
        if (!stillPossible) {
          holdingText = false;
          for (const chunk of textBuffer.splice(0)) deliver({ type: "text_delta", text: chunk });
        }
      };

      const modelCompare = Array.isArray(request.tools) && request.tools.length === 0;
      const run: RunInfo = {
        runId, threadId: request.threadId, generation: 0, updateState: createAgyUpdateState(),
        pendingApprovalIds: new Set(), permissionMode: request.permissionMode, modelCompare, autoDenied: false
      };
      activeRuns.set(runId, run);
      pushForRun.set(runId, push);
      resetIdleForRun.set(runId, resetIdle);

      // Lets a startup/session-open await that's in flight when the run is stopped end right
      // away, instead of hanging until that request's own (much longer) timeout fires.
      const ABORTED = Symbol("agy-run-aborted");
      const abortDeferred = createDeferred<typeof ABORTED>();
      function racedAgainstAbort<T>(promise: Promise<T>): Promise<T> {
        return Promise.race([promise, abortDeferred.promise.then(sentinel => { throw sentinel; })]) as Promise<T>;
      }

      exitRuns.set(runId, message => failRun(false, message));
      let idleWatchdog: ReturnType<SetTimeout> | undefined;
      function onIdleTimeout() {
        if (run.pendingApprovalIds.size > 0) {
          idleWatchdog = scheduleTimeout(onIdleTimeout, PROMPT_IDLE_TIMEOUT_MS);
          return;
        }
        failRun(false, "Antigravity 响应超时（10 分钟没有任何更新）。");
      }

      function failRun(silent: boolean, message?: string) {
        if (aborted) return;
        aborted = true;
        silentAbort = silent;
        if (message) failure = message;
        finished = true;
        cancelTimeout(idleWatchdog);
        cancelPendingApprovalsFor(run);
        if (run.sessionId && processGeneration === run.generation) {
          sendNotification(run.generation, "session/cancel", { sessionId: run.sessionId });
        }
        abortDeferred.resolve(ABORTED);
        wake?.();
      }
      function requestCancel() {
        failRun(true);
      }
      cancelTrigger.set(runId, requestCancel);

      try {
        // Joining a head start already under way beats opening a second slow session next to it.
        if (preparing) await racedAgainstAbort(preparing);
        const generation = await racedAgainstAbort(ensureStarted());
        if (aborted) return;
        run.generation = generation;

        // A resumed session can retain plan restrictions even after set_mode changes.
        const instructions = run.permissionMode === "plan" ? PLAN_INSTRUCTIONS
          : run.permissionMode === "dontAsk" ? "" : NON_PLAN_INSTRUCTIONS;
        const systemPrompt = [request.systemPrompt, instructions].filter(Boolean).join("\n\n");
        const session = await racedAgainstAbort(openOrResumeSession(run, request, systemPrompt, push));
        if (aborted) return;
        run.sessionId = session.sessionId;
        activeRunBySession.set(session.sessionId, run);
        push({ type: "session_start", sessionId: session.sessionId });
        // Registered as soon as the session opens, not only once the whole turn finishes —
        // a run stopped mid-turn still leaves this session open on agy's side, so the next
        // turn must see it that way too, instead of needlessly resuming it.
        rememberBounded(openSessions, session.sessionId, { generation, cwd, systemPrompt });
        preparedGeneration = generation;
        if (session.currentModelId) {
          rememberBounded(sessionModel, session.sessionId, session.currentModelId);
        }

        await racedAgainstAbort(rpcRequest(generation, "session/set_mode", { sessionId: session.sessionId, modeId: agyModeFor(run.permissionMode) }, CONTROL_TIMEOUT_MS));
        // No explicit model means "agy's own default" — if this session is still set to a
        // model the user previously picked explicitly, it must be told to switch back.
        const desiredModel = request.model || processDefaultModel;
        if (desiredModel && sessionModel.get(session.sessionId) !== desiredModel) {
          try {
            await racedAgainstAbort(rpcRequest(generation, "session/set_model", { sessionId: session.sessionId, modelId: desiredModel }, CONTROL_TIMEOUT_MS));
            rememberBounded(sessionModel, session.sessionId, desiredModel);
          } catch (error) {
            if (error === ABORTED) throw error;
            const message = error instanceof Error ? error.message : String(error);
            const code = (error as AgyRpcError | undefined)?.code;
            if (request.model && (code === UNKNOWN_MODEL_CODE || UNKNOWN_MODEL_PATTERN.test(message))) {
              throw new Error(`Antigravity 不认识模型「${request.model}」，请重新选择模型。（${message}）`);
            }
            throw error instanceof Error ? error : new Error(message);
          }
        }
        if (aborted) return;

        // Keep one outstanding promise and one terminal event across all continuations.
        const promptWithContinuations = async () => {
          for (let attempt = 0; ; attempt++) {
            run.autoDenied = false;
            resetIdle();
            const text = attempt === 0 ? request.prompt : READ_ONLY_CONTINUATION;
            const result = await rpcRequest(generation, "session/prompt", {
              sessionId: session.sessionId, prompt: [{ type: "text", text }]
            }, 0);
            const reason = asRecord(result)?.stopReason;
            if (aborted || !run.autoDenied || attempt >= MAX_DENIAL_CONTINUATIONS ||
                (reason !== "end_turn" && reason !== "cancelled")) return result;
          }
        };
        const promptPromise = promptWithContinuations();
        outstandingPrompts.set(session.sessionId, promptPromise);

        let terminal = false;
        promptPromise.then(result => {
          if (outstandingPrompts.get(session.sessionId) === promptPromise) outstandingPrompts.delete(session.sessionId);
          if (aborted) return;
          const record = asRecord(result) ?? {};
          const combinedText = textBuffer.join("").replace(/^\s+/, "");
          if (holdingText && combinedText.startsWith(EXECUTOR_FAILURE_MARKER)) {
            textBuffer = [];
            openSessions.delete(session.sessionId);
            push({ type: "error", message: MODELS_MISSING_MESSAGE });
          } else {
            if (holdingText) {
              holdingText = false;
              for (const chunk of textBuffer.splice(0)) deliver({ type: "text_delta", text: chunk });
            }
            for (const event of agyEventsFromResult(run.updateState, record.stopReason, record.usage as JsonValue | undefined, sessionModel.get(session.sessionId) ?? request.model)) {
              push(event);
            }
          }
          finished = true;
        }, error => {
          if (outstandingPrompts.get(session.sessionId) === promptPromise) outstandingPrompts.delete(session.sessionId);
          if (aborted) return;
          failure = friendlyErrorMessage(error);
          finished = true;
        }).finally(() => wake?.());

        while (!aborted && (!finished || queue.length)) {
          if (queue.length) {
            const event = queue.shift()!;
            if (aborted) break;
            if (event.type === "result" || event.type === "error") terminal = true;
            yield event;
            continue;
          }
          await new Promise<void>(resolve => { wake = resolve; });
        }
        if (!silentAbort && (failure || !terminal)) {
          yield { type: "error", message: failure || "Antigravity 连接提前结束，未收到任务完成事件。" };
        }
      } catch (error) {
        if (error === ABORTED) {
          // failRun() already recorded why; only a non-silent abort (timeout, process exit) reports it.
          if (!silentAbort && failure) yield { type: "error", message: failure };
        } else if (!silentAbort) {
          yield { type: "error", message: friendlyErrorMessage(error) };
        }
      } finally {
        if (!aborted && !finished) failRun(true);
        cancelTimeout(idleWatchdog);
        cancelTrigger.delete(runId);
        endRun(run);
      }
    }
  };

  return client;
}

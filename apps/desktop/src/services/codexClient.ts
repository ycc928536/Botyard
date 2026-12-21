import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { AgentClient, AgentEvent } from "./agentClient";
import { codexEventsFromLine } from "./codexEvents";

type Listen = typeof listen;
type Invoke = typeof invoke;

export function createCodexClient(deps: { invoke?: Invoke; listen?: Listen } = {}): AgentClient {
  const call = deps.invoke ?? invoke;
  const subscribe = deps.listen ?? listen;
  const active = new Map<string, { cancelled: boolean; threadId: string }>();

  async function cancelRun(runId: string) {
    const run = active.get(runId);
    if (!run || run.cancelled) return;
    if (await call<boolean>("cancel_codex_run", { runId })) run.cancelled = true;
  }

  return {
    cancelRun,
    async cancel(threadId) {
      if (threadId) {
        await Promise.all([...active].filter(([, run]) => run.threadId === threadId).map(([id]) => cancelRun(id)));
        return;
      }
      const latest = Array.from(active.keys()).at(-1);
      if (latest) await cancelRun(latest);
    },
    async *submit({ cwd, prompt, systemPrompt, model, effort, id, threadId, sessionId,
      permissionMode, additionalDirectories, workspaceMode }): AsyncIterable<AgentEvent> {
      if (!cwd || cwd.includes("\0") || !/^(?:\/|[a-z]:[\\/]|\\\\[^\\]+\\[^\\]+)/i.test(cwd)) {
        yield { type: "error", message: "请为 Codex 选择绝对路径的工作目录。" };
        return;
      }

      const runId = id || crypto.randomUUID();
      if (active.has(runId)) {
        yield { type: "error", message: "该 Codex 任务正在运行。" };
        return;
      }
      const run = { cancelled: false, threadId };
      active.set(runId, run);

      // Lines arrive while the command runs; buffer them and hand them to the consumer in order.
      const queue: AgentEvent[] = [];
      let wake: (() => void) | undefined;
      let unlisten: (() => void) | undefined;
      let finished = false;
      let failure: string | undefined;

      try {
        unlisten = await subscribe<string>("codex://event/" + runId, event => {
          for (const mapped of codexEventsFromLine(event.payload)) queue.push(mapped);
          wake?.();
        });
        const done = call("run_codex_stream", {
          runId,
          cwd,
          prompt: systemPrompt?.trim() ? [systemPrompt, prompt].join("\n\n") : prompt,
          ...(model ? { model } : {}),
          ...(effort ? { effort } : {}),
          // Only a writable sandbox lets Codex change files; read-only mirrors plan mode.
          sandbox: permissionMode === "plan" ? "read-only" : "workspace-write",
          ...(sessionId ? { resumeSessionId: sessionId } : {}),
          ...(workspaceMode === "isolated" ? { worktree: true } : {}),
          ...(additionalDirectories?.length ? { additionalDirectories } : {})
        }).then(() => { finished = true; }, error => {
          failure = error instanceof Error ? error.message : String(error);
          finished = true;
        }).finally(() => wake?.());

        let terminal=false;
        while (!finished || queue.length) {
          if (queue.length) {
            const event = queue.shift()!;
            if (run.cancelled) break;
            if (event.type==="result" || event.type==="error") terminal=true;
            yield event;
            continue;
          }
          await new Promise<void>(resolve => { wake = resolve; });
        }
        await done;
        if (!run.cancelled && (failure || !terminal)) {
          yield { type: "error", message: failure || "Codex 连接提前结束，未收到任务完成事件。" };
        }
      } catch (error) {
        if (!run.cancelled) {
          yield { type: "error", message: error instanceof Error ? error.message : String(error) };
        }
      } finally {
        unlisten?.();
        active.delete(runId);
      }
    }
  };
}

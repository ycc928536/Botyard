import { useEffect, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import type { AgentClient } from "../services/agentClient";
import type { WorkspaceState } from "../types/app";
import { enqueueTurn } from "./workbench";
import { createMessage } from "./transcript";
import { joinRoom, projectScope, type PeerChannel, type Room } from "./peerChannel";

export function usePeerChannel(state: WorkspaceState, update: Dispatch<SetStateAction<WorkspaceState>>,
  waiting: Set<string>, client: AgentClient) {
  const rooms = useRef(new Map<string, Room>());
  const [tick, refresh] = useState(0);
  const redraw = () => refresh(n => n + 1);
  const ref = useRef<PeerChannel>({
    join(snapshot, id, cwd) {
      const scope = projectScope(snapshot, id, cwd);
      if (!scope || !cwd) return;
      let room = rooms.current.get(scope.key);
      if (!room) {
        room = { cwd, members: new Map(), pending: [], sent: new Set(), notices: new Set(), conflicts: new Set() };
        rooms.current.set(scope.key, room);
      }
      return joinRoom(room, snapshot, id, scope.project.threads, redraw);
    }
  });
  useLayoutEffect(() => () => rooms.current.clear(), []);
  useEffect(() => {
    for (const [key, room] of rooms.current) {
      const { members, pending, cwd } = room;
      let scheduled = false;
      const remove = (msg: typeof pending[number]) => {
        const i = pending.indexOf(msg);
        if (i >= 0) pending.splice(i, 1);
        redraw();
      };
      for (const id of members.keys()) {
        const msg = pending.find(m => m.to === id);
        if (!msg || msg.sending) continue;
        const scope = projectScope(state, id, cwd);
        const run = state.runStateByThread[id];
        if (scope?.key !== key || !run || ["cancelled", "error", "idle"].includes(run.status)) {
          remove(msg);
          continue;
        }
        if (waiting.has(id) || run.pendingApprovalId || run.status === "queued" || state.outbox?.[id]?.length) continue;
        const record = () => update(s => {
          const current = s.runStateByThread[id];
          if (!current || projectScope(s,id,cwd)?.key !== key) return s;
          const row = createMessage(msg.prompt.split("\n")[0], undefined, "subtle");
          return { ...s, runStateByThread: { ...s.runStateByThread, [id]: { ...current, transcript: [...current.transcript, row] } } };
        });
        if (run.status === "running") {
          if (msg.wait || !client.sendPromptToThread || (scope.thread.runtime && scope.thread.runtime !== "sdk")) continue;
          msg.sending = true;
          void client.sendPromptToThread(id, msg.prompt).catch(() => undefined).then(sent => {
            if (rooms.current.get(key) !== room) return;
            if (sent) { record(); remove(msg); }
            else { msg.wait = true; msg.sending = false; redraw(); }
          });
          continue;
        }
        if (run.status !== "complete" || Object.values(state.taskRunsById).some(t => t.threadId === id && ["queued","running"].includes(t.status))) continue;
        remove(msg);
        if (msg.notice) record();
        else {
          scheduled = true;
          update(s => projectScope(s,id,cwd)?.key === key && s.runStateByThread[id]?.status === "complete"
          ? enqueueTurn(s, scope.thread, msg.prompt.split("\n")[0], cwd) : s);
        }
      }
      if (!scheduled && !pending.length && ![...members].some(([id, m]) => m.live || ["running","queued"].includes(state.runStateByThread[id]?.status))) {
        rooms.current.delete(key);
        redraw();
      }
    }
  }, [state, update, waiting, client, tick]);
  const room = [...rooms.current.entries()].find(([key,r]) =>
    projectScope(state,state.activeThreadId,r.cwd)?.key === key)?.[1];
  return { ref, room };
}

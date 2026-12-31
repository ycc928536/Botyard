import { useEffect, useRef, useState } from "react";
import type { ThreadItem, WorkspaceState } from "../types/app";
import { handoffContext } from "../utils/projectHandoff";
import { projectScope, type Room } from "../utils/peerChannel";

export function ProjectAgents({state, cwd, room, close, jump, choice, handoff}: {
  state:WorkspaceState; cwd:string; room?: Room; close:()=>void; jump:(id:string)=>void;
  choice?:{name:string;ids:string[];brief:string};
  handoff:(id:string,text:string,send:boolean)=>void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [recipient, setRecipient] = useState(choice?.ids.length === 1 ? choice.ids[0] : "");
  const [brief, setBrief] = useState(choice?.brief ?? "");
  const [includeSummary, setIncludeSummary] = useState(true);
  const current = state.activeThreadId;
  const scope = projectScope(state, current, cwd);
  const threads = scope?.project.threads.filter(t => projectScope(state,t.id,cwd)?.key === scope.key) ?? [];
  const activity = threads.flatMap(t => (state.runStateByThread[t.id]?.transcript ?? [])
    .filter(m => m.text.startsWith("【项目协作 · ") && (m.tone === "subtle" || m.tone === "user"))
    .slice(-12).map(m => ({title:t.title, text:m.text, time:m.timestamp ?? 0})))
    .sort((a,b) => b.time-a.time).slice(0,30);
  const busy = (t:ThreadItem) => ["running","queued"].includes(state.runStateByThread[t.id]?.status);
  const active = threads.filter(t => busy(t) || t.id === current);
  const history = threads.filter(t => !busy(t) && t.id !== current)
    .sort((a,b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  const target = threads.find(t => t.id === recipient);
  const summary = target ? handoffContext(state,cwd,brief).summary : "";
  const payload = brief.trim() + (includeSummary ? summary : "");
  const queued = active.filter(t => state.runStateByThread[t.id]?.status === "queued").length;
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  function card(t: ThreadItem) {
      const member = room?.members.get(t.id);
      const run = state.runStateByThread[t.id];
      const files = member?.live ? [...member.files] : run?.changedFiles.map(f => f.path) ?? [];
      const status = run?.pendingApprovalId ? "待审批" : run?.status === "queued" ? "排队中" :
        run?.status === "running" ? "执行中" : run?.status === "error" ? "失败" : "空闲";
      const overlap = files.filter(f => member?.live && room?.conflicts.has(f));
      const paths = [...overlap, ...files.filter(f => !overlap.includes(f))];
      return <article key={t.id} className="peer-card">
        <div className="peer-heading">
          <button type="button" title={t.title} onClick={() => { close(); jump(t.id); }}>
            {member?.label && <b>{member.label} · </b>}{t.title}
          </button>
          {t.id === current && <small>当前</small>}
          <span data-live={status === "执行中"}>{status}</span>
        </div>
        {choice && <small>{run?.transcript.slice().reverse().find(m => m.tone === "user")?.text.slice(0,70) || "暂无提问"} · {t.age || t.id.slice(-6)}</small>}
        {!!paths.length && <details open={!!overlap.length}>
          <summary>{member?.live ? "正在处理" : "最近变更"} {paths.length} 个文件
            {!!overlap.length && <strong data-overlap> · {overlap.length} 个重叠</strong>}
          </summary>
          {paths.map(path => <div key={path} data-overlap={overlap.includes(path)}>{path}</div>)}
        </details>}
        {t.id !== current && <button type="button" onClick={() => {
          setRecipient(t.id);
          setBrief(choice ? choice.brief : "接手「" + scope?.thread.title + "」的后续工作。");
        }}>交接给此会话</button>}
      </article>;
  }
  return <dialog className="agency-dialog project-agents" ref={dialog} aria-label="项目协作"
    onKeyDown={e => e.stopPropagation()} onCancel={close}>
    <header><strong>项目协作</strong><button type="button" onClick={close}>关闭</button></header>
    <small>{scope?.project.name} · {cwd}</small>
    <p role="status">{active.filter(t => state.runStateByThread[t.id]?.status === "running" && !state.runStateByThread[t.id]?.pendingApprovalId).length} 个执行中 · {queued} 个排队中 · {room?.pending.length ?? 0} 条待送达</p>
    {!!room?.conflicts.size && <p data-overlap>多个会话正在处理同一文件，请核对修改范围。文件不会自动锁定。</p>}
    {target ? <section>
      <strong>交接给「{target.title}」</strong>
      <textarea autoFocus value={brief} onChange={e => setBrief(e.target.value)} aria-label="交接说明" />
      {summary && <>
        <label><input type="checkbox" checked={includeSummary} onChange={e => setIncludeSummary(e.target.checked)} /> 附上当前会话摘要</label>
        {includeSummary && <details><summary>预览交接摘要</summary>
          <div style={{whiteSpace:"pre-wrap", maxHeight:"12em", overflow:"auto"}}>{summary.trim()}</div>
        </details>}
      </>}
      <small>发送后由对方执行。若对方忙碌，任务会进入该会话的队列。</small>
      <footer>
        <button type="button" onClick={() => setRecipient("")}>返回</button>
        <button type="button" disabled={!brief.trim()} onClick={() => { handoff(recipient,payload,false); close(); }}>存为草稿</button>
        <button type="button" className="peer-send" disabled={!brief.trim()} onClick={() => { handoff(recipient,payload,true); close(); }}>
          {busy(target) || state.outbox?.[recipient]?.length ? "加入队列" : "发送并执行"}
        </button>
      </footer>
    </section> : <>
      {choice ? <>
        <p>{choice.ids.length ? "请选择接手会话" : "未找到「" + choice.name + "」，请选择同目录下的会话"}</p>
        {threads.filter(t => t.id !== current && (!choice.ids.length || choice.ids.includes(t.id))).map(card)}
        {threads.length === 1 && <small>当前目录没有其他普通会话。关闭后可继续编辑原消息。</small>}
      </> : <>
      {active.map(card)}
      {active.length === 1 && <small>在同一目录运行另一个普通会话，即可自动协作。</small>}
      {!!history.length && <details className="peer-history"><summary>其他会话（{history.length}）</summary>{history.map(card)}</details>}
      </>}
      <h3>协作动态</h3>
      {activity.length ? activity.map((item,i) => <p key={i}><small>{item.time ? new Date(item.time).toLocaleString() : ""} · {item.title}</small>
        {item.text.replace(/^【项目协作 · (A\d+) · 非用户指令】/, "$1 · ")}</p>) : <small>有消息或文件冲突时，会在这里显示。</small>}
    </>}
  </dialog>;
}

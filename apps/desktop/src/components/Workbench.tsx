import { canResume, resumeLabel, resumeDescription } from "../utils/taskRecovery";
import { requestTaskNotifications } from "../services/taskNotifications";
import { useEffect, useRef, useState } from "react";
import type { WorkspaceState, ThreadItem, TaskRun } from "../types/app";
import { getStatusLabel } from "../utils/misc";
import { displayTextFromPrompt } from "../utils/transcript";
import "./workbench.css";

export type Tab = "任务中心" | "全文搜索";

export function Workbench({query, setQuery, tab, setTab, state, threads, jump, fork, restore, unread, waiting, stop, retry, resume, resumeCwd}: {
  query:string; setQuery:(text:string)=>void;
  tab?: Tab; setTab:(tab?:Tab)=>void; state:WorkspaceState; threads:ThreadItem[];
  jump:(id:string,index?:number)=>void; fork:(thread:ThreadItem,index:number)=>void;
  restore:(task:TaskRun)=>Promise<void>;
  resume:(task:TaskRun)=>void;
  resumeCwd:(thread:ThreadItem)=>string|undefined;
  unread:Set<string>; waiting:Set<string>; stop:(id:string)=>void; retry:(task:TaskRun)=>void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [limit,setLimit] = useState(50);
  const [enabled, setEnabled] = useState(() => localStorage.getItem("am.notify") === "1");
  const [pending, setPending] = useState(false);
  const [notice,setNotice] = useState("");
  useEffect(() => {
    if (tab && !dialog.current?.open) dialog.current?.showModal?.();
    else if (!tab) dialog.current?.close?.();
  }, [tab]);
  const byId = new Map(threads.map(t => [t.id,t]));
  const tasks = tab === "任务中心" ? Object.values(state.taskRunsById).filter(t=>byId.has(t.threadId)).sort((a,b)=>b.createdAt-a.createdAt) : [];
  const groups: Record<string,TaskRun[]> = {"等待处理":[],"执行中":[],"异常与取消":[],"已完成":[]};
  const seen = new Set<string>();
  const resumable = new Set<string>();
  for (const task of tasks) {
    const run = state.runStateByThread[task.threadId];
    const current = !seen.has(task.threadId);
    seen.add(task.threadId);
    const thread=byId.get(task.threadId)!;
    if (current && !waiting.has(thread.id) && canResume(task,thread,run,resumeCwd(thread))) resumable.add(task.id);
    groups[current && (waiting.has(task.threadId) || run?.pendingApprovalId || (resumable.has(task.id) && task.teamRecovery?.pending)) ? "等待处理" :
      ["queued","running"].includes(task.status) ? "执行中" : task.status==="complete" ? "已完成" : "异常与取消"].push(task);
  }
  const terms = query.trim().toLowerCase().split(/\s+/);
  const matches = tab !== "全文搜索" ? [] : threads.flatMap(thread=>{
    const run = state.runStateByThread[thread.id];
    return (run?.transcript ?? []).flatMap((row,index)=>{
      const paths = index===run.transcript.length-1 ? run.changedFiles.map(file=>file.path) : [];
      const text = [row.text,...row.contextReferences??[],...paths].join(" ");
      const lower = text.toLowerCase();
      if (!terms.every(term=>lower.includes(term))) return [];
      const start = Math.max(0,lower.indexOf(terms[0])-30);
      return [{thread,index,text:text.slice(start,start+180)}];
    }).reverse();
  });
  return <dialog className="workbench-dialog" ref={dialog} aria-label={tab ?? "工作台工具"}
    onCancel={()=>setTab()}
    onClick={event => { if (event.target === dialog.current) setTab(); }}>
    <nav><strong>{tab}</strong>
      <button aria-label="关闭工作台工具" onClick={()=>setTab()}>×</button></nav>
    <div className="workbench-body">
      {tab==="任务中心" && <>
        <div className="wb-row">
          <label><input type="checkbox" checked={enabled} disabled={pending} onChange={async e => {
            const requested = e.currentTarget.checked;
            setPending(true);
            setNotice("");
            try {
              const reason = requested ? await requestTaskNotifications() : "";
              setEnabled(requested && !reason);
              localStorage.setItem("am.notify", requested && !reason ? "1" : "0");
              setNotice(reason);
            } catch (error) {
              setEnabled(false);
              localStorage.setItem("am.notify", "0");
              setNotice(typeof error === "string" ? error : "无法请求系统通知权限，请稍后重试。");
            } finally {
              setPending(false);
            }
          }}/> 系统通知</label>
          <label><input type="checkbox" defaultChecked={localStorage.getItem("am.sound")==="1"} onChange={e=>localStorage.setItem("am.sound",e.target.checked?"1":"0")}/> 提示音</label>
          <span role="status">{pending ? "等待系统授权…" : notice && notice + " 仍会显示未读标记。"}</span>
        </div>
        {!tasks.length && <p>暂无任务。发送第一条消息后，可在这里查看进度。</p>}
        {Object.entries(groups).map(([label,list])=>list.length>0 && <section key={label}><h3>{label} · {list.length}</h3>
          {list.slice(0,limit).map(task=>{
            const id=task.threadId;
            const current=state.runStateByThread[id];
            return <div className="wb-row" key={task.id}>
              <button className="wb-main" onClick={()=>jump(id)}>
                <strong>{unread.has(id)?"● ":""}{byId.get(id)?.title} · {task.teamRecovery?.pending ? "待确认分工" : task.interrupted ? "已中断" : getStatusLabel(task.status)}</strong>
                <small>{new Date(task.createdAt).toLocaleString()} · {displayTextFromPrompt(task.prompt).slice(0,110)}</small>
                {task.error && <small>{task.error}</small>}{task.checkpointError && <small>{task.checkpointError}</small>}
                {resumable.has(task.id) && <small>{resumeDescription(task,current)}</small>}
              </button>
              {resumable.has(task.id) && <button className="resume-task" onClick={()=>resume(task)}>{resumeLabel(task)}</button>}
              {label==="等待处理" && !resumable.has(task.id) && <button onClick={()=>jump(id)}>前往确认</button>}
              {["running","queued"].includes(task.status) && <button onClick={()=>stop(id)}>停止</button>}
              {label==="异常与取消" && <button disabled={waiting.has(id)||["running","queued"].includes(current?.status)} onClick={()=>retry(task)}>重试</button>}
              {task.checkpoint && <button disabled={["running","queued"].includes(current?.status)} onClick={()=>void restore(task)}>回退本轮</button>}
            </div>;
          })}
          {list.length>limit && <button onClick={()=>setLimit(limit+50)}>更多任务</button>}
        </section>)}
      </>}
      {tab==="全文搜索" && <>
        <input autoFocus className="wb-query" placeholder="搜索消息、代码、工具输出或附件路径" value={query} onChange={e=>{setQuery(e.target.value);setLimit(50);}}/>
        <p>{matches.length} 条消息 · 可从任意消息创建独立会话</p>
        {matches.slice(0,limit).map(({thread,index,text})=><div className="wb-row" key={thread.id+":"+index}>
          <button className="wb-main" onClick={()=>jump(thread.id,index)}><strong>{thread.title}</strong><small>{text}</small></button>
          <button onClick={()=>fork(thread,index)}>从这里分支</button></div>)}
        {matches.length>limit && <button onClick={()=>setLimit(limit+50)}>加载更多</button>}
      </>}
    </div>
  </dialog>;
}

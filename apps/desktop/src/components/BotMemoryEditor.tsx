import { rankFacts } from "@app/protocol";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  cleanMemory, reviewMemory, addMemoryLine, deleteMemoryLine, loadMemoryView, pinMemoryLine, undoLastMemoryChange, type MemoryView
} from "../utils/botMemoryOps";
import { UndoIcon, XIcon } from "./Icons";
import "./botMemoryEditor.css";

const opLabels: Record<string, string> = { cleanup:"批量整理", add: "新增", remove: "删除", pin: "置顶" };

export function BotMemoryEditor({ botId, onChange, memory }: { botId: string; memory?:string; onChange?: () => void }) {
  const [fact,setFact] = useState("");
  const [filter,setFilter] = useState("");
  const [view, setView] = useState<MemoryView>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [category,setCategory]=useState<"all"|"duplicate"|"old">("all");
  const [selected,setSelected]=useState(new Set<number>());
  const [confirming,setConfirming]=useState(false);
  const rows=useMemo(()=>reviewMemory(view?.rows ?? []),[view]);
  const groups={all:rows,duplicate:rows.filter(row=>row.duplicate),old:rows.filter(row=>row.old)};
  const visible=filter.trim() ? rankFacts(groups[category],filter,row=>row.body)
    .filter(hit=>hit.exact || hit.score>0).map(hit=>hit.row) : groups[category];
  function resetSelection() {
    setSelected(new Set());
    setConfirming(false);
  }


  const reload = useCallback(async () => {
    try {
      setView(await loadMemoryView(botId));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "无法读取记忆。");
    }
  }, [botId]);

  useEffect(() => {
    resetSelection();
    void reload();
  }, [reload,memory]);

  async function run(change: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await change();
      setCategory("all");
      setFilter("");
      onChange?.();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "修改记忆失败。");
    } finally {
      resetSelection();
      await reload();
      setBusy(false);
    }
  }

  const undoable = view?.undoable;
  return (
    <section className="bot-memory" aria-label="长期记忆">
      <div className="bot-memory-head">
        <strong>长期记忆</strong>
        <button type="button" disabled={busy || !undoable} onClick={() => void run(() => undoLastMemoryChange(botId))}
          title={undoable ? `撤销最近一次修改（${opLabels[undoable.op] ?? undoable.op}）` : "没有可撤销的修改"}>
          <UndoIcon size={13} />撤销上一步
        </button>
      </div>
      {view && view.rows.length === 0 && <p>还没有记忆。Bot 会在对话中自己记下值得保留的事实，你也可以直接告诉它“记住……”。</p>}
      <div className="wb-row">
        <input className="wb-query" placeholder="添加长期偏好或项目约定" value={fact} onChange={e=>setFact(e.target.value)}/>
        <button type="button" disabled={busy||!fact.trim()} onClick={()=>void run(async()=>{await addMemoryLine(botId,fact);setFact("");})}>记住</button>
      </div>
      {!!rows.length && <>
        <input className="wb-query" aria-label="搜索长期记忆" placeholder="搜索长期记忆" value={filter}
          onChange={e=>{setFilter(e.target.value);resetSelection();}}/>
        <div className="memory-filters" role="group" aria-label="记忆分类">
          {(["all","duplicate","old"] as const).map(key=><button type="button" key={key} aria-pressed={category===key}
            onClick={()=>{setCategory(key);resetSelection();}}>
            {{all:"全部",duplicate:"重复项",old:"待复核"}[key]} {groups[key].length}
          </button>)}
        </div>
        {category==="old" && <p>记录已满 90 天。请核实内容是否仍然适用，不会自动删除。</p>}
        {category==="duplicate" && <p>保留列表中靠前的一条，仅列出重复的副本。</p>}
        {!visible.length && <p>没有符合条件的记忆。</p>}
        <ul>
          {visible.map(row=><li key={row.text+row.index}>
            {category!=="all" && <input type="checkbox" aria-label={"选择："+row.body} disabled={busy || confirming}
              checked={selected.has(row.index)} onChange={e=>{
                const next=new Set(selected);
                if(e.target.checked) next.add(row.index); else next.delete(row.index);
                setSelected(next);
              }}/>}
            <span className="bot-memory-text">{row.body}
              <small>{row.source==="bot" ? "Bot" : "用户"}{row.date ? " · "+row.date : ""}</small>
              {category==="duplicate" && row.duplicate && <small>保留于列表第 {row.duplicate.index+1} 条 · {row.duplicate.date ?? "无日期"}</small>}
            </span>
            {category==="all" && <>
              <button type="button" disabled={busy || row.index===0} aria-label={"置顶："+row.body}
                onClick={()=>void run(()=>pinMemoryLine(botId,row.index,row.text))}>置顶</button>
              <button type="button" disabled={busy} aria-label={"删除："+row.body}
                onClick={()=>void run(()=>deleteMemoryLine(botId,row.index,row.text))}><XIcon size={12}/></button>
            </>}
          </li>)}
        </ul>
        {category!=="all" && !!visible.length && <div className="memory-clean">
          {confirming ? <>
            <button type="button" disabled={busy} onClick={()=>setConfirming(false)}>取消</button>
            <button type="button" disabled={busy} onClick={()=>void run(()=>cleanMemory(botId,rows,selected))}>确认清理 {selected.size} 条</button>
          </> : <>
            <button type="button" disabled={busy} onClick={()=>setSelected(selected.size===visible.length ? new Set() : new Set(visible.map(row=>row.index)))}>
              {selected.size===visible.length ? "取消全选" : "全选当前列表"}
            </button>
            <button type="button" disabled={busy || !selected.size} onClick={()=>setConfirming(true)}>清理所选（{selected.size}）</button>
          </>}
        </div>}
      </>}
      {error && <span role="alert">{error}</span>}
    </section>
  );
}

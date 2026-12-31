import {useDeferredValue,useMemo,useRef,useState,useEffect,type ReactNode} from "react";
import {renderInlineMarkdown,type MarkdownBlock} from "../utils/markdown";
import type {FileReference} from "../utils/openEditor";
import {saveBytes} from "../utils/chatExport";
import {csvBytes,workbook} from "../utils/gridExport";

export function Reader({title,children,close}:{title:string;children:ReactNode;close:()=>void}){
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const d=ref.current;if(!d)return;if(!d.open)d.showModal();return ()=>{if(d.open)d.close()}},[]);
  return <dialog className="agency-dialog reader" ref={ref} onCancel={close} aria-label={title} onKeyDown={e=>{e.stopPropagation();if(e.key==="Escape"){e.preventDefault();close()}}}>
    <header><strong>{title}</strong><button type="button" onClick={close}>关闭</button></header>{children}
  </dialog>;
}

export function CodeReader({text,close}:{text:string;close:()=>void}){
  const [query,search]=useState("");
  const deferredQuery=useDeferredValue(query);
  const [picked,pick]=useState(new Set<number>());
  const [result,setResult]=useState("");
  const lines=useMemo(()=>text.split("\n"),[text]);
  const lowered=deferredQuery.toLowerCase();
  return <Reader title="代码阅读" close={close}>
    <div className="reading-bar"><input autoFocus type="search" placeholder="筛选代码行" value={query} onChange={e=>search(e.target.value)}/>
      <button type="button" disabled={!picked.size} onClick={async()=>{
        try{await navigator.clipboard.writeText(lines.filter((_,i)=>picked.has(i)).join("\n"));setResult("已复制")}
        catch{setResult("复制失败")}
      }}>复制选中行 ({picked.size})</button><button type="button" onClick={()=>pick(new Set())}>清空选择</button>{result}</div>
    <div className="reader-code">{lines.map((line,i)=>{
      const start=lowered?line.toLowerCase().indexOf(lowered):0;
      if(start<0)return null;
      return <div key={i}><button type="button" aria-pressed={picked.has(i)} onClick={()=>{
        const next=new Set(picked);if(!next.delete(i))next.add(i);pick(next);setResult("");
      }}>{i+1}</button><code>{line.slice(0,start)}{deferredQuery&&<mark>{line.slice(start,start+deferredQuery.length)}</mark>}{line.slice(start+deferredQuery.length)}</code></div>;
    })}</div>
  </Reader>;
}

export function DataGrid({block,onOpenFile}:{block:Extract<MarkdownBlock,{type:"table"}>;onOpenFile?:(ref:FileReference)=>void}){
  const [full,toggle]=useState(false);
  const [sort,setSort]=useState({col:-1,dir:1});
  const headerNodes=useMemo(()=>block.headers.map(h=>renderInlineMarkdown(h,"",onOpenFile)),[block.headers,onOpenFile]);
  const renderedRows=useMemo(()=>block.rows.map((row,index)=>({
    index,
    raw:row,
    cells:block.headers.map((_,i)=>renderInlineMarkdown(row[i]??"","",onOpenFile))
  })),[block.headers,block.rows,onOpenFile]);
  const rows=useMemo(()=>sort.col<0?renderedRows:[...renderedRows].sort((a,b)=>{
    const x=a.raw[sort.col]??"",y=b.raw[sort.col]??"";
    return sort.dir*(x.trim()&&y.trim()&&Number.isFinite(+x)&&Number.isFinite(+y)?+x-+y:x.localeCompare(y,"zh",{numeric:true}));
  }),[renderedRows,sort]);
  async function download(ext:"xlsx"|"csv"){
    try{
      const data=[block.headers,...rows.map(r=>block.headers.map((_,i)=>r.raw[i]??""))];
      await saveBytes(ext==="xlsx"?workbook(data):csvBytes(data),ext,true);
    }catch(e){window.alert("导出失败 "+String(e))}
  }
  const grid=<><div className="reading-bar">{!full&&<button type="button" onClick={()=>toggle(true)}>全屏表格</button>}
    <button type="button" onClick={()=>download("csv")}>CSV</button><button type="button" onClick={()=>download("xlsx")}>Excel</button>
    {sort.col>=0&&<button type="button" onClick={()=>setSort({col:-1,dir:1})}>还原顺序</button>}</div>
    <div className="markdown-table-wrap"><table><thead><tr>{block.headers.map((h,i)=>
      <th key={i} data-align={block.align[i]} aria-sort={sort.col!==i?"none":sort.dir===1?"ascending":"descending"}>
        {headerNodes[i]}<button type="button" className="grid-sort" aria-label={"排序 "+h} onClick={()=>setSort({col:i,dir:sort.col===i?-sort.dir:1})}>{sort.col===i?(sort.dir===1?"↑":"↓"):"↕"}</button></th>)}</tr></thead>
      <tbody>{rows.map(row=><tr key={row.index}>{row.cells.map((cell,i)=><td key={i} data-align={block.align[i]}>{cell}</td>)}</tr>)}</tbody></table></div></>;
  return full?<Reader title="表格阅读" close={()=>toggle(false)}>{grid}</Reader>:<div>{grid}</div>;
}

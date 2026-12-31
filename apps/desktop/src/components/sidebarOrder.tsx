import {useEffect,useRef,useState,type PointerEvent} from "react";

type Row={id:string;pinned?:boolean};
type Paint={icon:string;color:string};
type Layout={archived?:string[];fold?:string[];paint?:Record<string,Paint>;groups:Record<string,string>;order:string[]};
const key="botyard.sidebar.layout";
function read():Layout {
  try {
    const value=JSON.parse(localStorage.getItem(key)??"null");
    if(value?.groups && Array.isArray(value.order))return value;
  } catch {}
  return {groups:{},order:[]};
}

export function sortedRows<T extends Row>(rows:T[],layout:Layout){
  const rank=new Map(layout.order.map((id,i)=>[id,i]));
  const group=(id:string)=>layout.groups[id]||"";
  return [...rows].sort((a,b)=>Number(!!b.pinned)-Number(!!a.pinned) ||
    group(a.id).localeCompare(group(b.id),"zh") ||
    (rank.get(a.id)??Infinity)-(rank.get(b.id)??Infinity));
}

export function useSidebarOrder(){
  const [layout,setLayout]=useState(read);
  const [editing,edit]=useState<string>();
  const [paintId,paint]=useState<string>();
  const paintDialog=paintId&&<dialog className="session-tags" ref={el=>{if(el&&!el.open)el.showModal()}} onCancel={()=>paint(undefined)}>
    <form onSubmit={e=>{e.preventDefault();const data=new FormData(e.currentTarget);
      save({...layout,paint:{...layout.paint,[paintId]:{icon:String(data.get("icon")),color:String(data.get("color"))}}});paint(undefined)
    }}>
      <label>图标<input name="icon" maxLength={6} defaultValue={layout.paint?.[paintId]?.icon} placeholder="输入 emoji"/></label>
      <label>颜色<input name="color" type="color" defaultValue={layout.paint?.[paintId]?.color??"#387e95"}/></label>
      <button>保存外观</button><button type="button" onClick={()=>paint(undefined)}>取消</button>
    </form>
  </dialog>;
  const suppress=useRef(false);
  const cleanupDrag=useRef<(() => void) | null>(null);
  useEffect(()=>()=>{cleanupDrag.current?.()},[]);
  function save(next:Layout){
    localStorage.setItem(key,JSON.stringify(next));
    setLayout(next);
  }
  function bind(row:Row,scope:string,rows:Row[]){
    const section=JSON.stringify([scope,!!row.pinned,layout.groups[row.id]??""]);
    return {
      "data-sort-id":row.id,"data-sort-scope":section,
      onClickCapture:(event:React.MouseEvent)=>{if(suppress.current){event.preventDefault();event.stopPropagation()}},
      onPointerDown:(event:PointerEvent<HTMLButtonElement>)=>{
        if(event.button!==0||event.ctrlKey)return;
        cleanupDrag.current?.();
        const start=event.clientY,source=event.currentTarget;
        let target:HTMLElement|null=null;
        function detach(){
          window.removeEventListener("pointermove",move);
          window.removeEventListener("pointerup",end);
          window.removeEventListener("pointercancel",end);
          source.classList.remove("sorting");
          target?.classList.remove("drop-here");
          if(cleanupDrag.current===detach)cleanupDrag.current=null;
        }
        function move(e:globalThis.PointerEvent){
          if(Math.abs(e.clientY-start)<6&&!suppress.current)return;
          suppress.current=true;
          source.classList.add("sorting");
          target?.classList.remove("drop-here");
          target=document.elementFromPoint(e.clientX,e.clientY)?.closest<HTMLElement>("[data-sort-id]")??null;
          if(target===source||target?.dataset.sortScope!==section)target=null;
          target?.classList.add("drop-here");
        }
        function end(e:globalThis.PointerEvent){
          detach();
          setTimeout(()=>{suppress.current=false},0);
          if(!target||e.type==="pointercancel")return;
          const ids=rows.map(r=>r.id);
          const position=ids.indexOf(target.dataset.sortId!);
          const currentIndex=ids.indexOf(row.id);
          if(position<0||currentIndex<0)return;
          ids.splice(currentIndex,1);
          ids.splice(position,0,row.id);
          const moved=new Set(ids);
          save({...layout,order:[...ids,...layout.order.filter(id=>!moved.has(id))]});
        }
        cleanupDrag.current=detach;
        window.addEventListener("pointermove",move);
        window.addEventListener("pointerup",end);
        window.addEventListener("pointercancel",end);
      }
    };
  }
  const dialog=editing && <dialog aria-label="自定义分组" className="session-tags" ref={el=>{if(el&&!el.open)el.showModal()}} onCancel={()=>edit(undefined)}>
    <form onSubmit={e=>{
      e.preventDefault();
      const name=String(new FormData(e.currentTarget).get("name")??"").trim();
      const groups={...layout.groups};
      if(name)groups[editing]=name;else delete groups[editing];
      save({...layout,groups});edit(undefined);
    }}>
      <strong>自定义分组</strong>
      <input aria-label="分组名" name="name" defaultValue={layout.groups[editing]} maxLength={32} list="sidebar-groups" placeholder="填写新分组或选择已有分组"/>
      <datalist id="sidebar-groups">{[...new Set(Object.values(layout.groups))].map(name=><option key={name}>{name}</option>)}</datalist>
      <small>留空移出分组。同组、同置顶状态的项目或会话可以拖动排序。</small>
      <div><button type="button" onClick={()=>edit(undefined)}>取消</button><button>保存</button></div>
    </form>
  </dialog>;
  function heading(rows:Row[],i:number){
    const name=layout.groups[rows[i].id];
    const prev=rows[i-1];
    const folded=layout.fold?.includes(name);
    const style=layout.paint?.["folder:"+name];
    return name && (!prev||layout.groups[prev.id]!==name||!!prev.pinned!==!!rows[i].pinned)
      ? <div className="sort-heading"><button type="button" style={{color:style?.color}} aria-expanded={!folded} onClick={()=>save({...layout,fold:folded?layout.fold?.filter(n=>n!==name):[...layout.fold??[],name]})}>{folded?"▸":"▾"} {style?.icon} {name}</button>
        <button type="button" title="分组外观" onClick={()=>paint("folder:"+name)}>···</button></div>:null;
  }
  const folded=(id:string)=>!!layout.fold?.includes(layout.groups[id]);
  return {bind,layout,save,paint,paintDialog,folded,dialog,heading,action:(id:string)=>({label:"自定义分组",run:()=>edit(id)})};
}

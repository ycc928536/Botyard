import {useEffect,useRef,useState} from "react";
import {invoke} from "@tauri-apps/api/core";

export function MediaViewer(){
  const ref=useRef<HTMLDialogElement>(null);
  const [src,setSrc]=useState("");
  const [scale,zoom]=useState(1);
  const [offset,move]=useState([0,0]);
  const [error,setError]=useState("");
  useEffect(()=>{
    function show(e:MouseEvent){
      const img=e.target;
      if(!(img instanceof HTMLImageElement)||!img.matches(".conversation img,.file-preview-svg")||!img.src.startsWith("data:image/"))return;
      setSrc(img.src);zoom(1);move([0,0]);setError("");
      if(ref.current && !ref.current.open)ref.current.showModal();
    }
    document.addEventListener("click",show);
    return ()=>document.removeEventListener("click",show);
  },[]);
  async function save(){
    try{
      const canvas=document.createElement("canvas");
      const img=ref.current?.querySelector("img");
      if(!img)throw Error();
      const rect=img.getBoundingClientRect();
      const width=img.naturalWidth || Math.round(rect.width) || 800;
      const height=img.naturalHeight || Math.round(rect.height) || 600;
      canvas.width=width;canvas.height=height;
      const ctx=canvas.getContext("2d");
      if(!ctx)throw Error();
      ctx.drawImage(img,0,0,width,height);
      if(window.__TAURI_INTERNALS__){
        const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,"image/png"));
        if(!blob)throw Error();
        await invoke("save_chat_export",new Uint8Array(await blob.arrayBuffer()),{headers:{"x-ext":"png","x-snippet":"1"}});
      }else{
        const link=document.createElement("a");link.download="图片.png";link.href=canvas.toDataURL("image/png");link.click();
      }
    }catch{setError("无法保存图片")}
  }
  return <dialog className="agency-dialog viewer" ref={ref} aria-label="图片查看器" onClose={()=>setSrc("")}>
    {src && <><header><button type="button" onClick={()=>zoom(Math.max(.25,scale-.25))}>−</button>
      {scale*100}%<button type="button" onClick={()=>zoom(Math.min(6,scale+.25))}>＋</button>
      <button type="button" onClick={save}>另存 PNG</button><button type="button" onClick={()=>ref.current?.close()}>关闭</button></header>
      {error}<div><img alt="放大预览" src={src} draggable={false} style={{transform:"translate("+offset[0]+"px,"+offset[1]+"px) scale("+scale+")"}}
        onPointerDown={e=>e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))move(([x,y])=>[x+e.movementX,y+e.movementY])}}/></div></>}
  </dialog>
}

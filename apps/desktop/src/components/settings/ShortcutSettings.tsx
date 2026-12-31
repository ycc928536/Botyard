import {invoke} from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import "./shortcuts.css";

const defaults = { palette: "K", sidebar: "B", newChat: "N", settings: ",", details: "Shift+D", panel: "Shift+L" };
type Keys = typeof defaults;
type Action = keyof Keys;
const actions = Object.keys(defaults) as Action[];
const labels: Keys = { palette: "搜索", sidebar: "切换侧边栏", newChat: "新建会话", settings: "打开设置", details: "切换运行详情", panel: "切换右侧面板" };
const storageKey = "codebench.shortcuts.v1";

export function shortcutLabel(key: string) {
  return (navigator.platform.includes("Mac") ? "⌘ " : "Ctrl ") + key.replace("Shift+", "⇧ ");
}

function load(): Keys {
  try {
    const data = JSON.parse(localStorage.getItem(storageKey) || "null");
    if (data && !data.panel) data.panel = ["Shift+L","Shift+J","Shift+M","Shift+H","Shift+U","Shift+P"].find(key => !Object.values(data).includes(key));
    if (data && actions.every(action => typeof data[action] === "string" && /^(Shift\+)?[A-Z0-9,]$/.test(data[action]))
        && new Set(actions.map(action => data[action])).size === actions.length) return data;
  } catch { /* Use the built-in bindings when storage is unavailable. */ }
  return defaults;
}

export function useShortcutKeys() {
  const [keys, setKeys] = useState(load);
  useEffect(() => {
    const refresh = () => setKeys(load());
    window.addEventListener(storageKey, refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener(storageKey, refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);
  return keys;
}

function binding(event: KeyboardEvent) {
  if (event.ctrlKey === event.metaKey || event.altKey || event.isComposing || event.repeat) return;
  const key = event.code === "Comma" ? "," : event.key.toUpperCase();
  if (/^[A-Z0-9,]$/.test(key)) return (event.shiftKey ? "Shift+" : "") + key;
}

export function matchesShortcut(event: KeyboardEvent, key: string) {
  return !event.defaultPrevented && binding(event) === key &&
    !document.querySelector('[role="dialog"], dialog[open]');
}

export function useWorkbenchShortcuts(callbacks: Record<Exclude<Action, "palette">, () => void> & { palette?: () => void }) {
  const keys = useShortcutKeys();
  useEffect(() => {
    function handle(event: KeyboardEvent) {
      const action = actions.find(id => matchesShortcut(event, keys[id]));
      if (!action || !callbacks[action]) return;
      event.preventDefault();
      callbacks[action]?.();
    }
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  }, [callbacks, keys]);
}

export function ShortcutSettings() {
  const keys = useShortcutKeys();
  const mac=!!window.__TAURI_INTERNALS__ && /Mac/i.test(navigator.platform||navigator.userAgent);
  const [wake,setWake]=useState(()=>localStorage.getItem("botyard.wake")||"");
  const [changing,setChanging]=useState(false);
  async function bind(key:string){
    if(key&&Object.values(keys).includes("Shift+"+key)){setMessage("该组合键已用于工作台");return}
    setChanging(true);
    try{
      await invoke("wake_binding",{key});
      localStorage.setItem("botyard.wake",key);
      setWake(key);setMessage(key?"全局唤起已启用":"已关闭全局唤起");
    }catch(e){setMessage(String(e))}
    finally{setChanging(false)}
  }
  const [recording, setRecording] = useState<Action>();
  const [message, setMessage] = useState("");

  function save(next: Keys) {
    setRecording(undefined);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      window.dispatchEvent(new Event(storageKey));
      setMessage("快捷键已保存");
    } catch {
      setMessage("保存失败，请检查本地存储权限");
    }
  }

  return <section className="settings-card shortcut-settings">
    <h3>工作台快捷键</h3>
    <p>点击组合键后按下 ⌘ 或 Ctrl 加字母、数字或逗号，可同时按 Shift。按 Esc 取消。系统保留的组合键可能无法生效。</p>
    {mac&&<><label className="shortcut-line">用全局快捷键打开迷你对话<input type="checkbox" defaultChecked={localStorage.getItem("botyard.quick")==="yes"} onChange={e=>localStorage.setItem("botyard.quick",e.target.checked?"yes":"no")}/></label>
    <label className="shortcut-line">关窗后留在菜单栏运行<input type="checkbox" defaultChecked={localStorage.getItem("botyard.background")==="yes"} onChange={e=>localStorage.setItem("botyard.background",e.target.checked?"yes":"no")}/></label></>}
    {mac&&<label className="shortcut-line">全局唤起 Botyard
      <select value={wake} disabled={changing} onChange={e=>void bind(e.target.value)}>
        <option value="">关闭</option>
        {Array.from("ABCDEFGHIJKLMNOPQRSTUVWXYZ").map(k=><option key={k} disabled={Object.values(keys).includes("Shift+"+k)} value={k}>⌘ ⇧ {k}</option>)}
      </select>
    </label>}
    {actions.map(action => <div className="shortcut-line" key={action}>
      <span>{labels[action]}</span>
      <button type="button" aria-label={`修改${labels[action]}快捷键`} aria-pressed={recording === action}
        onClick={event => {
          event.currentTarget.focus();
          setMessage("");
          setRecording(recording === action ? undefined : action);
        }}
        onBlur={() => setRecording(undefined)}
        onKeyDown={event => {
          if (recording !== action || event.key === "Tab") return;
          event.preventDefault();
          event.stopPropagation();
          if (event.key === "Escape") { setRecording(undefined); setMessage(""); return; }
          if (["Control", "Meta", "Shift"].includes(event.key)) return;
          const key = binding(event.nativeEvent);
          if (!key) { setMessage("请使用 ⌘ 或 Ctrl 加字母、数字或逗号"); return; }
          if (mac&&key==="Shift+"+wake){setMessage("该组合键已用于全局唤起");return}
          if(key==="F"){setMessage("该组合键已用于对话内搜索");return}
          const conflict = actions.find(id => id !== action && keys[id] === key);
          if (conflict) { setMessage(`该组合键已用于「${labels[conflict]}」`); return; }
          if (/^(Shift\+)?[ACVXYZ]$/.test(key)) { setMessage("请避开常用文本编辑快捷键"); return; }
          save({ ...keys, [action]: key });
        }}>
        <kbd>{recording === action ? "按下组合键…" : shortcutLabel(keys[action])}</kbd>
      </button>
    </div>)}
    <footer><span role="status">{message}</span>
      <button type="button" onClick={() => {if(mac&&wake)void bind("");save(defaults)}}>恢复默认快捷键</button>
    </footer>
  </section>;
}

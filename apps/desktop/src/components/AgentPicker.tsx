import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import "./agentPicker.css";

export type Runtime = "sdk" | "codex";

export function AgentPicker({ value, onChange, standalone, disabled }: {
  value: Runtime;
  onChange: (value: Runtime) => void;
  standalone: boolean;
  disabled: boolean;
}) {
  const [status, setStatus] = useState("检测中");
  useEffect(() => {
    if (standalone) return;
    let active = true;
    void invoke<string[]>("detect_agent_clis").then(list => {
      if (active) setStatus(list?.includes("codex") ? "" : "未安装");
    }).catch(() => { if (active) setStatus("检测失败"); });
    return () => { active = false; };
  }, [standalone]);
  return <div role="group" aria-label="运行方式" className="runtime-tabs">
    <button disabled={disabled} aria-pressed={value === "sdk"} onClick={() => onChange("sdk")}>Claude SDK</button>
    <button disabled={disabled || standalone || !!status} aria-pressed={value === "codex"} onClick={() => onChange("codex")}>
      Codex CLI{standalone ? " · 需关联项目" : status && " · " + status}
    </button>
  </div>;
}

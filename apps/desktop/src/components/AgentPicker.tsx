import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import "./agentPicker.css";

import type { Runtime } from "../types/app";

export function ClaudeAgentIcon() {
  return (
    <svg className="agent-glyph agent-glyph-claude" width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M12 2.5v19M4.2 7.2l15.6 9.6M19.8 7.2L4.2 16.8M7.2 4.2l9.6 15.6M16.8 4.2l-9.6 15.6" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
    </svg>
  );
}

export function CodexAgentIcon() {
  return (
    <svg className="agent-glyph agent-glyph-codex" width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="8.2" stroke="currentColor" strokeWidth="1.6" />
      <path d="M12 4v16M5.1 8l13.8 8M18.9 8L5.1 16" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <circle cx="12" cy="12" r="2.7" fill="var(--surface-bg)" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  );
}

export function AgyAgentIcon() {
  return (
    <svg className="agent-glyph agent-glyph-agy" width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M12 3.2 4.8 20.2h3.4l1.6-4h4.4l1.6 4h3.4L12 3.2Zm-1.1 10.1L12 10.2l1.1 3.1h-2.2Z" fill="currentColor" />
    </svg>
  );
}

export function AgentPicker({
  value,
  onChange,
  standalone,
  team = false,
  disabled,
  variant = "tabs",
  sdkBadge = "API key"
}: {
  value: Runtime;
  onChange: (value: Runtime) => void;
  standalone: boolean;
  team?: boolean;
  disabled: boolean;
  variant?: "tabs" | "sidebar";
  sdkBadge?: string;
}) {
  const [codexStatus, setCodexStatus] = useState("检测中");
  const [agyStatus, setAgyStatus] = useState("检测中");
  useEffect(() => {
    if (standalone) return;
    let active = true;
    void invoke<string[]>("detect_agent_clis").then(list => {
      if (!active) return;
      setCodexStatus(list?.includes("codex") ? "" : "未安装");
      setAgyStatus(list?.includes("agy") ? "" : "未安装");
    }).catch(() => { if (active) { setCodexStatus("检测失败"); setAgyStatus("检测失败"); } });
    return () => { active = false; };
  }, [standalone]);

  const sidebar = variant === "sidebar";
  const codexDisabled = disabled || standalone || !!codexStatus;
  const agyDisabled = disabled || standalone || team || !!agyStatus;
  const codexSuffix = standalone ? " · 需关联项目" : codexStatus ? " · " + codexStatus : "";
  const agySuffix = standalone ? " · 需关联项目" : team ? " · 群聊暂不支持" : agyStatus ? " · " + agyStatus : "";

  return (
    <div role="group" aria-label="运行方式" className={sidebar ? "runtime-tabs runtime-sidebar-list" : "runtime-tabs"}>
      <button type="button" disabled={disabled} aria-pressed={value === "sdk"} onClick={() => onChange("sdk")}>
        {sidebar && <ClaudeAgentIcon />}
        <span className="agent-label">Claude SDK</span>
        {sidebar && <span className="agent-badge" aria-hidden="true">{sdkBadge}</span>}
      </button>
      <button type="button" disabled={codexDisabled} aria-pressed={value === "codex"} onClick={() => onChange("codex")}>
        {sidebar && <CodexAgentIcon />}
        <span className="agent-label">
          Codex CLI{codexSuffix && <span className="agent-suffix">{codexSuffix}</span>}
        </span>
        {sidebar && !codexSuffix && <span className="agent-badge" aria-hidden="true">本机账号</span>}
      </button>
      <button type="button" disabled={agyDisabled} aria-pressed={value === "agy"} onClick={() => onChange("agy")}>
        {sidebar && <AgyAgentIcon />}
        <span className="agent-label">
          Antigravity{agySuffix && <span className="agent-suffix">{agySuffix}</span>}
        </span>
        {sidebar && !agySuffix && <span className="agent-badge" aria-hidden="true">本机账号</span>}
      </button>
    </div>
  );
}

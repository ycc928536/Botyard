import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isTauriRuntime } from "../utils/botStore";
import { FileDiffIcon, FolderIcon, ActivityIcon } from "./Icons";

export function useGitBranch(cwd?: string, initialBranch?: string) {
  const [current, setCurrent] = useState<{ cwd: string; name?: string }>();
  useEffect(() => {
    if (!cwd || !isTauriRuntime()) return;
    let request = 0;
    const refresh = () => {
      const id = ++request;
      // Non-Git folders and detached HEADs have no branch to show.
      void invoke<string>("current_git_branch", { cwd }).then(
        name => { if (id === request) setCurrent({ cwd, name }); },
        () => { if (id === request) setCurrent({ cwd }); }
      );
    };
    refresh();
    window.addEventListener("focus", refresh);
    return () => { request++; window.removeEventListener("focus", refresh); };
  }, [cwd]);
  return current && current.cwd === cwd ? current.name : initialBranch;
}

export function Welcome({ title, project, cwd, branch: current, onOpenTerminal, onOpenEditor, onRevealDir }: {
  title: string;
  project: string;
  cwd?: string;
  branch?: string;
  onOpenTerminal?: () => void;
  onOpenEditor?: () => void;
  onRevealDir?: () => void;
}) {
  return <section className="empty-workbench" aria-label="空工作台">
    <img width="42" height="42" src="/agentmatrix.png" alt="" />
    <strong>{title}</strong>
    <div className="launch-context">
      {cwd && <FolderIcon size={14} aria-hidden="true" />}
      <span title={cwd}>{project}</span>
      {current && <>
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
          <path d="M4 2v9m0 0c0-4 8-1 8-6" /><circle cx="12" cy="3" r="2" /><circle cx="4" cy="13" r="2" />
        </svg>
        <span title={current}>{current}</span>
      </>}
    </div>
    {cwd && (onOpenTerminal || onOpenEditor || onRevealDir) && (
      <div className="launch-quick-actions" role="group" aria-label="工作区快捷打开">
        {onOpenTerminal && (
          <button type="button" className="launch-quick-btn" onClick={onOpenTerminal} title="在终端中打开当前目录">
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M3 4.5l3.5 3.5L3 11.5M8 12h5" />
            </svg>
            打开终端
          </button>
        )}
        {onOpenEditor && (
          <button type="button" className="launch-quick-btn" onClick={onOpenEditor} title="在外部编辑器中打开当前目录">
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M5.5 4.5L2 8l3.5 3.5M10.5 4.5L14 8l-3.5 3.5M9 3l-2 10" />
            </svg>
            外部编辑器
          </button>
        )}
        {onRevealDir && (
          <button type="button" className="launch-quick-btn" onClick={onRevealDir} title="在访达中打开当前目录">
            <FolderIcon size={13} aria-hidden="true" />
            打开目录
          </button>
        )}
      </div>
    )}
  </section>;
}

const starters = [
  { label: "审查变更", Icon: FileDiffIcon, prompt: "请审查当前工作区尚未提交的变更，按影响列出潜在问题和测试缺口。" },
  { label: "运行测试", Icon: ActivityIcon, prompt: "请运行这个项目的测试，汇总结果并分析失败原因。" },
  { label: "梳理项目", Icon: FolderIcon, prompt: "请梳理项目结构，介绍主要模块、应用入口和本地启动方式。" }
];

export function StarterActions({ onPick }: { onPick: (text: string) => void }) {
  return <div className="starter-actions" role="group" aria-label="快捷提问">
    {starters.map(({ label, Icon, prompt }) => <button type="button" key={label} title={prompt}
      onClick={() => onPick(prompt)}><Icon size={14} aria-hidden="true" />{label}</button>)}
  </div>;
}

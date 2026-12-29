import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { RunSettings } from "../../types/app";
import { activeModelProfile } from "../../utils/misc";
import { profileLabel } from "./shared";
import "./agentsSettings.css";

const tools = [
  { id: "codex", name: "Codex CLI", note: "在终端运行 codex login，然后在输入框的模型菜单中选择 Codex。当前仅支持只读任务。" },
  { id: "agy", name: "Antigravity", note: "安装 Antigravity 后，在终端运行 agy 登录，然后在输入框的模型菜单中选择 Antigravity。暂不支持群聊。" },
  { id: "claude", name: "Claude Code", note: "此处检测独立命令行工具。使用 Claude Agent SDK 时，请在模型设置中配置凭证或使用本机环境变量。" },
  { id: "gemini", name: "Gemini CLI", note: "仅检测安装状态，暂不支持在对话中运行。" }
];

function endpointOrigin(value: string) {
  if (!value.trim()) return "SDK 默认或环境变量";
  try {
    const url = new URL(value);
    if (url.protocol === "https:" || url.protocol === "http:") return url.origin;
  } catch {
    // Never render raw URLs: paths, queries and userinfo can contain secrets.
  }
  return "请检查端点格式";
}

export function AgentsSettings({ settings, onModels }: { settings: RunSettings; onModels: () => void }) {
  const profile = activeModelProfile(settings);
  const [revision, setRevision] = useState(0);
  const [installed, setInstalled] = useState<string[] | null>();
  useEffect(() => {
    let current = true;
    async function detect() {
      setInstalled(undefined);
      try {
        const result = await invoke<string[]>("detect_agent_clis");
        if (current) setInstalled(Array.isArray(result) ? result : null);
      } catch {
        if (current) setInstalled(null);
      }
    }
    void detect();
    return () => { current = false; };
  }, [revision]);

  return (
    <div className="agents-settings">
      <section>
        <div className="agents-heading">
          <h3>Claude Agent SDK</h3>
          <button type="button" onClick={onModels}>管理模型</button>
        </div>
        {profile ? <dl>
          <div><dt>当前配置</dt><dd>{profileLabel(profile)}</dd></div>
          <div><dt>模型</dt><dd>{profile.model.trim() || "SDK 默认模型"}</dd></div>
          <div><dt>端点主机</dt><dd>{endpointOrigin(profile.baseUrl)}</dd></div>
          <div><dt>API Key</dt><dd>{profile.apiKey.trim() ? "已填写 · 未验证" : "配置中未填写"}</dd></div>
        </dl> : <p>请先添加模型配置。</p>}
        {!profile?.apiKey.trim() && <p>可在模型设置中填写密钥，或为桌面应用设置 <code>ANTHROPIC_API_KEY</code>。此处不读取环境变量。</p>}
      </section>
      <section>
        <div className="agents-heading">
          <h3>本地命令行工具</h3>
          <button type="button" disabled={installed === undefined} onClick={() => setRevision(r => r + 1)}>
            {installed === undefined ? "检测中…" : "重新检测"}
          </button>
        </div>
        <p role="status">{installed === null
          ? "无法检测本机工具。浏览器预览不支持检测，请在桌面应用中重试。"
          : "仅检查可执行文件，不验证登录状态。安装后请确保桌面应用可以通过 PATH 找到命令，再重新检测。"}</p>
        {tools.map(tool => {
          const found = installed?.includes(tool.id);
          return <article key={tool.id}>
            <div className="agents-heading">
              <h4>{tool.name}</h4>
              <span data-found={found}>{installed === undefined ? "检测中" : installed === null ? "未知" : found ? "已安装" : "未检测到"}</span>
            </div>
            <p>{tool.note}</p>
          </article>;
        })}
      </section>
    </div>
  );
}

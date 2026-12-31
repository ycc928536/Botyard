import { useEffect, useRef, useState } from "react";
import type { Bot } from "../utils/bots";
import type { RunSettings } from "../types/app";
import { createAgentClient, type AgentClient } from "../services/agentClient";
import { webToolsFor, checkCapabilities } from "../services/capabilityProbe";
import { activeModelProfile } from "../utils/misc";
import { parseMcpCommandLine, parseMcpEnv, redactedEnvKeys } from "../utils/mcp";
import { probeMcpServer } from "../utils/mcpProbe";

export function BotCapabilities({bot, settings, cwd, client}: { bot:Bot; settings:RunSettings; cwd?:string; client?:AgentClient }) {
  const [busy,setBusy] = useState(false);
  const [result,setResult] = useState("");
  const current = useRef("");
  const probeRef = useRef<AgentClient | undefined>(client);
  probeRef.current = client ?? probeRef.current;
  const policy = bot.policy;
  const sdk = bot.noTools || policy?.runtime !== "codex";
  const profile = policy?.profileId ? settings.modelProfiles.find(p => p.id === policy.profileId) : activeModelProfile(settings);
  const standalone = bot.noTools || !cwd;
  const readOnly = policy?.access === "plan" || settings.permissionMode === "plan";
  const servers = standalone || !sdk || readOnly ? [] : settings.mcpServers.filter(s => s.enabled && (!policy?.servers || policy.servers.includes(s.id)));
  const configKey = JSON.stringify([
    bot.id, bot.sdkModel, bot.noTools, policy?.runtime, policy?.profileId, policy?.access, policy?.publicWeb,
    policy?.codexModel, profile?.id, profile?.model, profile?.baseUrl, settings.permissionMode,
    settings.tools, settings.allowedTools, settings.disallowedTools, cwd
  ]);
  useEffect(() => {
    setBusy(false); setResult("");
    return () => {
      if (current.current) void probeRef.current?.cancel?.(current.current).catch(() => undefined);
      current.current = "";
    };
  }, [configKey]);
  let web: string[] = [];
  let invalid = false;
  try {
    if (sdk && (bot.noTools ? policy?.publicWeb : !standalone && !readOnly)) web = webToolsFor(settings);
  } catch { invalid = true; }
  async function test(server?: typeof servers[number]) {
    const id = current.current = "capabilities-" + crypto.randomUUID();
    setBusy(true); setResult("");
    try {
      let outcome: string;
      if (server) {
        const params = parseMcpCommandLine(server.command);
        if (!params || redactedEnvKeys(server.env).length) outcome = "请检查 MCP 命令和密钥";
        else {
          const response = await probeMcpServer({ ...params, env:parseMcpEnv(server.env) });
          outcome = server.name + (response.ok ? " 已连接 · " + response.toolCount + " 个工具" : " 连接失败");
        }
      } else outcome = await checkCapabilities(probeRef.current ??= createAgentClient(), bot, settings, id, web);
      if (current.current === id) setResult(outcome);
    } catch { if (current.current === id) setResult("检测失败，请检查模型或工具配置"); }
    finally { if (current.current === id) { current.current = ""; setBusy(false); } }
  }
  return <details className="bot-capabilities"><summary>能力检测</summary>
    <dl>
      <dt>模型</dt><dd>{sdk ? bot.sdkModel || profile?.model || "SDK 默认" : policy?.codexModel || "Codex CLI"}</dd>
      <dt>网页工具</dt><dd>{invalid ? "配置无效" : !sdk ? "由 CLI 控制" : web.join("、") || "未授权"}</dd>
      <dt>项目工具</dt><dd>{standalone ? "已隔离" : readOnly ? "只读策略" : "按工具与审批设置"}</dd>
      <dt>长期记忆</dt><dd>{bot.memory.trim() ? "已配置" : "暂无内容"}</dd>
      <dt>外部 MCP</dt><dd>{servers.length ? servers.length + " 个已配置" : "未启用"}</dd>
    </dl>
    {sdk && <button type="button" disabled={busy || invalid} onClick={() => void test()}>{web.length ? "检测模型与网页工具" : "检测模型连接"}</button>}
    {servers.map(server => <button key={server.id} type="button" disabled={busy} onClick={() => void test(server)}>检测 {server.name}</button>)}
    <small>{sdk ? "模型检测使用独立请求，可能产生费用。不会发送你的聊天记录。" : "CLI 在项目中运行，不使用 SDK 探测。"}{web.length > 0 && "使用 IANA 示例域名验证调用，不代表有实时行情。"}{servers.length > 0 && "MCP 检测会启动所选服务并查询工具列表。"}</small>
    {(busy || result) && <p role="status">{busy ? "检测中…" : result}</p>}
  </details>;
}

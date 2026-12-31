import type { Bot } from "./bots";
import type { AgentSubmitRequest } from "../services/agentClient";
import type { RunSettings, Runtime } from "../types/app";
import { activeModelProfile } from "./misc";
import { mcpServersForSdk } from "./mcp";

export type BotPolicy = {
  runtime?: "sdk" | "codex";
  profileId?: string;
  codexModel?: string;
  effort?: "low" | "medium" | "high" | "xhigh" | "max";
  access?: "default" | "acceptEdits" | "plan";
  servers?: string[];
  inputLimit?: number;
  usd?: number;
  learn?: boolean;
  publicWeb?: boolean;
};

export function cleanPolicy(value: unknown): BotPolicy | undefined {
  if (!value || typeof value !== "object") return;
  const x = value as BotPolicy;
  const p: BotPolicy = {};
  if (x.runtime === "sdk" || x.runtime === "codex") p.runtime = x.runtime;
  if (typeof x.profileId === "string" && x.profileId) p.profileId = x.profileId;
  if (typeof x.codexModel === "string" && x.codexModel.trim()) p.codexModel = x.codexModel.trim();
  if (x.effort && ["low","medium","high","xhigh","max"].includes(x.effort)) p.effort = x.effort;
  if (x.access && ["default","acceptEdits","plan"].includes(x.access)) p.access = x.access;
  if (Array.isArray(x.servers)) p.servers = x.servers.filter(id => typeof id === "string");
  if (x.inputLimit && Number.isSafeInteger(x.inputLimit) && x.inputLimit > 0) p.inputLimit = x.inputLimit;
  if (x.usd && Number.isFinite(x.usd) && x.usd > 0) p.usd = x.usd;
  if (x.publicWeb === true) p.publicWeb = true;
  if (x.learn === true) p.learn = true;
  return Object.keys(p).length ? p : undefined;
}

export function botRuntime(bot: Bot | undefined, fallback: Runtime = "sdk"): Runtime {
  return bot?.noTools ? "sdk" : bot?.policy?.runtime ?? (bot?.policy?.profileId ? "sdk" : fallback);
}

export function configureBotTurn(bot: Bot, input: AgentSubmitRequest, settings: RunSettings,
  engine: Runtime, defaults: {codexModel?:string; codexEffort?:string; agyModel?:string}, readOnly = false): AgentSubmitRequest {
  const p = bot.policy ?? {};
  const r = {...input};
  if (p.inputLimit && r.prompt.length + (r.systemPrompt?.length ?? 0) > p.inputLimit)
    throw new Error(bot.name + " 的输入超出 " + p.inputLimit + " 字符，请压缩上下文或提高预算。");
  if (p.access && r.permissionMode !== "plan" && !readOnly) {
    r.permissionMode = p.access;
    r.allowedTools = [];
  }
  if (readOnly || p.access === "plan") {
    r.permissionMode = "plan";
    r.tools = readOnly || !r.cwd || bot.noTools || (Array.isArray(input.tools) && !input.tools.length) ? [] : ["Read","Glob","Grep"];
    r.mcpServers = {};
    r.botHome = undefined;
    r.allowedTools = [];
    r.sdkOptions = {strictMcpConfig:true};
    r.additionalDirectories = undefined;
    r.plugins = undefined;
    r.agents = undefined;
    r.agent = undefined;
  }
  if (p.runtime || p.profileId || p.inputLimit || p.access || p.servers) r.sessionId = undefined;
  if (engine === "codex" || engine === "agy") {
    if (!r.cwd) throw new Error(bot.name + " 使用 " + (engine === "codex" ? "Codex CLI" : "Antigravity") + "，需要先关联项目。");
    if (p.usd) throw new Error(bot.name + " 的美元预算只支持 Claude SDK，请调整配置。");
    r.apiKey = r.baseUrl = r.fallbackModel = undefined;
    r.mcpServers = {};
    r.botHome = undefined;
    if (engine === "codex") {
      r.model = p.codexModel || defaults.codexModel || undefined;
      r.effort = p.effort || defaults.codexEffort || undefined;
    } else {
      r.model = defaults.agyModel || undefined;
      r.effort = undefined;
    }
    return r;
  }
  const profile = p.profileId ? settings.modelProfiles.find(x => x.id === p.profileId) : activeModelProfile(settings);
  if (!profile) throw new Error(bot.name + " 绑定的模型配置已移除，请重新选择。");
  r.apiKey = profile.apiKey.trim() || undefined;
  r.baseUrl = profile.baseUrl.trim() || undefined;
  r.model = bot.sdkModel?.trim() || profile.model.trim() || undefined;
  r.fallbackModel = profile.fallbackModel?.trim() || undefined;
  r.effort = p.effort || r.effort;
  if (p.usd) r.maxBudgetUsd = Math.min(p.usd,r.maxBudgetUsd ?? Infinity);
  if (p.servers && !readOnly && r.permissionMode !== "plan" && r.cwd && !bot.noTools) {
    r.mcpServers = mcpServersForSdk(settings.mcpServers.filter(s => p.servers!.includes(s.id))) ?? {};
    r.sdkOptions = {...r.sdkOptions,strictMcpConfig:true};
  }
  return r;
}

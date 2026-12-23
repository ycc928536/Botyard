import type { ClaudeTurnRequest, JsonValue } from "@app/protocol";
import type { RunSettings } from "../types/app";

export function trimmedOrUndefined(value: string): string | undefined {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function toolList(value: string): string[] | undefined {
  const tools = value.split(",").map((tool) => tool.trim()).filter(Boolean);
  return tools.length > 0 ? tools : undefined;
}

export function lineList(value: string): string[] | undefined {
  const items = value.split(/\r?\n|,/).map((item) => item.trim()).filter(Boolean);
  return items.length > 0 ? items : undefined;
}

export function numericValue(value: string): number | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/** Parses a JSON setting; the error names the setting so the user knows where to look. */
export function jsonValue(value: string, label = "JSON"): JsonValue | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  try {
    return JSON.parse(trimmed) as JsonValue;
  } catch {
    throw new Error(`${label} 配置的 JSON 无效`);
  }
}

export function jsonRecord(value: string, label?: string): Record<string, JsonValue> | undefined {
  const parsed = jsonValue(value, label);
  return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? parsed as Record<string, JsonValue> : undefined;
}

export function jsonArray(value: string, label?: string): JsonValue[] | undefined {
  const parsed = jsonValue(value, label);
  return Array.isArray(parsed) ? parsed : undefined;
}

export function toolSet(value: string): JsonValue | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (trimmed === "preset:claude_code") return { type: "preset", preset: "claude_code" };
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) return jsonValue(trimmed, "内置工具集");
  const tools = toolList(trimmed);
  return tools;
}

export function skillsValue(mode: RunSettings["skillsMode"], list: string): string[] | "all" | undefined {
  if (mode === "default") return undefined;
  if (mode === "all") return "all";
  return mode === "off" ? [] : lineList(list) ?? [];
}

export function sdkOptionsFromSettings(settings: RunSettings): Partial<ClaudeTurnRequest> {
  const rawOptions = jsonRecord(settings.sdkOptionsJson, "Raw SDK Options") ?? {};
  const hasRawOptions = Object.keys(rawOptions).length > 0;
  const maxThinkingTokens = numericValue(settings.maxThinkingTokens);
  const maxBudgetUsd = numericValue(settings.maxBudgetUsd);
  const taskBudgetTotal = numericValue(settings.taskBudgetTotal);
  const effortNumber = numericValue(settings.effort);
  const effort = settings.effort.trim() ? (effortNumber ?? settings.effort.trim()) : undefined;

  return {
    sdkOptions: hasRawOptions ? rawOptions : undefined,
    additionalDirectories: lineList(settings.additionalDirectories),
    tools: toolSet(settings.tools),
    toolAliases: jsonRecord(settings.toolAliases, "工具别名") as Record<string, string> | undefined,
    agent: trimmedOrUndefined(settings.agent),
    agents: jsonRecord(settings.agents, "Agents"),
    forwardSubagentText: settings.forwardSubagentText || undefined,
    agentProgressSummaries: settings.agentProgressSummaries || undefined,
    continue: settings.continueSession || undefined,
    forkSession: settings.forkSession || undefined,
    persistSession: settings.persistSession ? undefined : false,
    sandbox: jsonValue(settings.sandbox, "Sandbox"),
    thinking: jsonValue(settings.thinking, "Thinking"),
    effort,
    maxThinkingTokens,
    maxBudgetUsd,
    taskBudget: taskBudgetTotal === undefined ? undefined : { total: taskBudgetTotal },
    plugins: jsonArray(settings.plugins, "Plugins"),
    skills: skillsValue(settings.skillsMode, settings.skills),
    settings: jsonValue(settings.settingsJson, "Settings"),
    managedSettings: jsonValue(settings.managedSettingsJson, "Managed Settings"),
    settingSources: lineList(settings.settingSources),
    debug: settings.debug || undefined,
    debugFile: trimmedOrUndefined(settings.debugFile),
    extraArgs: jsonRecord(settings.extraArgs, "Extra Args") as Record<string, string | null> | undefined,
    betas: lineList(settings.betas),
    pathToClaudeCodeExecutable: trimmedOrUndefined(settings.pathToClaudeCodeExecutable),
    executable: trimmedOrUndefined(settings.executable),
    executableArgs: lineList(settings.executableArgs),
    toolConfig: jsonValue(settings.toolConfig, "Tool Config"),
    planModeInstructions: trimmedOrUndefined(settings.planModeInstructions),
    allowDangerouslySkipPermissions: rawOptions.allowDangerouslySkipPermissions === true ? true : undefined
  };
}

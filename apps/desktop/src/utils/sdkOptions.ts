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

export function jsonValue(value: string): JsonValue | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return JSON.parse(trimmed) as JsonValue;
}

export function jsonRecord(value: string): Record<string, JsonValue> | undefined {
  const parsed = jsonValue(value);
  return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? parsed as Record<string, JsonValue> : undefined;
}

export function jsonArray(value: string): JsonValue[] | undefined {
  const parsed = jsonValue(value);
  return Array.isArray(parsed) ? parsed : undefined;
}

export function toolSet(value: string): JsonValue | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (trimmed === "preset:claude_code") return { type: "preset", preset: "claude_code" };
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) return jsonValue(trimmed);
  const tools = toolList(trimmed);
  return tools;
}

export function skillsValue(value: string): string[] | "all" | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (trimmed === "all") return "all";
  return lineList(trimmed);
}

export function sdkOptionsFromSettings(settings: RunSettings): Partial<ClaudeTurnRequest> {
  const rawOptions = jsonRecord(settings.sdkOptionsJson) ?? {};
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
    toolAliases: jsonRecord(settings.toolAliases) as Record<string, string> | undefined,
    agent: trimmedOrUndefined(settings.agent),
    agents: jsonRecord(settings.agents),
    forwardSubagentText: settings.forwardSubagentText || undefined,
    agentProgressSummaries: settings.agentProgressSummaries || undefined,
    continue: settings.continueSession || undefined,
    forkSession: settings.forkSession || undefined,
    resumeSessionAt: trimmedOrUndefined(settings.resumeSessionAt),
    persistSession: settings.persistSession ? undefined : false,
    enableFileCheckpointing: settings.enableFileCheckpointing || undefined,
    sandbox: jsonValue(settings.sandbox),
    thinking: jsonValue(settings.thinking),
    effort,
    maxThinkingTokens,
    maxBudgetUsd,
    taskBudget: taskBudgetTotal === undefined ? undefined : { total: taskBudgetTotal },
    plugins: jsonArray(settings.plugins),
    skills: skillsValue(settings.skills),
    settings: jsonValue(settings.settingsJson),
    managedSettings: jsonValue(settings.managedSettingsJson),
    settingSources: lineList(settings.settingSources),
    promptSuggestions: settings.promptSuggestions || undefined,
    includeHookEvents: settings.includeHookEvents || undefined,
    debug: settings.debug || undefined,
    debugFile: trimmedOrUndefined(settings.debugFile),
    extraArgs: jsonRecord(settings.extraArgs) as Record<string, string | null> | undefined,
    betas: lineList(settings.betas),
    pathToClaudeCodeExecutable: trimmedOrUndefined(settings.pathToClaudeCodeExecutable),
    executable: trimmedOrUndefined(settings.executable),
    executableArgs: lineList(settings.executableArgs),
    outputFormat: jsonValue(settings.outputFormat),
    toolConfig: jsonValue(settings.toolConfig),
    permissionPromptToolName: trimmedOrUndefined(settings.permissionPromptToolName),
    planModeInstructions: trimmedOrUndefined(settings.planModeInstructions),
    allowDangerouslySkipPermissions: rawOptions.allowDangerouslySkipPermissions === true ? true : undefined
  };
}

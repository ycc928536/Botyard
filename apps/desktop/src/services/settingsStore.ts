import { invoke } from "@tauri-apps/api/core";
import type { AppearanceSettings, McpServerConfig, ModelProfile, RunSettings } from "../types/app";
import { isSecretKeyName, isSecretValue } from "../utils/redaction";

const RUN_SETTINGS_STORAGE_KEY = "codebench.runSettings";
export const REDACTED_ENV_VALUE = "[redacted]";

export function sanitizeSettingsForStorage(settings: RunSettings): RunSettings {
  return {
    ...settings,
    modelProfiles: settings.modelProfiles.map((profile) => ({
      ...profile,
      apiKey: ""
    })),
    mcpServers: settings.mcpServers.map((server) => ({
      ...server,
      env: sanitizeMcpEnvForStorage(server.env)
    }))
  };
}

export function sanitizeMcpEnvForStorage(envText: string): string {
  return envText
    .split(/\r?\n/)
    .map((line) => {
      const separatorIndex = line.indexOf("=");
      if (separatorIndex <= 0) return line;
      const key = line.slice(0, separatorIndex).trim();
      const value = line.slice(separatorIndex + 1);
      if (!key || !isSecretMcpEnv(key, value)) return line;
      return `${key}=${REDACTED_ENV_VALUE}`;
    })
    .join("\n");
}

function isSecretMcpEnv(key: string, value: string): boolean {
  return isSecretKeyName(key) || isSecretValue(value);
}

export function normalizeRunSettings(parsed: Partial<RunSettings>, defaults: RunSettings): RunSettings {
  const modelProfiles = Array.isArray(parsed.modelProfiles) && parsed.modelProfiles.length > 0
    ? parsed.modelProfiles.map((profile): ModelProfile => ({
      id: typeof profile.id === "string" ? profile.id : `profile-${Date.now()}`,
      name: typeof profile.name === "string" ? profile.name : "",
      model: typeof profile.model === "string" ? profile.model : "",
      ...(typeof profile.failoverId==="string" && profile.failoverId && profile.failoverId!==profile.id ? {failoverId:profile.failoverId} : {}),
      fallbackModel: typeof profile.fallbackModel === "string" ? profile.fallbackModel : "",
      baseUrl: typeof profile.baseUrl === "string" ? profile.baseUrl : "",
      apiKey: typeof profile.apiKey === "string" ? profile.apiKey : ""
    }))
    : defaults.modelProfiles;
  const activeModelProfileId =
    typeof parsed.activeModelProfileId === "string" && modelProfiles.some((profile) => profile.id === parsed.activeModelProfileId)
      ? parsed.activeModelProfileId
      : modelProfiles[0].id;
  const appearance = normalizeAppearanceSettings(parsed.appearance, defaults.appearance);
  const mcpServers = Array.isArray(parsed.mcpServers)
    ? parsed.mcpServers.map((server, index): McpServerConfig => ({
      id: typeof server.id === "string" ? server.id : `mcp-${Date.now()}-${index}`,
      name: typeof server.name === "string" ? server.name : "",
      command: typeof server.command === "string" ? server.command : "",
      env: typeof server.env === "string" ? server.env : "",
      enabled: typeof server.enabled === "boolean" ? server.enabled : true
    }))
    : defaults.mcpServers;

  return {
    ...defaults,
    ...parsed,
    activeModelProfileId,
    modelProfiles,
    appearance,
    mcpServers,
    cwd: typeof parsed.cwd === "string" ? parsed.cwd : defaults.cwd,
    maxTurns: normalizeMaxTurns(parsed.maxTurns, defaults.maxTurns),
    permissionMode: typeof parsed.permissionMode === "string" ? parsed.permissionMode : defaults.permissionMode,
    allowedTools: typeof parsed.allowedTools === "string" ? parsed.allowedTools : defaults.allowedTools,
    disallowedTools: typeof parsed.disallowedTools === "string" ? parsed.disallowedTools : defaults.disallowedTools,
    systemPrompt: typeof parsed.systemPrompt === "string" ? parsed.systemPrompt : defaults.systemPrompt,
    additionalDirectories: stringSetting(parsed.additionalDirectories, defaults.additionalDirectories),
    tools: stringSetting(parsed.tools, defaults.tools),
    toolAliases: stringSetting(parsed.toolAliases, defaults.toolAliases),
    agent: stringSetting(parsed.agent, defaults.agent),
    agents: stringSetting(parsed.agents, defaults.agents),
    forwardSubagentText: booleanSetting(parsed.forwardSubagentText, defaults.forwardSubagentText),
    agentProgressSummaries: booleanSetting(parsed.agentProgressSummaries, defaults.agentProgressSummaries),
    continueSession: booleanSetting(parsed.continueSession, defaults.continueSession),
    forkSession: booleanSetting(parsed.forkSession, defaults.forkSession),
    resumeSessionAt: stringSetting(parsed.resumeSessionAt, defaults.resumeSessionAt),
    persistSession: booleanSetting(parsed.persistSession, defaults.persistSession),
    enableFileCheckpointing: booleanSetting(parsed.enableFileCheckpointing, defaults.enableFileCheckpointing),
    sandbox: stringSetting(parsed.sandbox, defaults.sandbox),
    thinking: stringSetting(parsed.thinking, defaults.thinking),
    effort: stringSetting(parsed.effort, defaults.effort),
    maxThinkingTokens: stringSetting(parsed.maxThinkingTokens, defaults.maxThinkingTokens),
    maxBudgetUsd: stringSetting(parsed.maxBudgetUsd, defaults.maxBudgetUsd),
    taskBudgetTotal: stringSetting(parsed.taskBudgetTotal, defaults.taskBudgetTotal),
    plugins: stringSetting(parsed.plugins, defaults.plugins),
    skills: stringSetting(parsed.skills, defaults.skills),
    settingsJson: stringSetting(parsed.settingsJson, defaults.settingsJson),
    managedSettingsJson: stringSetting(parsed.managedSettingsJson, defaults.managedSettingsJson),
    settingSources: stringSetting(parsed.settingSources, defaults.settingSources),
    promptSuggestions: booleanSetting(parsed.promptSuggestions, defaults.promptSuggestions),
    includeHookEvents: booleanSetting(parsed.includeHookEvents, defaults.includeHookEvents),
    debug: booleanSetting(parsed.debug, defaults.debug),
    debugFile: stringSetting(parsed.debugFile, defaults.debugFile),
    extraArgs: stringSetting(parsed.extraArgs, defaults.extraArgs),
    betas: stringSetting(parsed.betas, defaults.betas),
    pathToClaudeCodeExecutable: stringSetting(parsed.pathToClaudeCodeExecutable, defaults.pathToClaudeCodeExecutable),
    executable: stringSetting(parsed.executable, defaults.executable),
    executableArgs: stringSetting(parsed.executableArgs, defaults.executableArgs),
    outputFormat: stringSetting(parsed.outputFormat, defaults.outputFormat),
    toolConfig: stringSetting(parsed.toolConfig, defaults.toolConfig),
    permissionPromptToolName: stringSetting(parsed.permissionPromptToolName, defaults.permissionPromptToolName),
    planModeInstructions: stringSetting(parsed.planModeInstructions, defaults.planModeInstructions),
    sdkOptionsJson: stringSetting(parsed.sdkOptionsJson, defaults.sdkOptionsJson)
  };
}

function normalizeMaxTurns(value: unknown, fallback: number): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function stringSetting(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

function booleanSetting(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function normalizeAppearanceSettings(value: Partial<AppearanceSettings> | undefined, defaults: AppearanceSettings): AppearanceSettings {
  return {
    theme: isTheme(value?.theme) ? value.theme : defaults.theme,
    accentColor: typeof value?.accentColor === "string" ? value.accentColor : defaults.accentColor,
    fontSize: value?.fontSize === "small" || value?.fontSize === "large" || value?.fontSize === "normal" ? value.fontSize : defaults.fontSize,
    compactMode: typeof value?.compactMode === "boolean" ? value.compactMode : defaults.compactMode
  };
}

function isTheme(value: unknown): value is AppearanceSettings["theme"] {
  return value === "system" ||
    value === "light" ||
    value === "warm" ||
    value === "rose-light" ||
    value === "sage" ||
    value === "dark" ||
    value === "graphite" ||
    value === "midnight" ||
    value === "nord" ||
    value === "forest" ||
    value === "plum" ||
    value === "contrast";
}

export function loadRunSettingsFallback(defaults: RunSettings): RunSettings {
  if (typeof window === "undefined") return defaults;

  try {
    const rawSettings = window.localStorage.getItem(RUN_SETTINGS_STORAGE_KEY);
    if (!rawSettings) return defaults;
    // localStorage 不是密钥的存放处：旧版本遗留的明文 Key 一律丢弃。
    return sanitizeSettingsForStorage(normalizeRunSettings(JSON.parse(rawSettings) as Partial<RunSettings>, defaults));
  } catch {
    return defaults;
  }
}

export async function loadRunSettings(defaults: RunSettings): Promise<RunSettings> {
  try {
    const settings = await invoke<Partial<RunSettings> | null>("load_run_settings");
    return settings ? normalizeRunSettings(settings, defaults) : loadRunSettingsFallback(defaults);
  } catch {
    return loadRunSettingsFallback(defaults);
  }
}

export async function persistRunSettings(settings: RunSettings): Promise<void> {
  const sanitizedSettings = sanitizeSettingsForStorage(settings);

  try {
    // 原始设置交给 Rust：API 密钥写入系统钥匙串，数据库里只留空值。
    await invoke("save_run_settings", { settings });
  } catch (error) {
    console.error("保存运行设置失败，已回退到本地存储:", error);
    if (typeof window === "undefined") return;
    window.localStorage.setItem(RUN_SETTINGS_STORAGE_KEY, JSON.stringify(sanitizedSettings));
  }
}

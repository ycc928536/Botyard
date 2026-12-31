import { invoke } from "@tauri-apps/api/core";
import { isAppearanceTheme } from "../appearanceThemes";
import type { AppearanceSettings, McpServerConfig, ModelProfile, RunSettings } from "../types/app";
import { isSecretKeyName, isSecretValue } from "../utils/redaction";

const RUN_SETTINGS_STORAGE_KEY = "codebench.runSettings";
export const REDACTED_ENV_VALUE = "[redacted]";

export function sanitizeSettingsForStorage(settings: RunSettings): RunSettings {
  // Derived from this load attempt only; localStorage is not the place for it.
  const { secretsUnavailable: _secretsUnavailable, ...rest } = settings;
  return {
    ...rest,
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

// 旧版本存过、现在已删除的设置：加载时丢弃，不再回写。
const REMOVED_SETTINGS = ["promptSuggestions", "includeHookEvents", "enableFileCheckpointing", "permissionPromptToolName", "outputFormat", "resumeSessionAt"];

export function normalizeRunSettings(parsed: Partial<RunSettings>, defaults: RunSettings): RunSettings {
  const modelProfiles = Array.isArray(parsed.modelProfiles) && parsed.modelProfiles.length > 0
    ? parsed.modelProfiles.map((profile): ModelProfile => ({
      id: typeof profile.id === "string" ? profile.id : `profile-${Date.now()}`,
      name: typeof profile.name === "string" ? profile.name : "",
      model: typeof profile.model === "string" ? profile.model : "",
      ...(Array.isArray(profile.models) ? {models:[...new Set(profile.models.filter((id): id is string => typeof id === "string" && !!id.trim()).map(id => id.trim()))]} : {}),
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

  const kept: Record<string, unknown> = { ...parsed };
  for (const key of REMOVED_SETTINGS) delete kept[key];

  return {
    ...defaults,
    ...(kept as Partial<RunSettings>),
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
    persistSession: booleanSetting(parsed.persistSession, defaults.persistSession),
    sandbox: stringSetting(parsed.sandbox, defaults.sandbox),
    thinking: stringSetting(parsed.thinking, defaults.thinking),
    effort: stringSetting(parsed.effort, defaults.effort),
    maxThinkingTokens: stringSetting(parsed.maxThinkingTokens, defaults.maxThinkingTokens),
    maxBudgetUsd: stringSetting(parsed.maxBudgetUsd, defaults.maxBudgetUsd),
    taskBudgetTotal: stringSetting(parsed.taskBudgetTotal, defaults.taskBudgetTotal),
    plugins: stringSetting(parsed.plugins, defaults.plugins),
    ...normalizeSkills(parsed, defaults),
    settingsJson: stringSetting(parsed.settingsJson, defaults.settingsJson),
    managedSettingsJson: stringSetting(parsed.managedSettingsJson, defaults.managedSettingsJson),
    settingSources: stringSetting(parsed.settingSources, defaults.settingSources),
    debug: booleanSetting(parsed.debug, defaults.debug),
    debugFile: stringSetting(parsed.debugFile, defaults.debugFile),
    extraArgs: stringSetting(parsed.extraArgs, defaults.extraArgs),
    betas: stringSetting(parsed.betas, defaults.betas),
    pathToClaudeCodeExecutable: stringSetting(parsed.pathToClaudeCodeExecutable, defaults.pathToClaudeCodeExecutable),
    executable: stringSetting(parsed.executable, defaults.executable),
    executableArgs: stringSetting(parsed.executableArgs, defaults.executableArgs),
    toolConfig: stringSetting(parsed.toolConfig, defaults.toolConfig),
    planModeInstructions: stringSetting(parsed.planModeInstructions, defaults.planModeInstructions),
    sdkOptionsJson: stringSetting(parsed.sdkOptionsJson, defaults.sdkOptionsJson),
    secretsUnavailable: parsed.secretsUnavailable === true
  };
}

// 旧数据只有 skills 文本："" / "all" / 列表；新数据把模式和列表分开存。
function normalizeSkills(parsed: Partial<RunSettings>, defaults: RunSettings): Pick<RunSettings, "skillsMode" | "skills"> {
  const skills = stringSetting(parsed.skills, defaults.skills);
  const mode = parsed.skillsMode;
  if (mode === "default" || mode === "all" || mode === "list" || mode === "off") return { skillsMode: mode, skills };
  if (parsed.skills === undefined) return { skillsMode: defaults.skillsMode, skills };
  if (skills.trim() === "all") return { skillsMode: "all", skills: "" };
  return { skillsMode: skills.trim() ? "list" : "default", skills };
}

function normalizeMaxTurns(value: unknown, fallback: number): number {
  const parsed = typeof value === "string" && value.trim() ? Number(value) : value;
  return typeof parsed === "number" && Number.isInteger(parsed) && parsed >= 0 ? parsed : fallback;
}

function stringSetting(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

function booleanSetting(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function normalizeAppearanceSettings(value: Partial<AppearanceSettings> | undefined, defaults: AppearanceSettings): AppearanceSettings {
  const rawTheme = value?.theme as string | undefined;
  const theme = normalizeTheme(rawTheme, defaults.theme);
  const colorMode = normalizeColorMode(value?.colorMode, rawTheme, defaults.colorMode);
  return {
    theme,
    colorMode,
    accentColor: typeof value?.accentColor === "string" && value.accentColor.trim() ? value.accentColor : defaults.accentColor,
    ...(typeof value?.glass==="number"?{glass:Math.min(85,Math.max(0,value.glass))}:{}),
    ...(typeof value?.cornerRadius==="number" ? {cornerRadius:Math.max(0,Math.min(20,value.cornerRadius))}:{}),
    fontFamily: typeof value?.fontFamily === "string" && value.fontFamily.trim() ? value.fontFamily.trim() : defaults.fontFamily,
    fontSize: value?.fontSize === "xsmall" || value?.fontSize === "small" || value?.fontSize === "large" || value?.fontSize === "normal" ? value.fontSize : defaults.fontSize,
    compactMode: typeof value?.compactMode === "boolean" ? value.compactMode : defaults.compactMode,
    thinText: typeof value?.thinText === "boolean" ? value.thinText : defaults.thinText
  };
}

function normalizeTheme(value: unknown, fallback: AppearanceSettings["theme"]): AppearanceSettings["theme"] {
  if (isAppearanceTheme(value)) return value;
  if (value === "sage") return "forest";
  if (value === "nord" || value === "midnight") return "mint";
  if (value === "warm" || value === "rose-light" || value === "plum") return "parchment";
  if (value === "dark" || value === "light" || value === "system" || value === "graphite" || value === "contrast") return "forest";
  return fallback;
}

function normalizeColorMode(
  value: unknown,
  legacyTheme: string | undefined,
  fallback: AppearanceSettings["colorMode"]
): AppearanceSettings["colorMode"] {
  if (value === "light" || value === "dark" || value === "system") return value;
  if (legacyTheme === "system") return "system";
  if (legacyTheme === "light" || legacyTheme === "warm" || legacyTheme === "sage" || legacyTheme === "rose-light") return "light";
  if (legacyTheme === "dark" || legacyTheme === "graphite" || legacyTheme === "midnight" || legacyTheme === "nord" || legacyTheme === "plum" || legacyTheme === "contrast") return "dark";
  return fallback;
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
    // The command itself failed, not just a missing row: the keychain may be unreadable too,
    // so the fallback must not let a later save treat an unread apiKey as cleared.
    return { ...loadRunSettingsFallback(defaults), secretsUnavailable: true };
  }
}

export async function persistRunSettings(settings: RunSettings): Promise<void> {
  // Saves run one after another: an older one finishing last would undo the newer.
  // Always recover the chain tail so a single failure cannot permanently poison future saves.
  const save = pendingSettingsSave.then(() => saveRunSettings(settings));
  pendingSettingsSave = save.catch(() => undefined);
  return save;
}

let pendingSettingsSave: Promise<void> = Promise.resolve();

async function saveRunSettings(settings: RunSettings): Promise<void> {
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

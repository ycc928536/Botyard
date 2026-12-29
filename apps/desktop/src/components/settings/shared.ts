import type { ModelProfile, RunSettings } from "../../types/app";
import { appearanceThemes, colorModes } from "../../appearanceThemes";

export type ProfileDraft = {
  name: string;
  model: string;
  models?: string[];
  fallbackModel: string;
  failoverId?: string;
  baseUrl: string;
  apiKey: string;
};

export type McpDraft = {
  name: string;
  command: string;
  args: string;
  env: string;
};

export type McpEditorState =
  | { mode: "create" }
  | { mode: "edit"; serverId: string };

export type DialogState =
  | { mode: "add"; draft: ProfileDraft }
  | { mode: "edit"; profileId: string; draft: ProfileDraft }
  | null;

export const emptyDraft: ProfileDraft = {
  name: "",
  model: "",
  fallbackModel: "",
  baseUrl: "",
  apiKey: ""
};

export const emptyMcpDraft: McpDraft = {
  name: "",
  command: "",
  args: "",
  env: ""
};

export const pages = [
  { id: "models", group: "基础", label: "模型", description: "模型配置、API 地址与密钥", keywords: "key token endpoint" },
  { id: "general", group: "基础", label: "通用", description: "系统通知与任务提示音", keywords: "通知 提示音 音效 提醒" },
  { id: "appearance", group: "基础", label: "外观", description: "显示模式、配色主题与排版", keywords: "theme dark light 密度 亮暗模式 颜色 字号" },
  { id: "shortcuts", group: "基础", label: "快捷键", description: "自定义工作台键盘操作", keywords: "keyboard command 命令面板" },
  { id: "agents", group: "智能体", label: "Agent 接入", description: "Claude SDK 和本机命令行工具检测", keywords: "codex gemini CLI 登录" },
  { id: "team", group: "智能体", label: "Bot 与群聊", description: "新群聊的协调人、成员和协作模式", keywords: "团队 自动 临时 需求 部署" },
  { id: "run", group: "运行与权限", label: "运行", description: "工作目录、权限模式、外部工具与模板", keywords: "最大轮次 prompt cwd 编辑器 终端 cursor vscode idea zed iterm warp ghostty 模板 slash 指令" },
  { id: "tools", group: "运行与权限", label: "工具与子 Agent", description: "允许工具、禁用工具、附加目录与子任务", keywords: "agents json 主 agent 别名 内置工具集" },
  { id: "session", group: "运行与权限", label: "会话与安全", description: "会话恢复、持久化与沙箱", keywords: "sandbox fork" },
  { id: "budget", group: "运行与权限", label: "推理与预算", description: "思考强度、Token 与费用上限", keywords: "thinking effort usd 成本" },
  { id: "mcp", group: "扩展", label: "MCP", description: "服务、命令、环境变量与连接检测", keywords: "server 目录" },
  { id: "skills", group: "扩展", label: "Skills 技能", description: "搜索技能市场，安装和管理本机技能", keywords: "能力 列表 市场 安装 卸载" },
  { id: "plugins", group: "扩展", label: "插件", description: "本地插件路径与 Plugins JSON", keywords: "plugin" },
  { id: "debug", group: "开发者", label: "运行环境", description: "调试日志、运行时与可执行文件", keywords: "debug node bun deno betas runtime" },
  { id: "advanced", group: "开发者", label: "高级配置", description: "Claude SDK 原始参数与 JSON 校验", keywords: "settings managed tool config extra args raw options plan 设置来源" }
] as const;

export type SettingsPage = typeof pages[number]["id"];

/** Accessible names of individual settings, shared by search and jump-to-field. */
export const settingsFields: Partial<Record<SettingsPage, string[]>> = {
  general: ["系统通知", "任务提示音"],
  appearance: [...Object.values(colorModes), ...Object.values(appearanceThemes), "字体", "文字大小", "文字调细", "紧凑模式"],
  run: ["工作目录", "权限模式", "最大轮次", "附加系统提示", "默认外部编辑器", "默认终端", "模板指令名"],
  tools: ["免审批工具", "禁用工具", "主 Agent", "内置工具集", "附加目录", "转发子 Agent 文本", "子 Agent 进度摘要", "Agents JSON"],
  session: ["继续最近会话", "恢复时 Fork 会话", "持久化 SDK 会话"],
  budget: ["推理强度", "最大思考 Token", "最大预算 USD", "任务预算 Token"],
  plugins: ["本地 Plugins 路径"],
  debug: ["Debug 日志", "JS 运行时", "Runtime 参数", "Claude Code 可执行文件", "Debug 文件", "Beta 功能"],
  advanced: ["设置来源", "Plan 模式说明", "Raw SDK Options JSON"]
};

export function profileLabel(profile: ModelProfile): string {
  return profile.name.trim() || profile.model.trim() || "未命名模型";
}

export function draftFromProfile(profile: ModelProfile): ProfileDraft {
  return {
    name: profile.name,
    model: profile.model,
    models: profile.models,
    fallbackModel: profile.fallbackModel,
    failoverId: profile.failoverId,
    baseUrl: profile.baseUrl,
    apiKey: profile.apiKey
  };
}

export function profileFromDraft(draft: ProfileDraft, id: string): ModelProfile {
  return {
    id,
    name: draft.name.trim(),
    model: draft.model.trim(),
    ...(draft.models?.length ? {models:draft.models} : {}),
    fallbackModel: draft.fallbackModel.trim(),
    ...(draft.failoverId && draft.failoverId!==id ? {failoverId:draft.failoverId} : {}),
    baseUrl: draft.baseUrl.trim(),
    apiKey: draft.apiKey
  };
}

/* ── Model-profile collection mutations (shared by every profile editor) ── */

export function selectProfile(settings: RunSettings, profileId: string): RunSettings {
  return { ...settings, activeModelProfileId: profileId };
}

/** Every model that can be picked for an endpoint, in the order they were added. */
export function profileModels(profile: Pick<ModelProfile, "model" | "models">): string[] {
  return [...new Set([...profile.models ?? [], profile.model.trim()])].filter(Boolean);
}

/** Uses `model` on the same endpoint, and remembers both it and the one it replaces. */
export function selectModel(settings: RunSettings, profileId: string, model: string): RunSettings {
  return {
    ...settings,
    activeModelProfileId: profileId,
    modelProfiles: settings.modelProfiles.map(profile => profile.id !== profileId ? profile
      : { ...profile, model, models: profileModels({ model, models: profileModels(profile) }) })
  };
}

/** Forgets a model that is not in use. */
export function removeModel(settings: RunSettings, profileId: string, model: string): RunSettings {
  return {
    ...settings,
    modelProfiles: settings.modelProfiles.map(profile => profile.id !== profileId || profile.model.trim() === model ? profile
      : { ...profile, models: profileModels(profile).filter(id => id !== model) })
  };
}

export function duplicateProfile(settings: RunSettings, profileId: string, newId: string): RunSettings {
  const sourceProfile = settings.modelProfiles.find((profile) => profile.id === profileId);
  if (!sourceProfile) return settings;
  const profile: ModelProfile = {
    ...sourceProfile,
    failoverId: undefined,
    id: newId,
    name: `${profileLabel(sourceProfile)} 副本`,
    apiKey: ""
  };
  return {
    ...settings,
    modelProfiles: [...settings.modelProfiles, profile]
  };
}

export function deleteProfile(settings: RunSettings, profileId: string): RunSettings {
  if (settings.modelProfiles.length <= 1) return settings;
  const remainingProfiles = settings.modelProfiles.filter((profile) => profile.id !== profileId)
    .map(p=>p.failoverId===profileId ? {...p,failoverId:undefined} : p);
  return {
    ...settings,
    activeModelProfileId: settings.activeModelProfileId === profileId ? remainingProfiles[0].id : settings.activeModelProfileId,
    modelProfiles: remainingProfiles
  };
}

export function editProfile(settings:RunSettings,draft:ProfileDraft,id:string):RunSettings {
  const previous=settings.modelProfiles.find(p=>p.id===id);
  const next=profileFromDraft(draft,id);
  const moved=previous?.baseUrl!==next.baseUrl || previous?.model!==next.model;
  return {...settings,modelProfiles:settings.modelProfiles.map(p=>
    p.id===id ? next : moved && p.failoverId===id ? {...p,failoverId:undefined} : p)};
}

export function addProfile(settings: RunSettings, draft: ProfileDraft, id: string): RunSettings {
  const profile = profileFromDraft(draft, id);
  return {
    ...settings,
    activeModelProfileId: profile.id,
    modelProfiles: [...settings.modelProfiles, profile]
  };
}

export function localPluginPaths(value: string): string[] | undefined {
  const trimmed = value.trim();
  if (!trimmed) return [];

  try {
    const parsed = JSON.parse(trimmed);
    if (!Array.isArray(parsed)) return undefined;

    const paths = parsed.flatMap((item): string[] => {
      if (!item || typeof item !== "object") return [];
      if ((item as { type?: unknown }).type !== "local") return [];
      const path = (item as { path?: unknown }).path;
      return typeof path === "string" && path.trim() ? [path.trim()] : [];
    });

    return paths.length === parsed.length ? paths : undefined;
  } catch {
    return undefined;
  }
}

export function pluginsMode(value: string): "paths" | "json" {
  const trimmed = value.trim();
  if (!trimmed) return "paths";
  return localPluginPaths(value) ? "paths" : "json";
}

export function formatLocalPlugins(pathsText: string): string {
  const paths = pathsText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (paths.length === 0) return "";
  return JSON.stringify(paths.map((path) => ({ type: "local", path })), null, 2);
}

import type { ModelProfile, RunSettings } from "../../types/app";

export type ProfileDraft = {
  name: string;
  model: string;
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
  { id: "appearance", group: "基础", label: "外观", description: "主题、颜色、字号与紧凑模式", keywords: "theme dark 密度" },
  { id: "shortcuts", group: "基础", label: "快捷键", description: "自定义工作台键盘操作", keywords: "keyboard command 命令面板" },
  { id: "agents", group: "智能体", label: "Agent 接入", description: "Claude SDK 和本机命令行工具检测", keywords: "codex gemini CLI 登录" },
  { id: "team", group: "智能体", label: "Bot 与群聊", description: "新群聊的协调人、成员和协作模式", keywords: "团队 自动 临时 需求 部署" },
  { id: "run", group: "智能体", label: "运行", description: "工作目录、权限模式与系统提示", keywords: "最大轮次 prompt cwd" },
  { id: "tools", group: "智能体", label: "工具与子 Agent", description: "允许工具、禁用工具、附加目录与子任务", keywords: "agents json 主 agent 别名 内置工具集" },
  { id: "session", group: "智能体", label: "会话与安全", description: "会话恢复、持久化、文件检查点与沙箱", keywords: "sandbox fork checkpoint" },
  { id: "budget", group: "智能体", label: "推理与预算", description: "思考强度、Token 与费用上限", keywords: "thinking effort usd 成本" },
  { id: "mcp", group: "扩展", label: "MCP", description: "服务、命令、环境变量与连接检测", keywords: "server 目录" },
  { id: "skills", group: "扩展", label: "Skills 技能", description: "浏览技能目录，选择可用技能", keywords: "能力 列表" },
  { id: "plugins", group: "扩展", label: "插件", description: "本地插件路径与 Plugins JSON", keywords: "plugin" },
  { id: "debug", group: "开发者", label: "运行环境", description: "调试日志、运行时与可执行文件", keywords: "debug node bun deno betas hook 提示建议 runtime" },
  { id: "advanced", group: "开发者", label: "高级配置", description: "Claude SDK 原始参数与 JSON 校验", keywords: "settings managed output format tool config extra args raw options plan 权限提示 设置来源" }
] as const;

export type SettingsPage = typeof pages[number]["id"];

export function profileLabel(profile: ModelProfile): string {
  return profile.name.trim() || profile.model.trim() || "未命名模型";
}

export function draftFromProfile(profile: ModelProfile): ProfileDraft {
  return {
    name: profile.name,
    model: profile.model,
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

export function duplicateProfile(settings: RunSettings, profileId: string): RunSettings {
  const sourceProfile = settings.modelProfiles.find((profile) => profile.id === profileId);
  if (!sourceProfile) return settings;
  const profile: ModelProfile = {
    ...sourceProfile,
    failoverId: undefined,
    id: `profile-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    name: `${profileLabel(sourceProfile)} Copy`,
    apiKey: ""
  };
  return {
    ...settings,
    activeModelProfileId: profile.id,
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

export function skillsMode(value: string): "all" | "list" | "off" {
  const trimmed = value.trim();
  if (!trimmed) return "off";
  if (trimmed === "all") return "all";
  return "list";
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

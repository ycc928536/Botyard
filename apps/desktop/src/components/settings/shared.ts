import type { ModelProfile, RunSettings } from "../../types/app";

export type ProfileDraft = {
  name: string;
  model: string;
  fallbackModel: string;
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

export const pages: Array<{ id: "models" | "appearance" | "run" | "mcp"; label: string; description: string }> = [
  { id: "models", label: "模型", description: "模型、端点、Key" },
  { id: "appearance", label: "外观", description: "主题、颜色、密度" },
  { id: "run", label: "运行", description: "目录、权限、工具" },
  { id: "mcp", label: "MCP", description: "服务、命令、环境变量" }
];

export function profileLabel(profile: ModelProfile): string {
  return profile.name.trim() || profile.model.trim() || "未命名模型";
}

export function draftFromProfile(profile: ModelProfile): ProfileDraft {
  return {
    name: profile.name,
    model: profile.model,
    fallbackModel: profile.fallbackModel,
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
    baseUrl: draft.baseUrl.trim(),
    apiKey: draft.apiKey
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

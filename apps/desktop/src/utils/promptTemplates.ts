export type PromptTemplate = {
  id: string;
  command: string;
  title: string;
  content: string;
  builtin?: boolean;
};

const STORAGE_KEY = "am.promptTemplates";

export const BUILTIN_PROMPT_TEMPLATES: PromptTemplate[] = [
  {
    id: "builtin-review",
    command: "review",
    title: "审查当前未提交变更",
    content: "请审查当前工作区尚未提交的改动，重点指出潜在 Bug、边界条件和测试缺口。",
    builtin: true
  },
  {
    id: "builtin-fix",
    command: "fix",
    title: "定位并修复当前报错",
    content: "请分析上面的报错日志，定位根因并用最小改动修复，修复后运行相关测试验证。",
    builtin: true
  },
  {
    id: "builtin-test",
    command: "test",
    title: "运行测试并补齐用例",
    content: "请运行当前项目相关测试，修复失败用例，并为本次核心改动补充单元测试。",
    builtin: true
  },
  {
    id: "builtin-explain",
    command: "explain",
    title: "梳理模块结构与调用链",
    content: "请梳理相关模块的核心数据流、关键文件职责和入口点，用简洁清晰的方式说明。",
    builtin: true
  },
  {
    id: "builtin-commit",
    command: "commit",
    title: "整理变更并生成 Commit 说明",
    content: "请总结当前所有代码改动，给出一份清晰简洁的 Git Commit Message（标题 + 要点列表）。",
    builtin: true
  }
];

export function normalizeCommandName(raw: string): string {
  return raw.trim().replace(/^\/+/, "").replace(/\s+/g, "-").toLowerCase();
}

export function loadPromptTemplates(): PromptTemplate[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [...BUILTIN_PROMPT_TEMPLATES];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [...BUILTIN_PROMPT_TEMPLATES];
    const valid = parsed.filter(
      (item): item is PromptTemplate =>
        !!item && typeof item === "object" && typeof item.id === "string"
        && typeof item.command === "string" && typeof item.content === "string"
    );
    return valid.length ? valid : [...BUILTIN_PROMPT_TEMPLATES];
  } catch {
    return [...BUILTIN_PROMPT_TEMPLATES];
  }
}

export function savePromptTemplates(templates: PromptTemplate[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(templates));
  } catch { /* ignore */ }
}

export function addPromptTemplate(
  current: PromptTemplate[],
  draft: { command: string; title: string; content: string }
): PromptTemplate[] {
  const command = normalizeCommandName(draft.command);
  const content = draft.content.trim();
  if (!command || !content) return current;
  const title = draft.title.trim() || content.slice(0, 24);
  const existingIndex = current.findIndex(item => item.command === command);
  const nextItem: PromptTemplate = {
    id: existingIndex >= 0 ? current[existingIndex]!.id : `tpl-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
    command,
    title,
    content
  };
  const next = existingIndex >= 0
    ? current.map((item, idx) => (idx === existingIndex ? nextItem : item))
    : [nextItem, ...current];
  savePromptTemplates(next);
  return next;
}

export function deletePromptTemplate(current: PromptTemplate[], id: string): PromptTemplate[] {
  const next = current.filter(item => item.id !== id);
  savePromptTemplates(next);
  return next;
}

export function resetPromptTemplates(): PromptTemplate[] {
  savePromptTemplates(BUILTIN_PROMPT_TEMPLATES);
  return [...BUILTIN_PROMPT_TEMPLATES];
}

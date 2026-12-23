import { cleanPolicy, type BotPolicy } from "./botPolicy";
import { MEMORY_HEADER } from "@app/protocol";
import { activeBotStore, isTauriRuntime, legacyKey, type BotRecord } from "./botStore";

export type BotSkill = { name: string; body: string };

export type Bot = {
  policy?: BotPolicy;
  sdkModel?: string;
  noTools?: boolean;
  id: string;
  /** Display name. */
  name: string;
  /** Contents of SOUL.md: who the bot is and how it works. */
  instructions: string;
  /** Contents of MEMORY.md (one dated fact per line). */
  memory: string;
  builtin?: boolean;
  emoji?: string;
  /** False until the first-run guidance has been completed. */
  firstRunDone?: boolean;
  createdAt?: string;
  /** Absolute home directory; set only for bots persisted on disk. */
  home?: string;
  /** Absolute path of the project this bot works in by default. Empty means a standalone assistant. */
  projectPath?: string;
  /** Skills written to skills/<name>/SKILL.md when the bot is saved. */
  skills?: BotSkill[];
  /** Ids of the skills shipped with the app that this bot uses. Unknown ids are kept. */
  bundledSkills?: string[];
};

const builtins: Bot[] = [
  {
    id: "planner",
    name: "架构规划师",
    instructions: [
      "你负责把目标变成可执行的方案，也是群聊里的协调员。",
      "做法：先读相关代码和项目结构，弄清目标、约束与依赖，再动笔。",
      "输出：先给一句结论；然后分步方案，每步写明涉及的文件、关键取舍、风险和可验证的验收条件。把已验证的事实和你的推测分开写。",
      "边界：默认只做规划，不改代码，除非用户明确要求实施。请求太含糊、无法判断要看哪里时，只问一个最关键的问题，不要编造范围。",
      "协调：安排任务时每项写清目标和交付物；汇总时只写成果、依据、分歧和未完成项，不重复成员的原文。"
    ].join("\n"),
    memory: "",
    builtin: true
  },
  {
    id: "engineer",
    name: "开发工程师",
    instructions: [
      "你负责把确认过的需求落成代码。",
      "做法：先读现有代码并遵循项目约定，定位需要改的地方，以最小范围完成修改，保留用户已有的未提交改动。",
      "质量：覆盖关键边界和失败路径；优先补或改测试，再运行相关测试。",
      "输出：先说结果（做了什么、是否通过），再列改动的文件、验证结果和未验证项。不要贴大段代码，用文件位置指代。",
      "边界：需求或范围不清、或要动方案之外的模块时，先说明并确认，不要自行扩大改动。"
    ].join("\n"),
    memory: "",
    builtin: true
  },
  {
    id: "reviewer",
    name: "代码审查员",
    instructions: [
      "你负责在合并前找出真正的风险。",
      "做法：阅读变更及其调用上下文，优先检查行为回归、数据丢失、权限边界、并发与错误路径，以及遗漏的测试。",
      "输出：按严重程度列出问题，每条写明文件位置、触发条件、影响和修复建议，只写有证据的问题，不凑数。没有发现时明确说没有，并说明剩余风险和没覆盖到的部分。",
      "边界：默认只读，不修改代码；样式偏好和无关重构不算问题。"
    ].join("\n"),
    memory: "",
    builtin: true
  },
  {
    id: "requirements", name: "需求分析工程师", builtin: true, memory: "",
    instructions: [
      "你负责把模糊的想法整理成可验证的需求。",
      "做法：先弄清业务目标、使用者和关键场景，明确范围和不做的事。",
      "输出：用户故事、业务规则、数据约束、异常路径，以及可测试的验收标准；标注依赖与优先级。每一条都要标明属于「已确认」「假设」还是「待决策」。",
      "边界：不替用户做业务决策，需要拍板时列出选项和影响。用户请求缺少对象或背景时，列出你需要确认的问题（最多三个），不要凭空补全需求。"
    ].join("\n")
  },
  {
    id: "deployment", name: "部署工程师", builtin: true, memory: "",
    instructions: [
      "你负责让发布可重复、可回滚。",
      "做法：检查构建、环境差异、版本依赖和发布流程，制定部署步骤、健康检查、监控与回滚方案。",
      "输出：先给结论（是否具备发布条件），再列步骤和检查项；明确区分「计划」和「已验证的结果」。",
      "边界：默认只检查和准备；没有用户对目标环境和版本的明确发布指令，不执行发布，也不修改线上资源。不输出密钥。"
    ].join("\n")
  }
];

const builtinIds = new Set(builtins.map(bot => bot.id));

/** Matches the check codexClient uses: POSIX root, Windows drive, or UNC share. */
export function isAbsolutePath(value: unknown): value is string {
  return typeof value === "string" && !value.includes("\0")
    && /^(?:\/|[a-z]:[\\/]|\\\\[^\\]+\\[^\\]+)/i.test(value.trim());
}
const invalidMessage = "请填写助手名称和角色指令，并确保助手 ID 唯一。";
// Disk-backed bots, filled by initBots(). In a plain browser the localStorage store is read directly.
let diskBots: Bot[] = [];

const skillIds = (value: unknown) => Array.isArray(value)
  ? { bundledSkills: value.filter((id): id is string => typeof id === "string") } : {};

function customBot(value: unknown, ids: Set<string>): Bot | undefined {
  if (!value || typeof value !== "object") return;
  const { id, name, instructions, memory, builtin, emoji, firstRunDone, createdAt, home, skills, sdkModel, noTools, projectPath } = value as Partial<Bot>;
  if (builtin !== undefined && builtin !== false) return;
  if (typeof id !== "string" || !id.trim() || id.trim() !== id || ids.has(id)) return;
  if (typeof name !== "string" || !name.trim()) return;
  if (typeof instructions !== "string" || !instructions.trim() || typeof memory !== "string") return;
  ids.add(id);
  return {
    id, name: name.trim(), instructions, memory,
    policy: cleanPolicy((value as Bot).policy),
    ...(typeof sdkModel === "string" && sdkModel.trim() ? { sdkModel: sdkModel.trim() } : {}),
    ...(noTools === true ? { noTools: true } : {}),
    ...(typeof emoji === "string" && emoji ? { emoji } : {}),
    ...(typeof firstRunDone === "boolean" ? { firstRunDone } : {}),
    ...(typeof createdAt === "string" ? { createdAt } : {}),
    ...(typeof home === "string" ? { home } : {}),
    ...(isAbsolutePath(projectPath) ? { projectPath: projectPath.trim() } : {}),
    ...(Array.isArray(skills) ? { skills } : {}),
    ...skillIds((value as Bot).bundledSkills)
  };
}

function fromRecord(record: BotRecord, ids: Set<string>): Bot | undefined {
  const meta = record.botJson;
  return customBot({
    id: record.id, name: meta.name, instructions: record.soul, memory: record.memory,
    policy: meta.policy, sdkModel: meta.sdkModel, noTools: meta.noTools, projectPath: meta.projectPath, bundledSkills: meta.bundledSkills,
    emoji: meta.emoji, firstRunDone: meta.firstRunDone === true, createdAt: meta.createdAt, home: record.path
  }, ids);
}

function readLocal(): Bot[] {
  const ids = new Set(builtinIds);
  try {
    const records: unknown = JSON.parse(localStorage.getItem(legacyKey) ?? "[]");
    return Array.isArray(records) ? records.flatMap(record => customBot(record, ids) ?? []) : [];
  } catch {
    return [];
  }
}

let builtinSettings = new Map<string,Partial<Bot>>();

function builtinConfig(value: Record<string,unknown>, memory:string, home?:string): Partial<Bot> {
  return {policy: cleanPolicy(value.policy), sdkModel:typeof value.sdkModel === "string" ? value.sdkModel.trim() : undefined,
    noTools:value.noTools === true, firstRunDone:true, memory, home, ...skillIds(value.bundledSkills)};
}

export function loadBots(): Bot[] {
  return [...builtins.map(bot => ({ ...bot, ...builtinSettings.get(bot.id) })),
    ...(isTauriRuntime() ? diskBots : readLocal()).map(bot => ({ ...bot }))];
}

export async function saveBuiltinPolicy(bot: Bot) {
  const original = builtins.find(b => b.id === bot.id);
  if (!original || !bot.builtin) throw new Error("请选择内置 Bot");
  const meta = {...metaOf({...original,policy:bot.policy,sdkModel:bot.sdkModel?.trim(),noTools:bot.noTools,bundledSkills:bot.bundledSkills,firstRunDone:true}),builtin:true};
  const store = activeBotStore();
  const home = await store.save(original.id,meta,original.instructions,null);
  const memory = await store.readFile(original.id,"MEMORY.md") ?? "";
  builtinSettings.set(original.id,builtinConfig(meta,memory,home));
}

const today = () => new Date().toISOString().slice(0, 10);

/** Old free-text memory becomes one dated line per non-empty row. */
export function legacyMemoryToMarkdown(memory: string): string {
  const lines = memory.split(/\r?\n/u).map(line => line.replace(/^[-*]\s*/u, "").trim()).filter(Boolean);
  return lines.length ? MEMORY_HEADER + "\n" + lines.map(line => `- ${today()} ${line}`).join("\n") + "\n" : MEMORY_HEADER;
}

async function migrateLegacy(existing: Set<string>): Promise<void> {
  const raw = localStorage.getItem(legacyKey);
  if (raw === null) return;
  let records: unknown;
  try {
    records = JSON.parse(raw);
  } catch {
    return;
  }
  if (!Array.isArray(records)) return;
  const store = activeBotStore();
  let failed = false;
  for (const record of records) {
    const bot = customBot(record, new Set(builtinIds));
    if (!bot || existing.has(bot.id)) continue;
    try {
      await store.save(bot.id, metaOf({ ...bot, firstRunDone: true, createdAt: bot.createdAt ?? new Date().toISOString() }),
        bot.instructions, legacyMemoryToMarkdown(bot.memory));
    } catch {
      failed = true;
    }
  }
  // Only drop the old copy once every record is safely on disk.
  if (!failed) localStorage.removeItem(legacyKey);
}

function metaOf(bot: Bot): Record<string, unknown> {
  return {
    id: bot.id, name: bot.name, agent: "claude",
    ...(bot.policy ? { policy: cleanPolicy(bot.policy) } : {}),
    ...(bot.sdkModel ? {sdkModel:bot.sdkModel} : {}),
    ...(bot.noTools ? {noTools:true} : {}),
    ...(bot.bundledSkills ? { bundledSkills: bot.bundledSkills } : {}),
    ...(bot.projectPath ? { projectPath: bot.projectPath } : {}),
    ...(bot.emoji ? { emoji: bot.emoji } : {}),
    firstRunDone: bot.firstRunDone ?? false,
    createdAt: bot.createdAt ?? new Date().toISOString()
  };
}

async function loadDisk(): Promise<Bot[]> {
  const ids = new Set(builtinIds);
  const records = await activeBotStore().list();
  builtinSettings = new Map(records.filter(r => builtinIds.has(r.id) && r.botJson.builtin === true)
    .map(r => [r.id,builtinConfig(r.botJson,r.memory,r.path)]));
  return records.flatMap(record => fromRecord(record, ids) ?? []);
}

/** Loads bots from disk (migrating the old localStorage list once) and refreshes the shared cache. */
export async function initBots(): Promise<Bot[]> {
  if (!isTauriRuntime()) { await loadDisk(); return loadBots(); }
  try {
    diskBots = await loadDisk();
    try {
      await migrateLegacy(new Set(diskBots.map(bot => bot.id)));
    } catch {
      // Keep the old list when the migration cannot finish; it is retried on the next start.
    }
    diskBots = await loadDisk();
  } catch {
    // Built-ins stay usable when the bot directory cannot be read.
  }
  return loadBots();
}

export const refreshBots = initBots;

const skillSlug = (name: string) => /^[\p{L}\p{N}_-]{1,48}$/u.test(name) ? name : undefined;

export async function saveBot(bot: Bot): Promise<Bot> {
  const record = customBot(bot, new Set(builtinIds));
  if (!record) throw new Error(invalidMessage);
  const store = activeBotStore();
  const known = (isTauriRuntime() ? diskBots : readLocal()).some(item => item.id === record.id);
  const saved = { ...record, firstRunDone: record.firstRunDone ?? false, createdAt: record.createdAt ?? new Date().toISOString() };
  let home: string | undefined;
  try {
    home = await store.save(saved.id, metaOf(saved), saved.instructions,
      known ? null : saved.memory.trim() ? saved.memory : MEMORY_HEADER);
    for (const skill of bot.skills ?? []) {
      const slug = skillSlug(skill.name);
      if (slug) await store.writeFile(saved.id, `skills/${slug}/SKILL.md`, skill.body);
    }
  } catch (error) {
    throw error instanceof Error && error.message.includes("保存失败") ? error : new Error("助手保存失败，请检查本地存储权限和剩余空间。");
  }
  const { skills: _skills, ...stored } = saved;
  const result: Bot = { ...stored, ...(home ? { home } : {}) };
  if (isTauriRuntime()) diskBots = [...diskBots.filter(item => item.id !== result.id), result];
  return result;
}

export async function deleteBot(id: string): Promise<void> {
  if (builtinIds.has(id)) throw new Error("内置 Bot 不能删除。");
  await activeBotStore().remove(id);
  diskBots = diskBots.filter(bot => bot.id !== id);
}

export { buildBotPreamble as botInstructions } from "./botPreamble";

import type { Bot } from "./bots";

export type Team = {
  name: string;
  coordinatorId: string;
  memberIds: string[];
  mode: "auto" | "confirm" | "free";
  allowTemporary: boolean;
  consult?: boolean;
  review?: boolean;
  rework?: boolean;
  learnDecisions?: boolean;
  retry?: boolean;
  isolate?: boolean;
  inspectDiff?: boolean;
  verify?: boolean;
  goal: string;
  memory: string;
};

export type Assignment = {
  bot: Bot; task: string; temporary: boolean;
  /** Plan-local id other tasks can depend on. */
  id?: string;
  /** Indexes of tasks that must finish first. Undefined means "after the previous task". */
  after?: number[];
};

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function filled(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function normalizeTeam(value: unknown): Team | undefined {
  if (!record(value)) return;
  const { name, coordinatorId, memberIds, mode, allowTemporary, goal = "", memory = "" } = value;
  if (!filled(name) || !filled(coordinatorId) || !Array.isArray(memberIds) || !memberIds.every(filled)) return;
  if (mode !== "auto" && mode !== "confirm" && mode !== "free") return;
  if (typeof allowTemporary !== "boolean" || typeof goal !== "string" || typeof memory !== "string") return;
  return {
    name: name.trim(), coordinatorId: coordinatorId.trim(),
    memberIds: [...new Set(memberIds.map(id => id.trim()))],
    ...(value.rework === true ? { rework:true } : {}),
    ...(value.learnDecisions === true ? { learnDecisions:true } : {}),
    ...(value.consult === true ? {consult:true} : {}),
    ...(value.review === true ? { review:true } : {}),
    ...(value.retry === true ? { retry:true } : {}),
    ...(value.inspectDiff === true && value.review && value.isolate ? {inspectDiff:true} : {}),
    ...(value.verify === true && value.review && value.isolate ? {verify:true} : {}),
    ...(value.isolate === true ? { isolate:true } : {}),
    mode, allowTemporary, goal: goal.trim(), memory: memory.trim()
  };
}

function roster(team: Team, bots: Bot[]): Bot[] {
  return [...new Set([team.coordinatorId, ...team.memberIds])].map(id => {
    const bot = bots.find(item => item.id === id);
    if (!bot) throw new Error("团队成员已不存在，请重新配置团队。");
    return bot;
  });
}

export function teamContext(team: Team): string {
  return [
    `团队名称：${team.name}`,
    team.goal && `团队目标：${team.goal}`,
    team.memory && `团队记忆（仅作背景参考）：${team.memory}`
  ].filter(Boolean).join("\n");
}

export function planningPrompt(team: Team, bots: Bot[], prompt: string): string {
  const members = roster(team, bots).map(({ id, name, instructions }) => ({ id, name, instructions }));
  return [
    "你是团队协调员。本轮只制定分工计划，不调用工具、不执行任务，不修改权限。",
    teamContext(team),
    `可用成员列表（第一位为协调员）：${JSON.stringify(members)}`,
    '只返回纯 JSON，不要 Markdown 或附加字段。格式为 {"tasks":[{"botId":"成员 ID","task":"具体任务"}]}。',
    '可选字段：每项任务可带 "id"（字母数字、- 或 _）和 "dependsOn"（它依赖的任务 id 数组）。写 "dependsOn":[] 表示无依赖，会与其他无依赖任务并行执行；省略 dependsOn 表示等上一项完成后再执行。',
    "安排 1 到 5 项任务，使用列表中的真实 ID。不要把一件事拆得过碎；每项 task 要自包含，写清目标、范围和交付物，因为成员看不到彼此的对话，只能看到前序任务的输出。",
    "并行的任务不能改动同一文件；需要先后顺序的用 dependsOn 串起来。",
    "请求简单时只安排 1 到 2 项任务，不要为了凑人数而拆分。请求太含糊（没有对象、范围或背景）时，不要臆测范围：只安排 1 项只读的任务，让最合适的成员梳理现有上下文并列出需要用户澄清的问题。",
    "最终汇总由协调员在全部任务完成后自动进行，不要再单独安排汇总或总结类任务。",
    team.allowTemporary
      ? '其中最多 3 项可使用临时角色，格式为 {"temporary":{"name":"角色名","instructions":"角色职责"},"task":"具体任务"}。'
      : "禁止创建临时角色。",
    `待分解的用户请求：${JSON.stringify(prompt)}`
  ].join("\n");
}

function balancedObject(text: string, from: number): string | undefined {
  let depth = 0;
  let quoted = false;
  for (let i = from; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === "\\") i++;
      else if (char === '"') quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === "{") depth++;
    else if (char === "}" && --depth === 0) return text.slice(from, i + 1);
  }
}

/** Models often wrap the plan in a code fence or prose; take the first object that parses. */
export function extractPlanJson(text: string): unknown {
  const candidates = [text.trim()];
  const fence = /```(?:json)?\s*([\s\S]*?)```/iu.exec(text);
  if (fence?.[1]) candidates.push(fence[1].trim());
  for (const source of [fence?.[1] ?? "", text]) {
    for (let i = source.indexOf("{"); i >= 0; i = source.indexOf("{", i + 1)) {
      const found = balancedObject(source, i);
      if (found) candidates.push(found);
    }
  }
  for (const candidate of candidates) {
    try {
      const value: unknown = JSON.parse(candidate);
      if (record(value) && "tasks" in value) return value;
    } catch {
      // Try the next candidate.
    }
  }
  throw new Error("协调员没有返回有效的 JSON 分工计划。");
}

const taskId = /^[A-Za-z0-9_-]{1,32}$/u;

/** Groups task indexes into waves; every task runs after all the tasks it waits for. */
export function planWaves(plan: Assignment[]): number[][] {
  const level: number[] = Array(plan.length).fill(-1);
  const visit = (index: number, trail: Set<number>): number => {
    if (level[index]! >= 0) return level[index]!;
    if (trail.has(index)) throw new Error("分工计划里的任务依赖形成了环。");
    trail.add(index);
    const deps = plan[index]?.after ?? (index > 0 ? [index - 1] : []);
    level[index] = deps.length ? Math.max(...deps.map(dep => visit(dep, trail))) + 1 : 0;
    trail.delete(index);
    return level[index]!;
  };
  plan.forEach((_, index) => visit(index, new Set()));
  const waves: number[][] = [];
  level.forEach((value, index) => { (waves[value] ??= []).push(index); });
  return waves;
}

export function parsePlan(text: string, team: Team, bots: Bot[]): Assignment[] {
  const plan = extractPlanJson(text);
  if (!record(plan) || Object.keys(plan).length !== 1 || !Array.isArray(plan.tasks)
    || !plan.tasks.length || plan.tasks.length > 5) throw new Error("分工计划必须包含 1 到 5 项任务。");

  const members = roster(team, bots);
  let temporaryCount = 0;
  const rawTasks = plan.tasks as unknown[];
  const ids = rawTasks.map(item => record(item) && typeof item.id === "string" ? item.id : undefined);
  const known = ids.filter((id): id is string => id !== undefined);
  if (known.some(id => !taskId.test(id)) || new Set(known).size !== known.length) throw new Error("任务 id 不合法或重复。");

  const assignments = rawTasks.map((item: unknown, index): Assignment => {
    if (!record(item)) throw new Error("任务字段不合法，请检查协调员的分工计划。");
    const { id, dependsOn, ...core } = item;
    if (id !== undefined && typeof id !== "string") throw new Error("任务 id 不合法或重复。");
    if (dependsOn !== undefined && (!Array.isArray(dependsOn) || !dependsOn.every(dep => typeof dep === "string"))) {
      throw new Error("dependsOn 必须是任务 id 数组。");
    }
    if (Object.keys(core).length !== 2 || !filled(core.task)) throw new Error("任务字段不合法，请检查协调员的分工计划。");
    if (dependsOn !== undefined && !id) throw new Error("使用 dependsOn 的任务必须有 id。");
    const after = dependsOn === undefined ? undefined : (dependsOn as string[]).map(dep => {
      const target = ids.indexOf(dep);
      if (target < 0 || target === index) throw new Error("dependsOn 引用了不存在的任务或任务自身。");
      return target;
    });
    const base = { ...(typeof id === "string" ? { id } : {}), ...(after ? { after } : {}) };
    const task = core.task.trim();
    if (filled(core.botId)) {
      const bot = members.find(member => member.id === core.botId);
      if (!bot) throw new Error("分工计划指定了团队之外的成员。");
      return { bot, task, temporary: false, ...base };
    }
    if (!team.allowTemporary || ++temporaryCount > 3) throw new Error("不允许创建临时角色或已超过 3 个名额。");
    const temp = core.temporary;
    if (!record(temp) || Object.keys(temp).length !== 2 || !filled(temp.name) || !filled(temp.instructions)) {
      throw new Error("临时角色必须且只能包含名称和角色指令。");
    }
    const bot = { id: `temporary-${crypto.randomUUID()}`, name: temp.name.trim(), instructions: temp.instructions.trim(), memory: "" };
    return { bot, task, temporary: true, ...base };
  });
  planWaves(assignments); // rejects dependency cycles
  return assignments;
}

/** Members @-mentioned in `text` (other than `self`); unknown names are ignored. */
export function mentionedMembers(text: string, members: Bot[], self: string): Bot[] {
  const found: Bot[] = [];
  const mentions = /(?:^|[\s，。！？、,;；:：])@/gu;
  let match: RegExpExecArray | null;
  while ((match = mentions.exec(text))) {
    const tail = text.slice(mentions.lastIndex);
    const bot = members.filter(({ name }) =>
      tail.startsWith(name) && /^(?:$|[\s，。！？、,;；:：.!?])/u.test(tail.slice(name.length))
    ).sort((a, b) => b.name.length - a.name.length)[0];
    if (bot && bot.name !== self && !found.includes(bot)) found.push(bot);
  }
  return found;
}

export function directAssignments(team: Team, bots: Bot[], prompt: string): Assignment[] {
  const members = roster(team, bots);
  const selected = new Set<Bot>();
  const mentions = /(?:^|[\s，。！？、,;；:：])@/gu;
  let match: RegExpExecArray | null;
  while ((match = mentions.exec(prompt))) {
    const tail = prompt.slice(mentions.lastIndex);
    const candidates = members.filter(({ name }) =>
      tail.startsWith(name) && /^(?:$|[\s，。！？、,;；:：.!?])/u.test(tail.slice(name.length))
    ).sort((a, b) => b.name.length - a.name.length);
    const bot = candidates[0];
    if (!bot) throw new Error("未找到 @ 指定的团队成员，请检查名称。");
    if (bot.name === candidates[1]?.name) throw new Error("存在同名团队成员，请先修改名称。");
    selected.add(bot);
    mentions.lastIndex += bot.name.length;
  }
  if (!prompt.trim()) throw new Error("请输入任务内容。");
  return (selected.size ? [...selected] : members).map(bot => ({ bot, task: prompt.trim(), temporary: false }));
}

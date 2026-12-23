/** Which bundled skills a turn gets, shared by single conversations and group chats. */
import type { JsonValue } from "@app/protocol";

import { bundledSkill, bundledSkills, methodSkillBody } from "../data/bundledSkills";
import type { SkillsMode } from "../types/app";
import type { Bot } from "./bots";

export const INLINE_SKILL_LIMIT = 3;
export const BOTYARD_PREFIX = "botyard:";

export const skillTitle = (id: string) => bundledSkill(id)?.title ?? id;

/** The name the model or the transcript uses, shown as people know it. */
export function skillDisplayName(name: string) {
  return name.startsWith(BOTYARD_PREFIX) ? skillTitle(name.slice(BOTYARD_PREFIX.length)) : name;
}

type PlanInput = {
  bot?: Bot; skillsMode: SkillsMode; skillsList: string[]; tools?: JsonValue; hasProject: boolean; codex: boolean;
};
export type SkillPlan = { load: string[]; inline: string[]; dropped: string[] };

export function planBundledSkills({ bot, skillsMode, skillsList, tools, hasProject, codex }: PlanInput): SkillPlan {
  const plan: SkillPlan = { load: [], inline: [], dropped: [] };
  if (codex || skillsMode === "off") return plan;
  const known = (ids: string[]) => [...new Set(ids)].filter(id => !!bundledSkill(id));
  const listed = known(skillsList.filter(name => name.startsWith(BOTYARD_PREFIX)).map(name => name.slice(BOTYARD_PREFIX.length)));
  /** Without the Skill tool only plain-text methods can still be used, written into the prompt. */
  const written = (ids: string[]): SkillPlan => {
    const methods = ids.filter(id => bundledSkill(id)!.kind === "method");
    return { load: [], inline: methods.slice(0, INLINE_SKILL_LIMIT), dropped: methods.slice(INLINE_SKILL_LIMIT) };
  };
  const noSkillTool = !hasProject || (Array.isArray(tools) && !tools.includes("Skill"));
  if (bot) {
    const chosen = known(bot.bundledSkills ?? []);
    return bot.noTools || bot.policy?.access === "plan" || noSkillTool ? written(chosen) : { ...plan, load: chosen };
  }
  if (noSkillTool) return skillsMode === "list" ? written(listed) : plan;
  return { ...plan, load: skillsMode === "list" ? listed : bundledSkills.map(skill => skill.id) };
}

export function inlineSkillSections(ids: string[]) {
  return ids.flatMap(id => {
    const body = methodSkillBody(id);
    return body ? [`方法：${skillTitle(id)}\n\n${body}`] : [];
  });
}

export type BundledTurn = {
  /** Ids the sidecar loads as skills. */
  bundledSkills?: string[];
  /** Replaces the request's list, when there is one to add to. */
  skills?: string[];
  /** Method skills whose text goes into the system prompt. */
  inline: string[];
  droppedNote?: string;
};

export function prepareBundledTurn(input: Omit<PlanInput, "hasProject"> & { cwd?: string }): BundledTurn {
  const { load, inline, dropped } = planBundledSkills({ ...input, hasProject: !!input.cwd });
  return {
    ...(load.length ? { bundledSkills: load } : {}),
    // An empty list means "no skills" to the sidecar, so what gets loaded is always named in it.
    ...(load.length && input.skillsMode === "list"
      ? { skills: [...new Set([...input.skillsList, ...load.map(id => BOTYARD_PREFIX + id)])] } : {}),
    inline,
    droppedNote: dropped.length
      ? `当前只能使用 ${INLINE_SKILL_LIMIT} 个方法类 Skills，未使用：${dropped.map(skillTitle).join("、")}` : undefined,
  };
}

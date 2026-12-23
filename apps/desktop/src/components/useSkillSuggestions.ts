import { useEffect, useState } from "react";
import type { SkillInfo } from "@app/protocol";
import type { AgentClient } from "../services/agentClient";
import { listSkills } from "../services/extensions";
import type { RunSettings } from "../types/app";
import { lineList, skillsValue, toolList, toolSet } from "../utils/sdkOptions";

export type SkillContext = {
  client: AgentClient;
  settings: RunSettings;
  cwd?: string;
  bot?: { id: string; name: string; home: string };
  personalPlugin: boolean;
};

export function useSkillSuggestions(context: SkillContext | undefined, open: boolean) {
  const [items, setItems] = useState<SkillInfo[]>();
  const [error, setError] = useState("");
  const client = context?.client;
  const payload = JSON.stringify({ cwd: context?.cwd, bots: context?.bot ? [context.bot] : [] });
  useEffect(() => {
    if (!open || !client) return;
    let stale = false;
    setError("");
    setItems(undefined);
    listSkills(client, JSON.parse(payload)).then(
      result => { if (!stale) setItems(result); },
      reason => { if (!stale) setError(String(reason)); }
    );
    return () => { stale = true; };
  }, [open, client, payload]);
  const options: { id: string; name: string; description: string }[] = [];
  if (!context || !open) return { options, status: "" };
  const { settings, personalPlugin } = context;
  const sources = lineList(settings.settingSources);
  const allowed = skillsValue(settings.skillsMode, settings.skills);
  let tools;
  try { tools = toolSet(settings.tools); } catch { return { options, status: "请检查内置工具集配置" }; }
  if (settings.skillsMode === "off" || (Array.isArray(tools) && !tools.includes("Skill")) ||
      toolList(settings.disallowedTools)?.includes("Skill")) return { options, status: "当前设置已关闭技能" };
  for (const skill of items ?? []) {
    const bot = skill.source === "bot";
    const personal = skill.source === "user" && personalPlugin;
    const name = (bot ? "bot:" : personal ? "personal:" : "") + skill.name;
    if (skill.problem === "unreadable" || ((bot || personal) && skill.problem) ||
        (!bot && sources && !sources.includes(skill.source)) ||
        (!bot && Array.isArray(allowed) && !allowed.includes(skill.name) && !allowed.includes(name)) ||
        options.some(item => item.name === name)) continue;
    options.push({ id: skill.path, name, description: skill.description });
  }
  return { options, loading: !items && !error, status: error || (!items ? "正在查找技能…" : "没有匹配的技能，可前往设置 → Skills 技能") };
}

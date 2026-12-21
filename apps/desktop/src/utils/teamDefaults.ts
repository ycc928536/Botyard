import type { Bot } from "./bots";
import { normalizeTeam, type Team } from "./team";

const key = "codebench.teamDefaults.v1";

function fields({ coordinatorId, memberIds, mode, goal, allowTemporary, consult, review, retry, isolate, rework, learnDecisions, inspectDiff, verify }: Team) {
  return { coordinatorId, memberIds, mode, goal: goal.trim(), allowTemporary, consult, review, retry, isolate, rework, learnDecisions, inspectDiff, verify };
}

export function saveTeamDefaults(team: Team) {
  localStorage.setItem(key, JSON.stringify(fields(team)));
}

export function initialTeam(bots: Bot[], team?: Team): Team {
  const base: Team = {
    name: "协作群聊", mode: "confirm", allowTemporary: false, goal: "", memory: "",
    coordinatorId: bots[0]?.id ?? "", memberIds: bots.slice(0, 5).map(bot => bot.id)
  };
  if (team) {
    const coordinatorId = bots.find(bot => bot.id === team.coordinatorId)?.id ?? base.coordinatorId;
    return {
      ...team, coordinatorId,
      memberIds: bots.filter(bot => bot.id === coordinatorId || team.memberIds.includes(bot.id)).map(bot => bot.id)
    };
  }
  try {
    const stored = JSON.parse(localStorage.getItem(key) ?? "null");
    const saved = normalizeTeam({ ...stored, name: base.name, memory: "" });
    if (saved && saved.memberIds.length >= 2 && saved.memberIds.includes(saved.coordinatorId)
      && saved.memberIds.every(id => bots.some(bot => bot.id === id))) {
      return { ...base, ...fields(saved) };
    }
  } catch {
    // Inaccessible or malformed preferences must not block new conversations.
  }
  return base;
}

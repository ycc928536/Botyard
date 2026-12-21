import type { Bot } from "./bots";
import { planWaves, type Team, type Assignment } from "./team";
import type { StageCheckpoint } from "../services/teamWorktrees";

// Never serialize a Bot or a submit request. Rebind real members to their current policy on resume.
type SavedAssignment = {
  botId: string; task: string; after?: number[];
  temporary?: { name: string; instructions: string };
};
export type SavedResult = {
  botId: string; task: string; answer: string; files?: string[]; changes?: string;
};
export type TeamRecovery = {
  config: string;
  plan: SavedAssignment[];
  pending: boolean;
  results: Record<string, SavedResult>;
  stage?: StageCheckpoint;
};

export function teamConfig(t: Team) {
  return JSON.stringify([t.coordinatorId,t.memberIds,t.mode,t.goal,t.allowTemporary,
    !!t.isolate,!!t.review,!!t.consult,!!t.rework,!!t.inspectDiff,!!t.verify]);
}

export function savePlan(team: Team, plan: Assignment[], pending: boolean): TeamRecovery {
  return {
    config: teamConfig(team), pending, results: {},
    plan: plan.map(({bot, task, after, temporary}) => ({
      botId:bot.id, task, after,
      ...(temporary ? {temporary:{name:bot.name,instructions:bot.instructions}} : {})
    }))
  };
}

const text = (s:unknown):s is string => typeof s === "string" && !!s.trim();
export function validRecovery(data: TeamRecovery) {
  if (!data || !text(data.config) || typeof data.pending !== "boolean" || !Array.isArray(data.plan)
    || !data.plan.length || !data.results || typeof data.results !== "object" || Array.isArray(data.results)) return false;
  const stage = data.stage;
  if (stage && (!text(stage.path) || !text(stage.head) || !text(stage.base))) return false;
  if (data.pending && (stage || Object.keys(data.results).length)) return false;
  return data.plan.every(row => row && text(row.botId) && text(row.task)
    && (row.after === undefined || (Array.isArray(row.after) && row.after.every(i => Number.isSafeInteger(i) && i>=0 && i<data.plan.length)))
    && (!row.temporary || (text(row.temporary.name) && text(row.temporary.instructions))))
    && Object.entries(data.results).every(([key,row]) => /^(?:wave|revision|fix)-\d+-\d+$/.test(key)
      && row && text(row.botId) && text(row.task) && typeof row.answer==="string"
      && (row.changes===undefined || typeof row.changes==="string")
      && (row.files===undefined || (Array.isArray(row.files) && row.files.every(text))));
}

export function restorePlan(data: TeamRecovery, team: Team, members: Bot[]): Assignment[] {
  if (!validRecovery(data) || data.config !== teamConfig(team) ||
      (team.isolate && Object.keys(data.results).length && !data.stage) || (!team.isolate && data.stage)) {
    throw Error("群聊配置已变化或进度不完整，请核对后重新发起任务。");
  }
  const plan = data.plan.map(({botId, task, after, temporary}) => {
    const bot = temporary && team.allowTemporary && botId.startsWith("temporary-")
      ? {id:botId,name:temporary.name,instructions:temporary.instructions,memory:""}
      : members.find(m => m.id === botId);
    if (!bot || (temporary && !team.allowTemporary)) throw Error("原分工成员不可用，请重新分工。");
    return {bot,task,after,temporary:!!temporary};
  });
  planWaves(plan);
  return plan;
}

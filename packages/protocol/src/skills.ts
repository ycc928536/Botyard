export type SkillSource = "user" | "project" | "bot";

export type SkillInfo = {
  name: string;
  description: string;
  source: SkillSource;
  /** Absolute path of the SKILL.md file. */
  path: string;
  /** Set, with `commit`, only for skills installed from the market. */
  repository?: string;
  commit?: string;
  botId?: string;
  botName?: string;
  problem?: "missing_description" | "unreadable";
};

/** Notices the app itself raises; they do not mean the model has started working. */
export function isHostNotice(event: { type: string; messageType?: string }): boolean {
  return event.type === "sdk_message" && (event.messageType === "mcp_status" || event.messageType === "skills_warning");
}

export type ListSkillsPayload = { cwd?: string; bots?: { id: string; name: string; home: string }[] };

export type OfficialSkillFile = { path: string; size: number; script: boolean };
export type OfficialSkill = { id: string; description: string; files: OfficialSkillFile[] };
export type SkillCatalog = { commit: string; skills: OfficialSkill[] };
export type SkillReview = { skillMd: string; license: "Apache 2.0" | "MIT" | "other" | "none" };
export type SkillPlace = { scope: "user" } | { scope: "project"; cwd: string };
/** null: there is no such install job. */
export type SkillInstallProgress = { done: number; total: number } | null;
export type SkillMarketRequest =
  | { operation: "catalog" }
  | { operation: "review"; id: string; commit: string }
  | { operation: "install"; jobId: string; id: string; commit: string; place: SkillPlace }
  | { operation: "progress"; jobId: string }
  | { operation: "cancel"; jobId: string }
  | { operation: "check_removal"; id: string; place: SkillPlace }
  | { operation: "remove"; id: string; place: SkillPlace };
/** Changed, added or missing relative paths, sorted. */
export type SkillRemovalCheck = { changed: string[] };
export type SkillRemovalResult = { backup?: string };

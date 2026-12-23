/** Skills shipped with the app: the plain-text methods first, then the tools. */
export const BUNDLED_SKILL_IDS: readonly string[] = [
  "debugging", "test-first", "verify", "clarify", "plan", "meeting-report",
  "frontend-design"
];

export function isBundledSkillId(value: unknown): value is string {
  return typeof value === "string" && BUNDLED_SKILL_IDS.includes(value);
}

export type BundledSkillEntry = {
  id: string; title: string; summary: string; kind: "method" | "tool";
  source: string; license: string;
};
/** `files` maps "<id>/<relative path>" to SHA-256. */
export type BundledSkillsManifest = { version: string; files: Record<string, string> };

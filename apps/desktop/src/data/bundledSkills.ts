/** The skills shipped with the app, read from the same files the sidecar packages. */
import type { BundledSkillEntry } from "@app/protocol";

import catalog from "../../../agent-sidecar/skills/catalog.json";

export const bundledSkills = catalog as BundledSkillEntry[];

// Only the method texts go into the app's bundle: they are the only ones ever written into a prompt.
const texts = import.meta.glob<string>(
  "../../../agent-sidecar/skills/{debugging,test-first,verify,clarify,plan,meeting-report}/SKILL.md",
  { query: "?raw", import: "default", eager: true },
);

export function bundledSkill(id: string) {
  return bundledSkills.find(skill => skill.id === id);
}

export function methodSkillBody(id: string): string | undefined {
  const text = texts[`../../../agent-sidecar/skills/${id}/SKILL.md`];
  return text?.replace(/^---\n[\s\S]*?\n---\n/, "").trim();
}

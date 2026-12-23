import type { JsonValue, ListSkillsPayload, SkillInfo } from "@app/protocol";
import type { AgentClient } from "./agentClient";

/** Asks the sidecar for the skills on this machine; works without a running turn. */
export async function listSkills(client: AgentClient, payload: ListSkillsPayload): Promise<SkillInfo[]> {
  if (!client.control) throw new Error("需要在桌面端查看本机技能");
  const result = await client.control(crypto.randomUUID(), "list_skills", payload as unknown as JsonValue);
  if (result && typeof result === "object" && !Array.isArray(result) && Array.isArray(result.skills)) return result.skills as SkillInfo[];
  if (!Array.isArray(result)) throw new Error("没有返回技能列表");
  return result as unknown as SkillInfo[];
}

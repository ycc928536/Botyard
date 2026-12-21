import { describe, expect, it } from "vitest";
import { directAssignments, mentionedMembers, normalizeTeam, parsePlan, planningPrompt, planWaves, teamContext, type Team } from "./team";

const bots = ["规划", "开发", "外部"].map(name => ({ id: name, name, instructions: name, memory: "私有记忆" }));
const team: Team = {
  name: "项目组", coordinatorId: "规划", memberIds: ["开发"], mode: "auto",
  allowTemporary: true, goal: "重构", memory: "共享记忆"
};
const task = { botId: "开发", task: "执行测试" };
const temp = { temporary: { name: "测试", instructions: "覆盖边界" }, task: "执行测试" };
const plan = (...tasks: unknown[]) => JSON.stringify({ tasks });

describe("team", () => {
  it("validates persisted config and strips unrelated fields", () => {
    expect(normalizeTeam({ ...team, memberIds: ["开发", "开发"], permissions: true })).toEqual(team);
    expect(normalizeTeam({ ...team, allowTemporary: "false" })).toBeUndefined();
    expect(normalizeTeam({ ...team, mode: "invalid" })).toBeUndefined();
  });

  it("includes team context without private memories or outside members", () => {
    const prompt = planningPrompt(team, bots, "检查代码");
    expect(prompt).toContain(teamContext(team));
    expect(prompt).toContain("检查代码");
    expect(prompt).not.toMatch(/外部|私有记忆/);
  });

  it("resolves existing members locally and makes ephemeral roles", () => {
    const result = parsePlan(plan(task, temp), team, bots);
    expect(result[0]?.bot).toBe(bots[1]);
    expect(result[1]).toMatchObject({ temporary: true, bot: { name: "测试", memory: "" } });
  });

  it("rejects malformed plans, extra permissions, outsiders and excessive assignments", () => {
    for (const text of ["invalid", plan(), plan(...Array(6).fill(task)), plan(...Array(4).fill(temp)),
      plan({ ...task, botId: "外部" }), plan({ ...task, permissionMode: "all" }),
      plan({ ...temp, temporary: { ...temp.temporary, permissions: true } }), plan({ ...task, task: " " })]) {
      expect(() => parsePlan(text, team, bots)).toThrow();
    }
    expect(() => parsePlan(plan(temp), { ...team, allowTemporary: false }, bots)).toThrow();
  });

  it("broadcasts to coordinator and members, deduplicates mentions and rejects unknown names", () => {
    expect(directAssignments(team, bots, "验证 a@b.com")).toHaveLength(2);
    expect(directAssignments(team, bots, "@开发，@开发 检查")).toEqual([
      { bot: bots[1], task: "@开发，@开发 检查", temporary: false }
    ]);
    expect(() => directAssignments(team, bots, "@开发 @外部 测试")).toThrow();
  });
});

describe("plan tolerance", () => {
  const body = plan(task);
  it("strips code fences and surrounding prose", () => {
    expect(parsePlan("```json\n" + body + "\n```", team, bots)).toHaveLength(1);
    expect(parsePlan("好的，计划如下：\n```\n" + body + "\n```\n以上。", team, bots)).toHaveLength(1);
    expect(parsePlan("分工 " + body + " 完毕 {}", team, bots)).toHaveLength(1);
    expect(parsePlan('前言 {"tasks":[{"botId":"开发","task":"含 } 的任务"}]}', team, bots)[0]?.task).toBe("含 } 的任务");
    expect(() => parsePlan("没有任何 JSON", team, bots)).toThrow(/JSON/);
  });
});

describe("task dependencies", () => {
  const dev = (id: string, dependsOn?: string[]) => ({ ...task, id, ...(dependsOn ? { dependsOn } : {}) });

  it("treats a missing dependsOn as 'after the previous task' and [] as independent", () => {
    const sequential = parsePlan(plan(task, task, task), team, bots);
    expect(planWaves(sequential)).toEqual([[0], [1], [2]]);
    const parallel = parsePlan(plan(dev("a", []), dev("b", []), dev("c", ["a", "b"])), team, bots);
    expect(planWaves(parallel)).toEqual([[0, 1], [2]]);
    expect(parallel[2]?.after).toEqual([0, 1]);
  });

  it("allows dependencies on later tasks but rejects cycles, unknown and duplicate ids", () => {
    expect(planWaves(parsePlan(plan(dev("a", ["b"]), dev("b", [])), team, bots))).toEqual([[1], [0]]);
    for (const text of [
      plan(dev("a", ["b"]), dev("b", ["a"])), plan(dev("a", ["a"])), plan(dev("a", ["zzz"])),
      plan(dev("a", []), dev("a", [])), plan({ ...task, dependsOn: [] }), plan({ ...task, id: "a b" })
    ]) expect(() => parsePlan(text, team, bots)).toThrow();
  });
});

describe("mentions", () => {
  it("finds other members mentioned in a reply, ignoring unknown names and the author", () => {
    expect(mentionedMembers("请 @开发 接着做，@规划 同步，@路人 忽略", bots.slice(0, 2), "规划").map(bot => bot.name)).toEqual(["开发"]);
    expect(mentionedMembers("a@开发.com", bots, "")).toEqual([]);
  });
});

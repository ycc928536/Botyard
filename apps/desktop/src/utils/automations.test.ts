import { describe, expect, it } from "vitest";
import {
  computeNextRunAt, createAutomationRule, formatScheduleLabel, isRuleDue,
  isRuleProjectUnavailable, markRuleProjectUnavailable, markRuleRan, type AutomationRule
} from "./automations";
import type { Project } from "../types/app";

describe("automations", () => {
  it("computes next interval and daily trigger timestamps", () => {
    const base = new Date(2026, 5, 10, 8, 30, 0, 0).getTime();
    expect(computeNextRunAt({ kind: "interval", minutes: 30 }, base)).toBe(base + 30 * 60_000);
    const sameDay = computeNextRunAt({ kind: "daily", time: "09:00" }, base);
    expect(new Date(sameDay).getDate()).toBe(10);
    expect(new Date(sameDay).getHours()).toBe(9);
    const nextDay = computeNextRunAt({ kind: "daily", time: "08:00" }, base);
    expect(new Date(nextDay).getDate()).toBe(11);
  });

  it("formats schedule labels and evaluates due rules", () => {
    expect(formatScheduleLabel({ kind: "daily", time: "09:00" })).toBe("每天 09:00");
    expect(formatScheduleLabel({ kind: "interval", minutes: 120 })).toBe("每 2 小时");
    const rule = createAutomationRule({ name: "巡检", prompt: "跑测试", schedule: { kind: "interval", minutes: 15 } });
    expect(isRuleDue(rule, rule.nextRunAt - 1)).toBe(false);
    expect(isRuleDue(rule, rule.nextRunAt)).toBe(true);
    expect(isRuleDue({ ...rule, enabled: false }, rule.nextRunAt + 1000)).toBe(false);
  });

  it("marks a rule's run by building on whatever list it is given, so sequential updates in one tick stack instead of clobbering each other", () => {
    const now = Date.now();
    const a = createAutomationRule({ name: "a", prompt: "p", schedule: { kind: "interval", minutes: 15 } });
    const b = createAutomationRule({ name: "b", prompt: "p", schedule: { kind: "interval", minutes: 15 } });
    const c = createAutomationRule({ name: "c", prompt: "p", schedule: { kind: "interval", minutes: 15 } });
    const original = [a, b, c];

    // Simulate three sequential functional updates, each building on the previous result,
    // the way React applies a batch of setState(prev => ...) calls in one tick.
    let state = original;
    state = markRuleRan(state, a.id, now);
    state = markRuleRan(state, b.id, now);
    state = markRuleRan(state, c.id, now);

    for (const rule of state) {
      expect(rule.lastStatus).toBe("ok");
      expect(rule.lastRunAt).toBe(now);
      expect(rule.nextRunAt).toBeGreaterThan(now);
    }
  });

  it("flags a rule whose project is missing, archived, or pathless as unavailable, and leaves a projectless rule alone", () => {
    const projects: Project[] = [
      { id: "ok", name: "ok", path: "/repo", threads: [] },
      { id: "archived", name: "archived", path: "/repo2", archived: true, threads: [] },
      { id: "nopath", name: "nopath", threads: [] }
    ];
    const base: AutomationRule = createAutomationRule({ name: "r", prompt: "p", schedule: { kind: "interval", minutes: 15 } });
    expect(isRuleProjectUnavailable({ ...base, projectId: "ok" }, projects)).toBe(false);
    expect(isRuleProjectUnavailable({ ...base, projectId: "archived" }, projects)).toBe(true);
    expect(isRuleProjectUnavailable({ ...base, projectId: "nopath" }, projects)).toBe(true);
    expect(isRuleProjectUnavailable({ ...base, projectId: "missing" }, projects)).toBe(true);
    expect(isRuleProjectUnavailable(base, projects)).toBe(false);
  });

  it("pauses a rule once its project becomes unavailable", () => {
    const rule = createAutomationRule({ name: "r", prompt: "p", projectId: "gone", schedule: { kind: "interval", minutes: 15 } });
    const [updated] = markRuleProjectUnavailable([rule], rule.id);
    expect(updated.enabled).toBe(false);
    expect(updated.lastStatus).toBe("error");
  });
});

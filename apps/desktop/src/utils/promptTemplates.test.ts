import { afterEach, describe, expect, it } from "vitest";
import {
  BUILTIN_PROMPT_TEMPLATES,
  addPromptTemplate,
  deletePromptTemplate,
  loadPromptTemplates,
  resetPromptTemplates
} from "./promptTemplates";

afterEach(() => {
  localStorage.clear();
});

describe("promptTemplates", () => {
  it("loads built-in slash templates and persists custom additions and deletions", () => {
    const initial = loadPromptTemplates();
    expect(initial.some(t => t.command === "review")).toBe(true);

    const added = addPromptTemplate(initial, { command: "/Perf Check", title: "性能检查", content: "检查渲染性能瓶颈" });
    expect(added[0]).toMatchObject({ command: "perf-check", title: "性能检查" });
    expect(loadPromptTemplates().some(t => t.command === "perf-check")).toBe(true);

    const removed = deletePromptTemplate(added, added[0]!.id);
    expect(removed.some(t => t.command === "perf-check")).toBe(false);

    expect(resetPromptTemplates()).toHaveLength(BUILTIN_PROMPT_TEMPLATES.length);
  });
});

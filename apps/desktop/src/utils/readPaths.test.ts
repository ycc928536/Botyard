import { describe, expect, it } from "vitest";
import { findReadPath } from "./readPaths";

const row = (name: string, target: string, status: "done" | "error" = "done") =>
  ({ id: target, text: "", tool: { id: target, name, target, status } });
const rows = [
  row("Read", "/repo/old/Dialect.java"),
  row("Edit", "/repo/deep/module/Dialect.java"),
  row("Bash", "cat /repo/bash/Dialect.java"),
  row("Read", "/repo/failed/Dialect.java", "error"),
  row("Read", "/elsewhere/Dialect.java"),
  row("Read", "/repo/deep/module/MyDialect.java"),
];

describe("findReadPath", () => {
  it("picks the most recently read file with that name inside the project", () => {
    expect(findReadPath(rows, "Dialect.java", "/repo")).toBe("/repo/deep/module/Dialect.java");
  });
  it("respects the directories written in the link", () => {
    expect(findReadPath(rows, "./old/Dialect.java", "/repo/")).toBe("/repo/old/Dialect.java");
  });
  it("leaves unknown, absolute and project-free references alone", () => {
    expect(findReadPath(rows, "Other.java", "/repo")).toBeUndefined();
    expect(findReadPath(rows, "/repo/old/Dialect.java", "/repo")).toBeUndefined();
    expect(findReadPath(rows, "Dialect.java", undefined)).toBeUndefined();
  });
});

import { describe, expect, it } from "vitest";
import { parseUnifiedDiff } from "./diffParser";

describe("parseUnifiedDiff", () => {
  it("parses unified diff headers, hunks, additions, deletions, and line numbers", () => {
    const patch = [
      "diff --git a/src/app.ts b/src/app.ts",
      "index 1111111..2222222 100644",
      "--- a/src/app.ts",
      "+++ b/src/app.ts",
      "@@ -10,4 +10,5 @@ export function run() {",
      " const a = 1;",
      "-const b = 2;",
      "+const b = 3;",
      "+const c = 4;",
      " return a + b;"
    ].join("\n");

    const lines = parseUnifiedDiff(patch);
    expect(lines.map((line) => [line.kind, line.oldLine, line.newLine, line.text])).toEqual([
      ["meta", undefined, undefined, "diff --git a/src/app.ts b/src/app.ts"],
      ["meta", undefined, undefined, "index 1111111..2222222 100644"],
      ["meta", undefined, undefined, "--- a/src/app.ts"],
      ["meta", undefined, undefined, "+++ b/src/app.ts"],
      ["hunk", undefined, undefined, "@@ -10,4 +10,5 @@ export function run() {"],
      ["context", 10, 10, "const a = 1;"],
      ["del", 11, undefined, "const b = 2;"],
      ["add", undefined, 11, "const b = 3;"],
      ["add", undefined, 12, "const c = 4;"],
      ["context", 12, 13, "return a + b;"]
    ]);
  });

  it("handles empty patches and no-newline markers without crashing", () => {
    expect(parseUnifiedDiff("")).toEqual([]);
    const lines = parseUnifiedDiff("@@ -1 +1 @@\n-old\n\\ No newline at end of file\n+new\n");
    expect(lines.map((line) => line.kind)).toEqual(["hunk", "del", "meta", "add"]);
    expect(lines[1]).toMatchObject({ oldLine: 1, marker: "-", text: "old" });
    expect(lines[3]).toMatchObject({ newLine: 1, marker: "+", text: "new" });
  });
});

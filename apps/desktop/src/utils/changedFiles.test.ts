import { expect, it } from "vitest";
import { filesChangedBetween } from "./changedFiles";

it("keeps only files that are new or marked differently", () => {
  const files = ["same", "changed", "added", "gone-from-marks"].map(path => ({ path, plus: 0, minus: 0 }));
  const kept = filesChangedBetween(files, { same: "1", changed: "1", "gone-from-marks": "1" }, { same: "1", changed: "2", added: "1" });
  expect(kept.map(file => file.path)).toEqual(["changed", "added"]);
});

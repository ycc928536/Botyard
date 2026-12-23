import { expect, it } from "vitest";
import { pageIcons } from "./RunSettingsPanel";

it("gives every settings category its own icon", () => {
  const icons = Object.values(pageIcons);
  expect(icons).toHaveLength(14);
  expect(icons.every(Boolean)).toBe(true);
  expect(new Set(icons).size).toBe(14);
});

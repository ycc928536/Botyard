import { afterEach, expect, it } from "vitest";
import { loadPanelState, panelTabs, resolveTab, savePanelState } from "./panelTabs";

afterEach(() => { localStorage.clear(); });

it("lists overview and project sections for a normal thread", () => {
  expect(panelTabs({ kind: "thread", hasProject: true, changedFiles: 0 }))
    .toEqual(["overview", "changes", "files", "terminal", "plugins", "run"]);
});

it("lists team section for a group chat", () => {
  expect(panelTabs({ kind: "team", hasProject: true, changedFiles: 0 }))
    .toEqual(["overview", "team", "changes", "files", "terminal", "plugins", "run"]);
});

it("lists bot sections with items and memory", () => {
  expect(panelTabs({ kind: "bot", hasProject: true, changedFiles: 0, hasItems: true, hasMemory: true }))
    .toEqual(["overview", "todo", "memory", "botSettings", "files", "terminal", "plugins", "run"]);
});

it("shows changes for a bot only once there are changed files", () => {
  expect(panelTabs({ kind: "bot", hasProject: true, changedFiles: 2, hasItems: true, hasMemory: true })).toContain("changes");
  expect(panelTabs({ kind: "bot", hasProject: true, changedFiles: 0, hasItems: true, hasMemory: true })).not.toContain("changes");
});

it("drops project-only sections without a project", () => {
  expect(panelTabs({ kind: "team", hasProject: false, changedFiles: 0 })).toEqual(["overview", "team", "plugins", "run"]);
  expect(panelTabs({ kind: "bot", hasProject: false, changedFiles: 0 })).toEqual(["overview", "botSettings", "plugins", "run"]);
});

it("resolves to the first tab when the wanted one is unavailable", () => {
  expect(resolveTab(["overview", "run"], "files")).toBe("overview");
  expect(resolveTab(["overview", "run", "files"], "files")).toBe("files");
});

it("defaults to an open overview dropdown with nothing stored", () => {
  expect(loadPanelState()).toEqual({ open: true, tab: "overview" });
});

it("round-trips through savePanelState", () => {
  savePanelState({ open: true, tab: "terminal" });
  expect(loadPanelState()).toEqual({ open: true, tab: "terminal" });
});

it("migrates the legacy am.sidePanel key", () => {
  localStorage.setItem("am.sidePanel", JSON.stringify({ open: true, tab: "items" }));
  expect(loadPanelState()).toEqual({ open: true, tab: "todo" });
  localStorage.setItem("am.sidePanel", JSON.stringify({ open: false, tab: "activity" }));
  expect(loadPanelState()).toEqual({ open: false, tab: "run" });
  localStorage.setItem("am.sidePanel", JSON.stringify({ open: true, tab: "settings" }));
  expect(loadPanelState()).toEqual({ open: true, tab: "botSettings" });
});

it("falls back to the default state when stored content is corrupted", () => {
  localStorage.setItem("botyard.panel.v2", "{not json");
  expect(loadPanelState()).toEqual({ open: true, tab: "overview" });
  localStorage.removeItem("botyard.panel.v2");
  localStorage.setItem("am.sidePanel", "{not json either");
  expect(loadPanelState()).toEqual({ open: true, tab: "overview" });
});

import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { App } from "../App";
import type { AgentClient } from "../services/agentClient";
import { defaultRunSettings, defaultWorkspaceState } from "../constants";
import { normalizeRunSettings } from "../services/settingsStore";
import type { RunSettings } from "../types/app";
import { sdkOptionsFromSettings, skillsValue } from "./sdkOptions";
import { describeRunError } from "./runError";

const REMOVED = ["promptSuggestions", "includeHookEvents", "enableFileCheckpointing", "permissionPromptToolName", "outputFormat", "resumeSessionAt"];
const load = (patch: Record<string, unknown>) =>
  normalizeRunSettings({ ...defaultRunSettings, ...patch } as Partial<RunSettings>, defaultRunSettings);
const sent = (settings: RunSettings) => JSON.parse(JSON.stringify(sdkOptionsFromSettings(settings))) as Record<string, unknown>;

describe("removed settings", () => {
  it("loads old data and never sends the removed keys", () => {
    const settings = load({
      promptSuggestions: true, includeHookEvents: true, enableFileCheckpointing: true,
      permissionPromptToolName: "mcp__a__b", outputFormat: "{\"type\":\"text\"}", resumeSessionAt: "msg-1"
    });
    for (const key of REMOVED) {
      expect(settings).not.toHaveProperty(key);
      expect(sent(settings)).not.toHaveProperty(key);
    }
  });
});

describe("skills mode", () => {
  it.each([["", "default", ""], ["all", "all", ""], ["a\nb", "list", "a\nb"]])("migrates %j to %s", (old, mode, list) => {
    const stored = { ...defaultRunSettings, skills: old } as Record<string, unknown>;
    delete stored.skillsMode;
    const settings = normalizeRunSettings(stored as Partial<RunSettings>, defaultRunSettings);
    expect([settings.skillsMode, settings.skills]).toEqual([mode, list]);
  });

  it("maps each mode to what the SDK receives", () => {
    expect(skillsValue("default", "a")).toBeUndefined();
    expect(skillsValue("all", "a")).toBe("all");
    expect(skillsValue("off", "a")).toEqual([]);
    expect(skillsValue("list", "a\nb")).toEqual(["a", "b"]);
    expect(skillsValue("list", "")).toEqual([]);
    expect(sent(load({ skillsMode: "off", skills: "a" })).skills).toEqual([]);
  });
});

describe("stored invalid JSON", () => {
  it.each([
    ["sandbox", "Sandbox"], ["thinking", "Thinking"], ["agents", "Agents"], ["toolAliases", "工具别名"], ["settingsJson", "Settings"],
    ["managedSettingsJson", "Managed Settings"], ["toolConfig", "Tool Config"], ["extraArgs", "Extra Args"], ["sdkOptionsJson", "Raw SDK Options"], ["plugins", "Plugins"]
  ])("names %s in the error", (key, label) => {
    let message = "";
    try { sdkOptionsFromSettings(load({ [key]: "{bad" })); } catch (error) { message = (error as Error).message; }
    expect(message).toBe(`${label} 配置的 JSON 无效`);
    expect(describeRunError(message)).toEqual({ title: "配置中的 JSON 无效", advice: message });
  });
});

describe("max turns", () => {
  it.each([null, Number.NaN, -1, 1.5])("loads the old value %s as the default", value => {
    expect(load({ maxTurns: value }).maxTurns).toBe(defaultRunSettings.maxTurns);
  });
});

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null) }));

const profile = { id: "p2", name: "Audit", model: "audit-model", fallbackModel: "audit-fallback", baseUrl: "https://audit.example.com", apiKey: "" };
const server = { id: "m", name: "audit", command: "node server.js", env: "", enabled: true };

/** One row per kept setting: what to store, and what must change because of it. */
type Case = { set: Partial<RunSettings>; request?: Record<string, unknown>; attribute?: [string, string]; pathlessProject?: true };
const request = (key: keyof RunSettings, value: unknown, expected: Record<string, unknown>): Case =>
  ({ set: { [key]: value }, request: expected });

const CASES: Record<keyof RunSettings, Case> = {
  activeModelProfileId: { set: { activeModelProfileId: "p2", modelProfiles: [...defaultRunSettings.modelProfiles, profile] }, request: { model: "audit-model" } },
  modelProfiles: { set: { activeModelProfileId: "p2", modelProfiles: [profile] }, request: { model: "audit-model", fallbackModel: "audit-fallback", baseUrl: "https://audit.example.com" } },
  appearance: { set: { appearance: { ...defaultRunSettings.appearance, theme: "ocean" } }, attribute: ["data-theme", "ocean"] },
  mcpServers: request("mcpServers", [server], { mcpServers: { audit: { type: "stdio", command: "node", args: ["server.js"] } } }),
  // A project or thread path wins; this setting only fills in when neither has one.
  cwd: { set: { cwd: "/audit/cwd" }, request: { cwd: "/audit/cwd" }, pathlessProject: true },
  maxTurns: request("maxTurns", 7, { maxTurns: 7 }),
  permissionMode: request("permissionMode", "plan", { permissionMode: "plan" }),
  allowedTools: request("allowedTools", "WebFetch", { allowedTools: ["WebFetch"] }),
  disallowedTools: request("disallowedTools", "Bash", { disallowedTools: ["Bash"] }),
  systemPrompt: request("systemPrompt", "audit-prompt", { systemPrompt: expect.stringContaining("audit-prompt") }),
  additionalDirectories: request("additionalDirectories", "/audit/dir", { additionalDirectories: ["/audit/dir"] }),
  tools: request("tools", "Read", { tools: ["Read"] }),
  toolAliases: request("toolAliases", "{\"a\":\"b\"}", { toolAliases: { a: "b" } }),
  agent: request("agent", "reviewer", { agent: "reviewer" }),
  agents: request("agents", "{\"reviewer\":{}}", { agents: { reviewer: {} } }),
  forwardSubagentText: request("forwardSubagentText", true, { forwardSubagentText: true }),
  agentProgressSummaries: request("agentProgressSummaries", true, { agentProgressSummaries: true }),
  continueSession: request("continueSession", true, { continue: true }),
  forkSession: request("forkSession", true, { forkSession: true }),
  persistSession: request("persistSession", false, { persistSession: false }),
  sandbox: request("sandbox", "{\"enabled\":true}", { sandbox: { enabled: true } }),
  thinking: request("thinking", "{\"type\":\"adaptive\"}", { thinking: { type: "adaptive" } }),
  effort: request("effort", "low", { effort: "low" }),
  maxThinkingTokens: request("maxThinkingTokens", "2048", { maxThinkingTokens: 2048 }),
  maxBudgetUsd: request("maxBudgetUsd", "1.5", { maxBudgetUsd: 1.5 }),
  taskBudgetTotal: request("taskBudgetTotal", "9000", { taskBudget: { total: 9000 } }),
  plugins: request("plugins", "[{\"type\":\"local\",\"path\":\"/audit\"}]", { plugins: [{ type: "local", path: "/audit" }] }),
  skillsMode: request("skillsMode", "off", { skills: [] }),
  skills: { set: { skillsMode: "list", skills: "audit-skill" }, request: { skills: ["audit-skill"] } },
  settingsJson: request("settingsJson", "{\"a\":1}", { settings: { a: 1 } }),
  managedSettingsJson: request("managedSettingsJson", "{\"b\":2}", { managedSettings: { b: 2 } }),
  settingSources: request("settingSources", "project", { settingSources: ["project"] }),
  debug: request("debug", true, { debug: true }),
  debugFile: request("debugFile", "/audit/debug.log", { debugFile: "/audit/debug.log" }),
  extraArgs: request("extraArgs", "{\"verbose\":null}", { extraArgs: { verbose: null } }),
  betas: request("betas", "beta-a", { betas: ["beta-a"] }),
  pathToClaudeCodeExecutable: request("pathToClaudeCodeExecutable", "/audit/claude", { pathToClaudeCodeExecutable: "/audit/claude" }),
  executable: request("executable", "bun", { executable: "bun" }),
  executableArgs: request("executableArgs", "--smol", { executableArgs: ["--smol"] }),
  toolConfig: request("toolConfig", "{\"c\":3}", { toolConfig: { c: 3 } }),
  planModeInstructions: request("planModeInstructions", "audit-plan", { planModeInstructions: "audit-plan" }),
  sdkOptionsJson: request("sdkOptionsJson", "{\"strictMcpConfig\":true}", { sdkOptions: { strictMcpConfig: true } }),
  // Only affects whether a save may safely delete a secret; it has no effect on an SDK run.
  secretsUnavailable: { set: { secretsUnavailable: true } }
};

async function launch(patch: Partial<RunSettings>, pathlessProject?: true) {
  localStorage.clear();
  if (pathlessProject) localStorage.setItem("codebench.workspaceState", JSON.stringify({
    ...defaultWorkspaceState, projects: defaultWorkspaceState.projects.map(({ path: _path, ...project }) => project)
  }));
  localStorage.setItem("codebench.runSettings", JSON.stringify({ ...defaultRunSettings, ...patch }));
  let captured: Record<string, unknown> | undefined;
  const client: AgentClient = {
    async *submit(value) {
      captured = value as unknown as Record<string, unknown>;
      yield { type: "result", subtype: "success", result: "ok" };
    }
  };
  const view = render(createElement<{ agentClient?: AgentClient }>(App, { agentClient: client }));
  const root = view.container.querySelector("[data-theme]")!;
  await userEvent.setup().type(screen.getByRole("textbox", { name: "任务输入" }), "audit{Enter}");
  await waitFor(() => expect(captured).toBeDefined());
  const result = { sent: captured!, root: root.cloneNode() as Element };
  view.unmount();
  return result;
}

describe("every kept setting has an effect", () => {
  it("has a row for each setting, so a new one cannot go unaudited", () => {
    expect(Object.keys(CASES).sort()).toEqual(Object.keys(defaultRunSettings).sort());
  });

  it.each(Object.entries(CASES))("%s", async (_name, { set, request: expected, attribute, pathlessProject }) => {
    const before = await launch({}, pathlessProject);
    const after = await launch(set, pathlessProject);
    if (expected) {
      expect(before.sent).not.toMatchObject(expected);
      expect(after.sent).toMatchObject(expected);
    }
    if (attribute) {
      expect(before.root.getAttribute(attribute[0])).not.toBe(attribute[1]);
      expect(after.root.getAttribute(attribute[0])).toBe(attribute[1]);
    }
  });
});

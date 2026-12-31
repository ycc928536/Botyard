import { beforeEach, describe, expect, it, vi } from "vitest";
import { appearanceThemes, type AppearanceTheme } from "../appearanceThemes";
import type { RunSettings } from "../types/app";
import { loadRunSettings, normalizeRunSettings, persistRunSettings, sanitizeSettingsForStorage } from "./settingsStore";

const invokeMock = vi.hoisted(() => vi.fn());

vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock
}));

const defaultSettings: RunSettings = {
  activeModelProfileId: "profile-default",
  modelProfiles: [
    {
      id: "profile-default",
      name: "Default",
      model: "",
      fallbackModel: "",
      baseUrl: "",
      apiKey: ""
    }
  ],
  appearance: {
    theme: "parchment",
    colorMode: "light",
    accentColor: "auto",
    fontFamily: "sans",
    fontSize: "normal",
    compactMode: false
  },
  mcpServers: [],
  cwd: "/tmp/project",
  maxTurns: 0,
  permissionMode: "default",
  allowedTools: "",
  disallowedTools: "",
  systemPrompt: "",
  additionalDirectories: "",
  tools: "",
  toolAliases: "",
  agent: "",
  agents: "",
  forwardSubagentText: false,
  agentProgressSummaries: false,
  continueSession: false,
  forkSession: false,
  persistSession: true,
  sandbox: "",
  thinking: "",
  effort: "",
  maxThinkingTokens: "",
  maxBudgetUsd: "",
  taskBudgetTotal: "200000",
  plugins: "",
  skillsMode: "default",
  skills: "",
  settingsJson: "",
  managedSettingsJson: "",
  settingSources: "",
  debug: false,
  debugFile: "",
  extraArgs: "",
  betas: "",
  pathToClaudeCodeExecutable: "",
  executable: "",
  executableArgs: "",
  toolConfig: "",
  planModeInstructions: "",
  sdkOptionsJson: ""
};

describe("settings store", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    localStorage.clear();
  });

  it("sanitizes API keys before persistence", () => {
    const sanitized = sanitizeSettingsForStorage({
      ...defaultSettings,
      modelProfiles: [{ ...defaultSettings.modelProfiles[0], apiKey: "sk-secret" }]
    });

    expect(sanitized.modelProfiles[0].apiKey).toBe("");
  });

  it("redacts secret-looking MCP env values before persistence", () => {
    const sanitized = sanitizeSettingsForStorage({
      ...defaultSettings,
      mcpServers: [{
        id: "mcp-github",
        name: "GitHub",
        command: "npx -y @modelcontextprotocol/server-github",
        env: [
          "ROOT=/Users/dev/project",
          "GITHUB_TOKEN=ghp_live_secret",
          "ANTHROPIC_API_KEY=sk-ant-secret",
          "SESSION=sk-looks-secret"
        ].join("\n"),
        enabled: true
      }]
    });

    expect(sanitized.mcpServers[0].env).toContain("ROOT=/Users/dev/project");
    expect(sanitized.mcpServers[0].env).toContain("GITHUB_TOKEN=[redacted]");
    expect(sanitized.mcpServers[0].env).toContain("ANTHROPIC_API_KEY=[redacted]");
    expect(sanitized.mcpServers[0].env).toContain("SESSION=[redacted]");
    expect(sanitized.mcpServers[0].env).not.toContain("ghp_live_secret");
    expect(sanitized.mcpServers[0].env).not.toContain("sk-ant-secret");
  });

  it("loads run settings from the Tauri SQLite command", async () => {
    invokeMock.mockResolvedValue({
      activeModelProfileId: "profile-company",
      modelProfiles: [
        {
          id: "profile-company",
          name: "Company Gateway",
          model: "deepseek-v4-pro",
          fallbackModel: "claude-fallback",
          baseUrl: "https://gateway.example.test",
          apiKey: "sk-ignored"
        }
      ],
      appearance: {
        theme: "graphite",
        accentColor: "blue",
        fontSize: "large",
        compactMode: true
      },
      mcpServers: [
        {
          id: "mcp-filesystem",
          name: "Filesystem",
          command: "npx -y @modelcontextprotocol/server-filesystem",
          env: "ROOT=/Users/dev",
          enabled: true
        }
      ],
      cwd: "/Users/dev/project",
      maxTurns: 7,
      permissionMode: "acceptEdits",
      additionalDirectories: "/Users/dev/shared\n/Users/dev/docs",
      tools: "preset:claude_code",
      toolAliases: JSON.stringify({ Bash: "mcp__workspace__bash" }),
      agent: "planner",
      agents: JSON.stringify({
        planner: {
          description: "Plans work",
          prompt: "Plan before coding",
          tools: ["Read", "Grep"],
          model: "claude-sonnet-4-5"
        }
      }),
      forwardSubagentText: true,
      agentProgressSummaries: true,
      continueSession: true,
      forkSession: true,
      persistSession: false,
      sandbox: JSON.stringify({ enabled: true, autoAllowBashIfSandboxed: true }),
      thinking: JSON.stringify({ type: "adaptive" }),
      effort: "high",
      maxThinkingTokens: "4096",
      maxBudgetUsd: "2.5",
      taskBudgetTotal: "12000",
      plugins: JSON.stringify([{ type: "local", path: "/Users/dev/plugin" }]),
      skills: "all",
      settingsJson: JSON.stringify({ permissions: { allow: ["Read(*)"] } }),
      managedSettingsJson: JSON.stringify({ sandbox: { enabled: true } }),
      settingSources: "user,project",
      debug: true,
      debugFile: "/tmp/claude-debug.log",
      extraArgs: JSON.stringify({ verbose: null }),
      betas: "context-1m-2025-08-07",
      pathToClaudeCodeExecutable: "/usr/local/bin/claude",
      executable: "node",
      executableArgs: "--no-warnings",
      toolConfig: JSON.stringify({ askUserQuestion: { previewFormat: "html" } }),
      planModeInstructions: "只产出计划。",
      sdkOptionsJson: JSON.stringify({ allowDangerouslySkipPermissions: true })
    });

    const settings = await loadRunSettings(defaultSettings);

    expect(invokeMock).toHaveBeenCalledWith("load_run_settings");
    expect(settings.modelProfiles[0]).toMatchObject({
      name: "Company Gateway",
      model: "deepseek-v4-pro",
      apiKey: "sk-ignored"
    });
    expect(settings.cwd).toBe("/Users/dev/project");
    expect(settings.maxTurns).toBe(7);
    expect(settings.appearance).toMatchObject({
      theme: "forest",
      colorMode: "dark",
      accentColor: "blue",
      fontSize: "large",
      compactMode: true
    });
    expect(settings.mcpServers[0]).toMatchObject({
      name: "Filesystem",
      command: "npx -y @modelcontextprotocol/server-filesystem",
      enabled: true
    });
    expect(settings).toMatchObject({
      additionalDirectories: "/Users/dev/shared\n/Users/dev/docs",
      tools: "preset:claude_code",
      toolAliases: JSON.stringify({ Bash: "mcp__workspace__bash" }),
      agent: "planner",
      forwardSubagentText: true,
      agentProgressSummaries: true,
      continueSession: true,
      forkSession: true,
      persistSession: false,
      effort: "high",
      maxThinkingTokens: "4096",
      maxBudgetUsd: "2.5",
      taskBudgetTotal: "12000",
      skillsMode: "all",
      skills: "",
      settingSources: "user,project",
      debug: true
    });
  });

  it("hands the raw API key to Tauri so it lands in the keychain", async () => {
    invokeMock.mockResolvedValue(undefined);
    const settings = {
      ...defaultSettings,
      modelProfiles: [{ ...defaultSettings.modelProfiles[0], apiKey: "sk-secret" }]
    };

    await persistRunSettings(settings);

    expect(invokeMock).toHaveBeenCalledWith("save_run_settings", { settings });
  });

  it("falls back to localStorage when Tauri commands are unavailable", async () => {
    invokeMock.mockRejectedValue(new Error("not in tauri"));

    await persistRunSettings({
      ...defaultSettings,
      modelProfiles: [{ ...defaultSettings.modelProfiles[0], name: "Fallback", apiKey: "sk-secret" }],
      mcpServers: [{
        id: "mcp-secure",
        name: "Secure MCP",
        command: "npx",
        env: "ROOT=/Users/dev\nAPI_TOKEN=token-secret",
        enabled: true
      }]
    });

    const persisted = localStorage.getItem("codebench.runSettings") ?? "";
    expect(persisted).toContain("Fallback");
    expect(persisted).toContain("API_TOKEN=[redacted]");
    expect(persisted).not.toContain("sk-secret");
    expect(persisted).not.toContain("token-secret");
  });

  it("uses old localStorage settings when the SQLite store is empty", async () => {
    invokeMock.mockResolvedValue(null);
    localStorage.setItem("codebench.runSettings", JSON.stringify({
      activeModelProfileId: "profile-local",
      modelProfiles: [
        {
          id: "profile-local",
          name: "Migrated Local Profile",
          model: "claude-local",
          fallbackModel: "",
          baseUrl: "https://local.example.test",
          apiKey: "sk-ignored"
        }
      ],
      appearance: {
        theme: "light",
        accentColor: "green",
        fontSize: "small",
        compactMode: true
      },
      mcpServers: [],
      cwd: "/Users/dev/local",
      maxTurns: 5,
      permissionMode: "default",
      allowedTools: "",
      disallowedTools: "",
      systemPrompt: ""
    }));

    const settings = await loadRunSettings(defaultSettings);

    expect(settings.modelProfiles[0]).toMatchObject({
      name: "Migrated Local Profile",
      model: "claude-local",
      apiKey: ""
    });
    expect(settings.cwd).toBe("/Users/dev/local");
    expect(settings.maxTurns).toBe(5);
    expect(settings.appearance).toMatchObject({
      theme: "forest",
      colorMode: "light",
      accentColor: "green",
      fontSize: "small",
      compactMode: true
    });
  });
});

describe("secretsUnavailable flag", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    localStorage.clear();
  });

  it("survives normalizeRunSettings when the backend reports it", () => {
    const normalized = normalizeRunSettings({ secretsUnavailable: true }, defaultSettings);
    expect(normalized.secretsUnavailable).toBe(true);
  });

  it("defaults to false when the backend does not report it", () => {
    const normalized = normalizeRunSettings({}, defaultSettings);
    expect(normalized.secretsUnavailable).toBe(false);
  });

  it("is forwarded as-is to save_run_settings, so the backend can decide not to delete a key", async () => {
    invokeMock.mockResolvedValue(undefined);
    const settings = { ...defaultSettings, secretsUnavailable: true };

    await persistRunSettings(settings);

    expect(invokeMock).toHaveBeenCalledWith("save_run_settings", { settings });
  });

  it("is set on the fallback when the load command itself fails, but not for a first-run null result", async () => {
    invokeMock.mockRejectedValueOnce(new Error("no keychain access"));
    const failed = await loadRunSettings(defaultSettings);
    expect(failed.secretsUnavailable).toBe(true);

    invokeMock.mockResolvedValueOnce(null);
    const firstRun = await loadRunSettings(defaultSettings);
    expect(firstRun.secretsUnavailable).toBeFalsy();
  });

  it("is never written to localStorage, even when the fallback save path is used", async () => {
    invokeMock.mockRejectedValue(new Error("not in tauri"));

    await persistRunSettings({ ...defaultSettings, secretsUnavailable: true });

    const persisted = localStorage.getItem("codebench.runSettings") ?? "";
    expect(persisted).not.toContain("secretsUnavailable");
  });
});

describe("color themes", () => {
  it.each(Object.keys(appearanceThemes) as AppearanceTheme[])("keeps %s and its display mode when restoring settings", theme => {
    const appearance = { ...defaultSettings.appearance, theme, colorMode: "system" as const };
    expect(normalizeRunSettings({ appearance }, defaultSettings).appearance).toMatchObject(appearance);
  });
});

describe("smallest text size", () => {
  it("keeps the saved xsmall size", () => {
    const saved = { ...defaultSettings, appearance: { ...defaultSettings.appearance, fontSize: "xsmall" as const } };
    expect(normalizeRunSettings(saved, defaultSettings).appearance.fontSize).toBe("xsmall");
  });
});

describe("thinner text", () => {
  it("keeps the saved choice", () => {
    const saved = { ...defaultSettings, appearance: { ...defaultSettings.appearance, thinText: true } };
    expect(normalizeRunSettings(saved, defaultSettings).appearance.thinText).toBe(true);
  });
});

it("preserves zero and maximum sidebar transparency and corner radii",()=>{
  for(const [glass,cornerRadius] of [[0,0],[85,20]]){
    const appearance={...defaultSettings.appearance,glass,cornerRadius};
    expect(normalizeRunSettings({appearance},defaultSettings).appearance).toMatchObject(appearance);
  }
});

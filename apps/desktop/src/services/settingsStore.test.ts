import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RunSettings } from "../types/app";
import { loadRunSettings, persistRunSettings, sanitizeSettingsForStorage } from "./settingsStore";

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
    theme: "system",
    accentColor: "indigo",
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
  resumeSessionAt: "",
  persistSession: true,
  enableFileCheckpointing: false,
  sandbox: "",
  thinking: "",
  effort: "",
  maxThinkingTokens: "",
  maxBudgetUsd: "",
  taskBudgetTotal: "200000",
  plugins: "",
  skills: "",
  settingsJson: "",
  managedSettingsJson: "",
  settingSources: "",
  promptSuggestions: false,
  includeHookEvents: false,
  debug: false,
  debugFile: "",
  extraArgs: "",
  betas: "",
  pathToClaudeCodeExecutable: "",
  executable: "",
  executableArgs: "",
  outputFormat: "",
  toolConfig: "",
  permissionPromptToolName: "",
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
          "ROOT=/Users/matrixy/project",
          "GITHUB_TOKEN=ghp_live_secret",
          "ANTHROPIC_API_KEY=sk-ant-secret",
          "SESSION=sk-looks-secret"
        ].join("\n"),
        enabled: true
      }]
    });

    expect(sanitized.mcpServers[0].env).toContain("ROOT=/Users/matrixy/project");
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
          env: "ROOT=/Users/matrixy",
          enabled: true
        }
      ],
      cwd: "/Users/matrixy/project",
      maxTurns: 7,
      permissionMode: "acceptEdits",
      additionalDirectories: "/Users/matrixy/shared\n/Users/matrixy/docs",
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
      resumeSessionAt: "message-uuid",
      persistSession: false,
      enableFileCheckpointing: true,
      sandbox: JSON.stringify({ enabled: true, autoAllowBashIfSandboxed: true }),
      thinking: JSON.stringify({ type: "adaptive" }),
      effort: "high",
      maxThinkingTokens: "4096",
      maxBudgetUsd: "2.5",
      taskBudgetTotal: "12000",
      plugins: JSON.stringify([{ type: "local", path: "/Users/matrixy/plugin" }]),
      skills: "all",
      settingsJson: JSON.stringify({ permissions: { allow: ["Read(*)"] } }),
      managedSettingsJson: JSON.stringify({ sandbox: { enabled: true } }),
      settingSources: "user,project",
      promptSuggestions: true,
      includeHookEvents: true,
      debug: true,
      debugFile: "/tmp/claude-debug.log",
      extraArgs: JSON.stringify({ verbose: null }),
      betas: "context-1m-2025-08-07",
      pathToClaudeCodeExecutable: "/usr/local/bin/claude",
      executable: "node",
      executableArgs: "--no-warnings",
      outputFormat: JSON.stringify({ type: "text" }),
      toolConfig: JSON.stringify({ askUserQuestion: { previewFormat: "html" } }),
      permissionPromptToolName: "mcp__approval__prompt",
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
    expect(settings.cwd).toBe("/Users/matrixy/project");
    expect(settings.maxTurns).toBe(7);
    expect(settings.appearance).toMatchObject({
      theme: "graphite",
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
      additionalDirectories: "/Users/matrixy/shared\n/Users/matrixy/docs",
      tools: "preset:claude_code",
      toolAliases: JSON.stringify({ Bash: "mcp__workspace__bash" }),
      agent: "planner",
      forwardSubagentText: true,
      agentProgressSummaries: true,
      continueSession: true,
      forkSession: true,
      resumeSessionAt: "message-uuid",
      persistSession: false,
      enableFileCheckpointing: true,
      effort: "high",
      maxThinkingTokens: "4096",
      maxBudgetUsd: "2.5",
      taskBudgetTotal: "12000",
      skills: "all",
      settingSources: "user,project",
      promptSuggestions: true,
      includeHookEvents: true,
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
        env: "ROOT=/Users/matrixy\nAPI_TOKEN=token-secret",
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
      cwd: "/Users/matrixy/local",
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
    expect(settings.cwd).toBe("/Users/matrixy/local");
    expect(settings.maxTurns).toBe(5);
    expect(settings.appearance).toMatchObject({
      theme: "light",
      accentColor: "green",
      fontSize: "small",
      compactMode: true
    });
  });
});

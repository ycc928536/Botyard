import { invoke } from "@tauri-apps/api/core";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AgentPicker } from "./AgentPicker";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

beforeEach(() => localStorage.removeItem("codebench.agyModels"));

describe("AgentPicker", () => {
  it("offers installed Codex inside the model panel", async () => {
    vi.mocked(invoke).mockResolvedValueOnce(["codex"]);
    const onChange = vi.fn();
    render(<AgentPicker value="sdk" standalone={false} disabled={false} onChange={onChange}/>);
    await userEvent.setup().click(await screen.findByRole("button", { name: "Codex CLI" }));
    expect(onChange).toHaveBeenCalledWith("codex");
  });

  it("keeps SDK available without a project", () => {
    render(<AgentPicker value="sdk" standalone disabled={false} onChange={vi.fn()}/>);
    expect(screen.getAllByRole("button", { name: /需关联项目/ })).toHaveLength(2);
    screen.getAllByRole("button", { name: /需关联项目/ }).forEach(button => expect(button).toBeDisabled());
    expect(screen.getByRole("button", { name: "Claude SDK" })).toBeEnabled();
  });

  it("offers installed Antigravity inside the model panel", async () => {
    vi.mocked(invoke).mockResolvedValueOnce(["codex", "agy"]);
    const onChange = vi.fn();
    render(<AgentPicker value="sdk" standalone={false} disabled={false} onChange={onChange}/>);
    await userEvent.setup().click(await screen.findByRole("button", { name: "Antigravity" }));
    expect(onChange).toHaveBeenCalledWith("agy");
  });

  it("disables Antigravity in a group chat with an explanatory note", async () => {
    vi.mocked(invoke).mockResolvedValueOnce(["codex", "agy"]);
    render(<AgentPicker value="sdk" standalone={false} team disabled={false} onChange={vi.fn()}/>);
    expect(await screen.findByRole("button", { name: /群聊暂不支持/ })).toBeDisabled();
  });
});

import { ModelSwitchDialog } from "./ModelSwitchDialog";
import { defaultRunSettings } from "../constants";

it("previews the Codex list and only changes runtime on confirmation", async () => {
  vi.mocked(invoke).mockImplementation(async command => command === "detect_agent_clis" ? ["codex"] : command === "codex_model_list" ? ["test-model"] : []);
  const user = userEvent.setup();
  const switchRuntime = vi.fn();
  const update = vi.fn();
  render(<ModelSwitchDialog settings={defaultRunSettings} runtime="sdk" standalone={false}
    onRuntimeChange={switchRuntime} onCodexChange={update} onAgyChange={vi.fn()} onChange={vi.fn()} onClose={vi.fn()} onManage={vi.fn()} />);
  await user.click(await screen.findByRole("button", { name:"Codex CLI" }));
  await user.click(await screen.findByRole("button", { name:"test-model" }));
  await user.click(screen.getByRole("button", { name:/高 high/ }));
  expect(switchRuntime).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name:"确认使用 Codex CLI" }));
  expect(update).toHaveBeenCalledWith("test-model", "high");
  expect(switchRuntime).toHaveBeenCalledWith("codex");
});

it("groups agy's model strengths into one row and confirms the picked variant", async () => {
  vi.mocked(invoke).mockImplementation(async command => {
    if (command === "detect_agent_clis") return ["codex", "agy"];
    if (command === "agy_model_list") return [
      { id: "example-model-low", name: "Example Model (Low)" },
      { id: "example-model-high", name: "Example Model (High)" }
    ];
    return [];
  });
  const user = userEvent.setup();
  const switchRuntime = vi.fn();
  const update = vi.fn();
  render(<ModelSwitchDialog settings={defaultRunSettings} runtime="sdk" standalone={false}
    onRuntimeChange={switchRuntime} onCodexChange={vi.fn()} onAgyChange={update} onChange={vi.fn()} onClose={vi.fn()} onManage={vi.fn()} />);
  await user.click(await screen.findByRole("button", { name: "Antigravity" }));
  expect(await screen.findByText("Example Model")).toBeInTheDocument();
  expect(screen.queryByText("Example Model (High)")).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Example Model 高" }));
  await user.click(screen.getByRole("button", { name: "确认使用 Antigravity" }));
  expect(update).toHaveBeenCalledWith("example-model-high");
  expect(switchRuntime).toHaveBeenCalledWith("agy");
});

describe("agy models from last time", () => {
  const save = (at: number) => localStorage.setItem("codebench.agyModels", JSON.stringify({ at, models: [
    { id: "alpha-high", name: "Alpha (High)" }, { id: "alpha-xhigh", name: "Alpha (XHigh)" },
    { id: "alpha-medium", name: "Alpha (Medium)" }, { id: "alpha-low", name: "Alpha (Low)" }, { id: "solo", name: "Solo Model" }
  ] }));
  function open(agyModel?: string) {
    const onAgyChange = vi.fn();
    render(<ModelSwitchDialog settings={defaultRunSettings} runtime="agy" agyModel={agyModel} standalone={false}
      onRuntimeChange={vi.fn()} onCodexChange={vi.fn()} onAgyChange={onAgyChange} onChange={vi.fn()} onClose={vi.fn()} onManage={vi.fn()} />);
    return { user: userEvent.setup(), onAgyChange };
  }

  it("appear at once in order of strength, and a click on the name picks medium", async () => {
    vi.mocked(invoke).mockReset().mockResolvedValue(["agy"]);
    save(Date.now());
    const { user, onAgyChange } = open();
    expect(within(screen.getByRole("group", { name: "Alpha 推理强度" })).getAllByRole("button").map(b => b.textContent)).toEqual(["低", "中", "高", "最高"]);
    expect(screen.queryByRole("group", { name: /Solo Model/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Alpha" }));
    await user.click(screen.getByRole("button", { name: "确认使用 Antigravity" }));
    expect(onAgyChange).toHaveBeenCalledWith("alpha-medium");
    expect(invoke).not.toHaveBeenCalledWith("agy_model_list");
  });

  it("stay when an old list cannot be refreshed, next to a chosen model it lacks", async () => {
    vi.mocked(invoke).mockReset().mockImplementation(async command => { if (command === "agy_model_list") throw "EOF"; return ["agy"]; });
    save(0);
    open("retired-model");
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("agy_model_list"));
    expect(screen.getByRole("button", { name: "Alpha" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "retired-model" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByText(/获取模型列表失败/)).not.toBeInTheDocument();
  });
});

it("shows the agy model list error with a retry button", async () => {
  vi.mocked(invoke).mockImplementation(async command => {
    if (command === "detect_agent_clis") return ["agy"];
    if (command === "agy_model_list") throw "Antigravity 没有返回可用模型。";
    return [];
  });
  const user = userEvent.setup();
  render(<ModelSwitchDialog settings={defaultRunSettings} runtime="sdk" standalone={false}
    onRuntimeChange={vi.fn()} onCodexChange={vi.fn()} onAgyChange={vi.fn()} onChange={vi.fn()} onClose={vi.fn()} onManage={vi.fn()} />);
  await user.click(await screen.findByRole("button", { name: "Antigravity" }));
  expect(await screen.findByText(/没有返回可用模型/)).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "重试" }));
  expect(invoke).toHaveBeenCalledWith("agy_model_list");
});

describe("models of one provider", () => {
  const settings = { ...defaultRunSettings, activeModelProfileId: "ds", modelProfiles: [
    { id: "ds", name: "DeepSeek", model: "deepseek-chat", models: ["deepseek-chat", "deepseek-reasoner"], fallbackModel: "", baseUrl: "https://api.deepseek.com/anthropic", apiKey: "k", failoverId: "glm" },
    { id: "glm", name: "GLM", model: "glm-5", fallbackModel: "", baseUrl: "https://example.test", apiKey: "k2", failoverId: "ds" }
  ] };
  function open() {
    let current = settings as typeof defaultRunSettings;
    const onClose = vi.fn();
    render(<ModelSwitchDialog settings={settings} runtime="sdk" standalone={false} onRuntimeChange={vi.fn()} onCodexChange={vi.fn()} onAgyChange={vi.fn()}
      onChange={update => { current = typeof update === "function" ? update(current) : update; }} onClose={onClose} onManage={vi.fn()} />);
    return { user: userEvent.setup(), onClose, saved: () => current };
  }

  it("switches with one click and keeps the endpoint, key and failover links", async () => {
    vi.mocked(invoke).mockResolvedValue([]);
    const { user, saved, onClose } = open();
    expect(screen.getByRole("button", { name: "deepseek-chat" })).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: "deepseek-reasoner" }));
    expect(saved().modelProfiles).toEqual([{ ...settings.modelProfiles[0], model: "deepseek-reasoner" }, settings.modelProfiles[1]]);
    expect(onClose).toHaveBeenCalled();
  });

  it("adds a model from the provider's list and uses it", async () => {
    vi.mocked(invoke).mockImplementation(async command => command === "list_models" ? ["deepseek-chat", "deepseek-v4"] : []);
    const { user, saved } = open();
    await user.click(screen.getByRole("button", { name: "＋ 添加模型" }));
    expect(invoke).toHaveBeenCalledWith("list_models", { baseUrl: "https://api.deepseek.com/anthropic", apiKey: "k" });
    await user.click(await screen.findByRole("button", { name: "deepseek-v4" }));
    expect(saved().modelProfiles[0]).toMatchObject({ model: "deepseek-v4", models: ["deepseek-chat", "deepseek-reasoner", "deepseek-v4"] });
  });

  it("accepts a typed model when the list cannot be fetched", async () => {
    vi.mocked(invoke).mockImplementation(async command => { if (command === "list_models") throw "HTTP 404"; return []; });
    const { user, saved } = open();
    await user.click(screen.getByRole("button", { name: "＋ 添加模型" }));
    expect(await screen.findByText(/获取列表失败/)).toBeInTheDocument();
    await user.type(screen.getByRole("textbox", { name: "搜索或输入模型 ID" }), "custom-1{Enter}");
    expect(saved().modelProfiles[0].model).toBe("custom-1");
  });

  it("returns the focus when adding is cancelled, so Escape can close the dialog next", async () => {
    vi.mocked(invoke).mockResolvedValue([]);
    const { user, onClose } = open();
    await user.click(screen.getByRole("button", { name: "＋ 添加模型" }));
    await user.keyboard("{Escape}");
    expect(screen.getByRole("button", { name: "＋ 添加模型" })).toHaveFocus();
    expect(onClose).not.toHaveBeenCalled();
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalled();
  });

  it("filters active models and surfaces cross-provider matches with the search box", async () => {
    vi.mocked(invoke).mockResolvedValue([]);
    const { user, saved, onClose } = open();
    const search = screen.getByRole("searchbox", { name: "搜索模型" });
    await user.type(search, "reasoner");
    expect(screen.getByRole("button", { name: "deepseek-reasoner" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "deepseek-chat" })).not.toBeInTheDocument();
    await user.clear(search);
    await user.type(search, "glm-5");
    await user.click(screen.getByRole("button", { name: "glm-5" }));
    expect(saved().activeModelProfileId).toBe("glm");
    expect(onClose).toHaveBeenCalled();
  });

  it("switches the viewed provider from the top card dropdown and picks its model", async () => {
    vi.mocked(invoke).mockResolvedValue([]);
    const { user, saved, onClose } = open();
    // Only the active provider's models are listed at rest (Mira style).
    expect(screen.queryByRole("button", { name: "glm-5" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /切换接入配置/ }));
    await user.click(screen.getByRole("menuitemradio", { name: /GLM/ }));
    expect(screen.queryByRole("button", { name: "deepseek-chat" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "glm-5" }));
    expect(saved().activeModelProfileId).toBe("glm");
    expect(onClose).toHaveBeenCalled();
  });
});

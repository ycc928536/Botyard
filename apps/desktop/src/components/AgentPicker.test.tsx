import { invoke } from "@tauri-apps/api/core";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { AgentPicker } from "./AgentPicker";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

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
    expect(screen.getAllByRole("button", { name: /需关联项目/ })).toHaveLength(1);
    screen.getAllByRole("button", { name: /需关联项目/ }).forEach(button => expect(button).toBeDisabled());
    expect(screen.getByRole("button", { name: "Claude SDK" })).toBeEnabled();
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
    onRuntimeChange={switchRuntime} onCodexChange={update} onChange={vi.fn()} onClose={vi.fn()} onManage={vi.fn()} />);
  await user.click(await screen.findByRole("button", { name:"Codex CLI" }));
  await user.click(await screen.findByRole("button", { name:"test-model" }));
  await user.click(screen.getByRole("button", { name:/高 high/ }));
  expect(switchRuntime).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name:"确认使用 Codex CLI" }));
  expect(update).toHaveBeenCalledWith("test-model", "high");
  expect(switchRuntime).toHaveBeenCalledWith("codex");
});

describe("models of one provider", () => {
  const settings = { ...defaultRunSettings, activeModelProfileId: "ds", modelProfiles: [
    { id: "ds", name: "DeepSeek", model: "deepseek-chat", models: ["deepseek-chat", "deepseek-reasoner"], fallbackModel: "", baseUrl: "https://api.deepseek.com/anthropic", apiKey: "k", failoverId: "glm" },
    { id: "glm", name: "GLM", model: "glm-5", fallbackModel: "", baseUrl: "https://example.test", apiKey: "k2", failoverId: "ds" }
  ] };
  function open() {
    let current = settings as typeof defaultRunSettings;
    const onClose = vi.fn();
    render(<ModelSwitchDialog settings={settings} runtime="sdk" standalone={false} onRuntimeChange={vi.fn()} onCodexChange={vi.fn()}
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

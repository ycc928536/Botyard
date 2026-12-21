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
    expect(screen.getByRole("button", { name: /需关联项目/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Claude SDK" })).toBeEnabled();
  });
});

import { ModelSwitchDialog } from "./ModelSwitchDialog";
import { defaultRunSettings } from "../constants";

it("previews the Codex list and only changes runtime on confirmation", async () => {
  vi.mocked(invoke).mockImplementation(async command => command === "detect_agent_clis" ? ["codex"] : ["test-model"]);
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

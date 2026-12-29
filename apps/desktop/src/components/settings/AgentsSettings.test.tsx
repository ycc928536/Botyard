import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { defaultRunSettings } from "../../constants";
import { AgentsSettings } from "./AgentsSettings";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => []) }));

it("points to the composer's model menu for choosing Codex", () => {
  render(<AgentsSettings settings={defaultRunSettings} onModels={vi.fn()} />);
  expect(screen.getByText(/在输入框的模型菜单中选择 Codex/)).toBeInTheDocument();
});

it("tells how to install and log in to Antigravity", () => {
  render(<AgentsSettings settings={defaultRunSettings} onModels={vi.fn()} />);
  expect(screen.getByText(/在终端运行 agy 登录/)).toBeInTheDocument();
});

import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import type { RunSettings } from "../../types/app";
import { describe, expect, it, vi } from "vitest";
import { defaultRunSettings } from "../../constants";
import { JsonOptions } from "./JsonOptions";
import { RunSettingsView } from "./RunSettingsView";
import { pages, type SettingsPage } from "./shared";

const view = (page: SettingsPage, settings = defaultRunSettings, onUpdate = vi.fn()) =>
  render(<RunSettingsView page={page} disabled={false} settings={settings} onUpdate={onUpdate} />);

describe("removed controls", () => {
  it.each([
    ["session", ["启用文件 Checkpoint", "恢复到消息 ID"]],
    ["debug", ["提示建议", "Hook 事件"]],
    ["advanced", ["权限提示 MCP 工具", "Skills"]]
  ] as const)("%s page no longer shows them", (page, names) => {
    view(page);
    for (const name of names) expect(screen.queryByLabelText(name)).not.toBeInTheDocument();
  });

  it("drops Output Format and Plugins from the JSON editor", () => {
    render(<JsonOptions settings={defaultRunSettings} disabled={false} onUpdate={vi.fn()} />);
    const options = screen.getAllByRole("option").map(option => option.textContent);
    expect(options.join()).not.toMatch(/Output Format|Plugins/);
  });

  it("does not list removed features in settings search text", () => {
    const text = pages.map(page => `${page.label} ${page.description} ${page.keywords}`).join(" ");
    expect(text).not.toMatch(/hook|checkpoint|检查点|权限提示|提示建议|output format/i);
  });
});

function Stateful({ page, patch, onUpdate }: { page: SettingsPage; patch?: Partial<RunSettings>; onUpdate?: (key: string, value: unknown) => void }) {
  const [settings, setSettings] = useState<RunSettings>({ ...defaultRunSettings, ...patch });
  return <>
    <RunSettingsView page={page} disabled={false} settings={settings}
      onUpdate={(key, value) => { onUpdate?.(key, value); setSettings(current => ({ ...current, [key]: value })); }} />
    <output data-testid="state">{JSON.stringify(settings)}</output>
  </>;
}
const state = () => JSON.parse(screen.getByTestId("state").textContent!) as RunSettings;
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe("run settings say what they do", () => {
  it("saves a positive integer and shows the default once cleared", () => {
    render(<Stateful page="run" />);
    type("最大轮次", "25"); expect(state().maxTurns).toBe(25);
    type("最大轮次", ""); expect(state().maxTurns).toBe(0);
    expect(screen.getByLabelText("最大轮次")).toHaveAttribute("placeholder", "默认 1000");
    expect(screen.getByLabelText("最大轮次")).toHaveValue("");
  });

  it("names the pre-approved tools and makes the read-only preset block writes", () => {
    render(<Stateful page="tools" patch={{ disallowedTools: "WebFetch, Bash" }} />);
    expect(screen.getByText("这些工具无需确认即可执行；不会限制其他工具")).toBeInTheDocument();
    press("只读预设");
    expect(state().allowedTools).toBe("Read, Glob, Grep");
    expect(state().disallowedTools).toBe("WebFetch, Bash, Edit, Write, NotebookEdit");
    expect(screen.getByLabelText("免审批工具")).toBeInTheDocument();
  });
});

it("shows the selected permission mode's explanation, the same text as the composer menu", () => {
  view("run", { ...defaultRunSettings, permissionMode: "acceptEdits" });
  expect(screen.getByText("自动接受文件修改和普通命令，删除、还原、推送等会先问你")).toBeInTheDocument();
});

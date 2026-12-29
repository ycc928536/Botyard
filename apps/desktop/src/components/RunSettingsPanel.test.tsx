import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { defaultRunSettings } from "../constants";
import type { RunSettings } from "../types/app";
import { RunSettingsPanel } from "./RunSettingsPanel";

const bots = [{ id: "a", name: "甲" }, { id: "b", name: "乙" }] as never;
const base: RunSettings = {
  ...defaultRunSettings,
  activeModelProfileId: "p1",
  modelProfiles: [
    { id: "p1", name: "主力", model: "m1", fallbackModel: "", baseUrl: "", apiKey: "sk" },
    { id: "p2", name: "备用", model: "m2", fallbackModel: "", baseUrl: "", apiKey: "sk" }
  ],
  mcpServers: [{ id: "s1", name: "files", command: "npx server", env: "", enabled: true }]
};

const client = { submit: vi.fn() } as never;

function Harness({ onClose = vi.fn() }: { onClose?: () => void }) {
  const [settings, setSettings] = useState(base);
  return <>
    <RunSettingsPanel bots={bots} client={client} settings={settings} onClose={onClose}
      onChange={updater => setSettings(current => typeof updater === "function" ? updater(current) : updater)} />
    <output data-testid="state">{JSON.stringify(settings)}</output>
  </>;
}
const state = () => JSON.parse(screen.getByTestId("state").textContent!) as RunSettings;
const click = async (name: string | RegExp, role = "button") => { await act(async () => { fireEvent.click(screen.getByRole(role, { name })); }); };
// The desktop app's confirm resolves asynchronously.
const answer = (value: boolean) => vi.spyOn(window, "confirm").mockImplementation((() => Promise.resolve(value)) as never);
const escape = async (init: object = {}) => { await act(async () => { fireEvent.keyDown(document.body, { key: "Escape", ...init }); }); };

afterEach(() => vi.restoreAllMocks());

describe("settings panel destructive actions", () => {
  it.each([[false, 2], [true, 1]])("deletes a model only after confirmation (%s)", async (ok, left) => {
    const confirm = answer(ok);
    render(<Harness />);
    await click("删除 备用");
    expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/备用.*保存的密钥会一起删除/));
    expect(state().modelProfiles).toHaveLength(left);
  });

  it.each([[false, 1], [true, 0]])("deletes an MCP server only after confirmation (%s)", async (ok, left) => {
    const confirm = answer(ok);
    render(<Harness />);
    await click("MCP", "tab");
    await click("编辑");
    await click("删除");
    expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/files.*保存的密钥会一起删除/));
    expect(state().mcpServers).toHaveLength(left);
    expect(screen.getByLabelText("MCP 名称")).toHaveValue(ok ? "" : "files");
  });

  it("copies a model without switching to it and opens the copy", async () => {
    render(<Harness />);
    await click("复制 备用");
    expect(state().activeModelProfileId).toBe("p1");
    expect(state().modelProfiles.at(-1)!.name).toBe("备用 副本");
    expect(screen.getByLabelText("编辑配置名称")).toHaveValue("备用 副本");
  });

  it("switches, adds and removes the models of one configuration on its card", async () => {
    render(<Harness />);
    const add = async (name: string) => {
      const field = screen.getByRole("textbox", { name: "搜索或输入模型 ID" });
      fireEvent.change(field, { target: { value: name } });
      await act(async () => { fireEvent.keyDown(field, { key: "Enter" }); });
    };
    await act(async () => { fireEvent.click(screen.getAllByRole("button", { name: "＋ 添加模型" })[1]!); });
    await add("m3");
    expect(state().activeModelProfileId).toBe("p2");
    expect(state().modelProfiles[1]).toMatchObject({ model: "m3", models: ["m2", "m3"], apiKey: "sk" });
    await click("m2");
    expect(state().modelProfiles[1]!.model).toBe("m2");
    await click("移除 m3");
    expect(state().modelProfiles[1]!.models).toEqual(["m2"]);
    expect(state().modelProfiles[0]!.model).toBe("m1");
  });

  it("closes only the add-model field on Escape", async () => {
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    await act(async () => { fireEvent.click(screen.getAllByRole("button", { name: "＋ 添加模型" })[0]!); });
    fireEvent.keyDown(screen.getByRole("textbox", { name: "搜索或输入模型 ID" }), { key: "Escape" });
    expect(screen.queryByRole("textbox", { name: "搜索或输入模型 ID" })).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("focuses the MCP name when editing or starting a new server", async () => {
    render(<Harness />);
    await click("MCP", "tab");
    await click("编辑");
    expect(screen.getByLabelText("MCP 名称")).toHaveFocus();
    screen.getByLabelText("MCP 启动参数").focus();
    await click("新增 MCP Server");
    expect(screen.getByLabelText("MCP 名称")).toHaveFocus();
  });
});

describe("leaving unsaved team defaults", () => {
  const dirty = async () => { await click("Bot 与群聊", "tab"); await click(/自由讨论/); };

  it("asks before switching page, closing, Escape and the backdrop", async () => {
    const confirm = answer(false);
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    await dirty();
    await click("模型", "tab");
    await click("关闭运行设置");
    await escape();
    await act(async () => { fireEvent.mouseDown(document.querySelector(".settings-center-backdrop")!); });
    expect(confirm).toHaveBeenCalledTimes(4);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("tab", { name: "Bot 与群聊" })).toHaveAttribute("aria-selected", "true");
  });

  it("leaves once confirmed", async () => {
    answer(true);
    render(<Harness />);
    await dirty();
    await click("模型", "tab");
    expect(screen.getByRole("tab", { name: "模型" })).toHaveAttribute("aria-selected", "true");
  });
});

describe("Escape", () => {
  it("closes only the innermost layer", async () => {
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    await click("编辑 备用");
    await escape();
    expect(screen.queryByRole("dialog", { name: "编辑模型配置" })).not.toBeInTheDocument();
    for (const [tab, open, dialog] of [["MCP", "浏览目录", /MCP 目录/]] as const) {
      await click(tab, "tab");
      await click(open);
      expect(screen.getByRole("dialog", { name: dialog })).toBeInTheDocument();
      await escape();
      expect(screen.queryByRole("dialog", { name: dialog })).not.toBeInTheDocument();
    }
    expect(onClose).not.toHaveBeenCalled();
    await escape({ isComposing: true });
    expect(onClose).not.toHaveBeenCalled();
    await escape();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("MCP secrets", () => {
  it("tells the user which secrets to enter again", async () => {
    const settings = { ...base, mcpServers: [{ ...base.mcpServers[0]!, env: "API_TOKEN=[redacted]" }] };
    render(<RunSettingsPanel bots={bots} client={client} settings={settings} onChange={vi.fn()} />);
    await click("MCP", "tab");
    expect(screen.getByText("密钥需要重新填写：API_TOKEN")).toBeInTheDocument();
  });
});

it("keeps existing notification preferences in General only", async () => {
  localStorage.setItem("am.notify","1");
  localStorage.setItem("am.soundNotify","0");
  render(<Harness />);
  await click("通用","tab");
  expect(screen.getByLabelText("系统通知")).toBeChecked();
  expect(screen.getByLabelText("任务提示音")).not.toBeChecked();
  fireEvent.click(screen.getByLabelText("系统通知"));
  fireEvent.click(screen.getByLabelText("任务提示音"));
  expect(localStorage.getItem("am.notify")).toBe("0");
  expect(localStorage.getItem("am.soundNotify")).toBe("1");
  await click("运行","tab");
  expect(screen.queryByLabelText("任务提示音")).toBeNull();
  localStorage.removeItem("am.notify");
  localStorage.removeItem("am.soundNotify");
});

import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { defaultRunSettings } from "../constants";
import { loadBots } from "../utils/bots";
import { BotPicker } from "./BotPicker";
import { BotSettingsTab } from "./BotSettingsTab";

const client = { submit: vi.fn() } as never;
beforeEach(() => { HTMLDialogElement.prototype.showModal = function () { this.open = true; }; });

it("offers bundled skills when creating a bot, pre-ticked by the template", () => {
  render(<BotPicker bots={[]} activeId="" disabled={false} client={client} skillsMode="default"
    onSelect={vi.fn()} onSave={vi.fn()} onSettings={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: /切换 Bot/, hidden: true }));
  fireEvent.click(screen.getByRole("button", { name: /新建 Bot/, hidden: true }));
  expect(screen.getByText("Skills · 已选 0")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /开发工程师/, hidden: true }));
  expect(screen.getByText("Skills · 已选 3")).toBeInTheDocument();
});

it.each([["自己的", false], ["内置", true]])("edits bundled skills of a %s bot and saves them only on 保存", async (_label, builtin) => {
  const bot = builtin ? loadBots().find(item => item.builtin)! : { id: "m", name: "甲", instructions: "做事", memory: "" };
  const onSave = vi.fn(async () => {});
  render(<BotSettingsTab bot={bot} bots={[bot]} settings={defaultRunSettings} client={client} disabled={false}
    onSave={onSave} onCreate={vi.fn()} onDelete={vi.fn()} onDirty={vi.fn()} />);
  fireEvent.click(screen.getByRole("checkbox", { name: "完成前验证" }));
  expect(onSave).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "保存" }));
  expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ bundledSkills: ["verify"] }));
});

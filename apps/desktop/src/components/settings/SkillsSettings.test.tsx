import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { defaultRunSettings } from "../../constants";
import type { RunSettings } from "../../types/app";
import { clearCatalogCache } from "../../services/skillMarket";
import { SkillsSettings } from "./SkillsSettings";

const runtime = vi.hoisted(() => ({ tauri: true }));
const invoke = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("../../utils/botStore", async (original) => ({ ...await original<object>(), isTauriRuntime: () => runtime.tauri }));
vi.mock("@tauri-apps/api/core", async (original) => ({ ...await original<object>(), invoke }));

beforeEach(() => { runtime.tauri = true; clearCatalogCache(); HTMLDialogElement.prototype.showModal = function () { this.open = true; }; });
afterEach(() => invoke.mockClear());

const skill = (name: string, source: "user" | "project" | "bot", more: object = {}) =>
  ({ name, source, description: `${name} 的说明`, path: `/x/${source}/${name}/SKILL.md`, ...more });
const found = [
  skill("pdf", "user", { description: "读取和合并文件" }),
  skill("release", "user"),
  skill("release", "project"),
  skill("notes", "user", { description: "", problem: "missing_description" }),
  skill("review-checklist", "bot", { description: "", problem: "missing_description", botId: "r", botName: "代码审查员" })
];
const bots = [{ id: "r", name: "代码审查员", home: "/home/bots/r" }, { id: "n", name: "没有目录" }] as never;

function setup(patch: Partial<RunSettings> = {}, control = vi.fn(async (..._args: unknown[]) => found as never), disabled = false) {
  const client = { submit: vi.fn(), control } as never;
  function Harness() {
    const [settings, setSettings] = useState<RunSettings>({ ...defaultRunSettings, ...patch });
    return <>
      <SkillsSettings bots={bots} client={client} cwd="/repo" settings={settings} disabled={disabled}
        onUpdate={(key, value) => setSettings(current => ({ ...current, [key]: value }))} />
      <output data-testid="state">{JSON.stringify(settings)}</output>
    </>;
  }
  return { control, ...render(<Harness />) };
}
const state = () => JSON.parse(screen.getByTestId("state").textContent!) as RunSettings;
const press = async (name: string) => { await act(async () => { fireEvent.click(screen.getByRole("button", { name })); }); };
const group = (name: RegExp) => screen.getByRole("group", { name });
const loaded = () => screen.findByRole("group", { name: /^个人/ });

it("lists local skills by source with counts, searching names and descriptions", async () => {
  const { control } = setup({ skillsMode: "list", skills: "openai-docs" });
  await loaded();
  expect(control).toHaveBeenCalledWith(expect.any(String), "list_skills",
    { cwd: "/repo", bots: [{ id: "r", name: "代码审查员", home: "/home/bots/r" }] });
  for (const name of [/^个人 · 3/, /^项目 · 1/, /^Bot · 1/, /^未找到 · 1/]) expect(group(name)).toBeInTheDocument();
  expect(group(/^Bot ·/)).toHaveTextContent("随 Bot 自动启用");
  expect(within(group(/^Bot ·/)).queryByRole("checkbox")).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("搜索技能"), { target: { value: "合并" } });
  expect(screen.getByText("pdf")).toBeInTheDocument();
  expect(screen.queryByText("release")).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("搜索技能"), { target: { value: "NOTES" } });
  expect(screen.getByText("notes")).toBeInTheDocument();
  expect(screen.queryByText("pdf")).not.toBeInTheDocument();
  await press("重新扫描");
  expect(control.mock.calls.filter(call => call[1] === "list_skills")).toHaveLength(2);
});

it("selects only in list mode and never clears the list", async () => {
  setup({ skillsMode: "default", skills: "" });
  await loaded();
  expect(screen.getByRole("checkbox", { name: "启用 pdf" })).toBeDisabled();
  expect(screen.queryByText("Claude 内置技能也会隐藏，除非手动加入")).not.toBeInTheDocument();
  await press("指定列表");
  expect(screen.getByText("Claude 内置技能也会隐藏，除非手动加入")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("checkbox", { name: "启用 pdf" }));
  expect(state().skills).toBe("pdf");
  fireEvent.change(screen.getByLabelText("技能名称"), { target: { value: " browser:control " } });
  await press("加入列表");
  expect(state().skills).toBe("pdf\nbrowser:control");
  expect(group(/^未找到 · 1/)).toHaveTextContent("browser:control");
  await press("全部");
  expect(state()).toMatchObject({ skillsMode: "all", skills: "pdf\nbrowser:control" });
  await press("关闭");
  await press("跟随默认");
  expect(state()).toMatchObject({ skillsMode: "default", skills: "pdf\nbrowser:control" });
});

it("keeps unknown names until removed", async () => {
  setup({ skillsMode: "list", skills: "openai-docs\npdf" });
  await loaded();
  expect(group(/^未找到 · 1/)).toHaveTextContent("本机没有这个技能");
  fireEvent.click(screen.getByRole("checkbox", { name: "启用 pdf" }));
  expect(state().skills).toBe("openai-docs");
  await press("移除 openai-docs");
  expect(state().skills).toBe("");
  expect(screen.queryByRole("group", { name: /^未找到/ })).not.toBeInTheDocument();
});

it("explains duplicates and missing descriptions", async () => {
  setup();
  await loaded();
  expect(screen.getAllByText("与另一个同名技能一起启用")).toHaveLength(2);
  expect(group(/^Bot ·/)).toHaveTextContent("代码审查员");
  expect(group(/^Bot ·/)).toHaveTextContent("缺少说明，模型看不到");
  expect(group(/^个人/)).toHaveTextContent("缺少说明，使用自定义密钥或地址时模型看不到");
});

it("warns when the chosen tools leave out Skill", async () => {
  const text = "当前的内置工具集不含 Skill，技能不会被使用";
  const first = setup({ tools: "Read, Edit" });
  await loaded();
  expect(screen.getByText(text)).toBeInTheDocument();
  first.unmount();
  const second = setup({ tools: "Read, Skill" });
  await loaded();
  expect(screen.queryByText(text)).not.toBeInTheDocument();
  second.unmount();
  setup({ tools: "preset:claude_code" });
  await loaded();
  expect(screen.queryByText(text)).not.toBeInTheDocument();
});

it("reveals the scanned file in Finder", async () => {
  setup();
  await loaded();
  await press("显示 pdf");
  expect(invoke).toHaveBeenCalledWith("reveal_skill", { path: "/x/user/pdf/SKILL.md" });
});

it("shows why a scan failed and retries", async () => {
  let scans = 0;
  const control = vi.fn(async (...args: unknown[]) => {
    if (args[1] === "list_skills" && scans++ === 0) throw new Error("sidecar 启动失败");
    return found as never;
  });
  setup({}, control);
  expect(await screen.findByRole("alert")).toHaveTextContent("sidecar 启动失败");
  await press("重试");
  await loaded();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("needs the desktop app to see local skills", async () => {
  runtime.tauri = false;
  const { control } = setup({ skillsMode: "list", skills: "pdf" });
  expect(screen.getByText("需要在桌面端查看本机技能")).toBeInTheDocument();
  expect(control).not.toHaveBeenCalled();
  expect(screen.queryByRole("group", { name: /^未找到/ })).not.toBeInTheDocument();
  expect(screen.getByLabelText("技能名称")).toBeInTheDocument();
});

const commit = "c82f95bc9d46711013adb11f692bcd915f559ce0";
const marketSkill = (name: string, source: "user" | "project", base = source === "user" ? "/home/me" : "/repo") =>
  skill(name, source, { path: `${base}/.claude/skills/${name}/SKILL.md`, repository: "anthropics/skills", commit });

/** Answers both the scan and the market; `scans` is what each following scan finds. */
function host(...scans: object[][]) {
  let scan = 0;
  return vi.fn(async (...args: unknown[]) => {
    if (args[1] === "list_skills") return { skills: scans[Math.min(scan++, scans.length - 1)] } as never;
    const { operation } = args[2] as { operation: string };
    if (operation === "catalog") return { commit, skills: [{ id: "slides", description: "d", files: [{ path: "SKILL.md", size: 1, script: false }] }] } as never;
    if (operation === "review") return { skillMd: "x", license: "none" } as never;
    if (operation === "check_removal") return { changed: [] } as never;
    if (operation === "remove") return { backup: "/backups/pdf-1" } as never;
    return {} as never;
  });
}

it("shows where a market skill came from, and offers to remove only what belongs here", async () => {
  setup({}, host([marketSkill("pdf", "user"), marketSkill("docx", "project"), marketSkill("xlsx", "project", "/parent"), skill("mine", "user")]));
  await loaded();
  expect(screen.getAllByText("anthropics/skills · c82f95b")).toHaveLength(3);
  expect(screen.getByRole("button", { name: "卸载 pdf" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "卸载 docx" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "卸载 xlsx" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "卸载 mine" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /更新/ })).not.toBeInTheDocument();
});

async function installSlides(patch: Partial<RunSettings>) {
  const control = host([], [marketSkill("slides", "user")]);
  setup(patch, control);
  await press("技能市场");
  await press("安装 slides");
  await screen.findByText("未附许可");
  await press("安装");
  return control;
}

it("rescans after installing and says when skills are off", async () => {
  const control = await installSlides({ skillsMode: "off" });
  expect(screen.getByText(/已安装 slides/)).toHaveTextContent("Skills 目前已关闭，这个技能还不会被使用");
  expect(control.mock.calls.filter(call => call[1] === "list_skills")).toHaveLength(2);
});

it("offers to add an installed skill to the list", async () => {
  await installSlides({ skillsMode: "list", skills: "other" });
  await press("加入列表 slides");
  expect(state().skills).toBe("other\nslides");
  expect(screen.queryByRole("button", { name: "加入列表 slides" })).not.toBeInTheDocument();
});

async function removeFrom(skills: object[], label: string) {
  setup({ skillsMode: "list", skills: "pdf\nother" }, host(skills, []));
  await loaded().catch(() => screen.findByRole("group", { name: /^项目/ }));
  await press(label);
  await screen.findByText("没有改动过，会直接删除");
  await act(async () => { fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "卸载" })); });
}

it("drops a removed skill from the list and reports the backup", async () => {
  await removeFrom([marketSkill("pdf", "user")], "卸载 pdf");
  expect(screen.getByText("已卸载 pdf，改动过的内容在 /backups/pdf-1")).toBeInTheDocument();
  expect(state().skills).toBe("other");
});

it("keeps the name in the list while another skill still has it", async () => {
  await removeFrom([marketSkill("pdf", "user"), skill("pdf", "project")], "卸载 pdf");
  expect(state().skills).toBe("pdf\nother");
});

it("cannot install or remove while a conversation is running", async () => {
  setup({}, host([marketSkill("pdf", "project")]), true);
  await screen.findByRole("group", { name: /^项目/ });
  expect(screen.getByRole("button", { name: "卸载 pdf" })).toBeDisabled();
  await press("技能市场");
  expect(screen.getByRole("button", { name: "安装 slides" })).toBeDisabled();
});

it("lists the bundled skills first, ticking them only in list mode", async () => {
  setup({ skillsMode: "default", skills: "" });
  await loaded();
  const bundled = group(/^Botyard 自带 · 7/);
  expect(screen.getAllByRole("group").filter(node => /^(Botyard|个人|项目)/.test(node.getAttribute("aria-label") ?? ""))[0]).toBe(bundled);
  expect(bundled).toHaveTextContent("obra/superpowers（改编）");
  expect(bundled).toHaveTextContent("Apache-2.0");
  expect(screen.getByText("普通对话关联项目后可以使用全部；机器人只使用自己勾选的")).toBeInTheDocument();
  expect(screen.getByRole("checkbox", { name: "启用 系统化排错" })).toBeDisabled();
  await press("指定列表");
  expect(screen.getByText("没有关联项目的对话只能使用方法类，最多 3 个")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("checkbox", { name: "启用 系统化排错" }));
  expect(state().skills).toBe("botyard:debugging");
  expect(screen.queryByRole("group", { name: /^未找到/ })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("checkbox", { name: "启用 系统化排错" }));
  expect(state().skills).toBe("");
});

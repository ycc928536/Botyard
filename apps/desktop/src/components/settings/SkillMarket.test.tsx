import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearCatalogCache } from "../../services/skillMarket";
import { SkillMarket } from "./SkillMarket";

const runtime = vi.hoisted(() => ({ tauri: true }));
vi.mock("../../utils/botStore", async original => ({ ...await original<object>(), isTauriRuntime: () => runtime.tauri }));

const commit = "c82f95bc9d46711013adb11f692bcd915f559ce0";
const entry = (id: string, description = `${id} in English`) => ({ id, description, files: [{ path: "SKILL.md", size: 10, script: false }] });
const catalog = { commit, skills: [entry("canvas-design"), entry("docx"), entry("new-one", "Makes origami"), entry("pdf"), entry("silent", "")] };
const installed = (dir: string, source: "user" | "project", more: object = {}) => ({
  name: "other-name", description: "", source,
  path: `${source === "user" ? "/home/me/.claude" : "/repo/.claude"}/skills/${dir}/SKILL.md`, ...more
});

beforeEach(() => { runtime.tauri = true; clearCatalogCache(); HTMLDialogElement.prototype.showModal = function () { this.open = true; }; });
afterEach(() => vi.useRealTimers());

function setup(props: Partial<Parameters<typeof SkillMarket>[0]> = {}, control = vi.fn(async (..._: unknown[]) => catalog as never)) {
  render(<SkillMarket client={{ submit: vi.fn(), control } as never} cwd="/repo" installed={[]} onInstalled={vi.fn()} {...props} />);
  return control;
}
const row = (id: string) => screen.getByRole("article", { name: id });

it("says it is reading GitHub and may take a while", async () => {
  setup({}, vi.fn(() => new Promise<never>(() => {})));
  expect(screen.getByRole("status")).toHaveTextContent("正在从 GitHub 读取官方目录，可能需要十几秒…");
});

it("lists the official skills with Chinese summaries, else the English one", async () => {
  setup();
  expect(await screen.findByText("官方仓库 anthropics/skills · 5 个")).toBeInTheDocument();
  expect(row("pdf")).toHaveTextContent("读取、合并、拆分");
  expect(row("new-one")).toHaveTextContent("Makes origami");
  expect(row("silent")).toHaveTextContent("没能读取说明");
});

it("searches ids, summaries and English descriptions without asking again", async () => {
  const control = setup();
  await screen.findByRole("article", { name: "pdf" });
  const search = (value: string) => fireEvent.change(screen.getByLabelText("搜索市场技能"), { target: { value } });
  const shown = () => screen.queryAllByRole("article").map(node => node.getAttribute("aria-label"));
  search("CANVAS"); expect(shown()).toEqual(["canvas-design"]);
  search("表格"); expect(shown()).toContain("pdf");
  search("origami"); expect(shown()).toEqual(["new-one"]);
  search("pdf in english"); expect(shown()).toEqual(["pdf"]);
  search("zzz"); expect(screen.getByText("没有匹配的技能")).toBeInTheDocument();
  expect(control).toHaveBeenCalledTimes(1);
});

it("tells installed from a same-named folder by directory, and keeps offering a free place", async () => {
  setup({ installed: [
    installed("slides", "user", { repository: "anthropics/skills", commit }),
    installed("mail", "user"),
    installed("mail", "project"),
    installed("canvas-design", "project", { repository: "anthropics/skills", commit }),
    { ...installed("new-one", "project"), path: "/parent/.claude/skills/new-one/SKILL.md" }
  ] }, vi.fn(async (..._: unknown[]) => ({ commit, skills: ["canvas-design", "mail", "new-one", "slides"].map(id => entry(id)) }) as never));
  await screen.findByRole("article", { name: "slides" });
  expect(row("slides")).toHaveTextContent("已安装 · 个人");
  expect(within(row("slides")).getByRole("button", { name: "安装 slides" })).toBeInTheDocument();
  expect(row("mail")).toHaveTextContent("同名冲突 · 个人");
  expect(row("mail")).toHaveTextContent("同名冲突 · 当前项目");
  expect(within(row("mail")).queryByRole("button")).not.toBeInTheDocument();
  expect(row("canvas-design")).toHaveTextContent("已安装 · 当前项目");
  expect(row("new-one")).not.toHaveTextContent("同名冲突");
});

it("shows why loading failed and retries", async () => {
  const control = vi.fn().mockRejectedValueOnce(new Error("无法连接 GitHub，请检查网络")).mockResolvedValue(catalog);
  setup({}, control);
  expect(await screen.findByRole("alert")).toHaveTextContent("无法连接 GitHub，请检查网络");
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "重试" })); });
  expect(row("pdf")).toBeInTheDocument();
});

it("needs the desktop app", () => {
  runtime.tauri = false;
  const control = setup();
  expect(screen.getByText("需要在桌面端使用技能市场")).toBeInTheDocument();
  expect(control).not.toHaveBeenCalled();
});

it("cannot install while a conversation is running", async () => {
  setup({ disabled: true });
  await screen.findByRole("article", { name: "pdf" });
  expect(screen.getByRole("button", { name: "安装 canvas-design" })).toBeDisabled();
});

it("does not offer to install what already ships with the app, but still shows an earlier install", async () => {
  setup({ installed: [installed("frontend-design", "user", { repository: "anthropics/skills", commit })] },
    vi.fn(async (..._: unknown[]) => ({ commit, skills: [entry("frontend-design")] }) as never));
  await screen.findByRole("article", { name: "frontend-design" });
  expect(row("frontend-design")).toHaveTextContent("Botyard 已自带");
  expect(row("frontend-design")).toHaveTextContent("已安装 · 个人");
  expect(within(row("frontend-design")).queryByRole("button")).not.toBeInTheDocument();
});

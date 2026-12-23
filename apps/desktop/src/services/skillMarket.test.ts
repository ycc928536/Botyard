import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { officialSkillSummaries } from "../data/officialSkills";
import { clearCatalogCache, loadCatalog } from "./skillMarket";

const catalog = { commit: "a".repeat(40), skills: [] };
const setup = (control = vi.fn(async (..._: unknown[]) => catalog as never)) => ({ control, client: { submit: vi.fn(), control } as never });
const minutes = (count: number) => vi.advanceTimersByTime(count * 60_000);

beforeEach(() => { vi.useFakeTimers(); clearCatalogCache(); });
afterEach(() => vi.useRealTimers());

it("asks once within ten minutes", async () => {
  const { control, client } = setup();
  await expect(loadCatalog(client)).resolves.toEqual(catalog);
  expect(control).toHaveBeenCalledWith(expect.any(String), "skill_market", { operation: "catalog" });
  minutes(9);
  await loadCatalog(client);
  expect(control).toHaveBeenCalledTimes(1);
  minutes(2);
  await loadCatalog(client);
  expect(control).toHaveBeenCalledTimes(2);
});

it("refreshes at most once a minute", async () => {
  const { control, client } = setup();
  await loadCatalog(client);
  await loadCatalog(client, { refresh: true });
  expect(control).toHaveBeenCalledTimes(1);
  minutes(1.1);
  await loadCatalog(client, { refresh: true });
  expect(control).toHaveBeenCalledTimes(2);
});

it("does not keep a failure, and shares one request", async () => {
  const control = vi.fn<(..._: unknown[]) => Promise<never>>()
    .mockRejectedValueOnce(new Error("断网")).mockResolvedValue(catalog as never);
  const { client } = setup(control);
  await expect(loadCatalog(client)).rejects.toThrow("断网");
  await Promise.all([loadCatalog(client), loadCatalog(client)]);
  expect(control).toHaveBeenCalledTimes(2);
});

it("rejects an answer that is not a catalog", async () => {
  await expect(loadCatalog(setup(vi.fn(async () => [] as never)).client)).rejects.toThrow("官方目录数据异常");
});

it("describes all nineteen official skills and says which act on their own", () => {
  expect(Object.keys(officialSkillSummaries).sort()).toEqual([
    "academy-guide", "algorithmic-art", "brand-guidelines", "canvas-design", "claude-api", "discernment-nudge", "doc-coauthoring",
    "docx", "frontend-design", "internal-comms", "mcp-builder", "pdf", "pptx", "skill-creator", "slack-gif-creator",
    "theme-factory", "web-artifacts-builder", "webapp-testing", "xlsx"
  ]);
  for (const id of ["academy-guide", "discernment-nudge", "claude-api"]) expect(officialSkillSummaries[id]).toContain("自动");
});

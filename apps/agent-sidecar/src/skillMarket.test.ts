import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SidecarCommand, SidecarEnvelope } from "@app/protocol";

import { createAsyncInput } from "./asyncInput.js";
import { COMMIT, fakeGitHub, skillMd } from "./fakeGitHub.testHelper.js";
import { RunManager, type ClaudeQuery } from "./runManager.js";
import type { ClaudeQueryFunction } from "./runner.js";
import { skillMarket } from "./skillMarket.js";

let cwd: string;
beforeEach(async () => { cwd = await mkdtemp(path.join(tmpdir(), "botyard-dispatch-")); });
afterEach(async () => {
  vi.unstubAllGlobals();
  await rm(cwd, { recursive: true, force: true });
});

const files = { "skills/pdf/SKILL.md": skillMd("pdf") };
const place = () => ({ scope: "project", cwd });
const id = () => ({ id: "pdf", commit: COMMIT });

describe("market operations", () => {
  it("handles all seven", async () => {
    vi.stubGlobal("fetch", fakeGitHub(files).fetcher);
    const jobId = randomUUID();
    await expect(skillMarket({ operation: "catalog" })).resolves.toMatchObject({ commit: COMMIT, skills: [{ id: "pdf" }] });
    await expect(skillMarket({ operation: "review", ...id() })).resolves.toEqual({ skillMd: skillMd("pdf"), license: "none" });
    await expect(skillMarket({ operation: "install", jobId, ...id(), place: place() }))
      .resolves.toMatchObject({ path: expect.stringContaining("SKILL.md") });
    await expect(skillMarket({ operation: "progress", jobId })).resolves.toBeNull();
    await expect(skillMarket({ operation: "cancel", jobId })).resolves.toBe(false);
    await expect(skillMarket({ operation: "check_removal", id: "pdf", place: place() })).resolves.toEqual({ changed: [] });
    await expect(skillMarket({ operation: "remove", id: "pdf", place: place() })).resolves.toEqual({});
  });

  it.each<[string, object]>([
    ["an extra field", { operation: "catalog", repository: "other/repo" }],
    ["a missing field", { operation: "review", id: "pdf" }],
    ["a wrong type", { operation: "progress", jobId: 1 }],
    ["a repository on install", { operation: "install", jobId: "j", id: "pdf", commit: COMMIT, place: { scope: "user" }, repository: "x/y" }],
    ["a path on the user place", { operation: "check_removal", id: "pdf", place: { scope: "user", cwd: "/x" } }],
    ["a project without cwd", { operation: "remove", id: "pdf", place: { scope: "project" } }],
    ["an extra place field", { operation: "remove", id: "pdf", place: { scope: "project", cwd: "/x", path: "/y" } }]
    ,["a search from the old market", { query: "pdf" }],
    ["an unknown operation", { operation: "update", id: "pdf" }]
  ])("rejects %s", async (_, request) => {
    await expect(skillMarket(request)).rejects.toThrow("无效的技能操作");
  });
});

describe("through the run manager", () => {
  const control = (requestId: string, payload: object): SidecarCommand =>
    ({ type: "control", runId: "market", requestId, action: "skill_market", payload: payload as never });
  /** Downloads that only end when the install is cancelled. */
  const stuck = () => fakeGitHub(files, { before: (_, signal) => new Promise<void>((_, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason));
  }) });

  async function installing() {
    const github = stuck();
    vi.stubGlobal("fetch", github.fetcher);
    const envelopes: SidecarEnvelope[] = [];
    const output = createAsyncInput<unknown>();
    let options: Parameters<ClaudeQueryFunction>[0]["options"];
    const query = Object.assign(output, { close: () => output.close() }) as unknown as ClaudeQuery;
    const manager = new RunManager({ query: args => { options = args.options; return query; }, emit: e => void envelopes.push(e) });
    const jobId = randomUUID();
    await manager.handle(control("install", { operation: "install", jobId, ...id(), place: place() }));
    await vi.waitFor(() => expect(github.urls.some(url => url.includes("raw."))).toBe(true));
    const result = (requestId: string) => envelopes.find(e => e.type === "control_result" && e.requestId === requestId);
    return { manager, envelopes, jobId, result, options: () => options! };
  }

  it("answers progress, cancel and another conversation's approval during an install", async () => {
    const { manager, envelopes, jobId, result, options } = await installing();
    await manager.handle({ type: "start", runId: "chat", userMessageId: randomUUID(), request: { id: "r", prompt: "p", cwd } });
    const decision = options().canUseTool("Write", {});
    const asked = await vi.waitFor(() => {
      const found = envelopes.find(e => e.type === "event" && e.event.type === "approval_request");
      expect(found).toBeDefined();
      return found as Extract<SidecarEnvelope, { type: "event" }>;
    });
    await manager.handle({ type: "approval_decision", runId: "chat", approvalId: (asked.event as { approvalId: string }).approvalId, behavior: "allow" });
    await expect(decision).resolves.toMatchObject({ behavior: "allow" });

    await manager.handle(control("progress", { operation: "progress", jobId }));
    await vi.waitFor(() => expect(result("progress")).toMatchObject({ result: { done: 0, total: 1 } }));
    expect(result("install")).toBeUndefined();
    await manager.handle(control("cancel", { operation: "cancel", jobId }));
    await vi.waitFor(() => expect(result("cancel")).toMatchObject({ result: true }));
    await vi.waitFor(() => expect(envelopes.some(e => JSON.stringify(e).includes("已取消安装"))).toBe(true));
    await manager.handle({ type: "shutdown" });
  });

  it("cancels installs on shutdown and waits for the cleanup", async () => {
    const { manager } = await installing();
    await manager.handle({ type: "shutdown" });
    expect(await readdir(path.join(cwd, ".claude"))).toEqual(["skills"]);
    expect(await readdir(path.join(cwd, ".claude", "skills"))).toEqual([]);
  });
});

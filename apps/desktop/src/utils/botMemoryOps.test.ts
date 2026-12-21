import { addFact, MEMORY_HEADER } from "@app/protocol";
import { beforeEach, describe, expect, it } from "vitest";
import { localBotStore } from "./botStore";
import { addMemoryLine, deleteMemoryLine, loadMemoryView, pinMemoryLine, undoLastMemoryChange } from "./botMemoryOps";

const id = "qa";

beforeEach(async () => {
  const memory = ["甲", "乙", "丙"].reduce((md, fact) => addFact(md, fact, "2026-12-18").md, MEMORY_HEADER);
  localStorage.setItem("codebench.bots.v1", JSON.stringify([{ id, name: "测试员", instructions: "x", memory }]));
});

describe("memory operations", () => {
  it("lists rows newest first with their source", async () => {
    await localBotStore.writeFile(id, "memory/.journal.jsonl",
      JSON.stringify({ id: "j1", ts: "t", op: "add", source: "bot", line: "- 2026-12-18 丙" }) + "\n");
    const view = await loadMemoryView(id);
    expect(view.rows.map(row => [row.body, row.source])).toEqual([["丙", "bot"], ["乙", "user"], ["甲", "user"]]);
    expect(view.undoable?.id).toBe("j1");
  });

  it("deletes a line, journals it, and undoes the deletion once", async () => {
    await deleteMemoryLine(id, 1);
    expect((await loadMemoryView(id)).rows.map(row => row.body)).toEqual(["丙", "甲"]);
    expect(await undoLastMemoryChange(id)).toBe(true);
    expect((await loadMemoryView(id)).rows.map(row => row.body)).toEqual(["丙", "乙", "甲"]);
    expect(await undoLastMemoryChange(id)).toBe(false);
  });

  it("pins and undoes a pin; stale indexes are rejected", async () => {
    await pinMemoryLine(id, 2);
    expect((await loadMemoryView(id)).rows.map(row => row.body)).toEqual(["甲", "丙", "乙"]);
    await undoLastMemoryChange(id);
    expect((await loadMemoryView(id)).rows.map(row => row.body)).toEqual(["丙", "乙", "甲"]);
    await expect(deleteMemoryLine(id, 9)).rejects.toThrow(/已经不存在/);
  });
});

it("adds user memories with undo", async () => {
  await addMemoryLine(id,"默认使用中文");
  expect((await loadMemoryView(id)).rows[0]).toMatchObject({body:"默认使用中文",source:"user"});
  expect(await undoLastMemoryChange(id)).toBe(true);
  expect((await loadMemoryView(id)).rows).toHaveLength(3);
});

it("reviews duplicate and old facts without merging case-sensitive project paths",async()=>{
  const {reviewMemory,cleanMemory}=await import("./botMemoryOps");
  const md="# Memory\n\n- 2026-12-18 [项目：/A] 用 pnpm\n- 2025-01-01 [项目：/A] 用 pnpm。\n- 2025-01-01 [项目：/a] 用 pnpm\n- 2024-02-10 旧约定\n";
  await localBotStore.writeFile(id,"MEMORY.md",md);
  const rows=reviewMemory((await loadMemoryView(id)).rows,Date.parse("2026-12-20"));
  expect(rows.map(row=>row.duplicate?.index)).toEqual([undefined,0,undefined,undefined]);
  expect(rows.filter(row=>row.old)).toHaveLength(3);
  await cleanMemory(id,rows,new Set([1,3]));
  expect((await loadMemoryView(id)).rows.map(row=>row.index)).toEqual([0,1]);
  await undoLastMemoryChange(id);
  expect(await localBotStore.readFile(id,"MEMORY.md")).toEqual(md);
  await addMemoryLine(id,"另一条新约定");
  await expect(cleanMemory(id,rows,new Set([1]))).rejects.toThrow(/已更新/);
  expect((await loadMemoryView(id)).rows).toHaveLength(5);
});

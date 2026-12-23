import { expect, it, vi } from "vitest";
import { liveSummary, type RunState } from "../types/app";
import { createStreamBatch } from "./streamBatch";

it("batches 10,000 fragments with no loss or duplicate final answer", () => {
  let state: RunState = {events: [], transcript: [], status:"running", approval:"pending", expandedFiles:false, changedFiles:[]};
  const commit = vi.fn((reduce: (state: RunState) => RunState) => { state = reduce(state); });
  const batch = createStreamBatch(commit, "需求分析工程师");
  const fragments = Array.from({length:10000}, (_, i) => String(i) + " ");
  for (const text of fragments) batch.push({type:"text_delta",text});
  batch.push({type:"result",subtype:"success",result:fragments.join("")});
  batch.flush();
  expect(state.transcript).toHaveLength(1);
  expect(state.transcript[0]).toMatchObject({text:fragments.join(""),author:"需求分析工程师"});
  expect(state.events).toHaveLength(500);
  expect(state[liveSummary]?.stats.total).toBe(10001);
  expect(commit).toHaveBeenCalledTimes(80);
});

it("flushes sparse tokens by timer and places tool events after pending text", () => {
  vi.useFakeTimers();
  let state: RunState = {events: [], transcript: [], status:"running", approval:"pending", expandedFiles:false, changedFiles:[]};
  const batch = createStreamBatch(reduce => { state = reduce(state); });
  batch.push({type:"text_delta",text:"前"});
  vi.advanceTimersByTime(32);
  expect(state.transcript[0].text).toBe("前");
  batch.push({type:"text_delta",text:"后"});
  batch.push({type:"tool_start",name:"Read",toolUseId:"read-1"});
  expect(state.transcript.map(message => message.text)).toEqual(["前后",expect.stringContaining("Read")]);
});

it("keeps sub-agent text apart from the main reply", () => {
  let state: RunState = {events: [], transcript: [], status:"running", approval:"pending", expandedFiles:false, changedFiles:[]};
  const batch = createStreamBatch(reduce => { state = reduce(state); }, "Claude");
  batch.push({type:"text_delta",text:"主一"});
  batch.push({type:"text_delta",text:"子甲",parentToolUseId:"a"});
  batch.push({type:"text_delta",text:"子乙",parentToolUseId:"b"});
  batch.push({type:"text_delta",text:"主二"});
  batch.push({type:"text_delta",text:"续"});
  batch.push({type:"result",subtype:"success",result:"主二续"});
  batch.flush();
  expect(state.transcript.map(row => [row.text, row.author, !!row.subagent])).toEqual([
    ["主一", "Claude", false], ["子甲", "子 Agent", true], ["子乙", "子 Agent", true], ["主二续", "Claude", false]
  ]);
});

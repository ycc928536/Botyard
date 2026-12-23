/**
 * Real SDK and CLI against a local fake model: which permission modes actually let a command run.
 * No network beyond 127.0.0.1, a throwaway HOME and config dir, and a fake key.
 */
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type { ClaudeAgentEvent, PermissionMode, SidecarEnvelope } from "@app/protocol";

import { RunManager } from "./runManager.js";

const root = mkdtempSync(join(tmpdir(), "botyard-permissions-"));
let server: Server;
let baseUrl: string;
/** Set per test: the command the fake model asks for, and a gate to hold its first answer. */
let script = { command: "true", gate: Promise.resolve(), asked: () => {} };

function reply(response: ServerResponse, block: Record<string, unknown>, stream: boolean) {
  const toolUse = block.type === "tool_use";
  const message = {
    id: "msg_" + randomUUID(), type: "message", role: "assistant", model: "claude-sonnet-4-5",
    stop_reason: toolUse ? "tool_use" : "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 },
  };
  if (!stream) {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ ...message, content: [block] }));
    return;
  }
  response.writeHead(200, { "content-type": "text/event-stream" });
  const send = (type: string, data: object) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  send("message_start", { message: { ...message, content: [], stop_reason: null } });
  send("content_block_start", { index: 0, content_block: toolUse ? { ...block, input: {} } : { type: "text", text: "" } });
  send("content_block_delta", {
    index: 0,
    delta: toolUse ? { type: "input_json_delta", partial_json: JSON.stringify(block.input) } : { type: "text_delta", text: block.text },
  });
  send("content_block_stop", { index: 0 });
  send("message_delta", { delta: { stop_reason: message.stop_reason, stop_sequence: null }, usage: { output_tokens: 1 } });
  send("message_stop", {});
  response.end();
}

beforeAll(async () => {
  server = createServer((request, response) => {
    let body = "";
    request.on("data", chunk => { body += chunk; });
    request.on("end", async () => {
      if (!request.url?.startsWith("/v1/messages") || request.url.includes("count_tokens")) {
        response.writeHead(200, { "content-type": "application/json" });
        response.end("{\"input_tokens\":1}");
        return;
      }
      const data = JSON.parse(body) as { stream?: boolean; tools?: { name: string }[]; messages: { content: unknown }[] };
      const answered = JSON.stringify(data.messages).includes("\"tool_result\"");
      if (answered || !data.tools?.some(tool => tool.name === "Bash")) {
        reply(response, { type: "text", text: "done" }, !!data.stream);
        return;
      }
      const current = script;
      current.asked();
      await current.gate;
      reply(response, { type: "tool_use", id: "toolu_" + randomUUID(), name: "Bash", input: { command: current.command } }, !!data.stream);
    });
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  // Nothing from the developer's own Claude setup may reach the CLI.
  for (const key of Object.keys(process.env)) {
    if (/^(ANTHROPIC|CLAUDE)|_proxy$/i.test(key)) vi.stubEnv(key, undefined);
  }
  vi.stubEnv("HOME", root);
  vi.stubEnv("CLAUDE_CONFIG_DIR", join(root, "config"));
  vi.stubEnv("CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", "1");
});

afterAll(async () => {
  vi.unstubAllEnvs();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
  rmSync(root, { recursive: true, force: true });
});

function childProcesses() {
  try {
    return execFileSync("pgrep", ["-P", String(process.pid), "-f", "claude"]).toString().trim().split("\n");
  } catch {
    return [];
  }
}

async function run(start: PermissionMode, switchTo?: PermissionMode) {
  const cwd = mkdtempSync(join(root, "work-"));
  const marker = join(cwd, "ran");
  let release = () => {};
  let asked = () => {};
  const firstRequest = new Promise<void>(resolve => { asked = resolve; });
  script = { command: `touch ${marker}`, gate: switchTo ? new Promise<void>(resolve => { release = resolve; }) : Promise.resolve(), asked };

  const events: ClaudeAgentEvent[] = [];
  let approvals = 0;
  let finished = () => {};
  let switched = () => {};
  const done = new Promise<void>(resolve => { finished = resolve; });
  const controlled = new Promise<void>(resolve => { switched = resolve; });
  const manager: RunManager = new RunManager({
    emit: (envelope: SidecarEnvelope) => {
      if (envelope.type === "control_result" || envelope.type === "control_error") switched();
      if (envelope.type !== "event") return;
      events.push(envelope.event);
      if (envelope.event.type === "approval_request") {
        approvals++;
        void manager.handle({ type: "approval_decision", runId: "run", approvalId: envelope.event.approvalId, behavior: "deny" });
      }
      if (envelope.event.type === "result" || envelope.event.type === "error") finished();
    },
  });
  try {
    await manager.handle({
      type: "start", runId: "run", userMessageId: randomUUID(),
      request: { id: "request", prompt: "go", cwd, apiKey: "sk-fake", baseUrl, model: "claude-sonnet-4-5", maxTurns: 4, permissionMode: start },
    });
    if (switchTo) {
      await firstRequest;
      // Guards the residue check below: it must be able to see a running CLI.
      expect(childProcesses()).not.toEqual([]);
      await manager.handle({ type: "control", runId: "run", requestId: "c", action: "set_permission_mode", payload: { mode: switchTo } });
      await controlled;
      release();
    }
    await done;
  } finally {
    release();
    await manager.handle({ type: "shutdown" });
  }
  await vi.waitFor(() => expect(childProcesses()).toEqual([]), { timeout: 10_000, interval: 200 });
  return { approvals, ran: existsSync(marker), events };
}

describe("permission modes against the real SDK", () => {
  it.each([
    ["default asks first", "default", undefined, 1, false],
    ["dontAsk refuses from the start", "dontAsk", undefined, 0, false],
    ["dontAsk refuses after a live switch", "default", "dontAsk", 0, false],
    ["bypass runs from the start", "bypassPermissions", undefined, 0, true],
    ["bypass runs after a live switch", "default", "bypassPermissions", 0, true],
    ["switching from dontAsk back to default asks", "dontAsk", "default", 1, false],
  ] as const)("%s", async (_name, start, switchTo, approvals, ran) => {
    const result = await run(start, switchTo);
    expect({ approvals: result.approvals, ran: result.ran }).toEqual({ approvals, ran });
  }, 60_000);
});

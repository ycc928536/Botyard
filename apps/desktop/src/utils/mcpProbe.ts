import { Command } from "@tauri-apps/plugin-shell";

export type McpProbeResult = {
  ok: boolean;
  toolCount: number;
  error?: string;
  stderr?: string;
};

const PROBE_TIMEOUT_MS = 12_000;

function encodeMessage(object: unknown): string {
  const json = JSON.stringify(object);
  const bytes = new TextEncoder().encode(json).length;
  return `Content-Length: ${bytes}\r\n\r\n${json}`;
}

/**
 * Incremental parser for MCP stdio framing:
 * `Content-Length: N\r\n\r\n{json}` messages delimited by length.
 */
function createFramingParser(onMessage: (message: Record<string, unknown>) => void) {
  let buffer = "";

  return {
    push(chunk: string) {
      buffer += chunk;
      while (true) {
        const headerEnd = buffer.indexOf("\r\n\r\n");
        if (headerEnd === -1) break;

        const header = buffer.slice(0, headerEnd);
        const lengthMatch = /Content-Length:\s*(\d+)/i.exec(header);
        if (!lengthMatch) break;

        const length = Number.parseInt(lengthMatch[1], 10);
        const bodyStart = headerEnd + 4;
        if (buffer.length < bodyStart + length) break;

        const body = buffer.slice(bodyStart, bodyStart + length);
        buffer = buffer.slice(bodyStart + length);

        try {
          onMessage(JSON.parse(body) as Record<string, unknown>);
        } catch {
          // ignore non-JSON frames
        }
      }
    }
  };
}

type Child = { write(data: string): Promise<void>; kill(): Promise<void> };

export async function probeMcpServer(input: {
  command: string;
  args: string[];
  env?: Record<string, string>;
}): Promise<McpProbeResult> {
  const result: McpProbeResult = { ok: false, toolCount: 0 };
  let child: Child | undefined;
  let done = false;
  const stderrLines: string[] = [];
  let finish: () => void = () => {};

  const parser = createFramingParser((message) => {
    if (message.error) {
      result.error = typeof message.error === "string"
        ? message.error
        : JSON.stringify(message.error).slice(0, 400);
      return;
    }
    if (message.id === 1 && message.result) {
      // initialize acknowledged → notify + list tools
      void child?.write(encodeMessage({ jsonrpc: "2.0", method: "notifications/initialized" }));
      void child?.write(encodeMessage({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }));
    }
    if (message.id === 2 && message.result && Array.isArray((message.result as { tools?: unknown[] }).tools)) {
      result.ok = true;
      result.toolCount = ((message.result as { tools: unknown[] }).tools).length;
    }
    if (result.ok || result.error) finish();
  });

  return new Promise<McpProbeResult>((resolve) => {
    finish = () => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      try {
        void child?.kill();
      } catch {
        // ignore
      }
      if (!result.ok) result.stderr = stderrLines.slice(-3).join(" ").slice(0, 300) || undefined;
      resolve(result);
    };

    const timer = window.setTimeout(() => {
      if (!done) {
        result.error = result.error ?? `连接超时（${PROBE_TIMEOUT_MS / 1000}s 内未完成 MCP 握手）`;
        finish();
      }
    }, PROBE_TIMEOUT_MS);

    const command = Command.create(input.command, input.args, { env: input.env ?? {} });
    command.stdout.on("data", (chunk: string) => {
      parser.push(chunk);
    });
    command.stderr.on("data", (chunk: string) => {
      const text = chunk.trim();
      if (text) stderrLines.push(text);
    });
    command.on("error", (message: string) => {
      if (!done) {
        result.error = message;
        finish();
      }
    });
    command.on("close", () => {
      if (!done && !result.ok) {
        result.error = result.error ?? "进程已退出，未完成 MCP 握手（命令可能拼错或依赖未安装）";
        finish();
      }
    });

    command.spawn().then((spawned) => {
      child = spawned;
      void child.write(encodeMessage({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2024-11-05",
          capabilities: {},
          clientInfo: { name: "agentmatrix", version: "0.1.0" }
        }
      }));
    }).catch((error: unknown) => {
      if (!done) {
        result.error = error instanceof Error ? error.message : String(error);
        finish();
      }
    });
  });
}

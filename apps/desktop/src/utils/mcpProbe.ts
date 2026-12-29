import { invoke } from "@tauri-apps/api/core";
import { unknownErrorMessage } from "../services/agentClient";

export type McpProbeResult = {
  ok: boolean;
  toolCount: number;
  error?: string;
};

/** Starts the server once, natively, and asks which tools it has. */
export async function probeMcpServer(input: {
  command: string;
  args: string[];
  env?: Record<string, string>;
}): Promise<McpProbeResult> {
  try {
    return await invoke<McpProbeResult>("probe_mcp_server", { command: input.command, args: input.args, env: input.env ?? {} });
  } catch (error) {
    return { ok: false, toolCount: 0, error: unknownErrorMessage(error, "检测失败") };
  }
}

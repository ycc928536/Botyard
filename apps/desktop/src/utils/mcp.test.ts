import { describe, expect, it } from "vitest";
import { mcpServersForSdk, redactedEnvKeys } from "./mcp";

const server = { id: "s1", name: "gh", command: "npx gh", env: "API_TOKEN=[redacted]\nROOT=/tmp", enabled: true };

describe("MCP secrets that were never restored", () => {
  it("never sends the placeholder to the server", () => {
    expect(mcpServersForSdk([server])!.gh).toMatchObject({ env: { ROOT: "/tmp" } });
    expect(mcpServersForSdk([{ ...server, env: "API_TOKEN=[redacted]" }])!.gh).not.toHaveProperty("env");
  });

  it("names the keys that need to be entered again", () => {
    expect(redactedEnvKeys(server.env)).toEqual(["API_TOKEN"]);
  });
});

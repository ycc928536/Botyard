import { riskyCommand } from "@app/protocol";

const COMMAND_TOOL_RE = /^(?:bash|shell|terminal|exec|command|local_shell)$/i;
const SHELL_CHAIN_RE = /[;&|`$<>]|\n/;
const MULTI_WORD_BINARIES = new Set(["git", "pnpm", "npm", "yarn", "cargo", "docker", "kubectl", "gh", "python", "python3", "uv", "go"]);

/** Interpreters and launchers that can run arbitrary code: the full command must match, never just the binary name. */
const FULL_MATCH_BINARIES = new Set([
  "python", "python3", "node", "deno", "bun", "ruby", "perl", "php",
  "osascript", "sh", "bash", "zsh", "npx", "pnpx", "uvx", "env", "xargs", "make", "ssh",
]);

/** `binary subcommand` pairs that run arbitrary code and so need the full command, not a two-token prefix. */
const RUN_SUBCOMMANDS: Record<string, Set<string>> = {
  uv: new Set(["run"]),
  go: new Set(["run"]),
  cargo: new Set(["run"]),
  pnpm: new Set(["exec", "dlx", "run"]),
  npm: new Set(["exec", "run"]),
  docker: new Set(["run", "exec"]),
  kubectl: new Set(["exec"]),
};

const ASSIGNMENT_RE = /^[A-Za-z_]\w*=/;

const baseName = (token: string) => token.slice(token.lastIndexOf("/") + 1);

/**
 * Produces a conservative session-allowlist key for an approval request.
 * Compound shell commands (pipes, chains, subshells, redirects) intentionally return undefined
 * so they always require explicit confirmation, as do commands riskyCommand flags.
 */
export function approvalSignature(toolName?: string, input?: unknown): string | undefined {
  if (!toolName?.trim()) return undefined;
  const name = toolName.trim();
  if (!COMMAND_TOOL_RE.test(name)) return name;

  const record = input && typeof input === "object" && !Array.isArray(input)
    ? (input as Record<string, unknown>)
    : undefined;
  const command = typeof record?.command === "string"
    ? record.command.trim()
    : typeof record?.CommandLine === "string"
      ? record.CommandLine.trim()
      : "";
  if (!command || SHELL_CHAIN_RE.test(command)) return undefined;
  if (riskyCommand(command)) return undefined;

  const tokens = command.split(/\s+/).filter(Boolean);
  const first = tokens[0];
  if (!first || first.startsWith("-")) return undefined;

  if (ASSIGNMENT_RE.test(first)) return `${name}:${command}`;

  const binary = baseName(first);
  if (FULL_MATCH_BINARIES.has(binary)) return `${name}:${command}`;

  if (MULTI_WORD_BINARIES.has(binary) && tokens[1]) {
    if (tokens[1].startsWith("-")) return `${name}:${command}`;
    if (RUN_SUBCOMMANDS[binary]?.has(tokens[1])) return `${name}:${command}`;
    return `${name}:${first} ${tokens[1]}`;
  }
  return `${name}:${first}`;
}

export function approvalSignatureLabel(signature: string): string {
  const idx = signature.indexOf(":");
  return idx >= 0 ? signature.slice(idx + 1) : signature;
}

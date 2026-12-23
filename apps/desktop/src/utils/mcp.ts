import type { McpServerConfig } from "../types/app";
import type { ClaudeMcpServerConfig } from "@app/protocol";

/**
 * Parse a command line string into { command, args } with quote support.
 * Shared between App.tsx (SDK submission) and RunSettingsPanel.tsx (UI editing).
 */
export function parseMcpCommandLine(commandLine: string): { command: string; args: string[] } | undefined {
  const parts: string[] = [];
  let current = "";
  let quote: "\"" | "'" | undefined;

  for (let index = 0; index < commandLine.length; index += 1) {
    const char = commandLine[index];
    if (quote) {
      if (char === quote) {
        quote = undefined;
      } else {
        current += char;
      }
      continue;
    }

    if (char === "\"" || char === "'") {
      quote = char;
      continue;
    }

    if (/\s/.test(char)) {
      if (current) {
        parts.push(current);
        current = "";
      }
      continue;
    }

    current += char;
  }

  if (current) {
    parts.push(current);
  }

  return parts.length > 0 ? { command: parts[0], args: parts.slice(1) } : undefined;
}

export function quoteCommandPart(value: string): string {
  if (!value) return "\"\"";
  if (!/[\s"'\\]/.test(value)) return value;
  return `"${value.replaceAll("\\", "\\\\").replaceAll("\"", "\\\"")}"`;
}

export function formatMcpCommand(command: string, argsText: string): string {
  const args = argsText
    .split(/\r?\n/)
    .map((value) => value.trim())
    .filter(Boolean)
    .map(quoteCommandPart);

  return [quoteCommandPart(command.trim()), ...args].join(" ").trim();
}

/** What the settings database holds in place of a secret that is not in the keychain. */
const REDACTED = "[redacted]";

/** Keys whose secret was lost and has to be typed again. */
export function redactedEnvKeys(envText: string): string[] {
  return envText.split(/\r?\n/).flatMap((line) => {
    const separatorIndex = line.indexOf("=");
    return separatorIndex > 0 && line.slice(separatorIndex + 1).trim() === REDACTED ? [line.slice(0, separatorIndex).trim()] : [];
  });
}

export function parseMcpEnv(envText: string): Record<string, string> | undefined {
  const env = Object.fromEntries(
    envText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .flatMap((line): Array<[string, string]> => {
        const separatorIndex = line.indexOf("=");
        if (separatorIndex <= 0) return [];
        const key = line.slice(0, separatorIndex).trim();
        if (!key || line.slice(separatorIndex + 1).trim() === REDACTED) return [];
        return [[key, line.slice(separatorIndex + 1)]];
      })
  );

  return Object.keys(env).length > 0 ? env : undefined;
}

export function invalidEnvLines(envText: string): string[] {
  return envText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((line) => {
      const separatorIndex = line.indexOf("=");
      return separatorIndex <= 0 || !line.slice(0, separatorIndex).trim();
    });
}

export function mcpServersForSdk(
  servers: McpServerConfig[]
): Record<string, ClaudeMcpServerConfig> | undefined {
  const entries = servers.flatMap((server): Array<[string, ClaudeMcpServerConfig]> => {
    if (!server.enabled) return [];
    const parsedCommand = parseMcpCommandLine(server.command);
    if (!parsedCommand) return [];
    const env = parseMcpEnv(server.env);
    return [[server.name, {
      type: "stdio",
      command: parsedCommand.command,
      ...(parsedCommand.args.length > 0 ? { args: parsedCommand.args } : {}),
      ...(env ? { env } : {})
    }]];
  });

  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

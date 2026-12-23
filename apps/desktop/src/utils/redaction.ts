const SECRET_KEY_FRAGMENTS = [
  "TOKEN",
  "SECRET",
  "PASSWORD",
  "CREDENTIAL",
  "AUTHORIZATION",
  "PRIVATE_KEY",
  "PRIVATEKEY",
  "ACCESS_KEY",
  "ACCESSKEY",
  "API_KEY",
  "APIKEY"
];

const SECRET_VALUE_PREFIXES = ["sk-", "sk-ant-", "sk_ant_", "ghp_", "github_pat_"];

/**
 * Canonical secret-key detection shared by settings persistence and audit redaction.
 * Keep in sync with `is_secret_key` in src-tauri/src/settings_store.rs.
 */
export function isSecretKeyName(key: string): boolean {
  const normalized = key.toUpperCase();
  return SECRET_KEY_FRAGMENTS.some((fragment) => normalized.includes(fragment))
    || normalized === "AUTH"
    || normalized.endsWith("_AUTH")
    || normalized === "PASS"
    || normalized.endsWith("_PASS");
}

/**
 * Canonical secret-value detection shared by settings persistence and audit redaction.
 * Keep in sync with `is_secret_value` in src-tauri/src/settings_store.rs.
 */
export function isSecretValue(value: string): boolean {
  const trimmed = value.trim();
  return SECRET_VALUE_PREFIXES.some((prefix) => trimmed.startsWith(prefix))
    || trimmed.toLowerCase().includes("bearer ");
}

const REDACTED = "[已隐藏]";

/** Hides secret-looking values (tokens, keys, passwords) from free-form text such as a Bash command or approval summary. */
export function redactSecrets(text: string): string {
  let result = text;

  // Bearer/Basic authorization scheme values.
  result = result.replace(/\b(Bearer|Basic)\s+(\S+)/gi, (_match, scheme: string) => `${scheme} ${REDACTED}`);

  // Userinfo credentials embedded in a URL: scheme://user:password@host
  result = result.replace(/:\/\/([^/\s:@]+):([^/\s@]+)@/g, (_match, user: string) => `://${user}:${REDACTED}@`);

  // JSON-style "key":"value", where value may contain escaped quotes.
  result = result.replace(/"([A-Za-z0-9_-]+)"\s*:\s*"((?:\\.|[^"\\])*)"/g, (match, key: string) =>
    isSecretKeyName(key) ? `"${key}":"${REDACTED}"` : match);

  // key="value with spaces" / key='value with spaces'
  result = result.replace(/\b([A-Za-z_][A-Za-z0-9_-]*)\s*[:=]\s*"([^"]*)"/g, (match, key: string) =>
    isSecretKeyName(key.replace(/-/g, "_")) ? `${key}=${REDACTED}` : match);
  result = result.replace(/\b([A-Za-z_][A-Za-z0-9_-]*)\s*[:=]\s*'([^']*)'/g, (match, key: string) =>
    isSecretKeyName(key.replace(/-/g, "_")) ? `${key}=${REDACTED}` : match);

  // CLI flag secret value: --flag value or --flag=value
  result = result.replace(/(--[A-Za-z][A-Za-z0-9-]*)[\s=](\S+)/g, (match, flag: string) =>
    isSecretKeyName(flag.replace(/^--/, "").replace(/-/g, "_")) ? `${flag}=${REDACTED}` : match);

  // Bare key=value or colon-separated key: value (env vars, CLI headers)
  result = result.replace(/\b([A-Za-z_][A-Za-z0-9_-]*)\s*[:=]\s*(\S+)/g, (match, key: string) =>
    isSecretKeyName(key.replace(/-/g, "_")) ? `${key}=${REDACTED}` : match);

  result = result.replace(
    /\b(sk-ant-[\w-]+|sk-[\w-]+|ghp_\w+|github_pat_\w+)\b/g,
    REDACTED
  );

  return result;
}

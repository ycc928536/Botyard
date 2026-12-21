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

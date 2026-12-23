import { describe, expect, it } from "vitest";
import { redactSecrets } from "./redaction";

describe("redactSecrets", () => {
  it("hides an env-style key=value secret", () => {
    const result = redactSecrets("API_TOKEN=abc123 pnpm x");
    expect(result).not.toContain("abc123");
    expect(result).toContain("API_TOKEN=[已隐藏]");
  });

  it("hides a Bearer authorization value", () => {
    const result = redactSecrets('-H "Authorization: Bearer abc.def"');
    expect(result).not.toContain("abc.def");
  });

  it("hides a CLI flag secret value", () => {
    const result = redactSecrets("--api-key foo");
    expect(result).not.toContain("foo");
  });

  it("hides a JSON-style secret value", () => {
    const result = redactSecrets('{"password":"p"}');
    expect(result).not.toContain('"p"');
  });

  it("hides a bare secret-looking token", () => {
    const result = redactSecrets("token is ghp_abcdef123456");
    expect(result).not.toContain("ghp_abcdef123456");
  });

  it("returns non-secret text unchanged", () => {
    expect(redactSecrets("pnpm test")).toBe("pnpm test");
  });

  it("hides a CLI flag secret value in --flag=value form", () => {
    const result = redactSecrets("tool --api-key=foo1");
    expect(result).not.toContain("foo1");
  });

  it("hides a colon-separated header secret value", () => {
    const result = redactSecrets('curl -H "x-api-key: abc9"');
    expect(result).not.toContain("abc9");
  });

  it("hides a Basic authorization value, not just Bearer", () => {
    const result = redactSecrets("Authorization: Basic Zm9v");
    expect(result).not.toContain("Zm9v");
  });

  it("hides userinfo credentials embedded in a URL", () => {
    const result = redactSecrets("https://u:pw7@h.com/x");
    expect(result).not.toContain("pw7");
  });

  it("hides a double-quoted secret value containing spaces", () => {
    const result = redactSecrets('PASSWORD="a b1 c2" run');
    expect(result).not.toContain("b1 c2");
  });

  it("hides a single-quoted secret value containing spaces", () => {
    const result = redactSecrets("TOKEN='x y8'");
    expect(result).not.toContain("x y8");
  });
});

import { describe, expect, it } from "vitest";
import { highlightCode } from "./highlight";

describe("highlightCode", () => {
  it("highlights a known language and marks keywords", () => {
    const html = highlightCode("const a = 1", "ts");
    expect(html).toContain("hljs-keyword");
  });

  it("supports common aliases", () => {
    for (const lang of ["tsx", "js", "jsx", "sh", "zsh", "py", "rs", "yml"]) {
      expect(highlightCode("x", lang)).not.toBeUndefined();
    }
  });

  it("returns undefined for an unknown or missing language", () => {
    expect(highlightCode("x = 1", "cobol")).toBeUndefined();
    expect(highlightCode("x = 1")).toBeUndefined();
  });

  it("escapes HTML so a malicious snippet never becomes a real element when inserted into the DOM", () => {
    const html = highlightCode('<img src=x onerror=alert(1)>', "html");
    expect(html).toBeDefined();
    expect(html).not.toContain("<img");
    const div = document.createElement("div");
    div.innerHTML = html!;
    expect(div.querySelector("img")).toBeNull();
  });

  it("does not highlight text over 50,000 characters", () => {
    const long = "a".repeat(50001);
    expect(highlightCode(long, "ts")).toBeUndefined();
  });

  it("round-trips through copy as the original, unhighlighted text", () => {
    const original = "const a = 1;";
    const html = highlightCode(original, "ts")!;
    const div = document.createElement("div");
    div.innerHTML = html;
    expect(div.textContent).toBe(original);
  });
});

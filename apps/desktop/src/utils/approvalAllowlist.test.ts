import { describe, expect, it } from "vitest";
import { approvalSignature, approvalSignatureLabel } from "./approvalAllowlist";

describe("approvalAllowlist", () => {
  it("builds safe command prefixes and rejects compound/chained shell commands", () => {
    expect(approvalSignature("Bash", { command: "pnpm test -- --run" })).toBe("Bash:pnpm test");
    expect(approvalSignature("Bash", { command: "git status -s" })).toBe("Bash:git status");
    expect(approvalSignature("Bash", { command: "rg TODO src/" })).toBe("Bash:rg");
    expect(approvalSignature("Bash", { command: "pnpm test && rm -rf /tmp/x" })).toBeUndefined();
    expect(approvalSignature("Bash", { command: "echo hi | sh" })).toBeUndefined();
    expect(approvalSignature("Bash", { command: "echo $(whoami)" })).toBeUndefined();
    expect(approvalSignature("Edit", { file_path: "a.ts" })).toBe("Edit");
    expect(approvalSignatureLabel("Bash:pnpm test")).toBe("pnpm test");
  });

  it("never signs a risky command, so it can never be auto-approved for the session", () => {
    expect(approvalSignature("Bash", { command: "rm a.txt" })).toBeUndefined();
    expect(approvalSignature("Bash", { command: "rm -rf src" })).toBeUndefined();
    expect(approvalSignature("Bash", { command: "git push" })).toBeUndefined();
    expect(approvalSignature("Bash", { command: "git push --force" })).toBeUndefined();
    expect(approvalSignature("Bash", { command: "sudo ls" })).toBeUndefined();
  });

  it("matches the full command for interpreters and code-running launchers", () => {
    expect(approvalSignature("Bash", { command: "python script.py" })).toBe("Bash:python script.py");
    expect(approvalSignature("Bash", { command: "python3 -c 'print(1)'" })).toBe("Bash:python3 -c 'print(1)'");
    expect(approvalSignature("Bash", { command: "node index.js" })).toBe("Bash:node index.js");
    expect(approvalSignature("Bash", { command: "deno run app.ts" })).toBe("Bash:deno run app.ts");
    expect(approvalSignature("Bash", { command: "bun run app.ts" })).toBe("Bash:bun run app.ts");
    expect(approvalSignature("Bash", { command: "ruby script.rb" })).toBe("Bash:ruby script.rb");
    expect(approvalSignature("Bash", { command: "perl script.pl" })).toBe("Bash:perl script.pl");
    expect(approvalSignature("Bash", { command: "php script.php" })).toBe("Bash:php script.php");
    expect(approvalSignature("Bash", { command: "osascript -e 'beep'" })).toBe("Bash:osascript -e 'beep'");
    expect(approvalSignature("Bash", { command: "sh -c 'echo hi'" })).toBe("Bash:sh -c 'echo hi'");
    expect(approvalSignature("Bash", { command: "bash script.sh" })).toBe("Bash:bash script.sh");
    expect(approvalSignature("Bash", { command: "zsh script.sh" })).toBe("Bash:zsh script.sh");
    expect(approvalSignature("Bash", { command: "npx cowsay hi" })).toBe("Bash:npx cowsay hi");
    expect(approvalSignature("Bash", { command: "pnpx cowsay hi" })).toBe("Bash:pnpx cowsay hi");
    expect(approvalSignature("Bash", { command: "uvx ruff check" })).toBe("Bash:uvx ruff check");
    expect(approvalSignature("Bash", { command: "env FOO=1 node x.js" })).toBe("Bash:env FOO=1 node x.js");
    expect(approvalSignature("Bash", { command: "xargs -n1 echo" })).toBe("Bash:xargs -n1 echo");
    expect(approvalSignature("Bash", { command: "make build" })).toBe("Bash:make build");
    expect(approvalSignature("Bash", { command: "ssh host ls" })).toBe("Bash:ssh host ls");
    expect(approvalSignature("Bash", { command: "/usr/bin/python3 script.py" })).toBe("Bash:/usr/bin/python3 script.py");
  });

  it("matches the full command for run/exec-style subcommands of multi-word binaries", () => {
    expect(approvalSignature("Bash", { command: "uv run script.py" })).toBe("Bash:uv run script.py");
    expect(approvalSignature("Bash", { command: "go run main.go" })).toBe("Bash:go run main.go");
    expect(approvalSignature("Bash", { command: "cargo run" })).toBe("Bash:cargo run");
    expect(approvalSignature("Bash", { command: "pnpm exec jest" })).toBe("Bash:pnpm exec jest");
    expect(approvalSignature("Bash", { command: "pnpm dlx cowsay hi" })).toBe("Bash:pnpm dlx cowsay hi");
    expect(approvalSignature("Bash", { command: "pnpm run build" })).toBe("Bash:pnpm run build");
    expect(approvalSignature("Bash", { command: "npm exec cowsay" })).toBe("Bash:npm exec cowsay");
    expect(approvalSignature("Bash", { command: "npm run build" })).toBe("Bash:npm run build");
    expect(approvalSignature("Bash", { command: "docker run alpine" })).toBe("Bash:docker run alpine");
    expect(approvalSignature("Bash", { command: "docker exec x ls" })).toBe("Bash:docker exec x ls");
    expect(approvalSignature("Bash", { command: "kubectl exec pod -- ls" })).toBe("Bash:kubectl exec pod -- ls");
    // Non-run subcommands keep the existing two-token prefix behaviour.
    expect(approvalSignature("Bash", { command: "pnpm test -- --run" })).toBe("Bash:pnpm test");
    expect(approvalSignature("Bash", { command: "git status -s" })).toBe("Bash:git status");
  });

  it("matches the full command when a multi-word binary's second token is an option, or when prefixed by an assignment", () => {
    expect(approvalSignature("Bash", { command: "git -C x status" })).toBe("Bash:git -C x status");
    expect(approvalSignature("Bash", { command: "FOO=1 git push" })).toBeUndefined();
    expect(approvalSignature("Bash", { command: "FOO=1 pnpm test" })).toBe("Bash:FOO=1 pnpm test");
  });
});

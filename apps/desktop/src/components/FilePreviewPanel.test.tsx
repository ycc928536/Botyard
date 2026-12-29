// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FilePreviewPanel } from "./FilePreviewPanel";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

describe("FilePreviewPanel", () => {
  beforeEach(() => { invoke.mockReset(); });
  afterEach(cleanup);

  const open = () => render(<FilePreviewPanel cwd="/repo" fileRef={{ path: "Dialect.java", line: 2 }} onClose={() => {}} />);

  it("shows the resolved path, numbered lines and marks the target line", async () => {
    invoke.mockResolvedValue({ path: "src/db/Dialect.java", content: "class A {\n  int b;\n}\n" });
    const { container } = open();
    await screen.findByText("Dialect.java");
    expect(invoke).toHaveBeenCalledWith("read_referenced_file", { cwd: "/repo", path: "Dialect.java" });
    expect(container.querySelector(".file-preview-crumbs")!.textContent).toBe("src/db/Dialect.java");
    expect(container.querySelector(".file-preview-gutter")!.textContent).toBe("123");
    expect(container.querySelector(".file-preview-gutter [aria-current]")!.textContent).toBe("2");
    expect(container.querySelector(".file-preview-code")!.textContent).toBe("class A {\n  int b;\n}");
    expect(container.querySelector(".file-preview-code .hljs-keyword")).not.toBeNull();
  });

  it("shows why a file could not be read", async () => {
    invoke.mockRejectedValue("未找到文件：Dialect.java");
    open();
    expect((await screen.findByRole("alert")).textContent).toContain("未找到文件：Dialect.java");
  });

  it("shows why IDEA could not open it", async () => {
    invoke.mockImplementation((command: string) => command === "open_in_editor"
      ? Promise.reject("未找到 IntelliJ IDEA") : Promise.resolve({ path: "Dialect.java", content: "x" }));
    open();
    fireEvent.click(screen.getByRole("button", { name: "在 IDEA 中打开" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("未找到 IntelliJ IDEA"));
  });

  it("opens the path read in this conversation, falling back to the name search when it moved", async () => {
    invoke.mockImplementation((_: string, args: { path: string }) => args.path === "/repo/gone/Dialect.java"
      ? Promise.reject("未找到文件") : Promise.resolve({ path: "src/Dialect.java", content: "x" }));
    const { container } = render(<FilePreviewPanel cwd="/repo" fileRef={{ path: "Dialect.java", knownPath: "/repo/gone/Dialect.java" }} onClose={() => {}} />);
    await waitFor(() => expect(container.querySelector(".file-preview-crumbs")!.textContent).toBe("src/Dialect.java"));
    expect(invoke.mock.calls.map(call => call[1].path)).toEqual(["/repo/gone/Dialect.java", "Dialect.java"]);
    fireEvent.click(screen.getByRole("button", { name: "在 IDEA 中打开" }));
    expect(invoke).toHaveBeenLastCalledWith("open_in_editor", expect.objectContaining({ path: "src/Dialect.java" }));
  });

  it("renders live sandboxed HTML preview by default and switches cleanly to source view", async () => {
    invoke.mockResolvedValue({ path: "demo/pomodoro.html", content: "<!doctype html><h1>Pomodoro</h1>" });
    const onQuoteFile = vi.fn();
    const { container } = render(
      <FilePreviewPanel cwd="/repo" fileRef={{ path: "demo/pomodoro.html" }} onQuoteFile={onQuoteFile} />
    );
    await screen.findByText("pomodoro.html");
    const iframe = container.querySelector("iframe.file-preview-iframe");
    expect(iframe).not.toBeNull();
    expect(iframe).toHaveAttribute("sandbox", "allow-scripts");
    expect(iframe?.getAttribute("src")).toContain("data:text/html;charset=utf-8,");

    fireEvent.click(screen.getByRole("button", { name: "源码" }));
    expect(container.querySelector(".file-preview-code")).not.toBeNull();
    expect(container.querySelector("iframe.file-preview-iframe")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "引用" }));
    expect(onQuoteFile).toHaveBeenCalledWith("demo/pomodoro.html");
  });

  it("renders Markdown and SVG files in preview mode with safe tags", async () => {
    invoke.mockResolvedValueOnce({ path: "docs/guide.md", content: "## Hello\n\n**World**" });
    const { rerender, container } = render(<FilePreviewPanel cwd="/repo" fileRef={{ path: "docs/guide.md" }} />);
    await screen.findByRole("heading", { name: "Hello" });
    expect(screen.getByText("World").tagName).toBe("STRONG");

    invoke.mockResolvedValueOnce({ path: "assets/logo.svg", content: "<svg xmlns='http://www.w3.org/2000/svg'><circle r='5'/></svg>" });
    rerender(<FilePreviewPanel cwd="/repo" fileRef={{ path: "assets/logo.svg" }} />);
    await screen.findByText("logo.svg");
    const img = container.querySelector("img.file-preview-svg");
    expect(img).not.toBeNull();
    expect(img?.getAttribute("src")).toContain("data:image/svg+xml;charset=utf-8,");
  });
});

import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TerminalDrawer } from "./TerminalDrawer";
import { useTerminalSession } from "../hooks/useTerminalSession";

const invoke = vi.hoisted(() => vi.fn());
const listeners = vi.hoisted(() => new Map<string, (event: { payload: unknown }) => void>());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn((event: string, handler: (event: { payload: unknown }) => void) => {
    listeners.set(event, handler);
    return Promise.resolve(() => listeners.delete(event));
  })
}));

function emit(event: "terminal_output" | "terminal_exit", payload: unknown) {
  listeners.get(event)?.({ payload });
}

afterEach(() => {
  invoke.mockReset();
  listeners.clear();
});

function Harness({ open }: { open: boolean }) {
  const session = useTerminalSession();
  return open ? <TerminalDrawer cwd="/repo" session={session} onClose={() => {}} /> : null;
}

function ToggleableHarness() {
  const session = useTerminalSession();
  const [open, setOpen] = useState(true);
  return (
    <>
      <button onClick={() => setOpen(current => !current)}>toggle</button>
      {open && <TerminalDrawer cwd="/repo" session={session} onClose={() => setOpen(false)} />}
    </>
  );
}

describe("TerminalDrawer", () => {
  it("executes workspace commands and displays stdout, exit code and history", async () => {
    invoke.mockResolvedValue({ stdout: "M src/App.tsx\n", stderr: "", exitCode: 0, durationMs: 42, cwd: "/repo" });
    render(<Harness open />);

    const input = screen.getByLabelText("终端命令输入");
    fireEvent.change(input, { target: { value: "git status -s" } });
    fireEvent.submit(input.closest("form")!);

    expect(await screen.findByText("M src/App.tsx")).toBeVisible();
    expect(invoke).toHaveBeenCalledWith("run_workspace_command", { cwd: "/repo", command: "git status -s" });
    expect(screen.getByText("42ms")).toBeVisible();

    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(input).toHaveValue("git status -s");
  });

  it("keeps a still-running command's output and status, and the ability to stop it, across closing and reopening the drawer", async () => {
    (window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {};
    invoke.mockResolvedValue(undefined);
    render(<ToggleableHarness />);

    const input = screen.getByLabelText("终端命令输入");
    fireEvent.change(input, { target: { value: "sleep 30" } });
    fireEvent.submit(input.closest("form")!);
    expect(await screen.findByText("运行中")).toBeVisible();

    // The runId is generated internally; re-derive it from the invoke call args.
    const runId = invoke.mock.calls.find(call => call[0] === "start_workspace_command")?.[1]?.runId as string;
    emit("terminal_output", { runId, stream: "stdout", chunk: "still working...\n" });
    expect(await screen.findByText(/still working/)).toBeVisible();

    // Close the drawer while the command is still running.
    fireEvent.click(screen.getByText("toggle"));
    expect(screen.queryByLabelText("终端命令输入")).toBeNull();

    // Reopen it: the running status, accumulated output and stop control must still be there.
    fireEvent.click(screen.getByText("toggle"));
    expect(await screen.findByText("运行中")).toBeVisible();
    expect(screen.getByText(/still working/)).toBeVisible();
    expect(screen.getAllByText("停止").length).toBeGreaterThan(0);

    delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  });

  it("shows a command's final result on reopen when it finished while the drawer was closed", async () => {
    (window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {};
    invoke.mockResolvedValue(undefined);
    render(<ToggleableHarness />);

    const input = screen.getByLabelText("终端命令输入");
    fireEvent.change(input, { target: { value: "echo done" } });
    fireEvent.submit(input.closest("form")!);
    const runId = invoke.mock.calls.find(call => call[0] === "start_workspace_command")?.[1]?.runId as string;
    await screen.findByText("运行中");

    fireEvent.click(screen.getByText("toggle"));
    emit("terminal_exit", { runId, exitCode: 0, durationMs: 7 });

    fireEvent.click(screen.getByText("toggle"));
    expect(await screen.findByText("0")).toBeVisible();
    expect(screen.getByText("7ms")).toBeVisible();

    delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  });

  it("only calls focus() on the input while it is enabled when a Tauri-backed command finishes", async () => {
    (window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {};
    invoke.mockResolvedValue(undefined);
    render(<Harness open />);

    const input = screen.getByLabelText("终端命令输入") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "sleep 1" } });
    fireEvent.submit(input.closest("form")!);
    await screen.findByText("运行中");
    expect(input).toBeDisabled();

    // Record every focus() call from this point on, along with whether the input was disabled
    // at that exact moment — a call made while still disabled is a no-op in a real browser.
    const disabledAtFocusCall: boolean[] = [];
    const focusSpy = vi.spyOn(input, "focus").mockImplementation(function (this: HTMLInputElement) {
      disabledAtFocusCall.push(this.disabled);
    });

    const runId = invoke.mock.calls.find(call => call[0] === "start_workspace_command")?.[1]?.runId as string;
    emit("terminal_exit", { runId, exitCode: 0, durationMs: 5 });
    await screen.findByLabelText("终端命令输入").then(el => expect(el).not.toBeDisabled());

    expect(disabledAtFocusCall.length).toBeGreaterThan(0);
    expect(disabledAtFocusCall.every(wasDisabled => !wasDisabled)).toBe(true);

    focusSpy.mockRestore();
    delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  });

  it("never focuses the input while inactive, even when the directory changes or a command finishes", async () => {
    (window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {};
    invoke.mockResolvedValue(undefined);
    function InactiveHarness() {
      const session = useTerminalSession();
      return <TerminalDrawer cwd="/repo" session={session} active={false} onClose={() => {}} />;
    }
    render(<InactiveHarness />);
    const input = screen.getByLabelText("终端命令输入") as HTMLInputElement;
    const focusSpy = vi.spyOn(input, "focus");

    fireEvent.change(input, { target: { value: "echo hi" } });
    fireEvent.submit(input.closest("form")!);
    await screen.findByText("运行中");
    const runId = invoke.mock.calls.find(call => call[0] === "start_workspace_command")?.[1]?.runId as string;
    emit("terminal_exit", { runId, exitCode: 0, durationMs: 1 });
    await screen.findByText("0");

    expect(focusSpy).not.toHaveBeenCalled();
    focusSpy.mockRestore();
    delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  });
});

it("leaves the title and close button to the panel and preserves Escape", () => {
  render(<ToggleableHarness />);
  expect(screen.queryByText("内置终端")).toBeNull();
  expect(screen.queryByLabelText("关闭内置终端")).toBeNull();
  fireEvent.keyDown(screen.getByLabelText("终端命令输入"), { key: "Escape" });
  expect(screen.queryByLabelText("终端命令输入")).toBeNull();
});

it.each([true, false])("distinguishes user cancellation from an abnormal exit (stop %s)", async stop => {
  vi.stubGlobal("__TAURI_INTERNALS__", {});
  try {
    invoke.mockResolvedValue(undefined);
    render(<Harness open />);
    fireEvent.click(screen.getByText("ls -la"));
    await screen.findByText("运行中");
    const runId = invoke.mock.calls.find(call => call[0] === "start_workspace_command")![1].runId;
    if (stop) fireEvent.click(screen.getAllByText("停止")[0]);
    emit("terminal_exit", { runId, exitCode: -1, durationMs: 5 });
    expect(await screen.findByText(stop ? "已停止" : "退出 -1")).toBeVisible();
  } finally { vi.unstubAllGlobals(); }
});

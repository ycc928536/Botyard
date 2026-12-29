import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { ShareChat } from "./ShareChat";
import { chatMessages, serializeChat } from "../utils/chatExport";
import { chatPdf, pdfFromPages } from "../utils/chatPdf";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../utils/botStore", () => ({ isTauriRuntime: () => true }));

const items = [
  { id: "a", tone: "user" as const, text: "你好", contextReferences: ["/private/file"] },
  { id: "b", tone: "tool" as const, text: "internal" },
  { id: "c", author: "成员", text: "<script>1</script>" }
];

it("shares only selected messages and keeps selection on save cancellation", async () => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  vi.mocked(invoke).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  const onDismiss = vi.fn();
  render(<ShareChat messages={items} onDismiss={onDismiss} />);
  fireEvent.click(screen.getByTitle("分享聊天记录"));
  fireEvent.click(screen.getByText("选择消息（2/2）"));
  fireEvent.click(screen.getByText("取消全选"));
  expect(screen.getByText("导出")).toBeDisabled();
  fireEvent.click(screen.getAllByRole("checkbox")[0]);
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "Markdown" } });
  fireEvent.click(screen.getByText("导出"));
  await screen.findByText("导出");
  expect(onDismiss).not.toHaveBeenCalled();
  // Raw bytes, not a JSON number array: a long PDF would otherwise quadruple on the way over.
  expect(invoke).toHaveBeenCalledWith("save_chat_export",
    new TextEncoder().encode("# 聊天记录\n\n## 我\n\n你好\n"), { headers: { "x-ext": "md" } });
  fireEvent.click(screen.getByText("导出"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(onDismiss).toHaveBeenCalledOnce();
});

it("omits internal data and escapes HTML", () => {
  const messages = chatMessages(items);
  expect(JSON.parse(serializeChat(messages, "JSON")).messages).toEqual([
    { role: "user", author: "我", text: "你好" },
    { role: "assistant", author: "成员", text: "<script>1</script>" }
  ]);
  expect(serializeChat(messages, "HTML")).toContain("&lt;script&gt;1&lt;/script&gt;");
});

it("writes byte offsets for multiple PDF pages", () => {
  const pdf = String.fromCharCode(...pdfFromPages(["\xff\xd8", "\xff\xd8"]));
  expect(pdf).toContain("/Count 2");
  expect(pdf.indexOf("xref")).toEqual(Number(pdf.split("startxref\n")[1].split("\n")[0]));
  const entries = [...pdf.matchAll(/(\d{10}) 00000 n/g)];
  expect(entries).toHaveLength(8);
  entries.forEach(([_, offset], i) => expect(pdf.slice(Number(offset))).toMatch(new RegExp("^" + (i+1) + " 0 obj")));
});

it("lets the page respond while a multi-page PDF is being drawn", async () => {
  const context = { scale() {}, fillRect() {}, fillText() {}, measureText: () => ({ width: 10 }) };
  const getContext = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as never);
  const toDataURL = vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/jpeg;base64,/9g=");
  let ranMeanwhile = false;
  setTimeout(() => { ranMeanwhile = true; });
  const pdf = await chatPdf([{ role: "assistant", author: "助手", text: "行\n".repeat(100) }]);
  expect(ranMeanwhile).toBe(true);
  expect(String.fromCharCode(...pdf)).toContain("/Count 3");
  getContext.mockRestore();
  toDataURL.mockRestore();
});

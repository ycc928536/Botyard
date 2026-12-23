import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { McpCatalog } from "./McpCatalog";

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const show = () => render(<McpCatalog onClose={vi.fn()} onUseTemplate={vi.fn()} />);

describe("McpCatalog", () => {
  it("opens 详情 outside the app", () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    show();
    const link = screen.getAllByRole("link", { name: "详情" })[0]!;
    expect(fireEvent.click(link)).toBe(false); // navigation prevented
    return vi.waitFor(() => expect(open).toHaveBeenCalledWith(link.getAttribute("href"), "_blank", "noopener,noreferrer"));
  });

  it("copies the address when the link cannot be opened", async () => {
    vi.spyOn(window, "open").mockImplementation(() => { throw new Error("denied"); });
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    show();
    fireEvent.click(screen.getAllByRole("link", { name: "详情" })[0]!);
    expect(await screen.findByText("无法打开链接，已复制地址")).toBeInTheDocument();
    expect(writeText).toHaveBeenCalled();
  });

  it("falls back to the curated list when the registry fails, and can retry", async () => {
    const fetch = vi.fn(async () => { throw new Error("offline"); });
    vi.stubGlobal("fetch", fetch);
    show();
    const curated = screen.getAllByRole("article").length;
    fireEvent.click(screen.getByRole("button", { name: "官方市场" }));
    expect(await screen.findByText("无法连接官方市场，当前显示精选目录")).toBeInTheDocument();
    expect(screen.getAllByRole("article")).toHaveLength(curated);
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  });

  it("goes back to 全部 when switching catalogs", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    const { container } = show();
    const chips = () => container.querySelectorAll<HTMLButtonElement>(".catalog-chip");
    fireEvent.click(chips()[1]!);
    fireEvent.click(screen.getByRole("button", { name: "官方市场" }));
    fireEvent.click(screen.getByRole("button", { name: "精选目录" }));
    expect(chips()[0]).toHaveClass("active");
  });
});

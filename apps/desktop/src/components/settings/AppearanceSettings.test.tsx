import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { defaultRunSettings } from "../../constants";
import { appearanceThemes } from "../../appearanceThemes";
import { AppearanceSettings } from "./AppearanceSettings";

it("shows the selected classic theme even when the gallery is collapsed", () => {
  const appearance = { ...defaultRunSettings.appearance, theme: "sakura" as const, colorMode: "dark" as const, compactMode: true };
  const settings = { ...defaultRunSettings, appearance };
  const onChange = vi.fn();
  render(<AppearanceSettings settings={settings} onChange={onChange} />);
  expect(screen.getByRole("button", { name: "樱粉" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("button", { name: "更多主题" })).toHaveAttribute("aria-expanded", "false");
  fireEvent.click(screen.getByRole("button", { name: "更多主题" }));
  expect(screen.getByRole("button", { name: "羊皮纸" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "暮紫" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "雾蓝" }));
  expect(onChange.mock.calls[0]![0](settings).appearance).toEqual({ ...appearance, theme: "fjord" });
});

it("keeps four full previews and shows each extra palette only once in the compact list", () => {
  const { container } = render(<AppearanceSettings settings={defaultRunSettings} onChange={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "更多主题" }));
  expect(container.querySelectorAll(".theme-preview-chat")).toHaveLength(4);
  expect(container.querySelectorAll(".theme-preview[data-theme]")).toHaveLength(Object.keys(appearanceThemes).length);
  for (const name of Object.values(appearanceThemes)) {
    expect(screen.getByRole("button", { name })).toBeVisible();
  }
  fireEvent.click(screen.getByRole("button", { name: "收起主题" }));
  expect(container.querySelectorAll(".theme-preview[data-theme]")).toHaveLength(4);
});

it("switches thinner text on", () => {
  const onChange = vi.fn();
  render(<AppearanceSettings settings={defaultRunSettings} onChange={onChange} />);
  fireEvent.click(screen.getByRole("checkbox", { name: "文字调细" }));
  expect(onChange.mock.calls[0]![0](defaultRunSettings).appearance.thinText).toBe(true);
});

import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { defaultRunSettings } from "../../constants";
import { AppearanceSettings } from "./AppearanceSettings";

it("switches thinner text on", () => {
  const onChange = vi.fn();
  render(<AppearanceSettings settings={defaultRunSettings} onChange={onChange} />);
  fireEvent.click(screen.getByRole("checkbox", { name: "文字调细" }));
  expect(onChange.mock.calls[0]![0](defaultRunSettings).appearance.thinText).toBe(true);
});

import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { initialTeam } from "../../utils/teamDefaults";
import { TeamSettings } from "./TeamSettings";

const bots = ["alpha", "beta", "gamma"].map(id => ({ id, name: id, instructions: "test", memory: "" }));
afterEach(() => localStorage.removeItem("codebench.teamDefaults.v1"));

it("applies saved preferences to new teams only", () => {
  const existing = initialTeam(bots);
  render(<TeamSettings bots={bots} />);
  fireEvent.click(screen.getByRole("button", { name: /自动分工/ }));
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "beta" } });
  fireEvent.click(screen.getByLabelText("alpha"));
  fireEvent.click(screen.getByLabelText(/允许协调员/));
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "test goal" } });
  fireEvent.click(screen.getByText("保存群聊默认设置"));
  expect(initialTeam(bots)).toMatchObject({
    mode: "auto", coordinatorId: "beta", memberIds: ["beta", "gamma"], goal: "test goal", allowTemporary: true
  });
  expect(initialTeam(bots, existing)).toEqual(existing);
  expect(initialTeam(bots.slice(0, 2)).mode).toBe("confirm");
});

it("ignores malformed preferences and prevents solo teams", () => {
  localStorage.setItem("codebench.teamDefaults.v1", "{");
  expect(initialTeam(bots).mode).toBe("confirm");
  render(<TeamSettings bots={bots.slice(0, 1)} />);
  expect(screen.getByText("保存群聊默认设置")).toBeDisabled();
});

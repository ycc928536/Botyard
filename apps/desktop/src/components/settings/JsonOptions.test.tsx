import { fireEvent, render, screen } from "@testing-library/react";
import { it, expect, vi } from "vitest";
import { JsonOptions } from "./JsonOptions";
import { defaultRunSettings } from "../../constants";

it("keeps invalid edits out of saved SDK options and separates plugin drafts", () => {
  const update = vi.fn();
  render(<JsonOptions settings={defaultRunSettings} disabled={false} onUpdate={update}/>);
  fireEvent.change(screen.getByLabelText("Raw SDK Options JSON"), {target:{value:"{"}});
  expect(screen.getByRole("alert")).toHaveTextContent("未保存");
  expect(update).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("选择 SDK 参数"), {target:{value:"4"}});
  fireEvent.change(screen.getByLabelText("Extra Args JSON"), {target:{value:"{}"}});
  expect(update).toHaveBeenCalledWith("extraArgs", "{}");
  fireEvent.change(screen.getByLabelText("选择 SDK 参数"), {target:{value:"0"}});
  expect(screen.getByLabelText("Raw SDK Options JSON")).toHaveValue("{");
});

import { useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { defaultRunSettings } from "../constants";
import { Composer } from "./Composer";

it("finds enabled skills by description, completes a slash command and sends on the next Enter", async () => {
  const onSubmit = vi.fn();
  const user = userEvent.setup();
  const control = vi.fn().mockResolvedValue({ skills: [
    { name: "pdf", description: "merge files", source: "user", path: "/pdf" },
    { name: "other", description: "merge data", source: "project", path: "/other" }
  ] });
  const client = { control } as never;
  function Harness() {
    const [value, setValue] = useState("");
    return <Composer value={value} onChange={setValue} onSubmit={onSubmit}
      skillContext={{ client, cwd: "/repo", personalPlugin: true,
        settings: { ...defaultRunSettings, skillsMode: "list", skills: "pdf" } }}
      modelLabel="demo" permissionMode="default" contextReferences={[]} onAddContext={vi.fn()}
      onRemoveContext={vi.fn()} onOpenModelSwitch={vi.fn()} onPermissionModeChange={vi.fn()} />;
  }
  render(<Harness />);
  const input = screen.getByLabelText("任务输入");
  await user.type(input, "/merge");
  expect(await screen.findByRole("option")).toHaveTextContent("/personal:pdf");
  await user.keyboard("{Enter}");
  expect(input).toHaveValue("/personal:pdf ");
  expect(onSubmit).not.toHaveBeenCalled();
  await user.keyboard("demo{Enter}");
  expect(onSubmit).toHaveBeenCalledTimes(1);
  expect(control).toHaveBeenCalledTimes(1);
});

import { afterEach, describe, expect, it } from "vitest";
import {
  editorOpenButtonLabel,
  getPreferredEditor,
  getPreferredTerminal,
  getSoundNotifyEnabled,
  setPreferredEditor,
  setPreferredTerminal,
  setSoundNotifyEnabled
} from "./toolPreferences";

afterEach(() => {
  localStorage.clear();
});

describe("toolPreferences", () => {
  it("defaults to auto editor/terminal and sound notifications enabled", () => {
    expect(getPreferredEditor()).toBe("auto");
    expect(getPreferredTerminal()).toBe("auto");
    expect(getSoundNotifyEnabled()).toBe(true);
    expect(editorOpenButtonLabel()).toBe("在 IDEA 中打开");
  });

  it("persists custom editor, terminal and sound chime preferences", () => {
    setPreferredEditor("cursor");
    setPreferredTerminal("iterm");
    setSoundNotifyEnabled(false);

    expect(getPreferredEditor()).toBe("cursor");
    expect(editorOpenButtonLabel()).toBe("在 Cursor 中打开");
    expect(getPreferredTerminal()).toBe("iterm");
    expect(getSoundNotifyEnabled()).toBe(false);
  });
});

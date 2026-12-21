import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { isAbsolutePath, type Bot } from "../utils/bots";

/** Folder picker for the default project; returns undefined when cancelled or unavailable. */
async function pickProject(): Promise<string | undefined> {
  try {
    const selected = await openDialog({ directory: true, multiple: false, title: "选择 Bot 的默认项目文件夹" });
    const path = Array.isArray(selected) ? selected[0] : selected;
    return isAbsolutePath(path) ? path : undefined;
  } catch {
    return undefined;
  }
}

export function BotIdentityFields({draft, setDraft, duplicate, creating}: {
  draft:Bot; setDraft:(bot:Bot)=>void; duplicate:boolean; creating?:boolean;
}) {
  return <>
            <label>名称
              <input autoFocus={creating} required maxLength={32} placeholder="例如，前端工程师" value={draft.name}
                onChange={event => setDraft({ ...draft, name: event.target.value })} />
            </label>
            {duplicate && <span role="alert">已有同名 Bot，请换一个名称。</span>}
            <label>角色指令
              <textarea required rows={5} maxLength={4000} placeholder="说明职责、任务步骤和输出格式" value={draft.instructions}
                onChange={event => setDraft({ ...draft, instructions: event.target.value })} />
            </label>
            <label>默认项目（可选）
              <span className="bot-project-row">
                <input readOnly placeholder="留空则为独立助手，不访问项目文件" value={draft.projectPath ?? ""}
                  aria-label="默认项目路径" />
                <button type="button" onClick={() => void pickProject().then(path => {
                  if (path) setDraft({ ...draft, projectPath: path });
                })}>选择文件夹</button>
                {draft.projectPath && <button type="button" onClick={() => setDraft({ ...draft, projectPath: undefined })}>清除</button>}
              </span>
            </label>
            <label>头像（可选 emoji）
              <input maxLength={4} placeholder="例如 🧪" value={draft.emoji ?? ""}
                onChange={event => setDraft({ ...draft, emoji: event.target.value })} />
            </label>
    <p>使用此 Bot 时，人设和记忆会发送给模型。请勿填写密钥等敏感信息。</p>
  </>;
}

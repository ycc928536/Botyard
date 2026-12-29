import { useState } from "react";
import { requestTaskNotifications } from "../../services/taskNotifications";
import { getSoundNotifyEnabled, setSoundNotifyEnabled } from "../../utils/toolPreferences";
import { playNotificationChime } from "../../utils/soundNotify";

export function GeneralSettings() {
  const [soundEnabled, setSoundState] = useState(getSoundNotifyEnabled);
  const [enabled, setEnabled] = useState(() => localStorage.getItem("am.notify") === "1");
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");

  return (
    <section className="settings-card">
      <h3>任务提醒</h3>
      <label className="settings-checkbox">
        <input
          type="checkbox" aria-label="系统通知"
          checked={enabled}
          disabled={pending}
          onChange={async e => {
            const requested = e.currentTarget.checked;
            setPending(true);
            setNotice("");
            try {
              const reason = requested ? await requestTaskNotifications() : "";
              setEnabled(requested && !reason);
              localStorage.setItem("am.notify", requested && !reason ? "1" : "0");
              setNotice(reason);
            } catch (error) {
              setEnabled(false);
              localStorage.setItem("am.notify", "0");
              setNotice(typeof error === "string" ? error : "无法请求系统通知权限，请稍后重试。");
            } finally {
              setPending(false);
            }
          }}
        />
        <span>
          <strong>系统通知</strong>
          <small>后台任务完成或失败时发送系统通知</small>
        </span>
      </label>
      <p role="status">{pending ? "等待系统授权…" : notice && notice + " 仍会显示未读标记。"}</p>
      <div className="settings-toggle-row">
        <label className="settings-checkbox">
          <input
            type="checkbox"
            aria-label="任务提示音"
            checked={soundEnabled}
            onChange={(e) => {
              const next = e.target.checked;
              setSoundState(next);
              setSoundNotifyEnabled(next);
            }}
          />
          <span>
            <strong>任务完成与审批提示音</strong>
            <small>后台任务完成、失败或等待你审批时播放轻柔提示音</small>
          </span>
        </label>
        <button
          type="button"
          className="settings-mini-btn"
          onClick={() => { playNotificationChime("complete"); }}
        >
          试听
        </button>
      </div>
    </section>
  );
}

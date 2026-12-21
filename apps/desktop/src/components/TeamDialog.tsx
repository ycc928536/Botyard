import { initialTeam } from "../utils/teamDefaults";
import { useId, useLayoutEffect, useRef, useState } from "react";
import type { Team } from "../utils/team";
import type { Bot } from "../utils/bots";
import { BotAvatar } from "./BotAvatar";
import { GroupAvatar } from "./GroupAvatar";
import "./teamDialog.css";

type TeamDialogProps = {
  bots: Bot[];
  team?: Team;
  disabled: boolean;
  onSave: (team: Team) => void;
  createOnly?: boolean;
  onLeave?: () => void;
};

const selectChevron = (
  <svg className="team-select-chevron" width="14" height="14" viewBox="0 0 16 16" fill="none"
    stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4.5 6.25 8 9.75l3.5-3.5" />
  </svg>
);

export function TeamDialog({ bots, team: existing, createOnly = false, disabled, onSave, onLeave }: TeamDialogProps) {
  const team = createOnly ? undefined : existing;
  const [showForm, setShowForm] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState(() => initialTeam(bots, team));
  const [error, setError] = useState("");
  const membersHeadingId = useId();
  const executionHeadingId = useId();
  const patch = (value: Partial<Team>) => setDraft(prev => ({ ...prev, ...value }));
  const members = new Set(draft.memberIds);
  const valid = draft.name.trim() && members.size >= 2 && members.has(draft.coordinatorId);

  const leadBot = bots.find(bot => bot.id === draft.coordinatorId);
  const previewMembers = [
    ...(leadBot ? [leadBot] : []),
    ...bots.filter(bot => bot.id !== draft.coordinatorId && members.has(bot.id))
  ];

  useLayoutEffect(() => {
    if (showForm) dialog.current?.showModal();
  }, [showForm]);

  function commit(action: () => void) {
    if (disabled) return;
    try {
      action();
      dialog.current?.close();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "群聊设置保存失败");
    }
  }

  return <>
    <button className="team-trigger" type="button" aria-haspopup="dialog" aria-label={createOnly ? "新建群聊" : "群聊"} data-create={createOnly}
      title={team?.name ?? "创建群聊"} data-active={!!team} disabled={disabled}
      onClick={() => {
        setShowForm(true);
        setError("");
        setDraft(initialTeam(bots, team));
      }}>
      <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
        <circle cx="7" cy="7" r="3" /><path d="M1.5 16c0-6 11-6 11 0M13 4a3 3 0 0 1 0 6m1 2c3 .2 4.5 2 4.5 4" />
      </svg>
      {createOnly ? "新建群聊" : "群聊"}
    </button>
    <dialog
      ref={dialog}
      className="team-dialog"
      aria-label="群聊设置"
      onClose={() => setShowForm(false)}
      onClick={event => {
        if (event.target === dialog.current) dialog.current?.close();
      }}
    >
      {showForm && (
        <form className="team-dialog-form" onSubmit={event => {
          event.preventDefault();
          if (valid) commit(() => onSave({ ...draft, name: draft.name.trim() }));
        }}>
          <header className="team-dialog-header">
            <div className="team-dialog-badge" aria-hidden="true">
              <GroupAvatar className="team-header-avatar" members={previewMembers} />
            </div>
            <div className="team-dialog-heading">
              <h2>{team ? "管理群聊" : "创建群聊"}</h2>
              <p>群聊有独立的对话记录和共享记忆。无需先打开项目，之后可按需关联项目。</p>
            </div>
            <button type="button" className="team-dialog-close" aria-label="关闭" onClick={() => dialog.current?.close()}>
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
                <path d="M4 4l8 8M12 4l-8 8" />
              </svg>
            </button>
          </header>

          <div className="team-dialog-body">
            <div className="team-fields">
              <label className="team-field">
                <span className="team-field-label">群聊名称</span>
                <input required placeholder="输入群聊名称" value={draft.name} onChange={e => patch({ name: e.target.value })} />
              </label>
              <label className="team-field">
                <span className="team-field-label">协调员</span>
                <span className="team-select-wrap">
                  <select value={draft.coordinatorId} onChange={e => {
                    const next = new Set(members);
                    next.add(e.target.value);
                    patch({ coordinatorId: e.target.value, memberIds: [...next] });
                  }}>
                    {bots.map(bot => <option key={bot.id} value={bot.id}>{bot.name}</option>)}
                  </select>
                  {selectChevron}
                </span>
              </label>
            </div>

            <div className="team-section" role="group" aria-labelledby={membersHeadingId}>
              <div className="team-section-head">
                <span id={membersHeadingId} className="team-section-title">
                  成员
                  <span className="team-count-pill">已选 {members.size} 位</span>
                </span>
                <span className="team-section-meta" aria-hidden="true">协调员默认加入</span>
              </div>
              <div className="team-members">
                {bots.map(bot => {
                  const checked = members.has(bot.id);
                  const isLead = draft.coordinatorId === bot.id;
                  return (
                    <label key={bot.id} className="team-member-card" data-checked={checked} data-lead={isLead}>
                      <input type="checkbox" checked={checked} disabled={isLead}
                        onChange={e => {
                          const next = new Set(members);
                          if (e.target.checked) next.add(bot.id);
                          else next.delete(bot.id);
                          patch({ memberIds: [...next] });
                        }} />
                      <BotAvatar name={bot.name} emoji={bot.emoji} className="team-member-avatar" />
                      <span className="team-member-name">{bot.name}</span>
                      {isLead ? (
                        <span className="team-member-role" aria-hidden="true">协调员</span>
                      ) : (
                        <span className="team-member-check" aria-hidden="true">
                          <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M2.5 6.2 5 8.7 9.5 3.5" />
                          </svg>
                        </span>
                      )}
                    </label>
                  );
                })}
              </div>
              {members.size < 2 && <p className="team-warning">除协调员外，请至少选择一位成员。</p>}
            </div>

            <div className="team-section">
              <div className="team-fields team-mode-row" data-single={draft.mode === "free"}>
                <label className="team-field">
                  <span className="team-field-label">协作模式</span>
                  <span className="team-select-wrap">
                    <select value={draft.mode} onChange={e => patch({ mode: e.target.value as Team["mode"] })}>
                      <option value="auto">自动分工</option>
                      <option value="confirm">确认后分工</option>
                      <option value="free">自由讨论</option>
                    </select>
                    {selectChevron}
                  </span>
                </label>
                <label hidden={draft.mode === "free"} className="team-inline-toggle">
                  <span>允许临时成员</span>
                  <input type="checkbox" className="team-switch" checked={draft.allowTemporary}
                    onChange={e => patch({ allowTemporary: e.target.checked })} />
                </label>
              </div>
              <p className="team-mode-desc">
                {draft.mode === "auto" ? "协调员分派任务并汇总，分工会包含 @ 点名的成员。" :
                  draft.mode === "confirm" ? "协调员先提交计划。你确认后成员才开始执行。" :
                  "输入 @成员名 指定发言人，未指定时全员回复。"}
              </p>
            </div>

            <div className="team-section" role="group" aria-labelledby={executionHeadingId}>
              <div className="team-section-head">
                <span id={executionHeadingId} className="team-section-title">执行与验收</span>
              </div>
              <div className="team-toggle-group">
                <label className="team-toggle">
                  <span>成员之间可只读求助，答复回传给提问人</span>
                  <input type="checkbox" className="team-switch" checked={!!draft.consult} onChange={e=>patch({consult:e.target.checked})}/>
                </label>
                {draft.consult && <p className="team-hint">每轮最多 3 次求助，每次额外调用两次模型。求助与答复按只读模式运行。</p>}
                <label className="team-toggle">
                  <span>成员交叉审查，协调员验收后交付</span>
                  <input type="checkbox" className="team-switch" checked={!!draft.review} onChange={e => patch({ review: e.target.checked, ...(!e.target.checked && {verify:false,inspectDiff:false}) })} />
                </label>
                {draft.review && (
                  <div className="team-toggle-children">
                    <label className="team-toggle team-toggle-sub">
                      <span>审查退回时由原成员修改并复审一次</span>
                      <input type="checkbox" className="team-switch" checked={!!draft.rework} onChange={e => patch({ rework: e.target.checked })} />
                    </label>
                    <label className="team-toggle team-toggle-sub">
                      <span>验收交付后保存团队决策到共享记忆（每轮最多两条）</span>
                      <input type="checkbox" className="team-switch" checked={!!draft.learnDecisions} onChange={e => patch({ learnDecisions: e.target.checked })} />
                    </label>
                  </div>
                )}
                <label className="team-toggle">
                  <span>网络或服务暂时失败时重试一次</span>
                  <input type="checkbox" className="team-switch" checked={!!draft.retry} onChange={e => patch({ retry: e.target.checked })} />
                </label>
                <label className="team-toggle">
                  <span>每项任务独立 Git 工作树，合并前确认</span>
                  <input type="checkbox" className="team-switch" checked={!!draft.isolate} onChange={e => patch({ isolate: e.target.checked, ...(!e.target.checked && {verify:false,inspectDiff:false}) })} />
                </label>
                {draft.review && draft.isolate && <div className="team-toggle-children">
                  <label className="team-toggle team-toggle-sub">
                    <span>独立审查最终 Git Diff（代码发送至审查成员模型）</span>
                    <input type="checkbox" className="team-switch" checked={!!draft.inspectDiff} onChange={e=>patch({inspectDiff:e.target.checked})}/>
                  </label>
                  <label className="team-toggle team-toggle-sub">
                    <span>合并前编译与测试（运行命令前确认）</span>
                    <input type="checkbox" className="team-switch" checked={!!draft.verify} onChange={e=>patch({verify:e.target.checked})}/>
                  </label>
                  {(draft.inspectDiff || draft.verify) && <p className="team-hint">{draft.rework ? "最终验收失败最多再修复两轮，每轮重新验收。" : "最终验收失败会停止交付。开启返工可自动修复。"}{draft.verify && "支持 Maven、Gradle、Node、Rust、Go、pytest。"}</p>}
                </div>}
              </div>
              <p className="team-hint">同时开启交叉审查和独立工作树可设置 Diff 审查与自动测试。审查、返工与重试会增加模型调用。隔离模式需要关联干净的 Git 仓库，保留工作树供复查。</p>
            </div>

            <div className="team-context-fields">
              <label className="team-field">
                <span className="team-field-head">
                  <span className="team-field-label">协作目标</span>
                  <small aria-hidden="true">选填</small>
                </span>
                <textarea rows={2} placeholder="本次协作要达成什么结果？" value={draft.goal}
                  onChange={e => patch({ goal: e.target.value })} />
              </label>
              <label className="team-field">
                <span className="team-field-head">
                  <span className="team-field-label">共享记忆</span>
                  <small aria-hidden="true">选填</small>
                </span>
                <textarea rows={2} placeholder="所有成员都需要了解的背景、约束与决策" value={draft.memory}
                  onChange={e => patch({ memory: e.target.value })} />
              </label>
            </div>

            {error && <p className="team-alert" role="alert">{error}</p>}
          </div>

          <footer className="team-dialog-footer">
            {team && onLeave && (
              <button type="button" className="team-btn team-btn-danger" disabled={disabled} onClick={() => commit(onLeave)}>
                退出群聊
              </button>
            )}
            <button type="button" className="team-btn team-btn-secondary" onClick={() => dialog.current?.close()}>取消</button>
            <button type="submit" className="team-btn team-btn-primary" disabled={disabled || !valid}>{team ? "保存设置" : "创建群聊"}</button>
          </footer>
        </form>
      )}
    </dialog>
  </>;
}

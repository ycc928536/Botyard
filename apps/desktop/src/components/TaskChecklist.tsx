import type { Activity, Phase } from "../utils/activity";

function TaskPhaseIcon({ phase }: { phase: Phase }) {
  if (phase === "running") {
    return (
      <span className="task-phase-icon running" aria-label="进行中">
        <i /><i /><i /><i />
      </span>
    );
  }
  if (phase === "done") {
    return (
      <span className="task-phase-icon done" aria-label="已完成">
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <circle cx="8" cy="8" r="6.2" fill="currentColor" fillOpacity="0.14" stroke="currentColor" strokeWidth="1.35" />
          <path d="M5.2 8.2l1.9 1.9 3.7-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
    );
  }
  if (phase === "error") {
    return (
      <span className="task-phase-icon error" aria-label="失败">
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <circle cx="8" cy="8" r="6.2" stroke="currentColor" strokeWidth="1.35" />
          <path d="M5.8 5.8l4.4 4.4M10.2 5.8l-4.4 4.4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      </span>
    );
  }
  return (
    <span className={`task-phase-icon ${phase}`} aria-label={phase === "stopped" ? "已停止" : "待执行"}>
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <circle cx="8" cy="8" r="6" stroke="currentColor" strokeWidth="1.35" />
      </svg>
    </span>
  );
}

/**
 * Compact rounded checklist card showing the current turn's structured tasks
 * (from TodoWrite / TaskCreate / TaskUpdate / codex_plan).
 */
export function TaskChecklist({ tasks }: { tasks: Activity[] }) {
  if (tasks.length === 0) return null;

  return (
    <section className="task-checklist-card" aria-label="任务清单">
      <ul className="task-checklist-list">
        {tasks.map((task) => (
          <li key={task.id} className="task-checklist-item" data-phase={task.phase}>
            <TaskPhaseIcon phase={task.phase} />
            <span className="task-checklist-title">{task.title}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

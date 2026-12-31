import type { RunSettings } from "../types/app";
import { lineList } from "../utils/sdkOptions";
import { PlugIcon, SlidersIcon } from "./Icons";

const SKILLS_MODE_LABELS: Record<RunSettings["skillsMode"], string> = {
  default: "默认自动发现",
  all: "启用全部",
  list: "按列表指定",
  off: "已关闭"
};

export function RightPanelPlugins({
  settings,
  mcpActivity,
  onOpenSettings
}: {
  settings: RunSettings;
  mcpActivity?: Record<string, number>;
  onOpenSettings: () => void;
}) {
  const servers = settings.mcpServers ?? [];
  const enabledServers = servers.filter(server => server.enabled);
  const customSkills = lineList(settings.skills) ?? [];
  const activeEntries = Object.entries(mcpActivity ?? {}).filter(([, count]) => count > 0);

  return (
    <div className="right-plugins">
      {activeEntries.length > 0 && (
        <section className="right-plugins-section">
          <h4>本轮活跃调用</h4>
          <div className="right-plugins-chips">
            {activeEntries.map(([server, count]) => (
              <div key={server} className="mcp-live-chip">MCP · {server} × {count}</div>
            ))}
          </div>
        </section>
      )}

      <section className="right-plugins-section">
        <div className="right-plugins-head">
          <h4>MCP 服务器</h4>
          <span className="overview-count-pill">{enabledServers.length}/{servers.length}</span>
        </div>
        {servers.length === 0 ? (
          <p className="right-plugins-empty">尚未配置外部 MCP 服务器。</p>
        ) : (
          <ul className="right-plugins-list">
            {servers.map(server => {
              const calls = mcpActivity?.[server.name] ?? mcpActivity?.[server.id] ?? 0;
              return (
                <li key={server.id} className="right-plugins-row" data-enabled={server.enabled}>
                  <PlugIcon size={14} aria-hidden="true" />
                  <div className="right-plugins-info">
                    <strong>{server.name}</strong>
                    {server.command.trim() && <small>{server.command.trim()}</small>}
                  </div>
                  <span className="right-plugins-status">
                    {calls > 0 ? `×${calls}` : server.enabled ? "已启用" : "已停用"}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="right-plugins-section">
        <div className="right-plugins-head">
          <h4>Skills 技能</h4>
          <span className="right-plugins-mode">{SKILLS_MODE_LABELS[settings.skillsMode]}</span>
        </div>
        {settings.skillsMode === "list" && customSkills.length > 0 ? (
          <ul className="right-plugins-list">
            {customSkills.map(skill => (
              <li key={skill} className="right-plugins-row" data-enabled="true">
                <div className="right-plugins-info">
                  <strong>{skill}</strong>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="right-plugins-empty">
            {settings.skillsMode === "off"
              ? "当前会话已关闭 Skills 加载。"
              : "已按运行设置加载本地与项目 Skills。"}
          </p>
        )}
      </section>

      <div className="right-plugins-footer">
        <button type="button" className="overview-detail-btn" onClick={onOpenSettings}>
          <SlidersIcon size={14} aria-hidden="true" />
          管理插件与 MCP 设置
        </button>
      </div>
    </div>
  );
}

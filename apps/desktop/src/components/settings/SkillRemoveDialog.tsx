import { useEffect, useRef, useState } from "react";
import type { SkillPlace, SkillRemovalCheck, SkillRemovalResult } from "@app/protocol";
import type { AgentClient } from "../../services/agentClient";
import { marketRequest } from "../../services/skillMarket";
import { SkillDialog } from "./SkillDialog";

const reason = (error: unknown) => error instanceof Error ? error.message : String(error);

export function SkillRemoveDialog(props: {
  client: AgentClient;
  id: string;
  place: SkillPlace;
  onClose: () => void;
  onRemoved: (id: string, backup?: string) => void;
}) {
  const { client, onClose, onRemoved } = props;
  // The place shown is the place removed, even if the project changes meanwhile.
  const [{ id, place }] = useState(() => props);
  const [check, setCheck] = useState<SkillRemovalCheck>();
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let stale = false;
    marketRequest<SkillRemovalCheck>(client, { operation: "check_removal", id, place }).then(
      value => { if (!stale) setCheck(value); },
      failure => { if (!stale) setError(reason(failure)); }
    );
    return () => { stale = true; };
  }, [client, id, place]);

  async function remove() {
    setRemoving(true);
    setError("");
    try {
      const { backup } = await marketRequest<SkillRemovalResult>(client, { operation: "remove", id, place });
      onRemoved(id, backup);
    } catch (failure) {
      setError(reason(failure));
      setRemoving(false);
    }
  }
  // A removal under way cannot be stopped.
  const cancel = () => { if (!removing) onClose(); };

  return (
    <SkillDialog title={`卸载 ${id}`} cancelRef={cancelRef} onCancel={cancel} footer={<>
      <button type="button" ref={cancelRef} disabled={removing} onClick={cancel}>取消</button>
      <button type="button" className="primary" disabled={!check || removing} onClick={() => void remove()}>卸载</button>
    </>}>
      <p><code>{place.scope === "user" ? "~" : place.cwd}/.claude/skills/{id}</code></p>
      {!check && !error ? <p role="status">正在核对文件…</p> : null}
      {check && !check.changed.length ? <p>没有改动过，会直接删除</p> : null}
      {check?.changed.length ? <>
        <p>你改过的内容会移到备份目录</p>
        <ul className="skill-files">{check.changed.map(path => <li key={path}>{path}</li>)}</ul>
      </> : null}
      {error ? <div role="alert" className="skill-warning">{error}</div> : null}
    </SkillDialog>
  );
}

import { useTerminalSession } from "../hooks/useTerminalSession";
import { TerminalDrawer } from "./TerminalDrawer";

/**
 * Owns one directory's terminal session independently of any other open directory's. Mounted
 * once per cwd ever opened and kept mounted (just hidden) so a still-running command's output
 * and the ability to stop it survive switching tabs, directories or panels.
 */
export function TerminalPane({ cwd, active, onClose, onOpenExternal }: {
  cwd: string; active: boolean; onClose: () => void; onOpenExternal?: () => void;
}) {
  const session = useTerminalSession();
  return <TerminalDrawer cwd={cwd} session={session} active={active} onClose={onClose} onOpenExternal={onOpenExternal} />;
}

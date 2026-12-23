import type { TranscriptItem } from "../types/app";

const FILE_TOOLS = /^(Read|Edit|Write|MultiEdit|NotebookEdit)$/i;

/** The full path the agent most recently used for a file the transcript mentions by a shorter name. */
export function findReadPath(transcript: Pick<TranscriptItem, "tool">[], path: string, cwd?: string): string | undefined {
  const root = cwd?.replace(/\/+$/, "");
  const relative = path.replace(/^\.\//, "");
  if (!root || relative.startsWith("/")) return undefined;
  for (let i = transcript.length - 1; i >= 0; i--) {
    const tool = transcript[i]!.tool;
    if (!tool?.target || tool.status === "error" || !FILE_TOOLS.test(tool.name)) continue;
    if (tool.target.startsWith(root + "/") && tool.target.endsWith("/" + relative)) return tool.target;
  }
}

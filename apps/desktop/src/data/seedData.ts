import type { Project, TranscriptItem } from "../types/app";

export const projects: Project[] = [
  {
    id: "codebench",
    name: "AgentMatrix",
    path: "/Users/matrixy/Documents/Codex/claude_code_desktop",
    threads: [{ id: "thread-local-initial", title: "新对话", age: "刚刚", status: "active" }]
  }
];

export const initialTranscript: TranscriptItem[] = [];

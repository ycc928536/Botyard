export type ApprovalState = "pending" | "approved" | "reverted";

export type ThreadStatus = "active" | "idle" | "done";

export type ThreadItem = {
  id: string;
  title: string;
  age: string;
  status: ThreadStatus;
};

export type Project = {
  id: string;
  name: string;
  threads: ThreadItem[];
};

export type TranscriptItem = {
  id: string;
  text: string;
};

export type ChangedFile = {
  path: string;
  plus: number;
  minus: number;
};

export type RunState = {
  transcript: TranscriptItem[];
  changedFiles: ChangedFile[];
  approval: ApprovalState;
  expandedFiles: boolean;
};

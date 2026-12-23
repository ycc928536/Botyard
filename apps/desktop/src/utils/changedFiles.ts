import type { ChangedFile, GitFilePatch } from "../types/app";
import type { JsonValue } from "@app/protocol";

export function isChangedFileStatus(value: unknown): value is ChangedFile["status"] {
  return value === "unstaged" || value === "staged" || value === "mixed" || value === "untracked";
}

export function asRecord(value: JsonValue | undefined): Record<string, JsonValue> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value : undefined;
}

function toChangedFile(record: { path?: unknown; plus?: unknown; minus?: unknown; status?: unknown }): ChangedFile[] {
  if (typeof record.path !== "string") return [];

  return [{
    path: record.path,
    plus: typeof record.plus === "number" ? record.plus : 0,
    minus: typeof record.minus === "number" ? record.minus : 0,
    ...(isChangedFileStatus(record.status) ? { status: record.status } : {})
  }];
}

export function normalizeChangedFiles(value: unknown): ChangedFile[] {
  if (!Array.isArray(value)) return [];

  return value.flatMap((file) => {
    if (!file || typeof file !== "object" || Array.isArray(file)) return [];
    return toChangedFile(file as Partial<ChangedFile>);
  });
}

export function normalizeGitFilePatch(value: unknown): GitFilePatch {
  if (typeof value === "string") {
    return { sections: [{ title: "变更", patch: value }] };
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { sections: [] };
  }

  const sections = (value as { sections?: unknown }).sections;
  if (!Array.isArray(sections)) {
    return { sections: [] };
  }

  return {
    sections: sections.flatMap((section) => {
      if (!section || typeof section !== "object" || Array.isArray(section)) return [];
      const record = section as Record<string, unknown>;
      if (typeof record.title !== "string" || typeof record.patch !== "string") return [];
      return [{ title: record.title, patch: record.patch }];
    })
  };
}

export function changedFilesFromValue(value: JsonValue | undefined): ChangedFile[] {
  const record = asRecord(value);
  const files = record ? record.changedFiles : undefined;
  if (!Array.isArray(files)) return [];

  return files.flatMap((file) => {
    const fileRecord = asRecord(file);
    return fileRecord ? toChangedFile(fileRecord) : [];
  });
}

/** Path → a cheap fingerprint of its staged and working-tree state. */
export type ChangeMarks = Record<string, string>;

/** The files that first showed up, or changed again, between two readings. */
export function filesChangedBetween(files: ChangedFile[], before: ChangeMarks, after: ChangeMarks): ChangedFile[] {
  return files.filter(({ path }) => Object.hasOwn(after, path) && !(Object.hasOwn(before, path) && before[path] === after[path]));
}

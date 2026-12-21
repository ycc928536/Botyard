export type DiffLineKind = "add" | "del" | "context" | "hunk" | "meta";

export type DiffLine = {
  kind: DiffLineKind;
  oldLine?: number;
  newLine?: number;
  marker: string;
  text: string;
};

const HUNK_HEADER = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;
const META_PREFIXES = [
  "diff --git ",
  "index ",
  "--- ",
  "+++ ",
  "new file mode ",
  "deleted file mode ",
  "old mode ",
  "new mode ",
  "similarity index ",
  "rename from ",
  "rename to ",
  "Binary files ",
  "\\ No newline at end of file"
];

export function parseUnifiedDiff(patch: string): DiffLine[] {
  if (!patch) return [];
  const rawLines = patch.replace(/\r\n/g, "\n").split("\n");
  if (rawLines.length > 1 && rawLines[rawLines.length - 1] === "") {
    rawLines.pop();
  }

  const lines: DiffLine[] = [];
  let oldLine: number | undefined;
  let newLine: number | undefined;
  let inHunk = false;

  for (const raw of rawLines) {
    const hunkMatch = HUNK_HEADER.exec(raw);
    if (hunkMatch) {
      oldLine = Number.parseInt(hunkMatch[1], 10);
      newLine = Number.parseInt(hunkMatch[2], 10);
      inHunk = true;
      lines.push({ kind: "hunk", marker: "@@", text: raw });
      continue;
    }

    if (META_PREFIXES.some((prefix) => raw.startsWith(prefix))) {
      if (raw.startsWith("diff --git ")) {
        inHunk = false;
        oldLine = undefined;
        newLine = undefined;
      }
      lines.push({ kind: "meta", marker: "", text: raw });
      continue;
    }

    if (inHunk && raw.startsWith("+")) {
      const currentNew = newLine;
      if (newLine !== undefined) newLine += 1;
      lines.push({ kind: "add", newLine: currentNew, marker: "+", text: raw.slice(1) });
      continue;
    }

    if (inHunk && raw.startsWith("-")) {
      const currentOld = oldLine;
      if (oldLine !== undefined) oldLine += 1;
      lines.push({ kind: "del", oldLine: currentOld, marker: "-", text: raw.slice(1) });
      continue;
    }

    if (inHunk) {
      const currentOld = oldLine;
      const currentNew = newLine;
      if (oldLine !== undefined) oldLine += 1;
      if (newLine !== undefined) newLine += 1;
      lines.push({
        kind: "context",
        oldLine: currentOld,
        newLine: currentNew,
        marker: " ",
        text: raw.startsWith(" ") ? raw.slice(1) : raw
      });
      continue;
    }

    lines.push({ kind: "meta", marker: "", text: raw });
  }

  return lines;
}

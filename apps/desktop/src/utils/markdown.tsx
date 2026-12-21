import type { ReactNode } from "react";
import { isSafeExternalUrl, openExternal } from "./openExternal";

export type MarkdownListItem = {
  text: string;
  /** Task list state: `- [x]` is true, `- [ ]` is false, plain items leave it undefined. */
  checked?: boolean;
  children?: MarkdownListBlock;
};

export type MarkdownListBlock = { type: "list"; items: MarkdownListItem[]; ordered?: boolean; start?: number };

export type MarkdownBlock =
  | { type: "paragraph"; text: string }
  | { type: "heading"; level: 1 | 2 | 3 | 4; text: string }
  | { type: "code"; text: string; lang?: string }
  | MarkdownListBlock
  | { type: "quote"; blocks: MarkdownBlock[] }
  | { type: "rule" }
  | { type: "table"; headers: string[]; rows: string[][] };

const LIST_ITEM = /^(\s*)([-*+]|\d{1,3}[.)])\s+(.*)$/;
const HEADING = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const RULE = /^(?:-\s*){3,}$|^(?:\*\s*){3,}$|^(?:_\s*){3,}$/;
const QUOTE = /^\s{0,3}>\s?/;

function indentOf(spaces: string): number {
  return spaces.replace(/\t/g, "    ").length;
}

function startsBlock(lines: string[], index: number): boolean {
  const trimmed = lines[index].trim();
  return trimmed.startsWith("```") || HEADING.test(trimmed) || RULE.test(trimmed) ||
    QUOTE.test(lines[index]) || LIST_ITEM.test(lines[index]) || isTableStart(lines, index);
}

/** Joins soft-wrapped lines; no space is inserted between CJK characters. */
function joinSoftLines(lines: string[]): string {
  return lines.reduce((text, line) => {
    if (!text) return line;
    const cjk = /[\u3000-\u9fff\uff00-\uffef]$/.test(text) && /^[\u3000-\u9fff\uff00-\uffef]/.test(line);
    return text + (cjk ? "" : " ") + line;
  }, "");
}

function parseList(lines: string[], start: number, baseIndent: number): { block: MarkdownListBlock; next: number } {
  const first = LIST_ITEM.exec(lines[start])!;
  const ordered = /\d/.test(first[2]);
  const block: MarkdownListBlock = { type: "list", items: [], ordered: ordered || undefined, start: ordered ? Number.parseInt(first[2], 10) : undefined };
  let index = start;

  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) {
      // A blank line ends the list unless the next item continues it.
      const nextLine = lines[index + 1];
      const nextItem = nextLine === undefined ? null : LIST_ITEM.exec(nextLine);
      if (nextItem && indentOf(nextItem[1]) >= baseIndent) { index += 1; continue; }
      break;
    }
    const item = LIST_ITEM.exec(line);
    if (item) {
      const indent = indentOf(item[1]);
      if (indent < baseIndent) break;
      const last = block.items.at(-1);
      if (indent >= baseIndent + 2 && last) {
        const nested = parseList(lines, index, indent);
        last.children = nested.block;
        index = nested.next;
        continue;
      }
      if (/\d/.test(item[2]) !== ordered) break;
      const task = /^\[([ xX])\]\s+(.*)$/.exec(item[3]);
      block.items.push(task ? { text: task[2], checked: task[1] !== " " } : { text: item[3] });
      index += 1;
      continue;
    }
    // Indented text right under an item is its continuation line.
    const last = block.items.at(-1);
    if (last && indentOf(/^\s*/.exec(line)![0]) > baseIndent && !startsBlock(lines, index)) {
      last.text = joinSoftLines([last.text, line.trim()]);
      index += 1;
      continue;
    }
    break;
  }
  return { block, next: index };
}

export function parseMarkdownBlocks(text: string): MarkdownBlock[] {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const blocks: MarkdownBlock[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];
    const trimmed = line.trim();

    if (!trimmed) {
      index += 1;
      continue;
    }

    if (trimmed.startsWith("```")) {
      const lang = trimmed.slice(3).trim().split(/\s+/)[0] || undefined;
      const codeLines: string[] = [];
      index += 1;
      while (index < lines.length && !lines[index].trim().startsWith("```")) {
        codeLines.push(lines[index]);
        index += 1;
      }
      if (index < lines.length) index += 1;
      blocks.push(lang ? { type: "code", text: codeLines.join("\n"), lang } : { type: "code", text: codeLines.join("\n") });
      continue;
    }

    const heading = HEADING.exec(trimmed);
    if (heading) {
      const level = Math.min(heading[1].length, 4) as 1 | 2 | 3 | 4;
      blocks.push({ type: "heading", level, text: heading[2] });
      index += 1;
      continue;
    }

    if (isTableStart(lines, index)) {
      const headers = parseTableRow(lines[index]);
      index += 2;
      const rows: string[][] = [];
      while (index < lines.length && isTableRow(lines[index])) {
        rows.push(parseTableRow(lines[index]));
        index += 1;
      }
      blocks.push({ type: "table", headers, rows });
      continue;
    }

    if (RULE.test(trimmed)) {
      blocks.push({ type: "rule" });
      index += 1;
      continue;
    }

    if (QUOTE.test(line)) {
      const quoted: string[] = [];
      while (index < lines.length && lines[index].trim() && QUOTE.test(lines[index])) {
        quoted.push(lines[index].replace(QUOTE, ""));
        index += 1;
      }
      blocks.push({ type: "quote", blocks: parseMarkdownBlocks(quoted.join("\n")) });
      continue;
    }

    if (LIST_ITEM.test(line)) {
      const { block, next } = parseList(lines, index, indentOf(LIST_ITEM.exec(line)![1]));
      blocks.push(block);
      index = next;
      continue;
    }

    const paragraphLines = [trimmed];
    index += 1;
    while (index < lines.length && lines[index].trim() && !startsBlock(lines, index)) {
      paragraphLines.push(lines[index].trim());
      index += 1;
    }
    blocks.push({ type: "paragraph", text: joinSoftLines(paragraphLines) });
  }

  return blocks.length > 0 ? blocks : [{ type: "paragraph", text }];
}

// Order matters: code spans first (their content is literal), then links, then emphasis.
const INLINE = new RegExp([
  "(`+)([\\s\\S]+?)\\1(?!`)",                         // 1,2 code
  "\\[([^\\]]+)\\]\\(\\s*<?([^)\\s>]+)>?(?:\\s+\"[^\"]*\")?\\s*\\)", // 3,4 link
  "\\*\\*(?=\\S)([\\s\\S]+?)\\*\\*",                 // 5 bold
  "(?<![\\w])__(?=\\S)([\\s\\S]+?)__(?![\\w])",       // 6 bold
  "~~(?=\\S)([\\s\\S]+?)~~",                          // 7 strike
  "(?<![*\\w])\\*(?=[^\\s*])([^*]+?)\\*(?![*\\w])",  // 8 italic
  "(?<![\\w])_(?=[^\\s_])([^_]+?)_(?![\\w])",         // 9 italic
  "(https?:\\/\\/[\\x21-\\x7e]+)"                      // 10 bare URL
].join("|"), "g");

const TRAILING_PUNCTUATION = /[.,;:!?)\]"'`<>]+$/;

function ExternalLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} title={href} target="_blank" rel="noopener noreferrer"
      onClick={(event) => {
        event.preventDefault();
        void openExternal(href);
      }}>
      {children}
    </a>
  );
}

export function renderInlineMarkdown(text: string, keyPrefix = ""): ReactNode[] {
  const parts: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  const pattern = new RegExp(INLINE.source, "g");

  while ((match = pattern.exec(text)) !== null) {
    let token = match[0];
    const key = `${keyPrefix}${match.index}`;
    let node: ReactNode;

    if (match[2] !== undefined) {
      node = <code key={key}>{match[2].replace(/^ (.+) $/, "$1")}</code>;
    } else if (match[3] !== undefined) {
      const href = match[4];
      const label = renderInlineMarkdown(match[3], `${key}-`);
      node = isSafeExternalUrl(href) ? <ExternalLink key={key} href={href}>{label}</ExternalLink> : <span key={key}>{label}</span>;
    } else if (match[5] !== undefined || match[6] !== undefined) {
      node = <strong key={key}>{renderInlineMarkdown(match[5] ?? match[6], `${key}-`)}</strong>;
    } else if (match[7] !== undefined) {
      node = <del key={key}>{renderInlineMarkdown(match[7], `${key}-`)}</del>;
    } else if (match[8] !== undefined || match[9] !== undefined) {
      node = <em key={key}>{renderInlineMarkdown(match[8] ?? match[9], `${key}-`)}</em>;
    } else {
      // Bare URL: sentence punctuation after it is not part of the link.
      const url = token.replace(TRAILING_PUNCTUATION, "");
      token = url;
      pattern.lastIndex = match.index + url.length;
      node = <ExternalLink key={key} href={url}>{url}</ExternalLink>;
    }

    if (match.index > lastIndex) parts.push(text.slice(lastIndex, match.index));
    parts.push(node);
    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) parts.push(text.slice(lastIndex));
  return parts;
}

export function isMultilineOutput(text: string): boolean {
  return text.includes("\n");
}

export function isApprovalMessage(text: string): boolean {
  const normalized = text.trim();
  return /需要(审批|审核)/.test(normalized) || /需要在桌面端批准后才能执行/.test(normalized);
}

export function isCommandTool(toolName: string): boolean {
  return /^(bash|shell|terminal|exec|command)$/i.test(toolName);
}

export function looksLikeCommand(text: string): boolean {
  return /^\s*(\$|\.\/|pnpm|npm|yarn|bun|node|tsx|python3?|cargo|mvn|gradle|git|docker|kubectl|curl|sed|rg|cat|ls|cd|mkdir|rm|cp|mv|bash|sh)\b/.test(text);
}

export function looksLikeCommandOutput(text: string): boolean {
  const trimmed = text.trim();
  return looksLikeCommand(trimmed) || /^\s*(\$|>|error:|warning:|Process exited|Exit status|RUN\s+v)/im.test(trimmed);
}

export { fileNameFromPath } from "./misc";

function isTableStart(lines: string[], index: number): boolean {
  return isTableRow(lines[index]) && Boolean(lines[index + 1]?.match(/^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/));
}

function isTableRow(line: string): boolean {
  return line.includes("|") && line.trim().replace(/\|/g, "").trim().length > 0;
}

function parseTableRow(line: string): string[] {
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => cell.trim());
}

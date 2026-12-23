import { createHash } from "node:crypto";
import { vi } from "vitest";

/** A fake of the three GitHub addresses the skill market reads. */
export type FakeFile = { content?: string; mode?: string; type?: string; size?: number; sha?: string; served?: string };

export const COMMIT = "a".repeat(40);
export const gitSha = (content: string) =>
  createHash("sha1").update(`blob ${Buffer.byteLength(content)}\0`).update(content).digest("hex");

export function fakeGitHub(files: Record<string, FakeFile | string>, options: {
  commit?: string;
  /** Runs before each raw download; reject to fail it. */
  before?: (path: string, signal: AbortSignal) => Promise<void> | void;
} = {}) {
  const commit = options.commit ?? COMMIT;
  const entries = Object.entries(files).map(([path, value]) => ({ path, ...(typeof value === "string" ? { content: value } : value) }) as { path: string } & FakeFile);
  const urls: string[] = [];
  const fetcher = vi.fn(async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    urls.push(url);
    if (url === "https://api.github.com/repos/anthropics/skills/commits/main") return Response.json({ sha: commit });
    if (url.startsWith("https://api.github.com/repos/anthropics/skills/git/trees/")) {
      return Response.json({ truncated: false, tree: entries.map(({ path, content = "", mode = "100644", type = "blob", size, sha }) =>
        ({ path, mode, type, sha: sha ?? gitSha(content), size: size ?? Buffer.byteLength(content) })) });
    }
    const prefix = `https://raw.githubusercontent.com/anthropics/skills/${commit}/`;
    const path = url.slice(prefix.length).split("/").map(decodeURIComponent).join("/");
    const entry = entries.find(item => item.path === path);
    if (!url.startsWith(prefix) || !entry) return new Response("", { status: 404 });
    await options.before?.(path, init!.signal!);
    return new Response(entry.served ?? entry.content ?? "");
  });
  return { fetcher: fetcher as unknown as typeof fetch, calls: fetcher, urls };
}

export const skillMd = (name: string, description = `${name} skill`) => `---\nname: ${name}\ndescription: ${description}\n---\n正文`;

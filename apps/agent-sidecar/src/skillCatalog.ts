import { createHash } from "node:crypto";

import type { OfficialSkillFile, SkillCatalog, SkillReview } from "@app/protocol";

import { parseSkill } from "./skills.js";

export const OFFICIAL_REPOSITORY = "anthropics/skills";
export const CONCURRENT_DOWNLOADS = 6;
const REQUEST_TIMEOUT_MS = 20_000;
const SCRIPT = /\.(py|js|mjs|cjs|ts|sh|bash|zsh|rb|pl|ps1)$/i;

export type TreeFile = OfficialSkillFile & { sha: string; executable: boolean };

export const isSkillId = (value: unknown): value is string => typeof value === "string" && /^[a-z0-9][a-z0-9-]{0,63}$/.test(value);
export const isCommit = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{40}$/.test(value);

const unusable = () => new Error("官方目录数据异常");
const offline = () => new Error("无法连接 GitHub，请检查网络");

async function request(url: string, fetcher: typeof fetch, signal?: AbortSignal): Promise<Response> {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  let response: Response;
  try {
    // A redirect could lead outside the official repository, so it counts as a failure.
    response = await fetcher(url, {
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      redirect: "manual",
      headers: { "User-Agent": "Botyard" }
    });
  } catch {
    signal?.throwIfAborted();
    throw offline();
  }
  if (response.ok) return response;
  await response.body?.cancel().catch(() => undefined);
  if ((response.status === 403 || response.status === 429) && response.headers.get("x-ratelimit-remaining") === "0") {
    const reset = new Date(Number(response.headers.get("x-ratelimit-reset")) * 1000);
    const time = [reset.getHours(), reset.getMinutes()].map(part => String(part).padStart(2, "0")).join(":");
    throw new Error(`GitHub 请求次数已用完，${time} 后可以再试`);
  }
  throw new Error(`GitHub 请求失败 ${response.status}`);
}

async function json(url: string, fetcher: typeof fetch, signal?: AbortSignal): Promise<Record<string, unknown>> {
  const response = await request(url, fetcher, signal);
  let text: string;
  try {
    text = await response.text();
  } catch {
    signal?.throwIfAborted();
    throw offline();
  }
  try {
    const value: unknown = JSON.parse(text);
    if (value && typeof value === "object") return value as Record<string, unknown>;
  } catch {
    // Reported below.
  }
  throw unusable();
}

const safePath = (parts: string[]) =>
  parts.every(part => part !== "" && part !== "." && part !== ".." && !/[\\\u0000-\u001f\u007f]/.test(part));

/** The files of every official skill at `commit`; a skill with anything unsafe in it is left out. */
export async function readTree(commit: string, fetcher: typeof fetch = fetch, signal?: AbortSignal): Promise<Map<string, TreeFile[]>> {
  if (!isCommit(commit)) throw unusable();
  const data = await json(`https://api.github.com/repos/${OFFICIAL_REPOSITORY}/git/trees/${commit}?recursive=1`, fetcher, signal);
  if (data.truncated !== false || !Array.isArray(data.tree)) throw unusable();

  const found = new Map<string, TreeFile[]>();
  const names = new Map<string, Map<string, string>>();
  const unsafe = new Set<string>();
  for (const entry of data.tree as Record<string, unknown>[]) {
    if (!entry || typeof entry.path !== "string") throw unusable();
    const [top, id, ...parts] = entry.path.split("/");
    if (top !== "skills" || !isSkillId(id) || !parts.length) continue;
    if (!safePath(parts)) { unsafe.add(id); continue; }
    // Two names differing only in case would overwrite each other on macOS.
    const seen = names.get(id) ?? names.set(id, new Map()).get(id)!;
    for (let depth = 1; depth <= parts.length; depth++) {
      const prefix = parts.slice(0, depth).join("/");
      const known = seen.get(prefix.toLowerCase());
      if (known !== undefined && known !== prefix) unsafe.add(id);
      seen.set(prefix.toLowerCase(), prefix);
    }
    if (entry.type === "tree") continue;
    if (entry.type !== "blob" || (entry.mode !== "100644" && entry.mode !== "100755")) { unsafe.add(id); continue; }
    const { sha, size } = entry;
    if (!isCommit(sha) || !Number.isSafeInteger(size) || (size as number) < 0) throw unusable();
    const file = parts.join("/");
    const executable = entry.mode === "100755";
    const files = found.get(id) ?? found.set(id, []).get(id)!;
    files.push({ path: file, size: size as number, sha, executable, script: file !== "SKILL.md" && (executable || SCRIPT.test(file)) });
  }
  return new Map([...found].filter(([id, files]) => !unsafe.has(id) && files.some(file => file.path === "SKILL.md")));
}

/** Downloads one file and accepts it only if it is byte for byte the one in the tree. */
export async function downloadFile(commit: string, id: string, file: TreeFile, fetcher: typeof fetch = fetch, signal?: AbortSignal): Promise<Buffer> {
  const location = ["skills", id, ...file.path.split("/")].map(encodeURIComponent).join("/");
  const response = await request(`https://raw.githubusercontent.com/${OFFICIAL_REPOSITORY}/${commit}/${location}`, fetcher, signal);
  const failed = () => new Error(`${file.path} 校验失败`);
  const chunks: Uint8Array[] = [];
  let length = 0;
  const reader = response.body?.getReader();
  try {
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > file.size) break;
      chunks.push(value);
    }
  } catch {
    signal?.throwIfAborted();
    throw offline();
  }
  if (length > file.size) {
    await reader!.cancel().catch(() => undefined);
    throw failed();
  }
  const content = Buffer.concat(chunks);
  if (length !== file.size || createHash("sha1").update(`blob ${length}\0`).update(content).digest("hex") !== file.sha) throw failed();
  return content;
}

/** Runs `work` over `items`, a few at a time. Stops starting new ones after a failure and waits for the rest. */
export async function inBatches<T>(items: T[], work: (item: T) => Promise<void>, onFailure?: () => void): Promise<void> {
  let next = 0;
  let failure: { reason: unknown } | undefined;
  await Promise.all(Array.from({ length: Math.min(CONCURRENT_DOWNLOADS, items.length) }, async () => {
    while (!failure && next < items.length) {
      try {
        await work(items[next++]!);
      } catch (reason) {
        if (!failure) {
          failure = { reason };
          onFailure?.();
        }
      }
    }
  }));
  if (failure) throw failure.reason;
}

export async function fetchCatalog(fetcher: typeof fetch = fetch): Promise<SkillCatalog> {
  const { sha: commit } = await json(`https://api.github.com/repos/${OFFICIAL_REPOSITORY}/commits/main`, fetcher);
  if (!isCommit(commit)) throw unusable();
  const tree = await readTree(commit, fetcher);
  if (!tree.size) throw unusable();
  const descriptions = new Map<string, string>();
  await inBatches([...tree], async ([id, files]) => {
    const file = files.find(item => item.path === "SKILL.md")!;
    const text = await downloadFile(commit, id, file, fetcher).then(String, () => undefined);
    descriptions.set(id, text === undefined ? "" : parseSkill(text, id).description);
  });
  return {
    commit,
    skills: [...tree.keys()].sort().map(id => ({
      id,
      description: descriptions.get(id) ?? "",
      files: tree.get(id)!.map(({ path, size, script }) => ({ path, size, script }))
    }))
  };
}

function licenseKind(text: string): SkillReview["license"] {
  const start = text.slice(0, 1000);
  if (start.includes("Apache License") && start.includes("Version 2.0")) return "Apache 2.0";
  return start.includes("MIT License") ? "MIT" : "other";
}

/** What the confirmation window shows before anything is installed. */
export async function reviewSkill(commit: string, id: string, fetcher: typeof fetch = fetch): Promise<SkillReview> {
  if (!isCommit(commit) || !isSkillId(id)) throw new Error("无效的技能操作");
  const files = (await readTree(commit, fetcher)).get(id);
  if (!files) throw new Error("官方目录中没有这个技能");
  const read = async (file: TreeFile) => String(await downloadFile(commit, id, file, fetcher));
  const license = ["LICENSE", "LICENSE.txt", "LICENSE.md"].map(name => files.find(file => file.path === name)).find(Boolean);
  return {
    skillMd: await read(files.find(file => file.path === "SKILL.md")!),
    license: license ? licenseKind(await read(license)) : "none"
  };
}

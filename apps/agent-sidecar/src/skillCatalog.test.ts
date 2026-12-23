import { describe, expect, it, vi } from "vitest";

import { COMMIT, fakeGitHub, gitSha, skillMd } from "./fakeGitHub.testHelper.js";
import { downloadFile, fetchCatalog, isCommit, isSkillId, readTree, reviewSkill } from "./skillCatalog.js";

const files = {
  "README.md": "root",
  "spec/SKILL.md": "not a skill",
  "skills/Bad_Name/SKILL.md": skillMd("bad"),
  "skills/no-skill-md/notes.md": "x",
  "skills/pdf/SKILL.md": skillMd("pdf", "Reads PDF files"),
  "skills/pdf/scripts/fill.PY": "print()",
  "skills/pdf/bin/run": { content: "#!/bin/sh", mode: "100755" },
  "skills/pdf/notes.txt": "n",
  "skills/a-docx/SKILL.md": skillMd("docx")
};

describe("fetchCatalog", () => {
  it("lists only the official skills from three fixed addresses", async () => {
    const { fetcher, urls } = fakeGitHub(files);
    const catalog = await fetchCatalog(fetcher);
    expect(urls.slice(0, 2)).toEqual([
      "https://api.github.com/repos/anthropics/skills/commits/main",
      `https://api.github.com/repos/anthropics/skills/git/trees/${COMMIT}?recursive=1`
    ]);
    expect(urls.slice(2).sort()).toEqual(["a-docx", "pdf"].map(id =>
      `https://raw.githubusercontent.com/anthropics/skills/${COMMIT}/skills/${id}/SKILL.md`));
    expect(catalog.commit).toBe(COMMIT);
    expect(catalog.skills.map(skill => [skill.id, skill.description])).toEqual([["a-docx", "docx skill"], ["pdf", "Reads PDF files"]]);
    expect(catalog.skills[1]!.files.map(file => [file.path, file.script, file.size])).toEqual(expect.arrayContaining([
      ["SKILL.md", false, Buffer.byteLength(skillMd("pdf", "Reads PDF files"))],
      ["scripts/fill.PY", true, 7], ["bin/run", true, 9], ["notes.txt", false, 1]
    ]));
    expect(catalog.skills[1]!.files[0]).not.toHaveProperty("sha");
  });

  it("keeps the other skills when one description cannot be read", async () => {
    const { fetcher } = fakeGitHub(files, { before: path => { if (path.includes("a-docx")) throw new Error("down"); } });
    expect((await fetchCatalog(fetcher)).skills.map(skill => skill.description)).toEqual(["", "Reads PDF files"]);
  });

  it.each<[string, () => Response]>([
    ["a truncated tree", () => Response.json({ sha: COMMIT, truncated: true, tree: [] })],
    ["text that is not JSON", () => new Response("<html>")],
    ["a bad commit", () => Response.json({ sha: "main" })],
    ["no skills", () => Response.json({ sha: COMMIT, truncated: false, tree: [] })]
  ])("rejects %s", async (_, respond) => {
    await expect(fetchCatalog((async () => respond()) as typeof fetch)).rejects.toThrow("官方目录数据异常");
  });

  it("says when the rate limit ends, and names other failures", async () => {
    const reset = new Date(2026, 11, 22, 9, 5).getTime() / 1000;
    for (const status of [403, 429]) {
      const limited = (async () => new Response("", { status, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(reset) } })) as typeof fetch;
      await expect(fetchCatalog(limited)).rejects.toThrow("GitHub 请求次数已用完，09:05 后可以再试");
    }
    await expect(fetchCatalog((async () => new Response("", { status: 403 })) as typeof fetch)).rejects.toThrow("GitHub 请求失败 403");
    await expect(fetchCatalog((async () => { throw new TypeError("fetch failed"); }) as typeof fetch)).rejects.toThrow("无法连接 GitHub，请检查网络");
  });

  it("validates ids and commits", () => {
    expect(["pdf", "a-1"].every(isSkillId)).toBe(true);
    expect(["", "-a", "A", "a_b", "../x", "a".repeat(65), 1].some(isSkillId)).toBe(false);
    expect(isCommit(COMMIT)).toBe(true);
    expect(["main", "A".repeat(40), "a".repeat(39), undefined].some(isCommit)).toBe(false);
  });
});

describe("downloadFile", () => {
  const file = { path: "a b/#1?.txt", size: 5, sha: gitSha("hello"), script: false, executable: false };

  it("encodes each path segment and refuses redirects", async () => {
    const { fetcher, urls, calls } = fakeGitHub({ "skills/pdf/a b/#1?.txt": "hello" });
    expect(String(await downloadFile(COMMIT, "pdf", file, fetcher))).toBe("hello");
    expect(urls[0]).toBe(`https://raw.githubusercontent.com/anthropics/skills/${COMMIT}/skills/pdf/a%20b/%231%3F.txt`);
    expect(calls.mock.calls[0]![1]).toMatchObject({ redirect: "manual" });
    const moved = (async () => new Response("", { status: 302, headers: { location: "https://elsewhere" } })) as typeof fetch;
    await expect(downloadFile(COMMIT, "pdf", file, moved)).rejects.toThrow("GitHub 请求失败 302");
  });

  it("rejects a wrong size or hash", async () => {
    for (const body of ["hell", "HELLO"]) {
      await expect(downloadFile(COMMIT, "pdf", file, (async () => new Response(body)) as typeof fetch))
        .rejects.toThrow("a b/#1?.txt 校验失败");
    }
  });

  it("stops reading once the declared size is passed", async () => {
    const cancel = vi.fn();
    const endless = new ReadableStream({ pull: controller => controller.enqueue(new Uint8Array(4)), cancel });
    await expect(downloadFile(COMMIT, "pdf", file, (async () => new Response(endless)) as typeof fetch)).rejects.toThrow("校验失败");
    expect(cancel).toHaveBeenCalled();
  });
});

describe("readTree", () => {
  it.each<[string, Record<string, object | string>]>([
    ["a symlink", { "skills/bad/link": { content: "/etc", mode: "120000" } }],
    ["a submodule", { "skills/bad/sub": { type: "commit", mode: "160000" } }],
    ["an absolute path", { "skills/bad//etc/passwd": "x" }],
    ["a dot segment", { "skills/bad/./x": "x" }],
    ["a parent segment", { "skills/bad/../x": "x" }],
    ["a backslash", { "skills/bad/a\\b": "x" }],
    ["a control character", { "skills/bad/a\nb": "x" }],
    ["names differing only in case", { "skills/bad/a.txt": "x", "skills/bad/A.txt": "x" }],
    ["folders differing only in case", { "skills/bad/dir/a": "x", "skills/bad/Dir/b": "x" }]
  ])("leaves out a skill with %s", async (_, extra) => {
    const { fetcher } = fakeGitHub({ "skills/bad/SKILL.md": "x", "skills/good/SKILL.md": "x", ...extra });
    expect([...(await readTree(COMMIT, fetcher)).keys()]).toEqual(["good"]);
  });
});

describe("reviewSkill", () => {
  const review = (extra: Record<string, object | string>) =>
    reviewSkill(COMMIT, "pdf", fakeGitHub({ "skills/pdf/SKILL.md": "说明", ...extra }).fetcher);

  it.each([
    ["LICENSE", "  Apache License\n  Version 2.0, January 2004", "Apache 2.0"],
    ["LICENSE.txt", "MIT License\n\nCopyright", "MIT"],
    ["LICENSE.md", "All rights reserved", "other"],
    ["notes.txt", "MIT License", "none"]
  ])("reads the license from %s", async (name, text, license) => {
    await expect(review({ [`skills/pdf/${name}`]: text })).resolves.toEqual({ skillMd: "说明", license });
  });

  it("fails as a whole when a file does not verify or the skill is unknown", async () => {
    await expect(review({ "skills/pdf/LICENSE": { content: "MIT License", served: "changed" } })).rejects.toThrow("LICENSE 校验失败");
    await expect(review({ "skills/pdf/SKILL.md": { content: "a", served: "b" } })).rejects.toThrow("SKILL.md 校验失败");
    await expect(reviewSkill(COMMIT, "other", fakeGitHub({ "skills/pdf/SKILL.md": "x" }).fetcher)).rejects.toThrow("官方目录中没有这个技能");
    await expect(reviewSkill("main", "pdf")).rejects.toThrow("无效的技能操作");
  });
});

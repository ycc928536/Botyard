import { describe, expect, it } from "vitest";
import { isValidElement, type ReactElement } from "react";
import { parseMarkdownBlocks, renderInlineMarkdown } from "./markdown";

const inline = (text: string) => renderInlineMarkdown(text).map(n => isValidElement(n) ? { tag: (n as ReactElement).type, props: (n as ReactElement<any>).props } : n);

describe("parseMarkdownBlocks", () => {
  it("parses numbered lines as an ordered list instead of one paragraph", () => {
    const blocks = parseMarkdownBlocks("你希望继续哪一项？\n\n1. 数据补录\n2. 批量导入\n3) 状态修复\n\n回复序号即可。");
    expect(blocks).toEqual([
      { type: "paragraph", text: "你希望继续哪一项？" },
      { type: "list", items: [{ text: "数据补录" }, { text: "批量导入" }, { text: "状态修复" }], ordered: true, start: 1 },
      { type: "paragraph", text: "回复序号即可。" }
    ]);
  });

  it("ends a paragraph where a numbered list begins and keeps the start number", () => {
    const blocks = parseMarkdownBlocks("步骤如下：\n3. 第三步\n4. 第四步");
    expect(blocks[0]).toEqual({ type: "paragraph", text: "步骤如下：" });
    expect(blocks[1]).toMatchObject({ type: "list", ordered: true, start: 3 });
  });

  it("supports h1, rules, quotes and the code fence language", () => {
    const blocks = parseMarkdownBlocks("# 标题\n\n---\n\n> 引用一\n> 引用二\n\n```ts\nconst a = 1;\n```");
    expect(blocks[0]).toEqual({ type: "heading", level: 1, text: "标题" });
    expect(blocks[1]).toEqual({ type: "rule" });
    expect(blocks[2]).toEqual({ type: "quote", blocks: [{ type: "paragraph", text: "引用一引用二" }] });
    expect(blocks[3]).toEqual({ type: "code", text: "const a = 1;", lang: "ts" });
  });

  it("nests lists by indentation and reads task items", () => {
    const [list] = parseMarkdownBlocks("- 父项\n  - 子项 A\n  - 子项 B\n- [x] 完成\n- [ ] 待办");
    expect(list).toMatchObject({ type: "list" });
    if (list.type !== "list") throw new Error();
    expect(list.items[0].children?.items.map(i => i.text)).toEqual(["子项 A", "子项 B"]);
    expect(list.items[1]).toEqual({ text: "完成", checked: true });
    expect(list.items[2]).toEqual({ text: "待办", checked: false });
  });

  it("does not treat a horizontal rule or bold line as a list", () => {
    expect(parseMarkdownBlocks("**加粗** 开头")[0].type).toBe("paragraph");
    expect(parseMarkdownBlocks("***")[0].type).toBe("rule");
  });
});

describe("renderInlineMarkdown", () => {
  it("renders http links and refuses unsafe ones", () => {
    const [a] = inline("[文档](https://example.com/a?b=1)") as any[];
    expect(a.props.href).toBe("https://example.com/a?b=1");
    const [bad] = inline("[点我](javascript:alert(1))") as any[];
    expect(bad.tag).toBe("span");
    expect(bad.props.href).toBeUndefined();
  });

  it("links bare URLs without trailing punctuation", () => {
    const nodes = inline("见 https://example.com/x。") as any[];
    expect(nodes[1].props.href).toBe("https://example.com/x");
    expect(nodes[2]).toBe("。");
  });

  it("handles emphasis, strike and keeps code literal", () => {
    expect(inline("*斜* ~~删~~ **粗**").map((n: any) => n.tag).filter(Boolean)).toEqual(["em", "del", "strong"]);
    const [code] = inline("`a *b* [c](https://x.y)`") as any[];
    expect(code.tag).toBe("code");
    expect(code.props.children).toBe("a *b* [c](https://x.y)");
  });

  it("does not italicize snake_case or multiplication", () => {
    expect(inline("snake_case_name 2*3*4")).toEqual(["snake_case_name 2*3*4"]);
  });
});

it("stops a bare URL at the first non-ASCII character", () => {
  const nodes = renderInlineMarkdown("看 https://example.com/docs。删掉了旧入口") as any[];
  expect(nodes[1].props.href).toBe("https://example.com/docs");
  expect(nodes[2]).toBe("。删掉了旧入口");
});

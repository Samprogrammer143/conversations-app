import { describe, expect, it } from "vitest";
import { HOLD_MS, newestOf, noteLive, settleLive, type LivePiece } from "../src/renderer/lib/live-text";
import { nextShown } from "../src/renderer/components/LiveMarkdown";
import { closeOpen, renderBlocks, renderMarkdown } from "../src/renderer/components/Markdown";
import { parseTranscript } from "../src/main/index/parse";
import type { TranscriptItem } from "../src/shared/types";

const text = (seq: number, markdown: string) => ({ kind: "text", seq, markdown }) as unknown as TranscriptItem;
const long = "The tide comes in twice a day, and the boats wait for it.";
const shown = (p: LivePiece[], items: TranscriptItem[], now = 0) => settleLive(p, items, now).show.map((x) => x.text);

describe("A reply being written", () => {
  it("stays after the session lets go of it, until the chat has it", () => {
    let p = noteLive([], "The tide", 4, 0);
    p = noteLive(p, long, 4, 10);
    expect(p).toHaveLength(1);
    p = noteLive(p, "", 4, 20);
    expect(shown(p, [text(4, "Before")], 30)).toEqual([long]);
    expect(shown(p, [text(4, "Before"), text(6, `${long}\n`)], 40)).toEqual([]);
  });
  it("isn't taken for an older message with the same words", () => {
    const p = noteLive(noteLive([], long, 7, 0), "", 7, 1);
    expect(shown(p, [text(7, long)], 2)).toEqual([long]);
  });
  it("is never shown twice when the chat has it first", () => {
    const p = noteLive([], long, 4, 0);
    expect(shown(p, [text(5, `${long} And more.`)])).toEqual([]);
    expect(p).toHaveLength(1);
  });
  it("makes room for the next one, both shown while neither is in the chat", () => {
    let p = noteLive([], long, 4, 0);
    p = noteLive(p, "Now the second one starts.", 4, 5);
    expect(shown(p, [], 6)).toEqual([long, "Now the second one starts."]);
    expect(p[0].key).not.toBe(p[1].key);
  });
  it("tried again from its start is the same one", () => {
    expect(noteLive(noteLive([], long, 4, 0), "The", 4, 5).map((x) => x.text)).toEqual(["The"]);
  });
  it("the chat never got goes after a while", () => {
    const p = noteLive(noteLive([], long, 4, 0), "", 4, 0);
    expect(shown(p, [], HOLD_MS + 1)).toEqual([]);
  });
});

describe("A reply as the chat's own file gets it", () => {
  // The real reading of the file: a turn that goes on ends in a line whose number the next message takes.
  let n = 0;
  const line = (type: string, content: unknown) => JSON.stringify({ type, uuid: `u${++n}`, parentUuid: n > 1 ? `u${n - 1}` : null, sessionId: "s", cwd: "C:/x", timestamp: new Date(1e12 + n * 1000).toISOString(), message: { role: type, ...(type === "assistant" ? { model: "claude-opus-5-5" } : {}), content } });
  const read = (lines: string[]) => parseTranscript(Buffer.from(`${lines.join("\n")}\n`), { machineForCwd: () => null } as never).items;
  it.each([
    ["at once", []],
    ["after a tool", [() => line("assistant", [{ type: "tool_use", id: "t1", name: "Read", input: { file_path: "a" } }]), () => line("user", [{ type: "tool_result", tool_use_id: "t1", content: "x" }])]],
    ["after a word and a tool", [() => line("assistant", [{ type: "text", text: "Let me look." }]), () => line("assistant", [{ type: "tool_use", id: "t1", name: "Read", input: { file_path: "a" } }]), () => line("user", [{ type: "tool_result", tool_use_id: "t1", content: "x" }])]],
    ["after thinking", [() => line("assistant", [{ type: "thinking", thinking: "Hm.", signature: "s" }])]],
  ])("is there once: %s", (_name, before) => {
    n = 0;
    const lines = [line("user", "How do tides work?"), ...before.map((f) => f())];
    const items = read(lines);
    let p = noteLive([], long, newestOf(items), 0);
    p = noteLive(p, "", newestOf(items), 1);
    expect(shown(p, items, 2)).toEqual([long]);
    const after = read([...lines, line("assistant", [{ type: "text", text: long }])]);
    expect(after.some((i) => i.kind === "text" && i.markdown === long)).toBe(true);
    expect(shown(p, after, 3)).toEqual([]);
  });
  it("two that begin alike: each goes only when its own is there", () => {
    const a = "Now let me update the file with the first change.";
    const b = "Now let me update the file with the second change.";
    let p = noteLive(noteLive([], a, 1, 0), "", 1, 1);
    p = noteLive(noteLive(p, b, 1, 2), "", 1, 3);
    let r = settleLive(p, [text(2, a)], 4);
    expect(r.show.map((x) => x.text)).toEqual([b]);
    // (Looked at again with nothing new: still there.)
    r = settleLive(r.left, [text(2, a)], 5);
    expect(r.show.map((x) => x.text)).toEqual([b]);
    expect(settleLive(r.left, [text(2, a), text(4, b)], 6).show).toEqual([]);
  });
  it("opened in the middle of it: only this turn's messages can be it", () => {
    const p = noteLive(noteLive([], long, -1, 0), "", -1, 1);
    const you = { kind: "user", seq: 5, text: "Again?", images: [] } as unknown as TranscriptItem;
    expect(shown(p, [text(3, long), you], 2)).toEqual([long]);
    expect(shown(p, [text(3, long), you, text(6, long)], 2)).toEqual([]);
  });
});

describe("Its words", () => {
  it("come out evenly, all of them, and never go back", () => {
    let n = 0, frames = 0, most = 0;
    while (n < 600 && frames < 1000) {
      const next = nextShown(n, 600, 16, false);
      expect(next).toBeGreaterThan(n);
      most = Math.max(most, next - n);
      n = next;
      frames++;
    }
    expect(n).toBe(600);
    expect(most).toBeLessThan(40);
    expect(nextShown(600, 400, 16, false)).toBe(400);
  });
  it("draw the same as the finished message, block by block", () => {
    const t = "# A title\n\nSome **bold** and `code`.\n\n1. one\n2. two\n\n   more\n\n```ts\nconst a = 1;\n\nconst b = 2;\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n> quoted\n\nThe [end](https://example.com).";
    expect(renderBlocks(t, false).map((b) => b.html()).join("")).toBe(renderMarkdown(t));
    expect(renderBlocks(t, false)).toHaveLength(7);
  });
  it("show no stray marks while they are written", () => {
    expect(closeOpen("Some **bo")).toBe("Some **bo**");
    expect(closeOpen("Some **")).toBe("Some ");
    expect(closeOpen("Some **bold*")).toBe("Some **bold**");
    expect(closeOpen("Run `npm")).toBe("Run `npm`");
    expect(closeOpen("Run `a ** b` and")).toBe("Run `a ** b` and");
    expect(closeOpen("```ts\nconst a = `x")).toBe("```ts\nconst a = `x");
    expect(closeOpen("Done **all**.")).toBe("Done **all**.");
    for (const t of ["```js\nlet a;\n\nb = a ** 2", "Text\n\n~~~\n\nx = `y", "````md\n```js\n```\n\n**"]) expect(closeOpen(t)).toBe(t);
    expect(closeOpen("```js\na\n```\n\nThen **bo")).toBe("```js\na\n```\n\nThen **bo**");
  });
});

import { describe, expect, it } from "vitest";
import { HOLD_MS, noteLive, stillLive, type LivePiece } from "../src/renderer/lib/live-text";
import { nextShown } from "../src/renderer/components/LiveMarkdown";
import { closeOpen, renderBlocks, renderMarkdown } from "../src/renderer/components/Markdown";
import type { TranscriptItem } from "../src/shared/types";

const text = (seq: number, markdown: string) => ({ kind: "text", seq, markdown }) as unknown as TranscriptItem;
const long = "The tide comes in twice a day, and the boats wait for it.";
const shown = (p: LivePiece[], items: TranscriptItem[], now = 0) => stillLive(p, items, now).map((x) => x.text);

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
  });
});

import { describe, expect, it } from "vitest";
import { bubbles, typingMs } from "../src/percy/bubbles.ts";

describe("his messages", () => {
  it("are one bubble a paragraph", () => {
    expect(bubbles("Found it.\n\nIt was in chat:1.\nOn Tuesday.\r\n\r\n\nWant it open?")).toEqual(["Found it.", "It was in chat:1.\nOn Tuesday.", "Want it open?"]);
    expect(bubbles("One.")).toEqual(["One."]);
    expect(bubbles(" \n\n")).toEqual([]);
  });
  it("keep together what belongs together", () => {
    const list = "Two need you:\n\n- Checkout page\n\n- Login\n\n  It asks which key.\n\n- Footer";
    expect(bubbles(`${list}\n\nStart with the first.`)).toEqual([list, "Start with the first."]);
    const code = "```js\na();\n\nb();\n```";
    expect(bubbles(`It says\n\n${code}\n\nThat is all.`)).toEqual(["It says", code, "That is all."]);
    expect(bubbles("# Today\n\nAll done.")).toEqual(["# Today\n\nAll done."]);
    expect(bubbles("Look\n\n| a | b |\n|---|---|\n| 1 | 2 |")).toHaveLength(1);
  });
  it("are never a flood, and lose nothing", () => {
    const all = Array.from({ length: 12 }, (_, i) => `Line ${i}.`);
    const b = bubbles(all.join("\n\n"));
    expect(b).toHaveLength(6);
    expect(b.join("\n\n")).toBe(all.join("\n\n"));
    expect(typingMs("x".repeat(5000))).toBe(1300);
  });
});

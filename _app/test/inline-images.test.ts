import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findImagePaths, imageKey, isInside, MAX_IMAGES_PER_ITEM, resolveImagePath } from "../src/shared/inline-images";
import { allowedImagePath, keptImage, readFileImage, sniffImage } from "../src/main/inline-images";
import { parseTranscript } from "../src/main/index/parse";
import { EntryWriter, keptImage as keptForTranscript, stepsFor } from "../src/main/codex/history";
import { GENERATE_IMAGE, summariseCalls } from "../src/shared/summary";
import type { TranscriptItem } from "../src/shared/types";

// The smallest real PNG (1 by 1).
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

describe("finding image paths in text", () => {
  it("finds markdown images, plain and relative paths, in order, each once", () => {
    expect(findImagePaths("Here it is: ![a pigeon](out/pigeon.png)")).toEqual(["out/pigeon.png"]);
    expect(findImagePaths("![x](<C:/My Files/a b.png>) and ![y](./y.webp \"title\")")).toEqual(["C:/My Files/a b.png", "./y.webp"]);
    expect(findImagePaths("Saved pigeon.png, then ./art/bird.JPG and ../up/c.jpeg.")).toEqual(["pigeon.png", "./art/bird.JPG", "../up/c.jpeg"]);
    expect(findImagePaths("pigeon.png and again pigeon.png")).toEqual(["pigeon.png"]);
  });

  it("finds Windows paths, spaces and all, and POSIX ones", () => {
    expect(findImagePaths("Saved to C:\\Users\\Coding Enviroment\\Pictures\\pigeon.png.")).toContain("C:\\Users\\Coding Enviroment\\Pictures\\pigeon.png");
    expect(findImagePaths("Wrote /tmp/gen/out.gif and /home/sam/a.webp")).toEqual(["/tmp/gen/out.gif", "/home/sam/a.webp"]);
    expect(findImagePaths("`/home/sam/my pics/a b.png`")).toEqual(["/home/sam/my pics/a b.png"]);
    expect(findImagePaths("\\\\server\\share\\x.png")).toEqual(["\\\\server\\share\\x.png"]);
    // One path doesn't run into the next.
    expect(findImagePaths("C:\\a\\one.png and D:\\b\\two.png")).toEqual(["C:\\a\\one.png", "D:\\b\\two.png"]);
    // A plain name after a Windows folder in the same sentence is still found.
    expect(findImagePaths("I looked in C:\\temp and made out.png")).toContain("out.png");
  });

  it("leaves out web addresses and names that only start like an image", () => {
    expect(findImagePaths("![web](https://example.com/a.png) and https://x.org/b.jpg")).toEqual([]);
    expect(findImagePaths("backup.png.bak, x.pngs, notes.txt")).toEqual([]);
    expect(findImagePaths("file:///C:/Users/Sam/My%20Pics/a.png")).toEqual(["C:/Users/Sam/My Pics/a.png"]);
    expect(findImagePaths("no images here")).toEqual([]);
  });
});

describe("placing a path", () => {
  it("keeps whole paths and puts relative ones in the chat's folder, for either system", () => {
    expect(resolveImagePath("out/pigeon.png", "C:\\Users\\Sam\\proj")).toBe("C:\\Users\\Sam\\proj\\out\\pigeon.png");
    expect(resolveImagePath("../pigeon.png", "C:\\Users\\Sam\\proj")).toBe("C:\\Users\\Sam\\pigeon.png");
    expect(resolveImagePath("c:/x/./y.png", "/home/sam")).toBe("C:\\x\\y.png");
    expect(resolveImagePath("./out/a.png", "/home/sam/proj")).toBe("/home/sam/proj/out/a.png");
    expect(resolveImagePath("/tmp//a.png", "C:\\x")).toBe("/tmp/a.png");
    expect(resolveImagePath("a.png", null)).toBeNull();
    expect(resolveImagePath("~/a.png", "/home/sam")).toBeNull();
    expect(resolveImagePath("notes.txt", "/home/sam")).toBeNull();
  });

  it("compares Windows paths without case, and knows what is inside what", () => {
    expect(imageKey("C:/Users/Sam/A.png")).toBe(imageKey("c:\\users\\sam\\a.PNG"));
    expect(isInside("C:\\Users\\Sam\\proj\\a.png", "c:\\users\\sam\\PROJ\\")).toBe(true);
    expect(isInside("C:\\Users\\Sam\\project2\\a.png", "C:\\Users\\Sam\\proj")).toBe(false);
    expect(isInside("C:\\Users\\Sam\\proj\\..\\b.png", "C:\\Users\\Sam\\proj")).toBe(false);
    expect(isInside("/home/sam/proj/a.png", "/home/sam/proj")).toBe(true);
    expect(isInside("/home/sam/Proj/a.png", "/home/sam/proj")).toBe(false);
    expect(isInside("/etc/a.png", "C:\\x")).toBe(false);
  });
});

describe("reading an image file for the chat", () => {
  let dir: string;
  let chat: string;
  let other: string;
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "pigeon-inline-"));
    chat = path.join(dir, "chat");
    other = path.join(dir, "elsewhere");
    fs.mkdirSync(chat);
    fs.mkdirSync(other);
    fs.writeFileSync(path.join(chat, "pigeon.png"), PNG);
    fs.writeFileSync(path.join(other, "secret.png"), PNG);
    fs.writeFileSync(path.join(chat, "fake.png"), "not an image");
    fs.writeFileSync(path.join(chat, "notes.txt"), "text");
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("reads one in an allowed folder, as a data URL with a digest", async () => {
    const r = await readFileImage(path.join(chat, "pigeon.png"), [chat]);
    expect(r?.src.startsWith("data:image/png;base64,")).toBe(true);
    expect(r?.digest).toMatch(/^[0-9a-f]{20}$/);
    // The same picture has the same digest wherever it is.
    expect((await readFileImage(path.join(other, "secret.png"), [other]))?.digest).toBe(r?.digest);
  });

  it("refuses files outside the allowed folders, relative paths, non-images and missing files", async () => {
    expect(await readFileImage(path.join(other, "secret.png"), [chat])).toBeNull();
    expect(await readFileImage(path.join(chat, "..", "elsewhere", "secret.png"), [chat])).toBeNull();
    expect(await readFileImage("pigeon.png", [chat])).toBeNull();
    expect(await readFileImage(path.join(chat, "fake.png"), [chat])).toBeNull();
    expect(await readFileImage(path.join(chat, "notes.txt"), [chat])).toBeNull();
    expect(await readFileImage(path.join(chat, "gone.png"), [chat])).toBeNull();
    expect(await readFileImage(path.join(chat, "pigeon.png"), [null, undefined, "relative"])).toBeNull();
    expect(allowedImagePath(42, [chat])).toBeNull();
  });

  it("refuses an image over 20 MB", async () => {
    const big = path.join(chat, "big.png");
    fs.writeFileSync(big, Buffer.concat([PNG, Buffer.alloc(20 * 1024 * 1024)]));
    expect(await readFileImage(big, [chat])).toBeNull();
    fs.rmSync(big);
  });

  it("uses a smaller picture for the thumbnail when one is made", async () => {
    const r = await readFileImage(path.join(chat, "pigeon.png"), [chat], () => ({ buf: Buffer.from("small"), mediaType: "image/jpeg" }));
    expect(r?.src).toBe(`data:image/jpeg;base64,${Buffer.from("small").toString("base64")}`);
  });

  it("knows an image by its first bytes, and reads kept ones back", () => {
    expect(sniffImage(PNG)).toBe("image/png");
    expect(sniffImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(sniffImage(Buffer.from("GIF89a...."))).toBe("image/gif");
    expect(sniffImage(Buffer.from("RIFF0000WEBPVP8 "))).toBe("image/webp");
    expect(sniffImage(Buffer.from("hello"))).toBeNull();
    expect(keptImage(`data:image/png;base64,${PNG.toString("base64")}`)?.digest).toMatch(/^[0-9a-f]{20}$/);
    expect(keptImage(null)).toBeNull();
  });
});

// ------------------------------------------------------------ in the transcript

const CWD = "C:\\Users\\Sam\\proj";
const ctx = { sourcePath: "C:/t.jsonl", machineForCwd: () => "Home PC" };
let n = 0;
const id = () => `u-${++n}`;
const ts = (min: number) => new Date(Date.UTC(2026, 11, 20, 12, min)).toISOString();
function user(parent: string | null, text: string, min: number) {
  const uuid = id();
  return { uuid, line: { type: "user", uuid, parentUuid: parent, isSidechain: false, message: { role: "user", content: text }, timestamp: ts(min), cwd: CWD, promptSource: "typed" } };
}
function assistant(parent: string, content: unknown[], min: number) {
  const uuid = id();
  return { uuid, line: { type: "assistant", uuid, parentUuid: parent, isSidechain: false, message: { role: "assistant", model: "claude-opus-5-5", content }, timestamp: ts(min), cwd: CWD } };
}
function result(parent: string, toolUseId: string, content: unknown, min: number, isError = false) {
  const uuid = id();
  return { uuid, line: { type: "user", uuid, parentUuid: parent, isSidechain: false, message: { role: "user", content: [{ type: "tool_result", tool_use_id: toolUseId, content, ...(isError ? { is_error: true } : {}) }] }, timestamp: ts(min), cwd: CWD } };
}
const jsonl = (lines: object[]) => Buffer.from(lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
type Tools = Extract<TranscriptItem, { kind: "tools" }>;
type Text = Extract<TranscriptItem, { kind: "text" }>;

describe("images in a parsed transcript", () => {
  it("a Write of a PNG, a command naming one, a tool's own image and a path in the reply: each under its step, once per turn", () => {
    const u = user(null, "Draw a pigeon", 0);
    const a1 = assistant(u.uuid, [{ type: "tool_use", id: "w", name: "Write", input: { file_path: "C:\\Users\\Sam\\proj\\pigeon.png", content: "..." } }], 1);
    const r1 = result(a1.uuid, "w", "File created", 1);
    const a2 = assistant(r1.uuid, [{ type: "tool_use", id: "b", name: "Bash", input: { command: "python gen.py --out art/bird.webp" } }], 2);
    const r2 = result(a2.uuid, "b", "Saved art/bird.webp and C:\\Users\\Sam\\proj\\pigeon.png", 2);
    const a3 = assistant(r2.uuid, [{ type: "tool_use", id: "m", name: "mcp__browser__screenshot", input: {} }], 3);
    const r3 = result(a3.uuid, "m", [{ type: "text", text: "Here" }, { type: "image", source: { type: "base64", media_type: "image/png", data: PNG.toString("base64") } }], 3);
    const a4 = assistant(r3.uuid, [{ type: "text", text: "Here's the pigeon: ![pigeon](pigeon.png), plus ./new/extra.jpg" }], 4);
    const r = parseTranscript(jsonl([u.line, a1.line, r1.line, a2.line, r2.line, a3.line, r3.line, a4.line]), ctx);
    const tools = r.items.find((i) => i.kind === "tools") as Tools;
    expect(tools.calls[0].images).toEqual([{ path: "C:\\Users\\Sam\\proj\\pigeon.png", mediaType: "image/png" }]);
    // The command's second path is the pigeon, already shown: only the new one.
    expect(tools.calls[1].images).toEqual([{ path: "C:\\Users\\Sam\\proj\\art\\bird.webp", mediaType: "image/webp" }]);
    expect(tools.calls[2].images).toHaveLength(1);
    expect(tools.calls[2].images![0].key).toMatch(/\|0\|1$/);
    const text = r.items.find((i) => i.kind === "text") as Text;
    expect(text.images).toEqual([{ path: "C:\\Users\\Sam\\proj\\new\\extra.jpg", mediaType: "image/jpeg" }]);
  });

  it("shows the same file again in a later turn, and nothing for failed steps", () => {
    const u1 = user(null, "Make it", 0);
    const a1 = assistant(u1.uuid, [{ type: "text", text: "Saved pigeon.png" }], 1);
    const u2 = user(a1.uuid, "Again", 2);
    const a2 = assistant(u2.uuid, [{ type: "tool_use", id: "b", name: "Bash", input: { command: "convert x.png y.png" } }], 3);
    const r2 = result(a2.uuid, "b", "convert: not found", 3, true);
    const a3 = assistant(r2.uuid, [{ type: "text", text: "Still pigeon.png" }], 4);
    const r = parseTranscript(jsonl([u1.line, a1.line, u2.line, a2.line, r2.line, a3.line]), ctx);
    const texts = r.items.filter((i) => i.kind === "text") as Text[];
    expect(texts.map((t) => t.images?.length ?? 0)).toEqual([1, 1]);
    expect((r.items.find((i) => i.kind === "tools") as Tools).calls[0].images).toBeUndefined();
  });

  it("a Read of an image shows the image Claude Code kept, once, not the file as well", () => {
    const u = user(null, "Look", 0);
    const a1 = assistant(u.uuid, [{ type: "tool_use", id: "r", name: "Read", input: { file_path: "C:\\Users\\Sam\\proj\\a.png" } }], 1);
    const r1 = result(a1.uuid, "r", [{ type: "image", source: { type: "base64", media_type: "image/png", data: PNG.toString("base64") } }], 1);
    const a2 = assistant(r1.uuid, [{ type: "text", text: "I see a.png" }], 2);
    const r = parseTranscript(jsonl([u.line, a1.line, r1.line, a2.line]), ctx);
    const imgs = (r.items.find((i) => i.kind === "tools") as Tools).calls[0].images!;
    expect(imgs).toHaveLength(1);
    expect(imgs[0].key).toBeTruthy();
    expect(imgs[0].path).toBe("C:\\Users\\Sam\\proj\\a.png");
    expect((r.items.find((i) => i.kind === "text") as Text).images).toBeUndefined();
  });

  it("start_agent: the image files it reports, and image paths in its answer, under its card", () => {
    const u = user(null, "Ask Astra", 0);
    const a1 = assistant(u.uuid, [{ type: "tool_use", id: "s", name: "mcp__conversations_agents__start_agent", input: { model: "gpt-6.3-astra", prompt: "draw" } }], 1);
    const text = "GPT-6.3 Astra finished in 12s (agent abc123).\nFiles it changed: art/stone.png, src/a.ts\n\nIts answer:\nMade art/stone.png and /tmp/preview.gif.";
    const r1 = result(a1.uuid, "s", text, 1);
    const r = parseTranscript(jsonl([u.line, a1.line, r1.line]), ctx);
    expect((r.items.find((i) => i.kind === "tools") as Tools).calls[0].images).toEqual([
      { path: "C:\\Users\\Sam\\proj\\art\\stone.png", mediaType: "image/png" },
      { path: "/tmp/preview.gif", mediaType: "image/gif" },
    ]);
  });

  it("shows at most a handful under one step", () => {
    const u = user(null, "List", 0);
    const a1 = assistant(u.uuid, [{ type: "tool_use", id: "b", name: "Bash", input: { command: "ls" } }], 1);
    const r1 = result(a1.uuid, "b", Array.from({ length: 20 }, (_, i) => `img${i}.png`).join("\n"), 1);
    const r = parseTranscript(jsonl([u.line, a1.line, r1.line]), ctx);
    expect((r.items.find((i) => i.kind === "tools") as Tools).calls[0].images).toHaveLength(MAX_IMAGES_PER_ITEM);
  });
});

describe("Codex's image items as steps", () => {
  const w = () => new EntryWriter({ sessionId: "s", cwd: CWD, threadId: "t", model: "gpt-6.2-sol", version: "codex" }, null);
  const resultOf = (entries: { message?: { content?: unknown } }[]) => (entries[1].message!.content as { content: unknown; is_error?: boolean }[])[0];

  it("a generated image it saved: the path, which the chat then shows", () => {
    const saved = "C:\\Users\\Sam\\.codex\\generated_images\\t\\ig_1.png";
    const entries = stepsFor(w(), { type: "imageGeneration", id: "ig_1", status: "completed", revisedPrompt: "A pigeon", savedPath: saved, result: "" });
    expect((entries[0].message!.content as { name: string; input: unknown }[])[0]).toMatchObject({ name: GENERATE_IMAGE, input: { prompt: "A pigeon" } });
    expect(resultOf(entries).content).toBe(`Saved the image to ${saved}`);
    const r = parseTranscript(jsonl([user(null, "Draw", 0).line, ...entries.map((e, i) => ({ ...e, parentUuid: i ? entries[0].uuid : null }))]), ctx);
    const call = (r.items.find((i) => i.kind === "tools") as Tools).calls[0];
    expect(call.images).toEqual([{ path: saved, mediaType: "image/png" }]);
    expect(summariseCalls([call])).toBe("Made an image");
  });

  it("a generated image that came inline is kept in the transcript; a failed one says why", () => {
    const inline = stepsFor(w(), { type: "imageGeneration", id: "ig_2", status: "completed", result: PNG.toString("base64") });
    const content = resultOf(inline).content as { type: string; source?: { media_type: string } }[];
    expect(content.map((b) => b.type)).toEqual(["text", "image"]);
    expect(content[1].source?.media_type).toBe("image/png");
    const failed = stepsFor(w(), { type: "imageGeneration", id: "ig_3", status: "failed", failure: { type: "usageLimitExceeded", limitId: "x" } });
    expect(resultOf(failed).is_error).toBe(true);
    expect(String(resultOf(failed).content)).toMatch(/limit/);
  });

  it("an image it looked at reads as a Read; an MCP tool's image is kept", () => {
    const view = stepsFor(w(), { type: "imageView", id: "v", path: "C:\\Users\\Sam\\proj\\a.png" });
    expect((view[0].message!.content as { name: string; input: unknown }[])[0]).toMatchObject({ name: "Read", input: { file_path: "C:\\Users\\Sam\\proj\\a.png" } });
    const mcp = stepsFor(w(), { type: "mcpToolCall", server: "browser", tool: "screenshot", arguments: {}, result: { content: [{ type: "text", text: "Shot" }, { type: "image", data: PNG.toString("base64"), mimeType: "image/png" }] } });
    expect((resultOf(mcp).content as { type: string }[]).map((b) => b.type)).toEqual(["text", "image"]);
  });

  it("keeps only real images small enough for Claude to read later", () => {
    expect(keptForTranscript(`data:image/png;base64,${PNG.toString("base64")}`)?.mediaType).toBe("image/png");
    expect(keptForTranscript("aGVsbG8=")).toBeNull();
    expect(keptForTranscript("iVBOR" + "A".repeat(6 * 1024 * 1024))).toBeNull();
  });
});


// The app's side of leaving things out of the sync: chats kept on this PC, and how much there is to upload.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { importChats } from "../src/main/import-chats";
import { parseTranscript } from "../src/main/index/parse";
import { KEPT_HERE, keepHere, keptHere } from "../src/main/kept-here";
import { claudeSize, packedSize } from "../src/main/upload-size";
import { addSizes, folderKey, uploadBytes } from "../src/shared/upload-size";

let dir: string;
beforeEach(() => void (dir = fs.mkdtempSync(path.join(os.tmpdir(), "lean-"))));
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
const id = () => crypto.randomUUID();
const write = (file: string, data: string | Buffer) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
  return file;
};

it("keeps a list of chats that stay here, whole or not at all", () => {
  expect(keptHere(dir)!.size).toBe(0);
  const [a, b] = [id(), id()];
  keepHere(dir, [a.toUpperCase()]);
  keepHere(dir, [b, a]);
  expect([...keptHere(dir)!].sort()).toEqual([a, b].sort());
  // Its second copy answers for a damaged one; with both damaged nobody can say.
  fs.writeFileSync(path.join(dir, KEPT_HERE), "{");
  expect(keptHere(dir)!.size).toBe(2);
  fs.writeFileSync(path.join(dir, `${KEPT_HERE}.bak`), "{");
  expect(keptHere(dir)).toBeNull();
  expect(() => keepHere(dir, [id()])).toThrow(/can't be read/);
});

it("says which chats are coming before any of them is there, and never one that is there already", async () => {
  const [a, b] = [id(), id()];
  const from = path.join(dir, "from");
  const line = (x: string) => JSON.stringify({ type: "user", uuid: id(), sessionId: x, cwd: dir, message: { role: "user", content: "hi" } }) + "\n";
  for (const x of [a, b]) write(path.join(from, "p", `${x}.jsonl`), line(x));
  const to = path.join(dir, "to");
  write(path.join(to, "projects", "p", `${b}.jsonl`), line(b));
  const seen: string[][] = [];
  await importChats({
    toClaudeDir: to, claude: true, codex: false, folders: null, version: "t", from: { claudeProjects: from },
    beforeCopy: (ids) => {
      expect(fs.existsSync(path.join(to, "projects", "p", `${a}.jsonl`))).toBe(false);
      seen.push(ids);
    },
  });
  expect(seen).toEqual([[a]]);
  // Nothing is brought over when it can't be noted.
  fs.rmSync(path.join(to, "projects", "p", `${a}.jsonl`));
  await expect(importChats({ toClaudeDir: to, claude: true, codex: false, folders: null, version: "t", from: { claudeProjects: from }, beforeCopy: () => { throw new Error("no"); } })).rejects.toThrow("no");
  expect(fs.existsSync(path.join(to, "projects", "p", `${a}.jsonl`))).toBe(false);
});

it("tells pictures from text and helper logs, near enough", async () => {
  const words = () => Array.from({ length: 400 }, () => crypto.randomInt(5000).toString(36)).join(" ");
  const text = Array.from({ length: 12_000 }, () => JSON.stringify({ message: words() })).join("\n");
  const picture = crypto.randomBytes(9_000_000).toString("base64");
  const chat = write(path.join(dir, "p", `${id()}.jsonl`), `${text.slice(0, 12_000_000)}\n${JSON.stringify({ data: picture })}\n`);
  write(path.join(chat.replace(/\.jsonl$/, ""), "tool-results", "shot.png"), crypto.randomBytes(100_000));
  write(path.join(chat.replace(/\.jsonl$/, ""), "subagents", "a.jsonl"), text.slice(0, 1_000_000));
  const s = await claudeSize([chat]);
  const whole = (await import("node:zlib")).deflateSync(text.slice(0, 12_000_000)).length;
  expect(s.pictures).toBeGreaterThan(7_000_000);
  expect(s.pictures).toBeLessThan(11_000_000);
  expect(s.text).toBeGreaterThan(whole * 0.75);
  expect(s.text).toBeLessThan(whole * 1.35);
  expect(s.logPictures).toBe(100_000);
  expect(s.logs).toBeGreaterThan(100_000);
  const all = { images: false, logs: false };
  expect(uploadBytes(s, all)).toBe(s.text + s.pictures + s.logs + s.logPictures);
  expect(uploadBytes(s, { images: true, logs: false })).toBe(s.text + s.logs);
  expect(uploadBytes(s, { images: false, logs: true })).toBe(s.text + s.pictures);
  expect(uploadBytes(addSizes([s, s]), { images: true, logs: true })).toBe(2 * s.text);
});

it("measures nothing, a missing file, and many small ones", async () => {
  expect(await packedSize([])).toEqual({ text: 0, pictures: 0 });
  expect((await packedSize([{ file: path.join(dir, "gone"), bytes: 500 }])).text).toBe(500);
  const files = Array.from({ length: 300 }, (_, i) => ({ file: write(path.join(dir, `${i}.txt`), "tide ".repeat(200)), bytes: 1000 }));
  const { text } = await packedSize(files);
  expect(text).toBeGreaterThan(300);
  expect(text).toBeLessThan(30_000);
});

it("knows a folder by any spelling", () => expect(folderKey("C:\\Work\\Site\\")).toBe(folderKey("c:/work/site")));

it("doesn't name a chat after a picture that was left out", () => {
  let last: string | null = null;
  const u = (content: unknown) => JSON.stringify({ type: "user", parentUuid: last, uuid: (last = id()), promptSource: "typed", sessionId: "s", timestamp: "2026-01-01T00:00:00Z", message: { role: "user", content } });
  const note = { type: "text", text: "[Image left out of the synced copy]" };
  const r = parseTranscript(Buffer.from([u([note, { type: "text", text: "What boat is this?" }]), u([note])].join("\n") + "\n"), { machineForCwd: () => null, sourcePath: "x" });
  expect(r.info.firstPrompt).toBe("What boat is this?");
  expect(r.info.lastPrompt).toBe("What boat is this?");
  expect(r.items.filter((i) => i.kind === "user")).toHaveLength(2);
});

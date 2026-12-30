// Pictures you send Percy with a message (core.ts, pictures.ts, attachments.ts): the message keeps
// which they were, the pictures are files on this PC, he is given them with that message only, and
// they go when the message does. What the window hands over is checked first.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { validAttachments } from "../src/main/attachments.ts";
import { isPictureId, pictureFiles } from "../src/main/percy/pictures.ts";
import { REMOTE_CHANNELS } from "../src/main/remote/phone-link.ts";
import { MOST_IMAGES, type ImageRef } from "../src/percy/types.ts";
import type { Attachment } from "../src/shared/types.ts";
import { MIN, Pc, square, uid, World } from "./percy-fakes.ts";

const DAY = 24 * 60 * MIN;
const red: Attachment = { name: "red.png", mediaType: "image/png", data: square(220, 20, 20) };
const blue: Attachment = { name: "blue.png", mediaType: "image/png", data: square(20, 60, 220) };
const world = () => {
  const w = new World();
  const pc = new Pc(w).start();
  return { w, pc };
};
const yours = (pc: Pc) => pc.messages.filter((m) => m.kind === "you");

describe("a message with pictures", () => {
  it("keeps which they were, and the pictures as files: none of their bytes in his memory", async () => {
    const { pc } = world();
    await pc.core.write("What is this?", [red, blue]);
    const [m] = yours(pc);
    expect(m.text).toBe("What is this?");
    expect(m.images).toEqual([
      { id: expect.any(String), name: "red.png", mediaType: "image/png" },
      { id: expect.any(String), name: "blue.png", mediaType: "image/png" },
    ]);
    expect(m.images!.map((i) => pc.pictures.get(i.id))).toEqual([red.data, blue.data]);
    expect(JSON.stringify(pc.core.store.file())).not.toContain(red.data.slice(0, 40));
    expect(pc.core.picture(m.images![0].id)).toEqual(red);
    expect(pc.core.picture(uid(999))).toBeNull();
  });

  it("gives them to the model with that message, and tells it so", async () => {
    const { pc } = world();
    await pc.core.write("What is this?", [red]);
    const asked = pc.thoughts.at(-1)!;
    expect(asked.images).toEqual([red]);
    expect(asked.prompt).toContain("What is this?\n(With it they sent a picture, which you are given here: \"red.png\".)");
    expect(pc.messages.at(-1)).toMatchObject({ kind: "answer", text: "Fine." });
    expect(pc.status).toEqual([]);
  });

  it("can be pictures and no words", async () => {
    const { pc } = world();
    await pc.core.write("  ", [red]);
    expect(yours(pc)).toMatchObject([{ text: "", images: [{ name: "red.png" }] }]);
    expect(pc.thoughts.at(-1)!.images).toEqual([red]);
    await pc.core.write("  ");
    expect(yours(pc).length).toBe(1);
  });

  it("sends only the newest message's pictures again: of earlier ones he is told there were some", async () => {
    const { w, pc } = world();
    await pc.core.write("Look at this", [red, blue]);
    w.now += MIN;
    await pc.core.write("And what did you make of it?");
    const asked = pc.thoughts.at(-1)!;
    expect(asked.images).toBeUndefined();
    expect(asked.prompt).toContain("Look at this (sent 2 images)");
    expect(asked.prompt).not.toContain("which you are given here");
  });

  it("a message without pictures goes as it always did", async () => {
    const { pc } = world();
    await pc.core.write("Hello");
    expect(yours(pc)[0]).not.toHaveProperty("images");
    expect(pc.thoughts.at(-1)).not.toHaveProperty("images");
    expect(pc.thoughts.at(-1)!.prompt).toMatch(/The user now writes:\nHello$/);
    expect(pc.pictures.size).toBe(0);
  });

  it("takes four at most", async () => {
    const { pc } = world();
    await pc.core.write("Many", Array.from({ length: MOST_IMAGES + 2 }, () => red));
    expect(yours(pc)[0].images!.length).toBe(MOST_IMAGES);
    expect(pc.pictures.size).toBe(MOST_IMAGES);
  });

  it("trying again reads them from the disk again", async () => {
    const { pc } = world();
    pc.think = async () => ({ text: null, tokens: 0, error: { kind: "other", message: "It broke." } });
    await pc.core.write("What is this?", [red]);
    expect(yours(pc)[0].failed).toBe(true);
    pc.think = async () => ({ text: "A red square.", tokens: 100 });
    // (As after a restart: nothing of the picture is left but its file.)
    const again = new Pc(pc.w, pc.name);
    again.saved = pc.saved;
    again.pictures = pc.pictures;
    again.start();
    again.think = pc.think;
    await again.core.retry(yours(again)[0].id);
    expect(again.thoughts.at(-1)!.images).toEqual([red]);
    expect(again.messages.at(-1)).toMatchObject({ kind: "answer", text: "A red square." });
  });

  it("says so when a picture couldn't be kept", async () => {
    const { pc } = world();
    pc.diskFull = true;
    await pc.core.write("What is this?", [red]);
    expect(yours(pc)[0]).not.toHaveProperty("images");
    expect(pc.status.map((m) => m.text)).toEqual(["One picture couldn’t be kept, so Percy doesn’t get it."]);
    // (Pictures alone that couldn't be kept: there is nothing to send.)
    await pc.core.write("", [red]);
    expect(yours(pc).length).toBe(1);
  });

  it("says so when the model he used can't be shown them", async () => {
    const { pc } = world();
    pc.think = async () => ({ text: "I can't see it.", tokens: 100, unseen: true });
    await pc.core.write("What is this?", [red]);
    expect(pc.status.map((m) => m.text)).toEqual([expect.stringContaining("without seeing your picture: the model he used can’t be shown them")]);
  });

  it("on another PC the pictures aren't there: he is told, and so are you", async () => {
    const w = new World();
    const home = new Pc(w, "Home PC").start();
    const work = new Pc(w, "Work PC").start();
    await home.core.write("What is this?", [red, blue]);
    home.save();
    work.core.store.see([...w.files.values()]);
    const m = yours(work)[0];
    expect(m.images!.length).toBe(2);
    expect(work.core.picture(m.images![0].id)).toBeNull();
    await work.core.retry(m.id);
    const asked = work.thoughts.at(-1)!;
    expect(asked.images).toBeUndefined();
    expect(asked.prompt).toContain("(With it they sent 2 images. They can’t be had on this PC, so you can’t see them: say so.)");
    expect(work.status.at(-1)!.text).toBe("Percy answered without seeing your pictures: they aren’t on this PC.");
  });

  it("counts them towards the day's cap before he is asked: his tools say no sooner", async () => {
    const ask = async (pictures: Attachment[]) => {
      const { pc } = world();
      // (Room for his question and a little more, but not for a picture as well.)
      await pc.core.write("What is this?");
      pc.core.setSettings({ cap: pc.core.used().today + Math.round(pc.thoughts.at(-1)!.prompt.length / 4) + 800 });
      let tool: { text: string; isError?: boolean } = { text: "" };
      pc.think = async (a) => ((tool = await a.tools!.call("read_our_chat", {})), { text: "Fine.", tokens: 100 });
      await pc.core.write("What is this?", pictures);
      return { text: tool.text, isError: tool.isError };
    };
    expect((await ask([])).isError).toBeFalsy();
    expect(await ask([red])).toEqual({ text: "The day's cap is used up: answer now with what you have.", isError: true });
  });

  it("their files go when the message is no longer kept", async () => {
    const { w, pc } = world();
    await pc.core.write("Old", [red]);
    w.now += 30 * DAY;
    await pc.core.write("Newer", [blue]);
    const [old, newer] = yours(pc).map((m) => m.images![0].id);
    pc.save();
    await pc.pass(MIN);
    expect([...pc.pictures.keys()].sort()).toEqual([old, newer].sort());
    w.now += 31 * DAY;
    pc.save();
    await pc.pass(MIN);
    expect(yours(pc).map((m) => m.text)).toEqual(["Newer"]);
    expect([...pc.pictures.keys()]).toEqual([newer]);
  });
});

describe("the files", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "percy-img-"));
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
  const files = pictureFiles(path.join(dir, "img"), () => {});
  const ref = (id: string, mediaType: ImageRef["mediaType"] = "image/png"): ImageRef => ({ id, name: "a.png", mediaType });

  it("are written, read and removed by id", () => {
    expect(files.save(ref(uid(1)), red.data)).toBe(true);
    expect(files.save(ref(uid(2), "image/jpeg"), blue.data)).toBe(true);
    expect(fs.readdirSync(path.join(dir, "img")).sort()).toEqual([`${uid(1)}.png`, `${uid(2)}.jpg`]);
    expect(files.load(ref(uid(1)))).toEqual({ name: "a.png", mediaType: "image/png", data: red.data });
    expect(files.load(ref(uid(3)))).toBeNull();
    files.keep(new Set([uid(2)]));
    expect(fs.readdirSync(path.join(dir, "img"))).toEqual([`${uid(2)}.jpg`]);
  });

  it("an id that isn't one of the app's never names a file", () => {
    fs.writeFileSync(path.join(dir, "secret.png"), "x");
    for (const id of ["../secret", "..\\secret", "secret", "", `${uid(1)}/../../secret`, `../${uid(1)}`, "C:\\x", `${uid(1)}\0`]) {
      expect(isPictureId(id), id).toBe(false);
      expect(files.save(ref(id), red.data), id).toBe(false);
      expect(files.load(ref(id)), id).toBeNull();
    }
    for (const id of [null, 7, {}, [uid(1)]]) expect(isPictureId(id)).toBe(false);
    expect(isPictureId(uid(1))).toBe(true);
    expect(files.save({ ...ref(uid(4)), mediaType: "image/svg+xml" as ImageRef["mediaType"] }, red.data)).toBe(false);
    expect(files.save(ref(uid(4)), "")).toBe(false);
    expect(fs.readFileSync(path.join(dir, "secret.png"), "utf8")).toBe("x");
  });
});

describe("what the window hands over", () => {
  it("is taken when it is images of a kind and size he can have", () => {
    expect(validAttachments(undefined, MOST_IMAGES)).toEqual([]);
    expect(validAttachments([red, blue], MOST_IMAGES)).toEqual([red, blue]);
    expect(validAttachments([{ mediaType: "image/webp", data: "AAAA" }], MOST_IMAGES)).toEqual([{ name: "image", mediaType: "image/webp", data: "AAAA" }]);
    expect(validAttachments([{ ...red, name: "x".repeat(500) }], MOST_IMAGES)![0].name.length).toBe(200);
  });
  it("is refused whole otherwise", () => {
    const bad: unknown[] = [
      "red",
      { 0: red },
      Array.from({ length: MOST_IMAGES + 1 }, () => red),
      [null],
      ["x"],
      [{ ...red, mediaType: "image/svg+xml" }],
      [{ ...red, mediaType: "text/html" }],
      [{ ...red, data: 7 }],
      [{ ...red, data: "" }],
      [{ ...red, data: "data:image/png;base64,AAAA" }],
      [{ ...red, data: "../x" }],
      [{ ...red, data: "A".repeat(5 * 1024 * 1024 + 1) }],
      [red, { name: "x" }],
    ];
    for (const b of bad) expect(validAttachments(b, MOST_IMAGES), JSON.stringify(b).slice(0, 80)).toBeNull();
    // (A chat's own message box may send more at a time.)
    expect(validAttachments(Array.from({ length: 10 }, () => red))!.length).toBe(10);
    expect(validAttachments(Array.from({ length: 11 }, () => red))).toBeNull();
  });
  it("a phone can write to him with pictures, and sees the ones you sent", () => {
    expect(REMOTE_CHANNELS.has("percy:write")).toBe(true);
    expect(REMOTE_CHANNELS.has("percy:image")).toBe(true);
  });
});

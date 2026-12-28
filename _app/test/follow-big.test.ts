// Very big files in pieces (src/main/follow/pieces.ts).
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { hub, ID, pc, saved, } from "./helpers/follow-pcs";

describe("very big files", () => {
  it("a dropped line costs one piece; an unchanged piece isn't sent twice; a changed one arrives", async () => {
    const a = pc("Home");
    const body = randomBytes(70 * 1024 * 1024);
    a.put("film.mp4", body);
    await saved(a);
    let posts = 0;
    hub.hook = (m, u) => {
      if (m === "POST" && u.includes("/assets") && ++posts > 2) throw new Error("line dropped");
    };
    const slow = a.project();
    const first = await slow.sync();
    expect(first).toMatchObject({ did: "waiting", why: expect.stringMatching(/didn’t go up/) });
    expect(hub.assets.size).toBe(2);
    const b = pc("Laptop");
    expect((await b.sync()).coming).toEqual([{ path: "film.mp4", size: body.length, pc: "Home" }]);
    expect(b.has("film.mp4")).toBe(false);
    hub.hook = null;
    expect(await a.sync()).toMatchObject({ did: "synced", up: 1 });
    expect(hub.assets.size).toBe(3);
    expect((await b.sync()).took).toBe(1);
    expect(fs.readFileSync(path.join(b.folder, "film.mp4")).equals(body)).toBe(true);
    body[69 * 1024 * 1024] ^= 1;
    a.put("film.mp4", body);
    await a.sync();
    expect(hub.assets.size).toBe(4);
    expect(await b.sync()).toMatchObject({ took: 1, coming: [] });
    expect(fs.readFileSync(path.join(b.folder, "film.mp4")).equals(body)).toBe(true);
    expect(b.kept.list(ID).length).toBe(1);
  }, 120_000);
  it("a damaged or swapped piece is never put in place", async () => {
    const a = pc("Home");
    a.put("film.mp4", randomBytes(40 * 1024 * 1024));
    await saved(a);
    await a.sync();
    const [x, y] = [...hub.assets.values()];
    [x.body, y.body] = [y.body, x.body];
    const b = pc("Laptop");
    expect((await b.sync()).did).toBe("waiting");
    expect(b.has("film.mp4")).toBe(false);
  }, 120_000);
});


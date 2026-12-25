// "Allow this phone?" in a workspace a team shares: a phone is only asked about on its owner's PCs.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "phone-pair-"));
vi.mock("../src/main/paths", () => ({ appDataDir: () => path.join(root, "data"), syncDir: () => path.join(root, "sync"), repoDir: () => path.join(root, "sync", "repo") }));
vi.mock("../src/main/log", () => ({ log: () => {} }));
vi.mock("../src/main/sync/engine-bridge", () => ({ runEngineSerial: async (a: string[]) => ({ ok: true, json: { ok: a[0] !== "devices-write" || canSave, value: { key: "KEY", name: "Alex's phone" } }, stderr: "" }) }));
let canSave = true;
const { PhoneLink } = await import("../src/main/remote/phone-link");

const phones = path.join(root, "sync", "repo", "_devices", "phones");
const allowOn = (pc: string) => {
  fs.mkdirSync(phones, { recursive: true });
  fs.writeFileSync(path.join(phones, "phone1.json"), JSON.stringify({ id: "phone1", key: "KEY", name: "Alex's phone", allowedBy: pc, allowedAt: "2026-12-01T00:00:00Z" }));
};
beforeEach(() => {
  canSave = true;
  fs.rmSync(phones, { recursive: true, force: true });
  fs.mkdirSync(path.join(root, "data"), { recursive: true });
});
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

async function pair(askAllow: () => boolean, { shared = false, times = 1 } = {}) {
  const asked = vi.fn(async (_req: { allowedOn: string | null }) => askAllow());
  const link = new PhoneLink({ handlers: new Map(), askAllow: asked, relayUrl: () => null, shared: () => shared, someoneElses: (pc) => (pc === "Alex PC" ? "Alex" : null) });
  const sent: Record<string, unknown>[] = [];
  Object.assign(link, { config: { url: "wss://x", room: "room" }, link: { send: async (_to: string, m: Record<string, unknown>) => sent.push(m) } });
  for (let i = 0; i < times; i++) await (link as unknown as { pair(f: string, k: string, n: string): Promise<void> }).pair("phone1", "KEY", "Alex's phone");
  return { asked, answer: sent.at(-1) };
}

describe("a phone asks to be allowed", () => {
  it("isn't asked about on a teammate's PC, and is told why", async () => {
    allowOn("Alex PC");
    const { asked, answer } = await pair(() => true);
    expect(asked).not.toHaveBeenCalled();
    expect(answer).toMatchObject({ k: "pair-result", ok: false, err: expect.stringContaining("someone else's PC") });
  });

  it("isn't let in when its owner allowed it on their own PC while the question was open here", async () => {
    const { asked, answer } = await pair(() => (allowOn("Alex PC"), true));
    expect(asked).toHaveBeenCalledOnce();
    expect(answer).toMatchObject({ ok: false });
  });

  it("can still be allowed on its owner's PC after a teammate's no, which is asked for once", async () => {
    const { asked, answer } = await pair(() => false, { shared: true, times: 3 });
    expect(asked).toHaveBeenCalledOnce();
    expect(answer).toMatchObject({ ok: false, pending: true });
    expect((await pair(() => false)).answer).toMatchObject({ ok: false, err: "Not allowed on the PC" });
  });

  it("isn't taken for a no when the yes couldn't be saved", async () => {
    canSave = false;
    const { asked, answer } = await pair(() => true, { shared: true });
    expect(asked).toHaveBeenCalledOnce();
    expect(answer).toMatchObject({ ok: false, pending: true, err: "not-saved" });
  });

  it("is asked about once on each of your own PCs", async () => {
    allowOn("My Laptop");
    const { asked, answer } = await pair(() => true);
    expect(asked.mock.calls[0][0]).toMatchObject({ allowedOn: "My Laptop" });
    expect(answer).toMatchObject({ ok: true });
  });
});

// Who's signed in, for the setup's Accounts step (main/setup/accounts.ts).
import { describe, expect, it } from "vitest";
import { AccountsBoard, type Company } from "../src/main/setup/accounts";

type Check = Awaited<ReturnType<Company["check"]>>;
const is = (p: Partial<Check>): Check => ({ installed: true, version: "1", signedIn: false, email: null, ...p });
function board(p: Partial<Company> = {}) {
  const says = { now: is({}) as Check | "fails" | "never" };
  const calls: string[] = [];
  const c: Company = {
    check: async () => {
      if (says.now === "fails") throw new Error("no answer");
      if (says.now === "never") return new Promise<never>(() => {});
      return says.now;
    },
    signIn: async () => (calls.push("signIn"), { ok: true, page: "https://example.invalid/x" }),
    cancel: () => void calls.push("cancel"),
    install: async () => (calls.push("install"), { ok: true }),
    ...p,
  };
  const other: Company = { ...c, check: async () => is({}) };
  const b = new AccountsBoard({ claude: c, chatgpt: other, gemini: other }, () => {}, 30);
  return { b, says, calls, row: () => b.list().find((a) => a.id === "claude")! };
}

describe("the accounts", () => {
  it("are listed by name, none leading", () => {
    expect(board().b.list().map((a) => a.id)).toEqual(["chatgpt", "claude", "gemini"]);
  });

  it("a check that fails, says it doesn't know or never answers is unknown: not in, not out", async () => {
    const t = board();
    t.says.now = is({ signedIn: true, email: "a@example.com" });
    await t.b.refresh();
    expect([t.row().state, t.row().email]).toEqual(["in", "a@example.com"]);
    for (const s of ["fails", "never", is({ signedIn: null })] as const) {
      t.says.now = s;
      await t.b.refresh();
      expect([t.row().state, t.row().email, t.row().checked]).toEqual(["unknown", null, true]);
      expect(t.b.anySignedIn()).toBe(null);
    }
    t.says.now = is({});
    await t.b.refresh();
    expect(t.b.anySignedIn()).toBe(false);
  });

  it("installs what it needs, waits in the browser, and asks who's in when it ends", async () => {
    const t = board();
    t.says.now = is({ installed: false });
    await t.b.refresh();
    const going = t.b.signIn("claude");
    expect(t.row().busy).toBe("installing");
    t.says.now = is({});
    await going;
    expect(t.calls).toEqual(["install", "signIn"]);
    expect([t.row().busy, t.b.page("claude")]).toEqual(["browser", "https://example.invalid/x"]);
    // It says it worked, but nobody is signed in: that isn't "signed in".
    await t.b.ended("claude", true);
    expect([t.row().state, t.row().busy, !!t.row().error]).toEqual(["out", null, true]);
  });

  it("a sign-in called off while it starts doesn't come back", async () => {
    let go = () => {};
    const t = board({ signIn: () => new Promise((r) => (go = () => r({ ok: true, page: "https://example.invalid/late" }))) });
    await t.b.refresh();
    const going = t.b.signIn("claude");
    t.b.cancel("claude");
    go();
    await going;
    expect([t.row().busy, t.row().page]).toEqual([null, null]);
    expect(t.calls.filter((c) => c === "cancel").length).toBe(2);
  });
});

// The browser's permission rules (as Claude in Chrome's modes): what asks even on Auto (paying,
// buying, deleting, a payment page), which sites an approved plan covers, the keys and modifiers
// a model may send, and the files it may never upload.
import { describe, expect, it } from "vitest";
import os from "node:os";
import path from "node:path";
import { autoHeld, inPlan, modeOf, parseKeys, parseModifiers, planDomain, uploadPathRefused, uploadRefused } from "../src/main/browser/pane";

const page = "https://example.com/products/42";

describe("asks even on Auto", () => {
  it("lets ordinary clicks go ahead", () => {
    for (const name of ["Show details", "Next page", "Search", "Filters", "Send", "Confirm", "Sign out", "Download CSV", "Payday loans explained", "Removed items", ""]) expect(autoHeld(name, page)).toBeNull();
  });

  it("holds paying, buying and deleting", () => {
    for (const name of ["Pay now", "Payment", "Buy", "Purchase", "Order now", "Place order", "Place your order", "Checkout", "Check out", "Subscribe"]) expect(autoHeld(name, page)).toMatch(/pays or buys/);
    for (const name of ["Delete campaign", "Remove permanently", "Close account", "Close my account"]) expect(autoHeld(name, page)).toMatch(/deletes/);
  });

  it("holds anything on a payment or checkout page", () => {
    expect(autoHeld("Continue", "https://shop.example.com/checkout/step-2")).toMatch(/payments/);
    expect(autoHeld("Next", "https://shop.example.com/cart")).toMatch(/payments/);
    expect(autoHeld("Next", "https://example.com/settings/profile")).toBeNull();
    expect(autoHeld("Next", "not a url")).toBeNull();
    expect(autoHeld("Continue", page, "https://shop.example.com/checkout")).toMatch(/goes to a payment page/);
    expect(autoHeld("More", page, "https://example.com/pay")).toMatch(/payment page/);
    expect(autoHeld("Delete my account", page)).toMatch(/deletes/);
  });
});

describe("plans", () => {
  it("reads a plan's domains as hosts, never a bare suffix", () => {
    expect(planDomain("github.com")).toBe("github.com");
    expect(planDomain("https://www.GitHub.com/x?y")).toBe("www.github.com");
    expect(planDomain("*.example.co.uk")).toBe("example.co.uk");
    expect(planDomain("localhost:5173")).toBe("localhost:5173");
    expect(planDomain("127.0.0.1")).toBe("127.0.0.1");
    for (const bad of ["com", "", "  ", "a b.com", "..com", 42, null, "co.uk", "*.co.uk", "com.au", "github.io", "vercel.app", "netlify.app", "pages.dev", "herokuapp.com", "appspot.com", "blogspot.com"]) expect(planDomain(bad)).toBeNull();
    expect(planDomain("me.github.io")).toBe("me.github.io");
  });

  it("covers the same host and the ones under it", () => {
    const plan = ["github.com"];
    expect(inPlan("https://github.com/x", plan)).toBe(true);
    expect(inPlan("https://gist.github.com/x", plan)).toBe(true);
    expect(inPlan("http://GITHUB.COM:8080/", plan)).toBe(true);
    expect(inPlan("https://evilgithub.com/", plan)).toBe(false);
    expect(inPlan("https://github.com.evil.example/", plan)).toBe(false);
    expect(inPlan("not a url", plan)).toBe(false);
    expect(inPlan("https://github.com/", [])).toBe(false);
    expect(inPlan("http://localhost:5173/x", ["localhost:5173"])).toBe(true);
    expect(inPlan("http://localhost:3000/x", ["localhost:5173"])).toBe(false);
    expect(inPlan("http://localhost:3000/x", ["localhost"])).toBe(true);
  });

  it("takes the chat's mode, with older owners' Auto", () => {
    const base = { model: "m", conversationId: null, signal: new AbortController().signal, confirm: async () => true };
    expect(modeOf(base)).toBe("default");
    expect(modeOf({ ...base, auto: true })).toBe("auto");
    expect(modeOf({ ...base, auto: true, mode: "plan" })).toBe("plan");
  });
});

describe("keys", () => {
  it("reads keys, shortcuts and modifiers", () => {
    expect(parseKeys("Backspace Backspace Delete").map((k) => k.code)).toEqual(["Backspace", "Backspace", "Delete"]);
    expect(parseKeys("ctrl+a", "win32")[0]).toMatchObject({ code: "a", modifiers: ["control"], char: undefined });
    expect(parseKeys("cmd+a", "win32")[0].modifiers).toEqual(["control"]);
    expect(parseKeys("cmd+a", "darwin")[0].modifiers).toEqual(["meta"]);
    expect(parseKeys("shift+Tab")[0]).toMatchObject({ code: "Tab", modifiers: ["shift"], edits: false });
    expect(parseKeys("Enter")[0]).toMatchObject({ code: "Enter", char: "\r", edits: true });
    expect(parseKeys("ArrowDown")[0]).toMatchObject({ code: "Down", edits: false });
    expect(parseKeys("x")[0]).toMatchObject({ code: "x", char: "x", edits: true });
    expect(parseKeys("shift+1")[0]).toMatchObject({ code: "1", char: "!" });
    expect(parseKeys("shift+a")[0].char).toBe("A");
    expect(parseModifiers("ctrl+shift")).toEqual(["control", "shift"]);
  });

  it("refuses page zoom shortcuts and unknown keys", () => {
    for (const k of ["ctrl+=", "ctrl+-", "ctrl+0", "cmd+="]) expect(() => parseKeys(k)).toThrow(/zoom/);
    expect(() => parseKeys("Foo")).toThrow(/Unknown key/);
    expect(() => parseModifiers("hyper")).toThrow(/Unknown modifier/);
  });
});

describe("uploads", () => {
  it("never uploads keys, sign-ins or the app's own data", () => {
    const home = os.homedir();
    const data = path.join(home, "AppData", "Local", "Conversations");
    expect(uploadRefused(path.join(home, "Documents", "report.pdf"), data)).toBeNull();
    expect(uploadRefused(path.join(home, "Documents", "Conversations-Setup.zip"), data)).toBeNull();
    for (const f of [path.join(home, ".ssh", "id_ed25519"), path.join(home, ".claude", "x.json"), path.join(home, ".claude-abc", "projects", "a.jsonl"), path.join(data, "browser-passwords.json"), path.join(home, "AppData", "Local", "claude-conversation-sync", "repo", "a.md")])
      expect(uploadRefused(f, data)).toMatch(/folder/);
    for (const f of [".env", ".env.local", "server.pem", "my.key", "id_rsa", "vault.kdbx", ".npmrc"]) expect(uploadRefused(path.join(home, "Desktop", f), data)).toMatch(/name/);
  });

  it("only looks at plain local paths: no shares, devices or hidden streams", () => {
    expect(uploadPathRefused(String.raw`C:\Users\me\Documents\a.zip`, "win32")).toBeNull();
    expect(uploadPathRefused("C:/Users/me/a.zip", "win32")).toBeNull();
    for (const p of [String.raw`\\evil.com@SSL\x`, String.raw`\\attacker\share\x`, String.raw`\\?\C:\x`, String.raw`\\.\PhysicalDrive0`, String.raw`relative\a.txt`, String.raw`C:\a\.env::$DATA`, String.raw`C:\a\b.txt:secret`])
      expect(uploadPathRefused(p, "win32")).not.toBeNull();
    expect(uploadPathRefused("/Users/me/a.zip", "darwin")).toBeNull();
    expect(uploadPathRefused("//server/share/a", "darwin")).not.toBeNull();
  });

  it("refuses Claude's sign-in file and browser profiles too", () => {
    const home = os.homedir();
    const data = path.join(home, "AppData", "Local", "Conversations");
    expect(uploadRefused(path.join(home, ".claude", ".credentials.json"), data, home)).not.toBeNull();
    expect(uploadRefused(path.join(home, ".claude.json"), data, home)).not.toBeNull();
    expect(uploadRefused(path.join(home, "AppData", "Local", "Google", "Chrome", "User Data", "Default", "Login Data"), data, home)).not.toBeNull();
    expect(uploadRefused(path.join(home, "Desktop", "vpn.ovpn"), data, home)).not.toBeNull();
  });
});

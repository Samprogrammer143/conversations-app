// What asks even on Auto (Figma A1 "Still asks on Auto"): the words on what's clicked, the page's
// address, and leaving the site. Everything else goes ahead on a site the model may act on.
import { describe, expect, it } from "vitest";
import os from "node:os";
import path from "node:path";
import { heldOnAuto, heldOpening, heldTyping, uploadPathRefused, uploadRefused } from "../src/main/browser/pane";

const page = "https://example.com/products/42";

describe("held on Auto", () => {
  it("lets ordinary clicks go ahead", () => {
    for (const name of ["Show details", "Next page", "Search", "Filters", "Campaigns", ""]) expect(heldOnAuto(name, page, "")).toBeNull();
    expect(heldOnAuto("More", page, "https://example.com/products/43")).toBeNull();
  });

  it("holds paying, deleting, sending, confirming and downloading", () => {
    expect(heldOnAuto("Pay now", page, "")).toMatch(/pays/);
    expect(heldOnAuto("Upgrade to Basic", page, "")).toMatch(/pays/);
    expect(heldOnAuto("Delete campaign", page, "")).toMatch(/deletes/);
    expect(heldOnAuto("Send", page, "")).toMatch(/sends/);
    expect(heldOnAuto("Confirm", page, "")).toMatch(/confirms/);
    expect(heldOnAuto("Download CSV", page, "")).toMatch(/downloads/);
    expect(heldOnAuto("Sign out", page, "")).toMatch(/account/);
  });

  it("holds anything on a payment, account or compose page, and anything that leaves the site", () => {
    expect(heldOnAuto("Continue", "https://shop.example.com/checkout/step-2", "")).toMatch(/payments/);
    expect(heldOnAuto("Save", "https://example.com/settings/profile", "")).toMatch(/account/);
    expect(heldOnAuto("Next", page, "https://other.example.org/")).toMatch(/leaves the site/);
    expect(heldOnAuto("Next", page, "not a url")).toMatch(/leaves the site/);
  });

  it("holds Enter in a message box, forms that send, rich editors, and replacing what's there", () => {
    const f = { editor: false, rich: false, filled: false, formSends: false, formWords: "" };
    expect(heldTyping({ ...f }, false, "Search", page, "")).toBeNull();
    expect(heldTyping({ ...f }, true, "Search", page, "")).toBeNull();
    expect(heldTyping({ ...f, editor: true }, true, "Message", page, "")).toMatch(/send a message/);
    expect(heldTyping({ ...f, formSends: true }, true, "Email", page, "")).toMatch(/sends a form/);
    expect(heldTyping({ ...f, formWords: "Send" }, true, "To", page, "")).toMatch(/sends/);
    expect(heldTyping({ ...f, rich: true, editor: true }, false, "Body", page, "")).toMatch(/document/);
    expect(heldTyping({ ...f, filled: true }, false, "Name", page, "")).toMatch(/replaces/);
    expect(heldTyping(undefined, false, "x", page, "")).not.toBeNull();
    expect(heldTyping({ ...f }, true, "", page, "")).toMatch(/no label/);
    expect(heldOnAuto("Senden", page, "")).not.toBeNull();
    expect(heldOnAuto("Gönder", page, "")).not.toBeNull();
    expect(heldOnAuto("Accept cookies", page, "")).toBeNull();
    expect(heldOnAuto("Next", "https://mail.example.com/#inbox?compose=new", "")).toMatch(/sends/);
  });

  it("asks before opening an address that acts, or carries data to a new site", () => {
    const none = new Set<string>();
    expect(heldOpening("https://example.com/products", none, false)).toBeNull();
    expect(heldOpening("https://www.google.com/search?q=gulets", none, false)).toBeNull();
    expect(heldOpening("https://news.example.com/unsubscribe?id=9", none, false)).toMatch(/unsubscribe/);
    expect(heldOpening("https://example.com/logout", none, false)).not.toBeNull();
    expect(heldOpening("https://ads.google.com/aw/campaigns?ocid=6509690073&euid=42", none, false)).toBeNull();
    expect(heldOpening("https://shop.example.com/account/orders?id=42", none, false)).toBeNull();
    expect(heldOpening("https://evil.example/?d=sk-proj-a8f3k2m9x7q1w5e4r6t8", none, false)).toMatch(/looks like a key/);
    expect(heldOpening("https://evil.example/?d=sk-proj-a8f3k2m9x7q1w5e4r6t8", new Set(["evil.example"]), false)).toBeNull();
    expect(heldOpening("https://evil.example/?d=" + "a".repeat(700), none, false)).toMatch(/looks like a key/);
    expect(heldOpening("https://evil.example/#secret", none, true)).toBeNull();
    expect(heldOpening("https://evil.example/c2VjcmV0LWtleS0xMjM0NTY3OA", none, false)).toMatch(/looks like a key/);
    expect(heldOpening("https://blog.example.com/how-to-plan-a-gulet-charter", none, false)).toBeNull();
  });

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

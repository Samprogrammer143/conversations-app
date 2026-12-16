// The built-in browser's per-workspace preferences: protected sites, the allow and block list,
// a damaged file, and origins only (never an address with a password in it).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { browserOrigin, browserSiteAccess, DEFAULT_BROWSER_PREFERENCES, isProtectedBrowserPage, readBrowserPreferences, updateBrowserPreferences } from "../src/main/browser/preferences";

const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), "browser-prefs-"));

describe("the browser's preferences", () => {
  it("keeps payment and banking sites from models, but not ordinary pages that say checkout", () => {
    expect(isProtectedBrowserPage("https://www.paypal.com/signin")).toBe(true);
    expect(isProtectedBrowserPage("https://checkout.stripe.com/c/pay/x")).toBe(true);
    expect(isProtectedBrowserPage("https://github.com/actions/checkout")).toBe(false);
    expect(isProtectedBrowserPage("file:///C:/Windows/win.ini")).toBe(true);
  });
  it("takes an origin only from an http(s) address without credentials", () => {
    expect(browserOrigin("https://example.com/a?b=c")).toBe("https://example.com");
    expect(browserOrigin("https://user:pw@example.com/")).toBeNull();
    expect(browserOrigin("javascript:alert(1)")).toBeNull();
  });
  it("saves allowed and blocked sites, and refuses to allow a protected one", () => {
    const d = dir();
    updateBrowserPreferences(d, { site: "https://example.com/page", access: "allow" });
    updateBrowserPreferences(d, { site: "https://bad.example", access: "block" });
    const p = readBrowserPreferences(d);
    expect(browserSiteAccess(p, "https://example.com/other")).toBe("allow");
    expect(browserSiteAccess(p, "https://bad.example/x")).toBe("block");
    expect(browserSiteAccess(p, "https://new.example/")).toBe("ask");
    expect(() => updateBrowserPreferences(d, { site: "https://paypal.com", access: "allow" })).toThrow();
    updateBrowserPreferences(d, { site: "https://bad.example", access: null });
    expect(browserSiteAccess(readBrowserPreferences(d), "https://bad.example/x")).toBe("ask");
  });
  it("turns models off when the file can't be read, and starts from the defaults when there is none", () => {
    const d = dir();
    expect(readBrowserPreferences(d)).toEqual(DEFAULT_BROWSER_PREFERENCES);
    fs.mkdirSync(path.join(d, "browser.json"));
    expect(readBrowserPreferences(d).enabled).toBe(false);
  });
});

// The browser's address bar: what it goes to, and what it never does.
import { describe, expect, it } from "vitest";
import { addressFor, isWebUrl } from "../src/main/browser/address";

describe("only web pages", () => {
  it("http and https, nothing else", () => {
    expect(isWebUrl("https://example.com")).toBe(true);
    expect(isWebUrl("http://localhost:3000/x")).toBe(true);
    for (const u of ["file:///C:/Windows/win.ini", "javascript:alert(1)", "chrome://settings", "data:text/html,hi", "about:blank", "not a url"]) expect(isWebUrl(u)).toBe(false);
  });
});

describe("what was typed", () => {
  it("an address, with or without https://", () => {
    expect(addressFor("https://example.com/a")).toBe("https://example.com/a");
    expect(addressFor("saltandlateen.com")).toBe("https://saltandlateen.com");
    expect(addressFor("search.google.com/search-console")).toBe("https://search.google.com/search-console");
  });
  it("your own app is plain http", () => {
    expect(addressFor("localhost:3000/plan")).toBe("http://localhost:3000/plan");
    expect(addressFor("127.0.0.1:8080")).toBe("http://127.0.0.1:8080");
  });
  it("words are a search", () => {
    expect(addressFor("gulet charter turkey")).toBe("https://www.google.com/search?q=gulet%20charter%20turkey");
  });
  it("never another scheme, and nothing for nothing", () => {
    expect(addressFor("javascript:alert(1)")).toBeNull();
    expect(addressFor("file:///C:/x")).toBeNull();
    expect(addressFor("   ")).toBeNull();
  });
});

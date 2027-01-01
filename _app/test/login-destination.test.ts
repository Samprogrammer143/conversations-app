import { describe, expect, it } from "vitest";
import { allowedLoginPosts } from "../src/main/browser/login-destination";

describe("saved login POST destinations", () => {
  const page = "https://www.example.co.uk";
  it("allows the same registrable domain including private tenants and PSL exceptions", () => {
    expect(allowedLoginPosts(page, [page + "/", "https://accounts.example.co.uk/check"])).toBe(true);
    expect(allowedLoginPosts("https://www.one.github.io", ["https://login.one.github.io/"])).toBe(true);
    expect(allowedLoginPosts("https://shop.city.kawasaki.jp", ["https://id.city.kawasaki.jp/"])).toBe(true);
  });
  it.each([
    ["one.github.io", "two.github.io"], ["one.vercel.app", "two.vercel.app"],
    ["a.demo.kawasaki.jp", "b.demo.kawasaki.jp"], ["one.co.uk", "two.co.uk"],
    ["www.example.com", "www.example.com.example.net"], ["www.example.com", "notexample.com"],
    ["www.example.com", "ex\u0430mple.com"], ["a.example.invalid", "b.example.invalid"],
    ["www.example.com", "github.io"], ["github.io", "one.github.io"],
  ])("blocks %s → %s", (from, to) => {
    expect(allowedLoginPosts("https://" + from, [new URL("https://" + to).href])).toBe(false);
  });
  it.each([
    "http://www.example.co.uk/", "https://login.example.co.uk:444/", "https://www.example.co.uk@other.net/",
    "https://other.net@www.example.co.uk/", "https://bad..example.co.uk/", "https://-bad.example.co.uk/",
    "https://a_.example.co.uk/", "https://login.example.co.uk./", "https://127.0.0.1/", "https://[::1]/",
    "javascript:void(0)", "https:///www.example.co.uk/", "://", "https://[", "https://example.co.uk.example.org/",
  ])("refuses the entire form if any submitter is invalid (%s)", (url) => {
    expect(allowedLoginPosts(page, [page + "/", url])).toBe(false);
  });
  it.each(["http://www.example.co.uk", "https://www.example.co.uk:8443", "https://127.0.0.1", "https://[::1]", "https://localhost"])(
    "rejects an uncertain page even with an identical destination (%s)", (origin) => {
      expect(allowedLoginPosts(origin, [origin + "/"])).toBe(false);
    });
});

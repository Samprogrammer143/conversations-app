// A conversations repository made public after setup (main/sync/public-watch.ts): marked while
// GitHub says anyone can read it, unmarked once it's private, left as it was when GitHub can't say.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { githubRepoOf, PUBLIC_MARKER, PublicWatch, type Visibility } from "../src/main/sync/public-watch";

describe("a chats repository made public", () => {
  it("reads owner/name from the remotes the sync uses", () => {
    expect(githubRepoOf("https://github.com/sam/chats.git")).toBe("sam/chats");
    expect(githubRepoOf("https://x-access-token:abc@github.com/sam/chats")).toBe("sam/chats");
    expect(githubRepoOf("git@github.com:sam/chats.git")).toBe("sam/chats");
    expect(githubRepoOf("https://gitlab.com/sam/chats")).toBeNull();
  });

  it("is marked while public, asked again soon, and unmarked once private; an unknown answer changes nothing", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "public-watch-"));
    let answer: Visibility = "public";
    let asked = 0;
    let now = 1_000_000;
    const w = new PublicWatch(() => dir, async () => (asked++, answer), () => now);
    const remote = "https://github.com/sam/chats.git";
    expect(await w.isPublic(remote)).toBe(true);
    expect(fs.existsSync(path.join(dir, PUBLIC_MARKER))).toBe(true);
    // Not asked again straight away…
    expect(await w.isPublic(remote)).toBe(true);
    expect(asked).toBe(1);
    // …but within minutes while it's public; GitHub not answering keeps the marker.
    now += 6 * 60_000;
    answer = "unknown";
    expect(await w.isPublic(remote)).toBe(true);
    expect(asked).toBe(2);
    now += 6 * 60_000;
    answer = "private";
    expect(await w.isPublic(remote)).toBe(false);
    expect(fs.existsSync(path.join(dir, PUBLIC_MARKER))).toBe(false);
    // Private: asked only every few hours.
    now += 60 * 60_000;
    await w.isPublic(remote);
    expect(asked).toBe(3);
    expect(await w.isPublic("https://gitlab.com/x/y")).toBe(false);
  });

  it("never leaves a marker that stops uploads for the wrong reason, and asks again soon when GitHub didn't say", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "public-watch-"));
    const marker = path.join(dir, PUBLIC_MARKER);
    let asked = 0;
    let now = 1_000_000;
    let answer: Visibility = "unknown";
    const w = new PublicWatch(() => dir, async () => (asked++, answer), () => now);
    // Left for another repository, or damaged: gone.
    fs.writeFileSync(marker, JSON.stringify({ repo: "someone/else" }));
    expect(await w.isPublic("https://github.com/sam/chats")).toBe(false);
    expect(fs.existsSync(marker)).toBe(false);
    fs.writeFileSync(marker, "not json");
    expect(await w.isPublic("https://github.com/sam/chats")).toBe(false);
    expect(fs.existsSync(marker)).toBe(false);
    // The remote no longer on GitHub: gone.
    fs.writeFileSync(marker, JSON.stringify({ repo: "sam/chats" }));
    expect(await w.isPublic("")).toBe(false);
    expect(fs.existsSync(marker)).toBe(false);
    // GitHub didn't say: asked again in ten minutes, not six hours.
    const before = asked;
    now += 11 * 60_000;
    await w.isPublic("https://github.com/sam/chats");
    expect(asked).toBe(before + 1);
  });

  it("maps GitHub's answers: 404 private, 200 says which, anything else unknown", async () => {
    const { askGitHub } = await import("../src/main/sync/public-watch");
    const reply = (status: number, body: unknown) => async () => ({ status, json: async () => body });
    expect(await askGitHub("a/b", reply(404, null))).toBe("private");
    expect(await askGitHub("a/b", reply(200, { private: false }))).toBe("public");
    expect(await askGitHub("a/b", reply(200, { private: true }))).toBe("private");
    expect(await askGitHub("a/b", reply(403, {}))).toBe("unknown");
    expect(await askGitHub("a/b", reply(200, "<html>proxy</html>"))).toBe("unknown");
    expect(await askGitHub("a/b", async () => { throw new Error("offline"); })).toBe("unknown");
  });
});

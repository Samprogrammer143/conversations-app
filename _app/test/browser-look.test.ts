// The cheap look at the shared passwords folder on GitHub (browser/look.ts), with real git.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { browserFolderLook } from "../src/main/browser/look";

const g = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...a], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

it("changes with that folder only, and leaves the working copy as it was", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "look-"));
  const bare = path.join(dir, "o.git");
  g(dir, "init", "-q", "--bare", "-b", "main", bare);
  const [a, b] = ["a", "b"].map((n) => (g(dir, "clone", "-q", bare, n), path.join(dir, n)));
  const put = (file: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(b, file)), { recursive: true });
    fs.writeFileSync(path.join(b, file), text);
    g(b, "add", "-A");
    g(b, "commit", "-q", "-m", file);
    g(b, "push", "-q", "origin", "HEAD:main");
  };
  put("chat/x", "1");
  g(a, "pull", "-q", "origin", "main");
  const head = g(a, "rev-parse", "HEAD");
  const look = browserFolderLook(() => a);
  expect(await look()).toBe("none");
  put("chat/x", "2");
  expect(await look()).toBe("none");
  put("_browser/requests/abc.json", "{}");
  const asked = await look();
  expect(asked).toMatch(/^[0-9a-f]{40}/);
  put("chat/x", "3");
  expect(await look()).toBe(asked);
  put("_browser/requests/abc.json", "{} ");
  expect(await look()).not.toBe(asked);
  expect([g(a, "rev-parse", "HEAD"), g(a, "status", "--porcelain"), fs.existsSync(path.join(a, "_browser"))]).toEqual([head, "", false]);
  fs.renameSync(bare, `${bare}.away`);
  expect(await look()).toBeNull();
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}, 30_000);

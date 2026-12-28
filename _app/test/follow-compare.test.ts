// Files on two PCs brought together (src/main/follow/compare.ts), and what of a project goes where (classify.ts).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { Bare } from "../src/main/follow/bare";
import { byName, hashOf, keyFile, look, mayGoUp, walk } from "../src/main/follow/classify";
import { besideName, compare, joinText, safePath, tooManyGone } from "../src/main/follow/compare";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "follow-compare-"));
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
const ids = (o: Record<string, string>) => new Map(Object.entries(o));
const B = (s: string) => Buffer.from(s, "utf8");

describe("two PCs' files", () => {
  it("every case of one file, none of them losing anything", () => {
    const one = (b: string | null, h: string | null, t: string | null) => compare(ids(b ? { f: b } : {}), ids(h ? { f: h } : {}), ids(t ? { f: t } : {}))[0]?.do ?? null;
    expect(one("1", "1", "1")).toBe(null);
    expect(one(null, "1", "1")).toBe("agree");
    expect(one("1", null, null)).toBe("agree");
    expect(one("1", "2", "1")).toBe("up");
    expect(one(null, "1", null)).toBe("up");
    expect(one("1", "1", "2")).toBe("take");
    expect(one(null, null, "1")).toBe("take");
    expect(one("1", "1", null)).toBe("remove-here");
    expect(one("1", null, "1")).toBe("remove-there");
    expect(one("1", null, "2")).toBe("take");
    expect(one("1", "2", null)).toBe("up");
    expect(one("1", "2", "3")).toBe("both");
    // Never synced here, and something's there already: never taken for an old copy.
    expect(one(null, "1", "2")).toBe("both");
  });
  it("joins different lines, and never guesses at the same ones", () => {
    const base = "one\ntwo\nthree\nfour\nfive\n";
    const j = (h: string, t: string, b = base) => joinText(B(b), B(h), B(t))?.toString("utf8") ?? null;
    expect(j("ONE\ntwo\nthree\nfour\nfive\n", "one\ntwo\nthree\nfour\nFIVE\nsix\n")).toBe("ONE\ntwo\nthree\nfour\nFIVE\nsix\n");
    expect(j("one\nthree\nfour\nfive\n", "one\ntwo\nthree\nfour\n4½\nfive\n")).toBe("one\nthree\nfour\n4½\nfive\n");
    expect(j("one\nTWO\nthree\nfour\nfive\n", "one\n2\nthree\nfour\nfive\n")).toBe(null);
    expect(j("a\0", "b", "c")).toBe(null);
    expect(j("same\n", "same\n", "")).toBe("same\n");
    expect(j("mine\n", "theirs\n", "")).toBe(null);
  });
  it("joins as git does, or not at all (300 random pairs)", () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
    let joined = 0;
    const dir = path.join(root, "m");
    fs.mkdirSync(dir);
    for (let i = 0; i < 300; i++) {
      const base = Array.from({ length: 4 + rnd(12) }, () => `l${rnd(9)}\n`);
      const change = () => {
        const l = [...base];
        for (let k = rnd(3); k >= 0; k--) {
          const at = rnd(l.length + 1);
          const what = rnd(3);
          if (what === 0) l.splice(at, 0, `new${rnd(50)}\n`);
          else if (what === 1) l.splice(at, 1);
          else l.splice(at, 1, `changed${rnd(50)}\n`);
        }
        return l.join("");
      };
      const h = change();
      const t = change();
      const got = joinText(B(base.join("")), B(h), B(t))?.toString() ?? null;
      if (got === null) continue;
      joined++;
      if (i >= 40) continue; // (git is slow to start: a sample is asked)
      for (const [n, s] of [["b", base.join("")], ["h", h], ["t", t]]) fs.writeFileSync(path.join(dir, n), s);
      let git: string | null;
      try {
        git = execFileSync("git", ["merge-file", "-p", "h", "b", "t"], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
      } catch {
        git = null;
      }
      if (git !== null) expect(got).toBe(git);
    }
    expect(joined).toBeGreaterThan(50);
  });
  it("names: beside your own, and none that leave the project", () => {
    expect(besideName("a/notes.md", "Laptop", () => false)).toBe("a/notes (from Laptop).md");
    expect(besideName("notes", "a/b:c", (p) => p === "notes (from a b c)")).toBe("notes (from a b c 2)");
    expect(besideName(".env", "Laptop", () => false)).toBe(".env (from Laptop)");
    for (const bad of ["", "../x", "a/../b", "/x", "C:/x", "a\\b", "aux.txt", "a/nul", "x ", "x.", ".git/config", "a/.GIT/x", "a//b", ".pigeon-x"]) expect(safePath(bad), bad).toBe(false);
    for (const ok of ["a", "a/b c.md", ".env", "é/日本.md", ".github/x.yml"]) expect(safePath(ok), ok).toBe(true);
    expect(tooManyGone(30, 40)).toBe(true);
    expect(tooManyGone(10, 10)).toBe(true);
    expect(tooManyGone(10, 30)).toBe(false);
    expect(tooManyGone(1, 1)).toBe(false);
  });
});

describe("what goes where", () => {
  const dir = path.join(root, "p");
  const put = (f: string, s: string | Buffer) => (fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }), fs.writeFileSync(path.join(dir, f), s));
  const why = async (f: string, s: string | Buffer) => {
    put(f, s);
    const e = (await walk(dir)).files.find((x) => x.path === f)!;
    return (await look(dir, e)).why;
  };
  it("keys, wherever and however they're written", async () => {
    const token = `ghp_${"a1B2".repeat(9)}`;
    expect(await why("a.js", `const t="${token}"`)).toBe("keys");
    expect(await why("utf16.txt", Buffer.from(`\ufeffkey ${token}`, "utf16le"))).toBe("keys");
    expect(await why("far.json", " ".repeat(5 * 1024 * 1024 - 20) + token)).toBe("keys");
    expect(await why("db.yml", "url: postgres://me:hunter22@db.example.net/x")).toBe("keys");
    expect(await why("conf.py", `API_KEY = "9f8a7b6c5d4e3f2a1b0c"`)).toBe("keys");
    expect(await why("fine.py", `API_KEY = os.environ["API_KEY"]\npassword = "your_password_here"`)).toBe(null);
    expect(await why("readme.md", "Use postgres://user:password@localhost/db")).toBe(null);
  });
  it("key files by name, not their examples", () => {
    for (const f of [".env", "a/.env.local", "prod.env", ".npmrc", "x.pem", "terraform.tfstate", "secrets.yml", ".git-credentials", "id_ed25519", "wp-config.php"]) expect(keyFile(f), f).toBe(true);
    for (const f of [".env.example", ".env.sample", "environment.ts", "keys.md", "monkey.js"]) expect(keyFile(f), f).toBe(false);
  });
  it("documents, people, money and notes of passwords; what can't be seen into is locked", async () => {
    for (const f of ["Contract.docx", "x.pdf", "passport-scan.jpg", "Bank statement.csv", "backup.zip", "data.sqlite"]) expect(byName(f), f).not.toBe(null);
    for (const f of ["photo.jpg", "logo.png", "src/contract.ts", "README.md", "src/statement.tsx"]) expect(byName(f), f).toBe(null);
    expect(await why("list.csv", Array.from({ length: 8 }, (_, i) => `Person ${i},p${i}@mail.co`).join("\n"))).toBe("people");
    expect(await why("notes.txt", "wifi password: hunter2222")).toBe("keys");
    expect(await why("pay.md", "IBAN GB82 WEST 1234 5698 7654 32")).toBe("document");
    expect(await why("plan.md", "Two beds of 2.4 by 1.2 metres.\nCall sam@mail.co")).toBe(null);
  });
  it("walks what's on the disk; what's made again, links and other projects are said, not sent", async () => {
    put("node_modules/p/i.js", "x");
    put("inner/.git/HEAD", "ref");
    put("inner/a.txt", "a");
    put(".pigeon-part/x", "x");
    const w = await walk(dir);
    expect(w.files.some((f) => /node_modules|inner|pigeon/.test(f.path))).toBe(false);
    expect(w.out).toEqual(expect.arrayContaining([{ path: "node_modules", why: "made", dir: true }, { path: "inner", why: "project", dir: true }]));
  });
  it("the id is git's, and a last look refuses what became a key file", async () => {
    put("h.txt", "hello\r\n");
    const e = (await walk(dir)).files.find((x) => x.path === "h.txt")!;
    const git = execFileSync("git", ["hash-object", "--no-filters", path.join(dir, "h.txt")], { encoding: "utf8" }).trim();
    expect((await look(dir, e)).hash).toBe(git);
    expect(hashOf(B("hello\r\n"))).toBe(git);
    expect(mayGoUp("a.md", B("fine"))).toBe(true);
    expect(mayGoUp("a.md", B(`npm_${"a1".repeat(18)}`))).toBe(false);
  });
});

it("Pigeon's own copy is made once, however many ask at the same moment, and after a cut-off", async () => {
  const dir = path.join(root, "own.git");
  await Promise.all(Array.from({ length: 12 }, () => new Bare(dir, () => null).ready()));
  expect(fs.existsSync(path.join(dir, "config"))).toBe(true);
  const half = path.join(root, "half.git");
  fs.mkdirSync(half);
  fs.writeFileSync(path.join(half, "HEAD"), "ref: refs/heads/main\n");
  fs.writeFileSync(path.join(half, "config.lock"), "");
  await new Bare(half, () => null).ready();
  expect(fs.existsSync(path.join(half, "config"))).toBe(true);
});

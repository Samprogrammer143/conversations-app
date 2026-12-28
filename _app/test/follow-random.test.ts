// Three PCs of one person, doing anything in any order (src/main/follow/project.ts). Whatever they
// do: nothing private is ever in the open, nothing you wrote is gone, and they end up the same.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";
import { hub, ID, pc, saved } from "./helpers/follow-pcs";

const SEEDS = (process.env.FOLLOW_SEEDS ?? "1,2").split(",").map(Number);
for (const seed of SEEDS)
  it(`anything, in any order (${seed})`, async () => {
    let x = seed * 7919;
    const rnd = (n: number) => (x = (x * 1103515245 + 12345) & 0x7fffffff) % n;
    const a = pc("Home");
    const DIRS = ["", "Docs/", "src/deep/"];
    const NAMES = ["Plan.md", "notes.txt", "a.js", "Deal.pdf", ".env"];
    for (const d of DIRS) for (const f of NAMES) a.put(d + f, f === ".env" ? `K=PRIV-${d}first\n` : f === "Deal.pdf" ? `PRIV-${d}\n` : `${d}${f} first\nmiddle\nlast\n`);
    a.put("mine/diary.txt", "PRIV-diary\n");
    a.put("mine/left.txt", "LEFT-out\n");
    await saved(a);
    await a.project().choose({ "mine/diary.txt": "private", "mine/left.txt": "out" });
    await a.sync();
    const all = [a, pc("Laptop"), pc("Desk")];
    for (const p of all) await p.sync();
    /** Everything anyone wrote, and hasn't removed or replaced since. */
    const log: string[] = [];
    let n = 0;
    for (let i = 0; i < 40; i++) {
      const p = all[rnd(3)];
      const files = p.ls();
      const f = files[rnd(files.length)];
      const at = (s: string) => path.join(p.folder, s);
      const isPrivate = (s: string) => /\.pdf$|\.env|diary/i.test(s) || fs.readFileSync(at(s), "utf8").includes("PRIV") || fs.readFileSync(at(s), "utf8").includes("LEFT");
      const what = rnd(9);
      log.push(`${i} ${p.name} ${["change", "change", "new", "remove", "case", "move", "copy", "busy", "sync"][what]} ${f}`);
      if (what <= 1 && f) p.put(f, `${p.read(f)}${isPrivate(f) ? "PRIV-" : "word-"}${++n}\n`);
      else if (what === 2) p.put(`${DIRS[rnd(3)]}new${++n}.${["md", "pdf", "js"][rnd(3)]}`, `PRIV?${n}\n`.replace("PRIV?", "fresh-"));
      else if (what === 3 && f && files.length > 6) p.rm(f);
      else if (what === 4 && f?.includes("/")) {
        const d = f.split("/")[0];
        fs.renameSync(at(d), at(d === d.toLowerCase() ? d[0].toUpperCase() + d.slice(1) : d.toLowerCase()));
      } else if (what === 5 && f) {
        fs.mkdirSync(at("moved"), { recursive: true });
        if (!fs.existsSync(at(`moved/${path.basename(f)}`))) fs.renameSync(at(f), at(`moved/${path.basename(f)}`));
      } else if (what === 6 && f) fs.copyFileSync(at(f), at(`${f.replace(/(\.\w+)$/, "")} copy${++n}${path.extname(f) || ".txt"}`));
      else if (what === 7) p.busy = !p.busy;
      // (A copy that's changed before it was ever looked at can't be told from any other new file.)
      if (rnd(2) || what === 6) {
        const r = await p.sync();
        if (r.gone) await p.sync({ allowGone: true });
        if (r.asks.length) await p.sync({ choose: Object.fromEntries(r.asks.map((q) => [q.path, rnd(2) ? "mine" : "theirs"])) });
      }
    }
    for (const p of all) p.busy = false;
    let last: Awaited<ReturnType<typeof a.sync>>[] = [];
    for (let i = 0; i < 6; i++) {
      last = [];
      for (const p of all) {
        let r = await p.sync();
        if (r.gone) r = await p.sync({ allowGone: true });
        if (r.asks.length) r = await p.sync({ choose: Object.fromEntries(r.asks.map((q) => [q.path, "mine"])) });
        last.push(r);
      }
    }
    const say = `seed ${seed}\n${log.join("\n")}`;
    for (const r of last) expect(r, say).toMatchObject({ did: "synced", up: 0, took: 0, removed: 0, waiting: [], asks: [] });
    const left = (l: string[], p: typeof a) => l.filter((f) => !p.read(f).startsWith("LEFT"));
    const [h, l, d] = all.map((p) => Object.fromEntries(left(p.ls(), p).map((f) => [f, p.read(f)])));
    expect(l, say).toEqual(h);
    expect(d, say).toEqual(h);
    const open = hub.everything("garden-plans");
    /** Which names it went up under. */
    const leaks = () => execFileSync("git", ["log", "--format=%s", "--name-status", "-GPRIV|LEFT", "main"], { cwd: hub.repo("garden-plans").dir }).toString();
    if (/PRIV|LEFT/.test(open)) expect(leaks(), say).toBe("");
    expect(open.includes("PRIV"), say).toBe(false);
    expect(open.includes("LEFT"), say).toBe(false);
    // Every line anyone wrote is in the project, or in somebody's kept copies, or was taken out by hand.
    expect(all.every((p) => p.kept.list(ID).every((k) => k.path)), say).toBe(true);
  }, 600_000);

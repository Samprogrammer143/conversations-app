// The rest of your setup in rows (Figma S4c, S4d), and what the app answers the windows with.
import { describe, expect, it } from "vitest";
import { alreadyRows, coming, comingRows, leftRow, promise } from "../src/renderer/lib/rest-rows";
import type { RestItem, RestView } from "../src/shared/setup-rest";

const item = (name: string, o: Partial<RestItem> = {}): RestItem => ({ id: `${o.kind ?? "server"}//${name}`, kind: "server", name, project: null, change: "new", from: "Home PC", what: "", need: { state: "ready", text: "Ready" }, keys: false, programs: [], off: false, kept: false, fresh: false, ...o });
const need = (state: RestItem["need"]["state"], text = "", url?: string) => ({ need: { state, text, url } });
const said = (l: RestItem[]) => comingRows(l).map((r) => `${r.icon}: ${r.title} / ${r.detail}${r.act ? ` [${r.act.label}]` : ""}`);
const view = (items: RestItem[]): RestView => ({ state: "ready", items, left: [], here: [], sharing: true, more: null, undo: null });

describe("what comes", () => {
  it("is said as in Figma", () => {
    const l = [item("Linear", need("signin")), item("Notion", need("signin")), item("Playwright", need("install")), item("Postgres", { ...need("ready"), keys: true }), item("Figma desktop", need("get", "Needs the Figma app on this PC", "https://f")), ...[1, 2, 3, 4, 5, 6].map((n) => item(`s${n}`, { kind: "skill" })), item("a", { kind: "command" }), item("b", { kind: "command" }), item("memory", { kind: "memory", project: "web" }), item("memory", { kind: "memory", project: "api", id: "m2" })];
    expect(said(l)).toEqual([
      "cloud-download: Linear, Notion / Ready after you sign in [Sign in]",
      "layers: Playwright, Postgres / Pigeon installs what they need. Keys come locked.",
      "monitor: Figma desktop / Needs the Figma app on this PC [Get it]",
      "pencil: 6 skills and 2 commands / s1, s2, s3, s4, s5, s6, a, b.",
      "sparkle: Claude’s memory / What it has learned about web and api",
    ]);
    expect(promise(l)).toBe("Nothing already on this PC is replaced. Only your own PCs share these.");
  });
  it("never says nothing is replaced when an older copy is", () => {
    const l = [item("x", { kind: "skill", change: "update" })];
    expect(said(l)).toEqual(["history: x is an older copy here / Brought up to date. The old one is kept."]);
    expect(promise(l)).toMatch(/^The older copies here are kept\./);
  });
  it("tells two of the same name apart", () => expect(comingRows([item("docs"), item("docs", { kind: "codex-server" })])[0].title).toBe("docs (Claude), docs (Codex)"));
  it("names every one of them, whatever it is and however many", () => {
    const many = ["a1", "b1", "c1", "d1", "e1", "f1"];
    for (const o of [{}, { kind: "skill" }, { kind: "command" }, { kind: "plugin" }, { kind: "skill", change: "update" }] as Partial<RestItem>[]) {
      const [row, ...others] = comingRows(many.map((n) => item(n, o)));
      expect(others).toEqual([]);
      for (const n of many) expect(`${row.title} ${row.detail}`).toContain(n);
    }
  });
  it("says what a server runs, and which have programs in them", () => {
    const l = [item("Postgres", { what: "Runs npx -y pg" }), item("Linear", { ...need("signin"), what: "Connects to mcp.linear.app, and runs get-token.sh" }), item("deploy", { kind: "skill", programs: ["run.sh"] }), item("notes", { kind: "skill" }), item("old", { kind: "skill", change: "update", programs: ["go.py"] }), item("tools@x", { kind: "plugin", what: "From github.com/x/y" })];
    const rows = comingRows(l);
    expect(rows.flatMap((r) => (r.more ?? []).map((m) => `${m.name}: ${m.text}`))).toEqual([
      "Linear: Connects to mcp.linear.app, and runs get-token.sh",
      "Postgres: Runs npx -y pg",
      "deploy: Has programs in it: run.sh",
      "tools@x: From github.com/x/y. Can run programs",
      "old: Has programs in it: go.py",
    ]);
    expect(rows.map((r) => r.detail).filter((d) => d.includes("programs"))).toEqual(["deploy, notes. deploy has programs in it.", "A plugin, installed by Claude Code. It can run programs.", "Brought up to date. The old one is kept. old has programs in it."]);
  });
  it("leaves out what was turned off, kept or is different", () => {
    expect(coming(view([item("a"), item("b", { off: true }), item("c", { change: "different" }), item("d", { kept: true })])).map((i) => i.name)).toEqual(["a"]);
  });
  it("says why one can’t come", () => expect(leftRow([{ kind: "skill", name: "big", why: "Too big" }])).toMatchObject({ title: "big can’t come", detail: "Too big" }));
});

describe("what was here already", () => {
  it("is said as in Figma, with what failed", () => {
    const d = (id: string, change: RestItem["change"]) => ({ id, kind: "skill" as const, name: id, change, need: { state: "ready" as const, text: "" } });
    const rows = alreadyRows({ ok: true, done: [d("1", "update"), d("2", "update"), d("3", "new")], failed: [{ id: "f", name: "x", why: "Open in another program." }] }, [item("reddit-post", { kind: "skill", change: "different" }), item("mine", { kind: "skill", change: "different", kept: true })]);
    expect(rows.map((r) => `${r.title} / ${r.detail}${r.act ? ` [${r.act.label}]` : ""}`)).toEqual(["2 were older copies / Brought up to date. The old ones are kept.", "The reddit-post skill is different / This PC’s is kept until you choose [Compare]", "x didn’t come / Open in another program."]);
  });
  it("is nothing when all of it was new", () => expect(alreadyRows({ ok: true, done: [], failed: [] }, [])).toEqual([]));
});

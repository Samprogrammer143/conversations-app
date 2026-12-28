// The rest of your setup as rows (Figma S4c, S4d): many things said in a few lines.
import type { RestDone, RestItem, RestLeft, RestView } from "../../shared/setup-rest";
import { plural } from "./format";

export interface RestRow {
  key: string;
  icon: string;
  title: string;
  detail: string;
  /** Unfolded under it: what each of them runs or connects to. */
  more?: { name: string; text: string }[];
  /** What its button does. */
  act?: { label: string; does: "signin" | "get" | "compare"; ids: string[]; url?: string };
}

const and = (a: string[]) => (a.length < 2 ? (a[0] ?? "") : `${a.slice(0, -1).join(", ")} and ${a[a.length - 1]}`);
/** "Linear, Notion", and no more than fits. (Never for what the button brings: that's named whole.) */
const names = (a: string[]) => (a.length <= 4 ? a.join(", ") : `${a.slice(0, 3).join(", ")} and ${a.length - 3} more`);
const isServer = (i: { kind: RestItem["kind"] }) => i.kind === "server" || i.kind === "codex-server";
/** What comes when you press the button. */
export const coming = (v: RestView) => v.items.filter((i) => !i.off && !i.kept && i.change !== "different");
export const sources = (items: RestItem[]) => [...new Set(items.map((i) => i.from))];
export const iconOf = (k: RestItem["kind"]) => ({ server: "layers", "codex-server": "layers", skill: "pencil", command: "pencil", memory: "sparkle", plugin: "wrench" })[k];
/** Told apart when Claude and Codex have one of the same name, or two projects do. */
export const nameOf = (i: RestItem, all: RestItem[] = []) =>
  i.kind === "memory" ? `Claude’s memory${i.project ? ` of ${i.project}` : ""}` : `${i.name}${isServer(i) && all.some((x) => x !== i && isServer(x) && x.name === i.name) ? ` (${i.kind === "codex-server" ? "Codex" : (i.project ?? "Claude")})` : ""}`;

/** What of it can run something on this PC: said before it comes. */
export const runs = (i: RestItem) => (i.kind === "plugin" ? "Can run programs" : i.programs.length ? `Has programs in it: ${i.programs.join(", ")}` : "");
/** The row to say that this isn't all of it yet. */
export const moreRow = (from: string, detail: string): RestRow => ({ key: "more", icon: "cloud-download", title: "More is still coming", detail: `${from} is still sending its things. ${detail}` });

export function comingRows(items: RestItem[]): RestRow[] {
  const rows: RestRow[] = [];
  const all = (l: RestItem[]) => l.map((i) => nameOf(i, items));
  const title = (l: RestItem[]) => all(l).join(", ");
  const more = (l: RestItem[]) => {
    const lines = l.map((i) => ({ name: nameOf(i, items), text: [i.what, runs(i)].filter(Boolean).join(". ") })).filter((x) => x.text);
    return lines.length ? { more: lines } : {};
  };
  const programs = (l: RestItem[]) => {
    const has = l.filter((i) => i.programs.length);
    return has.length ? ` ${and(all(has))} ${has.length === 1 ? "has" : "have"} programs in ${has.length === 1 ? "it" : "them"}.` : "";
  };
  const older = items.filter((i) => i.change === "update");
  const rest = items.filter((i) => i.change !== "update");
  const servers = rest.filter(isServer);
  const signin = servers.filter((i) => i.need.state === "signin");
  if (signin.length) rows.push({ key: "signin", icon: "cloud-download", title: title(signin), detail: "Ready after you sign in", ...more(signin), act: { label: "Sign in", does: "signin", ids: signin.map((i) => i.id) } });
  const ready = servers.filter((i) => i.need.state === "ready" || i.need.state === "install");
  if (ready.length) {
    const said = [ready.some((i) => i.need.state === "install") ? `Pigeon installs what ${ready.length === 1 ? "it needs" : "they need"}.` : "", ready.some((i) => i.keys) ? "Keys come locked." : ""].filter(Boolean);
    rows.push({ key: "ready", icon: "layers", title: title(ready), detail: said.join(" ") || "Ready to use", ...more(ready) });
  }
  for (const i of servers.filter((x) => x.need.state === "get" || x.need.state === "missing")) rows.push({ key: i.id, icon: "monitor", title: nameOf(i, items), detail: i.need.text, ...more([i]), ...(i.need.url ? { act: { label: "Get it", does: "get", ids: [i.id], url: i.need.url } } : {}) });
  const [skills, commands] = (["skill", "command"] as const).map((k) => rest.filter((i) => i.kind === k));
  const both = [...skills, ...commands];
  if (both.length) rows.push({ key: "skills", icon: "pencil", title: and([skills.length ? plural(skills.length, "skill") : "", commands.length ? plural(commands.length, "command") : ""].filter(Boolean)), detail: `${title(both)}.${programs(both)}`, ...more(both) });
  const memory = rest.filter((i) => i.kind === "memory");
  if (memory.length) rows.push({ key: "memory", icon: "sparkle", title: "Claude’s memory", detail: `What it has learned about ${and([...new Set(memory.map((i) => i.project ?? "your projects"))])}${memory.some((i) => i.change === "join") ? ". Joined with what it remembers here" : ""}` });
  const plugins = rest.filter((i) => i.kind === "plugin");
  if (plugins.length) rows.push({ key: "plugins", icon: "wrench", title: title(plugins), detail: `${plugins.length === 1 ? "A plugin" : "Plugins"}, installed by Claude Code. ${plugins.length === 1 ? "It" : "They"} can run programs.`, ...more(plugins) });
  if (older.length) rows.push({ key: "older", icon: "history", title: older.length === 1 ? `${nameOf(older[0], items)} is an older copy here` : `${older.length} are older copies here`, detail: `${older.length === 1 ? "" : `${title(older)}. `}Brought up to date. The old ${older.length === 1 ? "one is" : "ones are"} kept.${programs(older)}`, ...more(older) });
  return rows;
}
export const leftRow = (left: RestLeft[]): RestRow | null => (left.length ? { key: "left", icon: "info", title: left.length === 1 ? `${left[0].name} can’t come` : `${left.length} can’t come`, detail: left.length === 1 ? left[0].why : names(left.map((l) => l.name)) } : null);

/** Said under the button: with older copies here, some of it is replaced (and kept). */
export const promise = (items: RestItem[]) => `${items.some((i) => i.change === "update") ? "The older copies here are kept" : "Nothing already on this PC is replaced"}. Only your own PCs share these.`;

/** After it: what was here already, and what didn't come. */
export function alreadyRows(done: RestDone | null, items: RestItem[]): RestRow[] {
  const rows: RestRow[] = [];
  const older = done?.done.filter((d) => d.change === "update").length ?? 0;
  if (older) rows.push({ key: "older", icon: "check", title: `${older} ${older === 1 ? "was an older copy" : "were older copies"}`, detail: `Brought up to date. The old ${older === 1 ? "one is" : "ones are"} kept.` });
  if (done?.done.some((d) => d.change === "join")) rows.push({ key: "joined", icon: "check", title: "Claude’s memory was joined", detail: "What it remembered here is still there" });
  const kinds: Partial<Record<RestItem["kind"], string>> = { skill: " skill", command: " command", plugin: " plugin" };
  for (const i of items.filter((x) => x.change === "different" && !x.kept)) rows.push({ key: i.id, icon: iconOf(i.kind), title: `${i.kind === "memory" ? "" : kinds[i.kind] ? "The " : ""}${nameOf(i, items)}${kinds[i.kind] ?? ""} is different`, detail: "This PC’s is kept until you choose", act: { label: "Compare", does: "compare", ids: [i.id] } });
  for (const f of done?.failed ?? []) rows.push({ key: f.id, icon: "triangle-alert", title: `${f.name === "memory" ? "Claude’s memory" : f.name} didn’t come`, detail: f.why });
  return rows;
}

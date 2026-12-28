// The rest of your setup (main/setup/rest), as the screens see it: never a key, nor a whole definition.

export type RestKind = "server" | "codex-server" | "skill" | "command" | "memory" | "plugin";

/** What an item still needs on this PC. "install": Pigeon installs it. "get": something only you can get (`url`: where). */
export interface RestNeed {
  state: "ready" | "signin" | "install" | "get" | "missing";
  text: string;
  url?: string;
}
export interface RestItem {
  id: string;
  kind: RestKind;
  name: string;
  /** The project it belongs to. */
  project: string | null;
  /** new: not here. update: an older copy is here. join: both have one, and both are kept together. different: yours stays until you choose. */
  change: "new" | "update" | "join" | "different";
  /** The PC it comes from. */
  from: string;
  /** What it runs or connects to, with keys masked. */
  what: string | null;
  need: RestNeed;
  /** There are keys in it. */
  keys: boolean;
  /** The files in it that are programs, or can run one ("run.sh"). A plugin's aren't known before it's installed. */
  programs: string[];
  /** You said not on this PC (or removed it here). */
  off: boolean;
  /** You chose to keep this PC's. */
  kept: boolean;
  /** Not shown to you before. */
  fresh: boolean;
}
export interface RestLeft {
  kind: RestKind;
  name: string;
  why: string;
}
export interface RestView {
  /** "none": this Pigeon has no store of your own yet. */
  state: "ready" | "none" | "no-keys" | "no-store" | "offline" | "failed";
  items: RestItem[];
  /** What can't come (or can't go to your other PCs), and why. */
  left: RestLeft[];
  /** Only on this PC, or newer here. */
  here: { id: string; kind: RestKind; name: string; project: string | null }[];
  /** This PC's go to your other PCs. */
  sharing: boolean;
  /** The PC that is still sending its things, so this isn't all of them yet (null: it is). */
  more: string | null;
  undo: { id: string; when: string; names: string[] } | null;
}
export interface RestDone {
  ok: boolean;
  err?: string;
  done: { id: string; kind: RestKind; name: string; change: RestItem["change"]; need: RestNeed }[];
  failed: { id: string; name: string; why: string }[];
}
export interface RestCompare {
  id: string;
  kind: RestKind;
  name: string;
  from: string;
  lines: { label: string; here: string | null; there: string | null; same: boolean }[];
}
export interface RestUndone {
  ok: boolean;
  err?: string;
  /** Changed since, so left as they are. */
  left: string[];
}

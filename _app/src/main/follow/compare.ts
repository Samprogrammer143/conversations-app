// Two PCs' files brought together, each file by itself: what this PC and GitHub last agreed on,
// what is here, and what is there. No branches, no merges that stop half way: whatever happens,
// your file stays where it is, and nothing is ever gone without a kept copy.

/** By path: the id of the contents (git's, for every kind of file). */
export type Ids = Map<string, string>;

export type Step =
  /** Changed or new here only. */
  | { path: string; do: "up" }
  /** Changed or new there only (`had`: what's here now, null: nothing). */
  | { path: string; do: "take"; had: string | null }
  /** Removed there, untouched here. */
  | { path: string; do: "remove-here"; had: string }
  /** Removed here, untouched there. */
  | { path: string; do: "remove-there" }
  /** Changed in both. */
  | { path: string; do: "both"; had: string; base: string | null }
  /** The same in both: written down as agreed. */
  | { path: string; do: "agree" };

export function compare(base: Ids, here: Ids, there: Ids): Step[] {
  const out: Step[] = [];
  for (const path of new Set([...base.keys(), ...here.keys(), ...there.keys()])) {
    const b = base.get(path) ?? null;
    const h = here.get(path) ?? null;
    const t = there.get(path) ?? null;
    if (h === t) {
      if (h !== b) out.push({ path, do: "agree" });
    } else if (h === b) out.push(t ? { path, do: "take", had: h } : { path, do: "remove-here", had: h! });
    else if (t === b) out.push(h ? { path, do: "up" } : { path, do: "remove-there" });
    // Changed on one PC and removed on the other: the one that changed it still wants it.
    else if (!h) out.push({ path, do: "take", had: null });
    else if (!t) out.push({ path, do: "up" });
    else out.push({ path, do: "both", had: h, base: b });
  }
  return out;
}

/** So many gone at once is more likely a drive or a sync program than you: asked about first. */
export const tooManyGone = (gone: number, before: number) => (gone >= 2 && gone >= before) || (gone > 4 && gone > before / 2);

/** Characters nobody sees, which some disks leave out of a name. */
const UNSEEN = /[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;
/** Git's own folder, however it's written (its short name on Windows as well). */
const gits = (n: string) => /^(\.git|git~\d+)$/i.test(n.normalize("NFKC").replace(UNSEEN, ""));

/** A name Windows and a Mac can both have, that stays inside the project. */
export function safePath(p: string): boolean {
  if (!p || p.length > 1000 || /[\\:*?"<>|\u0000-\u001f]/.test(p)) return false;
  return p.split("/").every((n) => n !== "" && n !== "." && n !== ".." && !/[. ]$/.test(n) && !/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(n) && !gits(n) && !/^\.pigeon-/i.test(n));
}

/** The same name to a disk that doesn't tell capitals (or two ways to write é) apart. */
export const sameName = (p: string) => p.normalize("NFC").toLowerCase();

/** "notes.md" from Laptop, beside your own: "notes (from Laptop).md". */
export function besideName(p: string, pc: string, taken: (p: string) => boolean): string {
  const slash = p.lastIndexOf("/") + 1;
  const name = p.slice(slash);
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : "";
  const who = pc.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().replace(/[. ]+$/, "").slice(0, 40) || "another PC";
  for (let i = 1; ; i++) {
    const to = `${p.slice(0, slash)}${stem} (from ${who}${i > 1 ? ` ${i}` : ""})${ext}`;
    if (!taken(to)) return to;
  }
}

/**
 * Lines changed on both PCs, joined when they changed different ones; null when they can't be
 * told apart, or it isn't text. (diff3 over whole lines, as git's own merge does.)
 */
export function joinText(base: Buffer, here: Buffer, there: Buffer): Buffer | null {
  if ([base, here, there].some((b) => b.includes(0) || b.length > 2 * 1024 * 1024)) return null;
  // (One to one, so bytes that aren't UTF-8 come out as they went in.)
  const lines = (b: Buffer) => b.toString("latin1").split(/(?<=\n)/);
  const B = lines(base);
  const H = lines(here);
  const T = lines(there);
  if (B.length > 20_000 || H.length > 20_000 || T.length > 20_000) return null;
  const mh = matches(B, H);
  const mt = matches(B, T);
  if (!mh || !mt) return null;
  const out: string[] = [];
  let b = 0;
  let h = 0;
  let t = 0;
  for (;;) {
    // The next line of the old one that both still have.
    let n = b;
    while (n < B.length && !(mh[n] >= h && mt[n] >= t && mh[n] >= 0 && mt[n] >= 0)) n++;
    const he = n < B.length ? mh[n] : H.length;
    const te = n < B.length ? mt[n] : T.length;
    const was = B.slice(b, n).join("");
    const mine = H.slice(h, he).join("");
    const theirs = T.slice(t, te).join("");
    if (mine === theirs || theirs === was) out.push(mine);
    else if (mine === was) out.push(theirs);
    else return null;
    if (n >= B.length) break;
    out.push(B[n]);
    b = n + 1;
    h = he + 1;
    t = te + 1;
  }
  return Buffer.from(out.join(""), "latin1");
}

/** For each line of `a`, the line of `b` it is (-1: none): Myers' shortest edit. */
function matches(a: string[], b: string[]): Int32Array | null {
  const to = new Int32Array(a.length).fill(-1);
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) (to[s] = s), s++;
  let ea = a.length;
  let eb = b.length;
  while (ea > s && eb > s && a[ea - 1] === b[eb - 1]) to[--ea] = --eb;
  const n = ea - s;
  const m = eb - s;
  if (!n || !m) return to;
  // (So much changed that joining line by line would mean nothing.)
  const max = Math.min(n + m, 3000);
  const off = max + 1;
  const v = new Int32Array(2 * max + 3);
  const trace: Int32Array[] = [];
  for (let d = 0; d <= max; d++) {
    trace.push(v.slice(off - d - 1, off + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? v[off + k + 1] : v[off + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[s + x] === b[s + y]) x++, y++;
      v[off + k] = x;
      if (x >= n && y >= m) {
        for (let e = d, X = n, Y = m; e >= 0; e--) {
          const w = trace[e];
          const at = (i: number) => w[i + e + 1];
          const K = X - Y;
          const pk = K === -e || (K !== e && at(K - 1) < at(K + 1)) ? K + 1 : K - 1;
          const px = e ? at(pk) : 0;
          const py = e ? px - pk : 0;
          while (X > px && Y > py) {
            if (a[s + X - 1] !== b[s + Y - 1]) break;
            to[s + --X] = s + --Y;
          }
          X = px;
          Y = py;
        }
        return to;
      }
    }
  }
  return null;
}

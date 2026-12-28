// Codex's config.toml, read properly: every statement with where it is in the text, so one server
// can be added, changed or taken out with everything else (comments too) staying as it was written.
// What goes wrong is said by line only: the file may hold keys.

export class TomlError extends Error {
  constructor(line: number) {
    super(`Codex's settings can't be read (line ${line}).`);
  }
}
export type Table = { [k: string]: unknown };
export interface Statement {
  kind: "table" | "tables" | "pair";
  /** The whole path from the top: the table's, or the table's and the key's. */
  path: string[];
  /** For a pair: the table it's written under. */
  under: string[];
  value?: unknown;
  start: number;
  /** After its line's end. */
  end: number;
}

const own = (t: Table, k: string) => Object.prototype.hasOwnProperty.call(t, k);
const set = (t: Table, k: string, v: unknown) => Object.defineProperty(t, k, { value: v, enumerable: true, configurable: true, writable: true });
const isTable = (v: unknown): v is Table => !!v && typeof v === "object" && !Array.isArray(v);

export function parseToml(text: string): { root: Table; statements: Statement[] } {
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const fail = (): never => {
    throw new TomlError(text.slice(0, i).split("\n").length);
  };
  const blanks = () => {
    while (text[i] === " " || text[i] === "\t") i++;
  };
  const comment = () => {
    if (text[i] === "#") while (i < text.length && text[i] !== "\n") i++;
  };
  /** The rest of a line: nothing but a comment. */
  const lineEnd = () => {
    blanks();
    comment();
    if (text[i] === "\r") i++;
    if (i < text.length && text[i] !== "\n") fail();
    i++;
  };
  const gaps = () => {
    for (;;) {
      while (i < text.length && " \t\r\n".includes(text[i])) i++;
      if (text[i] !== "#") return;
      comment();
    }
  };
  const string = (key = false): string => {
    const q = text[i];
    const long = text.startsWith(q.repeat(3), i);
    if (long && key) fail();
    i += long ? 3 : 1;
    if (long) {
      if (text[i] === "\r" && text[i + 1] === "\n") i += 2;
      else if (text[i] === "\n") i++;
    }
    let out = "";
    for (;;) {
      if (i >= text.length) fail();
      const c = text[i];
      if (long ? text.startsWith(q.repeat(3), i) : c === q) {
        i += long ? 3 : 1;
        // (Up to two more quotes belong to what is in it.)
        if (long) for (let k = 0; k < 2 && text[i] === q; k++, i++) out += q;
        return out;
      }
      if (!long && (c === "\n" || c === "\r")) fail();
      if (c !== "\\" || q === "'") {
        out += c;
        i++;
        continue;
      }
      const e = text[i + 1];
      i += 2;
      const plain = ({ b: "\b", t: "\t", n: "\n", f: "\f", r: "\r", e: "\u001b", '"': '"', "\\": "\\" } as Record<string, string>)[e];
      if (plain !== undefined) out += plain;
      else if (e === "u" || e === "U" || e === "x") {
        const n = e === "u" ? 4 : e === "U" ? 8 : 2;
        const hex = text.slice(i, i + n);
        if (!/^[0-9a-f]+$/i.test(hex) || hex.length !== n || parseInt(hex, 16) > 0x10ffff) fail();
        out += String.fromCodePoint(parseInt(hex, 16));
        i += n;
      } else if (long && /\s/.test(e ?? "")) {
        const m = /^[ \t]*(\r?\n)\s*/.exec(text.slice(i - 1));
        if (!m) fail();
        i += m![0].length - 1;
      } else fail();
    }
  };
  const key = (): string[] => {
    const out: string[] = [];
    for (;;) {
      blanks();
      if (text[i] === '"' || text[i] === "'") out.push(string(true));
      else {
        const m = /^[A-Za-z0-9_-]+/.exec(text.slice(i, i + 200));
        if (!m) fail();
        out.push(m![0]);
        i += m![0].length;
      }
      blanks();
      if (text[i] !== ".") return out;
      i++;
    }
  };
  // Tables written in one go ({ … }) can't be added to; those with a [header] can't have another.
  const closed = new WeakSet<object>();
  const headed = new WeakSet<object>();
  const dotted = new WeakSet<object>();
  const put = (into: Table, path: string[], v: unknown) => {
    let t = into;
    for (const k of path.slice(0, -1)) {
      if (!own(t, k)) {
        const made: Table = {};
        dotted.add(made);
        set(t, k, made);
      } else if (!isTable(t[k]) || closed.has(t[k] as object) || headed.has(t[k] as object)) fail();
      t = t[k] as Table;
    }
    const last = path[path.length - 1];
    if (own(t, last)) fail();
    set(t, last, v);
  };
  const value = (): unknown => {
    const c = text[i];
    if (c === '"' || c === "'") return string();
    if (c === "[") {
      i++;
      const out: unknown[] = [];
      for (;;) {
        gaps();
        if (text[i] === "]") return i++, out;
        out.push(value());
        gaps();
        if (text[i] === ",") i++;
        else if (text[i] !== "]") fail();
      }
    }
    if (c === "{") {
      i++;
      const out: Table = {};
      for (;;) {
        gaps();
        if (text[i] === "}") break;
        const k = key();
        if (text[i] !== "=") fail();
        i++;
        blanks();
        put(out, k, value());
        gaps();
        if (text[i] === ",") i++;
        else if (text[i] !== "}") fail();
      }
      i++;
      const close = (t: Table) => {
        closed.add(t);
        for (const v of Object.values(t)) if (isTable(v)) close(v);
      };
      close(out);
      return out;
    }
    const m = /^[^\s,\]}#]+(?: \d{2}:\d{2}[^\s,\]}#]*)?/.exec(text.slice(i, i + 200));
    if (!m) fail();
    const w = m![0];
    let v: unknown;
    if (w === "true" || w === "false") v = w === "true";
    else if (/^[+-]?(\d(_?\d)*)(\.\d(_?\d)*)?([eE][+-]?\d(_?\d)*)?$/.test(w) || /^0(x[0-9a-fA-F_]+|o[0-7_]+|b[01_]+)$/.test(w)) {
      const n = Number(w.replace(/_/g, ""));
      v = Number.isInteger(n) && !Number.isSafeInteger(n) ? { number: w } : n;
    } else if (/^[+-]?(inf|nan)$/.test(w) || /^(\d{4}-\d{2}-\d{2}([Tt ]\d{2}:\d{2}.*)?|\d{2}:\d{2}.*)$/.test(w)) v = { written: w };
    else fail();
    i += w.length;
    return v;
  };

  const root: Table = {};
  const statements: Statement[] = [];
  let at: string[] = [];
  let table = root;
  for (;;) {
    gaps();
    if (i >= text.length) return { root, statements };
    const start = text.lastIndexOf("\n", i - 1) + 1;
    if (text[i] !== "[") {
      const k = key();
      if (text[i] !== "=") fail();
      i++;
      blanks();
      const v = value();
      put(table, k, v);
      lineEnd();
      statements.push({ kind: "pair", path: [...at, ...k], under: at, value: v, start, end: Math.min(i, text.length) });
      continue;
    }
    const many = text[i + 1] === "[";
    i += many ? 2 : 1;
    const k = key();
    if (!text.startsWith(many ? "]]" : "]", i)) fail();
    i += many ? 2 : 1;
    lineEnd();
    let t = root;
    for (const [n, name] of k.entries()) {
      const last = n === k.length - 1;
      if (last && many) {
        if (!own(t, name)) set(t, name, []);
        const list = t[name];
        if (!Array.isArray(list) || list.some((x) => !isTable(x) || closed.has(x))) fail();
        const made: Table = {};
        (list as Table[]).push(made);
        t = made;
      } else {
        if (!own(t, name)) set(t, name, {});
        let next = t[name];
        if (Array.isArray(next) && !last) next = next[next.length - 1];
        if (!isTable(next) || closed.has(next) || (last && (headed.has(next) || dotted.has(next)))) fail();
        t = next as Table;
      }
    }
    headed.add(t);
    table = t;
    at = k;
    statements.push({ kind: many ? "tables" : "table", path: k, under: at, start, end: Math.min(i, text.length) });
  }
}

export const tomlKey = (k: string) => (/^[A-Za-z0-9_-]+$/.test(k) ? k : tomlString(k));
/** (JSON's way of writing a string is TOML's too, but for the one character JSON leaves as it is.) */
const tomlString = (s: string) => JSON.stringify(s).replace(/\u007f/g, "\\u007F");
export function tomlValue(v: unknown): string {
  if (typeof v === "string") return tomlString(v);
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (Array.isArray(v)) return `[${v.map(tomlValue).join(", ")}]`;
  if (isTable(v)) return `{ ${Object.entries(v).map(([k, x]) => `${tomlKey(k)} = ${tomlValue(x)}`).join(", ")} }`;
  throw new Error("That can't be written in Codex's settings.");
}

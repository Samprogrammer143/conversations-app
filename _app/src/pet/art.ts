// Percy, drawn in code: original pixel art after Pigeon's own bird (scripts/icon-art.mjs). One
// art pixel is two screen pixels at 100%, so he stands about 48 px tall. A pose is a bird
// (body, head, wing, legs, eye) plus what he is holding; art.ts only draws, states.ts decides.

import { Grid, type Ink } from "./grid.ts";

export type Coat = "percy" | "claude" | "codex" | "gemini";

/** Each coat: outline, body, its shade, the wing, the wing's bars, the neck's two sheens. */
export const COATS: Record<Coat, Record<string, Ink>> = {
  percy: { o: "#232B40", b: "#7488B5", s: "#5B6A8E", l: "#AABAD6", k: "#4A5878", n: "#6FA79C", m: "#8E7CB8" },
  claude: { o: "#4A1F12", b: "#E08655", s: "#BC6238", l: "#F7BE93", k: "#97431F", n: "#F2A65E", m: "#C9574A" },
  codex: { o: "#33363F", b: "#F1F2F5", s: "#C9CDD6", l: "#FFFFFF", k: "#8E94A3", n: "#CFE0DC", m: "#D9D2E6" },
  gemini: { o: "#0E2A63", b: "#3E86F5", s: "#2563CC", l: "#9CC8FF", k: "#1B4AA0", n: "#5FD0E6", m: "#7C7BF2" },
};

/** What he holds and wears. */
const P = {
  ink: "#24262E",
  white: "#FFFFFF",
  paper: "#FBF7EC",
  paperShade: "#DDD5C0",
  wood: "#A9764A",
  red: "#E5484D",
  amber: "#F5A524",
  beak: "#F2B65A",
  leg: "#E8806F",
  steel: "#B9C0CC",
  steelDark: "#6D7482",
  glow: "#9BE7C4",
  hat: "#FFC93C",
  hatShade: "#D99A17",
  card: "#C99A63",
  cardShade: "#A67945",
  tape: "#EAD3A6",
  bowl: "#D65A5A",
  bowlShade: "#A83F45",
  sweat: "#7CD0FF",
  screen: "#1B2233",
};

export interface Bird {
  coat: Coat;
  /** Head moved from where it rests. */
  head?: [number, number];
  /** The whole bird moved up (breathing, flapping). */
  lift?: number;
  eye?: "open" | "shut" | "tired" | "wide" | "up" | "happy" | "dizzy";
  wing?: "fold" | "up" | "mid" | "down" | "type";
  legs?: "stand" | "a" | "b" | "sit" | "none";
  ruffled?: boolean;
  preen?: boolean;
}

const WINGS: Record<string, { rows: string[]; at: [number, number] }> = {
  fold: { at: [2, 10], rows: ["......llllll..", "....lllllkllk.", "..lllllkkllkkl", "llllllkkllkkll", ".kkllllllkklll", "...kkkllllll..", "......kkkk...."] },
  up: { at: [-2, 0], rows: ["ll..........", "lll.l.......", "llllll......", ".lllllll....", ".llllllll...", "..kllllllll.", "..kklllllll.", "...kkllllll.", "....kkkllll.", "......kklll."] },
  mid: { at: [-3, 7], rows: ["lll............", "llllllll.......", ".kllllllllll...", "..kkllllllllll.", "....kkklllllll.", ".......kkkklll."] },
  down: { at: [2, 11], rows: ["....llllllll..", "...lllllllll..", "..lllllllll...", "..llllllll....", ".llllllll.....", ".klllll.......", "kkkkl.........", "kk............"] },
  type: { at: [5, 11], rows: [".lllllll........", "lllllllllll.....", "llkklllllllll...", ".kkklllllllllll.", "...kkkkkkllllll.", ".........kkkk..."] },
};

/** The bird on its own small canvas, facing right, its feet on row 27. */
export const BIRD_W = 34;
export const BIRD_H = 32;
export const FLOOR = 28;

export function bird(o: Bird): Grid {
  const c = COATS[o.coat];
  const g = new Grid(BIRD_W, BIRD_H);
  const ox = 4;
  const sit = o.legs === "sit";
  const oy = 5 + (sit ? 3 : 0) - (o.lift ?? 0);
  const at = (rows: string[], x: number, y: number) => g.stamp(rows, ox + x, oy + y, { ...c, w: P.white, e: P.ink, y: P.beak, p: P.leg, c: "#F4F1EA" });

  // Legs first: the body sits over them.
  if (o.legs !== "none" && !sit) {
    const step = o.legs === "a" ? [8, 13] : o.legs === "b" ? [11, 10] : [9, 13];
    for (const [i, x] of step.entries()) {
      const up = (o.legs === "a" && i === 1) || (o.legs === "b" && i === 0) ? 1 : 0;
      g.rect(ox + x, oy + 18, 1, 4 - up, P.leg);
      g.rect(ox + x, oy + 22 - up, 3, 1, P.leg);
    }
  }
  // Tail, body and chest.
  at(["....bbbb............", "...bbbbbbbbb........", "..sbbbbbbbbbbbb.....", ".ssbbbbbbbbbbbbbbb..", "sssbbbbbbbbbbbbbbbb.", "sssssbbbbbbbbbbbbbb.", "ss.sssbbbbbbbbbbbbb.", "....ssssbbbbbbbbbb..", "......sssssbbbbbs...", "........ssssssss...."], -1, 9);
  if (o.ruffled) at(["b..b..b......", ".b.bb.b..b...", "..bbbbbb.bb.."], 1, 6);
  // The neck joins the body to wherever the head is.
  const [hx, hy] = o.head ?? [0, 0];
  const head = { x: 9 + hx, y: hy };
  const long = Math.max(7, Math.abs(13 - (head.y + 6)));
  for (let i = 0; i <= long; i++) {
    const t = i / long;
    const x = Math.round(head.x + 1 + (9 - (head.x + 1)) * t);
    const y = Math.round(head.y + 6 + (13 - (head.y + 6)) * t);
    g.rect(ox + x, oy + y, 8, 1, i === 3 || i === 4 ? c.n : i === 5 ? c.m : c.b);
  }
  // The head: over the wing, with its own line, once it is down at the body.
  const low = o.preen || hy > 5;
  const drawHead = (g: Grid) => {
  const at = (rows: string[], x: number, y: number) => g.stamp(rows, ox + x, oy + y, { ...c, w: P.white, e: P.ink, y: P.beak, c: "#F4F1EA" });
  if (o.preen) {
    at(["..bbbbb..", ".bbbbbbb.", "bbbbbbbbb", "bbbbbbbbb", "bbbbbbbbb", ".bbbbbbb.", "..bbbbb.."], head.x, head.y);
    at([".yy", "yy."], head.x - 2, head.y + 4);
    at(["eee"], head.x + 2, head.y + 3);
  } else {
    at(["...bbbb...", ".bbbbbbbb.", "bbbbbbbbbb", "bbbbbbbbbb", "bbbbbbbbbb", "bbbbbbbbbb", "bbbbbbbbb.", ".bbbbbbb.."], head.x, head.y);
    if (o.ruffled) at(["b.b.b", ".bbb."], head.x + 1, head.y - 2);
    at(["cc.", "yyy", "yy."], head.x + 10, head.y + 3);
    const eyes: Record<string, string[]> = {
      open: ["ew", "ee", "ee"],
      wide: ["www", "wew", "www"],
      up: ["we", "ee", "ww"],
      shut: ["..", "..", "eee"],
      happy: [".e.", "e.e"],
      tired: ["sss", "eee", "wee"],
      dizzy: ["e.e", ".e.", "e.e"],
    };
    at(eyes[o.eye ?? "open"], head.x + 6, head.y + 2);
  }
  };
  if (!low) drawHead(g);
  const wing = WINGS[o.wing ?? "fold"];
  // A wing lifted off the body gets its own line, so it reads against him.
  const wg = new Grid(BIRD_W, BIRD_H);
  wg.stamp(wing.rows, ox + wing.at[0], oy + wing.at[1], c);
  if (o.wing && o.wing !== "fold") wg.outline(c.o);
  g.outline(c.o);
  g.draw(wg);
  if (low) {
    const hg = new Grid(BIRD_W, BIRD_H);
    drawHead(hg);
    g.draw(hg.outline(c.o));
  }
  return g;
}

const FONT: Record<string, string[]> = {
  "0": ["###", "#.#", "#.#", "#.#", "###"], "1": [".#.", "##.", ".#.", ".#.", "###"], "2": ["###", "..#", "###", "#..", "###"], "3": ["###", "..#", ".##", "..#", "###"], "4": ["#.#", "#.#", "###", "..#", "..#"],
  "5": ["###", "#..", "###", "..#", "###"], "6": ["###", "#..", "###", "#.#", "###"], "7": ["###", "..#", ".#.", ".#.", ".#."], "8": ["###", "#.#", "###", "#.#", "###"], "9": ["###", "#.#", "###", "..#", "###"],
  ":": [".", "#", ".", "#", "."], "-": ["...", "...", "###", "...", "..."], "+": ["...", ".#.", "###", ".#.", "..."], z: ["#####", "...#.", "..#..", ".#...", "#####"],
  // The z he snores facing left: drawn the wrong way round, right once he is turned.
  Z: ["#####", ".#...", "..#..", "...#.", "#####"],
};
const BIG: Record<string, string[]> = {
  "?": [".####.", "##..##", "....##", "...##.", "..##..", "......", "..##.."],
  "!": ["##", "##", "##", "##", "##", "..", "##"],
};

export function text(g: Grid, s: string, x: number, y: number, ink: Ink) {
  let at = x;
  for (const ch of s) {
    const rows = FONT[ch];
    if (!rows) continue;
    g.stamp(rows, at, y, { "#": ink });
    at += rows[0].length + 1;
  }
  return at - x - 1;
}

/** A board on a stick: "?", "!" or "+3". `x` is the stick. */
export function sign(g: Grid, what: string, x: number, top: number, bottom: number) {
  const s = new Grid(g.w, g.h);
  const big = BIG[what];
  const w = big ? 14 : what.length * 4 + 5;
  const h = big ? 12 : 10;
  const ink = what === "?" ? P.amber : what === "!" ? P.red : P.paper;
  s.rect(x, top + h, 2, bottom - top - h, P.wood);
  s.rect(x - (w >> 1) + 1, top, w, h, ink);
  s.rect(x - (w >> 1) + 1, top + h - 1, w, 1, what === "?" ? "#CC7F10" : what === "!" ? "#B4282F" : P.paperShade);
  s.outline(P.ink);
  if (big) s.stamp(big, x + 1 - (big[0].length >> 1), top + 2, { "#": what === "?" ? P.ink : P.white });
  else text(s, what, x - (w >> 1) + 4, top + 2, P.ink);
  g.draw(s);
}

const prop = (g: Grid, rows: string[], x: number, y: number, key: Record<string, Ink>, line: Ink | null = P.ink) => {
  const s = new Grid(g.w, g.h);
  s.stamp(rows, x, y, key);
  if (line) s.outline(line);
  g.draw(s);
};

export const letter = (g: Grid, x: number, y: number) =>
  prop(g, ["qwwwwwwwwwq", "wqwwwwwwwqw", "wwqwwwwwqww", "wwwqqrqqwww", "wwwwwrwwwww", "wwwwwwwwwww", "ddddddddddd"], x, y, { w: P.paper, q: "#BFB59B", d: P.paperShade, r: P.red });

export const laptop = (g: Grid, x: number, y: number, blink: boolean) => {
  prop(g, ["...............ddd", "..............ggds", "..............ggds", ".............ggds.", ".............ggds.", "............ggds..", "............ggds..", "...........ggds...", "...........ggds...", "kskskskskskssss...", "ddddddddddddddd..."], x, y, { s: P.steel, d: P.steelDark, k: "#8B93A3", g: blink ? P.white : P.glow });
};

export const book = (g: Grid, x: number, y: number, turn: number) => {
  prop(g, ["ww...........ww", "wwwww.....wwwww", "wllwwww.wwwwllw", "wwwllwwwwwllwww", "wllwwwwqwwwwllw", "wwwllwwqwwllwww", "rwwwwwwqwwwwwwr", "rrrwwwwqwwwwrrr", "..rrrrrrrrrrr.."], x, y, { w: P.paper, l: "#A9A08A", q: P.paperShade, r: "#8A4FC2" });
  if (turn) prop(g, turn === 1 ? ["..ww", ".www", "www.", "ww..", "w..."] : ["ww..", "www.", ".www", "..ww", "...w"], x + (turn === 1 ? 7 : 4), y - 2, { w: P.white });
};

export const glasses = (g: Grid, x: number, y: number) =>
  g.stamp(["....####.", "....#wwww", "#####weew", "....#weew", "....#wwww", "....####."].map((r) => r.padEnd(9, ".")).map((r, i) => (i && i < 5 ? `${r}#` : `${r}.`)), x - 4, y, { "#": P.ink, w: "#E8F4FF", e: P.ink });

export const hardHat = (g: Grid, x: number, y: number) =>
  prop(g, ["....yyyy....", "..yyywyyyy..", ".yyywyyyyyy.", ".yyyyyyyyyy.", "ddddddddddddd"], x, y, { y: P.hat, w: "#FFE79A", d: P.hatShade });

export const hammer = (g: Grid, x: number, y: number, down: boolean) =>
  down
    ? prop(g, ["......sss", "wwwwwwsss", "......sss", "......ddd"], x, y, { w: P.wood, s: P.steel, d: P.steelDark })
    : prop(g, [".....sss.", "....sssss", ".....wsss", "....w..s.", "...w.....", "..w......", "ww......."], x, y - 5, { w: P.wood, s: P.steel });

/** A spanner turning a nut: the jaw stays on it and the handle goes up and down (`turn` 0 to 2). */
export const spanner = (g: Grid, x: number, y: number, turn: number) => {
  prop(g, [".ddd.", ".ddd.", "ddddd", "ddddd"], x + 11, y + 9, { d: P.steelDark });
  prop(g, [".nnn.", "nnnnn", "nnhnn", "nnnnn", ".nnn."], x + 11, y + 4, { n: P.hat, h: P.steelDark });
  const flat = [".........ss.", "........sss.", "sssssssss...", "sssssssss...", "........sss.", ".........ss."];
  const lift = [-4, -1, 2][turn];
  const rows = Array.from({ length: 13 }, (_, r) => [...flat[0]].map((_, c) => flat[r - 4 - Math.round((lift * (9 - Math.min(c, 9))) / 9)]?.[c] ?? ".").join(""));
  prop(g, rows, x + 1, y, { s: P.steel });
};

export const nail = (g: Grid, x: number, y: number, down: boolean) => {
  prop(g, ["bbbbbbbbbbb", "bbbbbbbbbbb", "bbbbbbbbbbb", "bbbbbbbbbbb", "ddddddddddd"], x, y, { b: P.wood, d: "#7C5231" });
  prop(g, down ? ["sss"] : ["sss", ".s.", ".s."], x + 3, y - (down ? 2 : 4), { s: P.steel });
};

export const binoculars = (g: Grid, x: number, y: number) =>
  prop(g, ["dddddd..", "dssddddb", "ddddddbb"], x, y, { d: "#3D4252", s: "#5C6377", b: "#8FD3FF" });

export const bowl = (g: Grid, x: number, y: number) =>
  prop(g, ["ddddddddddd", "rrrrrrrrrrr", ".rrrwwwrrr.", "..ddddddd.."], x, y, { r: P.bowl, d: P.bowlShade, w: "#F3B3AF" });

/** The clock with the time his plan resets, "17:40". */
export const clock = (g: Grid, x: number, y: number, time: string, dots: boolean) => {
  prop(g, ["..r...............r..", ...Array(9).fill("sssssssssssssssssssss"), "..d...............d.."], x, y, { r: P.red, s: P.steel, d: P.steelDark });
  g.rect(x + 1, y + 2, 19, 7, P.screen);
  const [h, m] = time.split(":");
  text(g, h, x + 2, y + 3, "#FF8A6B");
  if (dots) text(g, ":", x + 10, y + 3, "#FF8A6B");
  text(g, m, x + 12, y + 3, "#FF8A6B");
};

export const umbrella = (g: Grid, x: number, y: number, bottom: number) => {
  const s = new Grid(g.w, g.h);
  s.rect(x + 15, y + 9, 1, bottom - y - 9, P.wood);
  s.stamp(["...............a...............", "...........aaaabbbb............", "........aaaabbbbbaaaaa.........", "......aaaabbbbbbbbbaaaaa.......", "....aaaaabbbbbbbbbbbaaaaaa.....", "...aaaaabbbbbbbbbbbbbaaaaaaa...", "..aaaaaabbbbbbbbbbbbbaaaaaaaa..", ".aaaaaaabbbbbbbbbbbbbbaaaaaaaa.", ".aa.aaaa.bbbb.bbbb.bbb.aaaa.aa."], x, y, { a: "#E5615E", b: "#F6EFE2" });
  s.outline(P.ink);
  g.draw(s);
};

export const rain = (g: Grid, step: number, x0: number, x1: number, y0: number, y1: number, dry: [number, number]) => {
  for (let i = 0; i < 9; i++) {
    const x = x0 + ((i * 13 + 5) % (x1 - x0));
    const y = y0 + ((i * 11 + step * 4) % (y1 - y0));
    if (x > dry[0] && x < dry[1] && y > y0 + 6) continue;
    g.rect(x, y, 1, 3, "#7CB8EE");
  }
};

export const parcel = (g: Grid, x: number, y: number) =>
  prop(g, [...Array(3).fill("cccccccccctttcccccccccc"), "sssssssssstttssssssssss", ...Array(6).fill("cccccccccctttcccccccccc"), "sssssssssstttssssssssss"], x, y, { c: P.card, s: P.cardShade, t: P.tape });

export const sweat = (g: Grid, x: number, y: number) => prop(g, ["..w.", ".ww.", "wwww", "wWww", ".ww."], x, y, { w: P.sweat, W: P.white }, "#1F5F8C");

/** A small pigeon, one for each agent at work. */
export function chick(coat: Coat, step: number): Grid {
  const c = COATS[coat];
  const g = new Grid(20, 20);
  const d = step === 1 ? 1 : 0;
  const key = { ...c, y: P.beak, p: P.leg, e: P.ink, w: P.white };
  g.stamp(["p...p", "pp..pp"], 6, 15, key);
  g.stamp(["...bbbbbbb..", "b.bbbbbbbbb.", "sbbbbbbbbbbb", ".sbbbbbbbbbb", "..ssbbbbbbb.", "....sssss..."], 2, 9, key);
  g.stamp([".bbbbb.", "bbbbbbb", "bbbbbbb", "bbbbbbb", "bbbbbbb", ".nnnnn."], 7 + d, 3 + d * 2, key);
  g.stamp(["yy", "y."], 14 + d, 6 + d * 2, key);
  g.stamp(["ew", "ee"], 11 + d, 5 + d * 2, key);
  g.outline(c.o);
  g.stamp([".lllll.", "llkllll", ".kkllll", "...kkk."], 3, 9 + (step === 2 ? -1 : 0), key);
  return g;
}

export { P as PROPS, prop };

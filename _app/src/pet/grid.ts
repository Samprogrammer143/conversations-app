// A small pixel canvas: colour names on a grid. The art (art.ts) is drawn on it, and the window,
// the tests and the design sheets all read the same grid. Nothing here knows about a screen.

export type Ink = string;

export class Grid {
  readonly w: number;
  readonly h: number;
  readonly px: (Ink | null)[];
  constructor(w: number, h: number) {
    this.w = w;
    this.h = h;
    this.px = new Array(w * h).fill(null);
  }

  get(x: number, y: number): Ink | null {
    return x < 0 || y < 0 || x >= this.w || y >= this.h ? null : this.px[y * this.w + x];
  }

  set(x: number, y: number, ink: Ink | null) {
    if (x >= 0 && y >= 0 && x < this.w && y < this.h) this.px[y * this.w + x] = ink;
  }

  rect(x: number, y: number, w: number, h: number, ink: Ink | null) {
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) this.set(i, j, ink);
  }

  /** Rows of text, one letter a pixel: "." is clear, the others are looked up in `key`. */
  stamp(rows: string[], x: number, y: number, key: Record<string, Ink>) {
    rows.forEach((row, j) => [...row].forEach((c, i) => c !== "." && key[c] && this.set(x + i, y + j, key[c])));
  }

  /** Everything on `g`, laid over this (mirrored when `flip`). */
  draw(g: Grid, x = 0, y = 0, flip = false) {
    for (let j = 0; j < g.h; j++)
      for (let i = 0; i < g.w; i++) {
        const ink = g.px[j * g.w + (flip ? g.w - 1 - i : i)];
        if (ink) this.set(x + i, y + j, ink);
      }
  }

  /** A line of `ink` round everything drawn so far, so it reads on any wallpaper. */
  outline(ink: Ink): this {
    const edge: number[] = [];
    for (let y = 0; y < this.h; y++)
      for (let x = 0; x < this.w; x++)
        if (!this.get(x, y) && (this.get(x - 1, y) || this.get(x + 1, y) || this.get(x, y - 1) || this.get(x, y + 1))) edge.push(y * this.w + x);
    for (const i of edge) this.px[i] = ink;
    return this;
  }
}

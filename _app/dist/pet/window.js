"use strict";
(() => {
  // src/pet/grid.ts
  var Grid = class {
    w;
    h;
    px;
    constructor(w, h) {
      this.w = w;
      this.h = h;
      this.px = new Array(w * h).fill(null);
    }
    get(x, y) {
      return x < 0 || y < 0 || x >= this.w || y >= this.h ? null : this.px[y * this.w + x];
    }
    set(x, y, ink) {
      if (x >= 0 && y >= 0 && x < this.w && y < this.h) this.px[y * this.w + x] = ink;
    }
    rect(x, y, w, h, ink) {
      for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) this.set(i, j, ink);
    }
    /** Rows of text, one letter a pixel: "." is clear, the others are looked up in `key`. */
    stamp(rows, x, y, key) {
      rows.forEach((row, j) => [...row].forEach((c, i) => c !== "." && key[c] && this.set(x + i, y + j, key[c])));
    }
    /** Everything on `g`, laid over this (mirrored when `flip`). */
    draw(g, x = 0, y = 0, flip = false) {
      for (let j = 0; j < g.h; j++)
        for (let i = 0; i < g.w; i++) {
          const ink = g.px[j * g.w + (flip ? g.w - 1 - i : i)];
          if (ink) this.set(x + i, y + j, ink);
        }
    }
    /** A line of `ink` round everything drawn so far, so it reads on any wallpaper. */
    outline(ink) {
      const edge = [];
      for (let y = 0; y < this.h; y++)
        for (let x = 0; x < this.w; x++)
          if (!this.get(x, y) && (this.get(x - 1, y) || this.get(x + 1, y) || this.get(x, y - 1) || this.get(x, y + 1))) edge.push(y * this.w + x);
      for (const i of edge) this.px[i] = ink;
      return this;
    }
  };

  // src/pet/art.ts
  var COATS = {
    percy: { o: "#232B40", b: "#7488B5", s: "#5B6A8E", l: "#AABAD6", k: "#4A5878", n: "#6FA79C", m: "#8E7CB8" },
    claude: { o: "#4A1F12", b: "#E08655", s: "#BC6238", l: "#F7BE93", k: "#97431F", n: "#F2A65E", m: "#C9574A" },
    codex: { o: "#33363F", b: "#F1F2F5", s: "#C9CDD6", l: "#FFFFFF", k: "#8E94A3", n: "#CFE0DC", m: "#D9D2E6" },
    gemini: { o: "#0E2A63", b: "#3E86F5", s: "#2563CC", l: "#9CC8FF", k: "#1B4AA0", n: "#5FD0E6", m: "#7C7BF2" }
  };
  var P = {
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
    screen: "#1B2233"
  };
  var WINGS = {
    fold: { at: [2, 10], rows: ["......llllll..", "....lllllkllk.", "..lllllkkllkkl", "llllllkkllkkll", ".kkllllllkklll", "...kkkllllll..", "......kkkk...."] },
    up: { at: [-2, 0], rows: ["ll..........", "lll.l.......", "llllll......", ".lllllll....", ".llllllll...", "..kllllllll.", "..kklllllll.", "...kkllllll.", "....kkkllll.", "......kklll."] },
    mid: { at: [-3, 7], rows: ["lll............", "llllllll.......", ".kllllllllll...", "..kkllllllllll.", "....kkklllllll.", ".......kkkklll."] },
    down: { at: [2, 11], rows: ["....llllllll..", "...lllllllll..", "..lllllllll...", "..llllllll....", ".llllllll.....", ".klllll.......", "kkkkl.........", "kk............"] },
    type: { at: [5, 11], rows: [".lllllll........", "lllllllllll.....", "llkklllllllll...", ".kkklllllllllll.", "...kkkkkkllllll.", ".........kkkk..."] }
  };
  var BIRD_W = 34;
  var BIRD_H = 32;
  var FLOOR = 28;
  function bird(o) {
    const c = COATS[o.coat];
    const g = new Grid(BIRD_W, BIRD_H);
    const ox = 4;
    const sit = o.legs === "sit";
    const oy = 5 + (sit ? 3 : 0) - (o.lift ?? 0);
    const at2 = (rows, x, y) => g.stamp(rows, ox + x, oy + y, { ...c, w: P.white, e: P.ink, y: P.beak, p: P.leg, c: "#F4F1EA" });
    if (o.legs !== "none" && !sit) {
      const step2 = o.legs === "a" ? [8, 13] : o.legs === "b" ? [11, 10] : [9, 13];
      for (const [i, x] of step2.entries()) {
        const up = o.legs === "a" && i === 1 || o.legs === "b" && i === 0 ? 1 : 0;
        g.rect(ox + x, oy + 18, 1, 4 - up, P.leg);
        g.rect(ox + x, oy + 22 - up, 3, 1, P.leg);
      }
    }
    at2(["....bbbb............", "...bbbbbbbbb........", "..sbbbbbbbbbbbb.....", ".ssbbbbbbbbbbbbbbb..", "sssbbbbbbbbbbbbbbbb.", "sssssbbbbbbbbbbbbbb.", "ss.sssbbbbbbbbbbbbb.", "....ssssbbbbbbbbbb..", "......sssssbbbbbs...", "........ssssssss...."], -1, 9);
    if (o.ruffled) at2(["b..b..b......", ".b.bb.b..b...", "..bbbbbb.bb.."], 1, 6);
    const [hx, hy] = o.head ?? [0, 0];
    const head = { x: 9 + hx, y: hy };
    const long = Math.max(7, Math.abs(13 - (head.y + 6)));
    for (let i = 0; i <= long; i++) {
      const t = i / long;
      const x = Math.round(head.x + 1 + (9 - (head.x + 1)) * t);
      const y = Math.round(head.y + 6 + (13 - (head.y + 6)) * t);
      g.rect(ox + x, oy + y, 8, 1, i === 3 || i === 4 ? c.n : i === 5 ? c.m : c.b);
    }
    const low = o.preen || hy > 5;
    const drawHead = (g2) => {
      const at3 = (rows, x, y) => g2.stamp(rows, ox + x, oy + y, { ...c, w: P.white, e: P.ink, y: P.beak, c: "#F4F1EA" });
      if (o.preen) {
        at3(["..bbbbb..", ".bbbbbbb.", "bbbbbbbbb", "bbbbbbbbb", "bbbbbbbbb", ".bbbbbbb.", "..bbbbb.."], head.x, head.y);
        at3([".yy", "yy."], head.x - 2, head.y + 4);
        at3(["eee"], head.x + 2, head.y + 3);
      } else {
        at3(["...bbbb...", ".bbbbbbbb.", "bbbbbbbbbb", "bbbbbbbbbb", "bbbbbbbbbb", "bbbbbbbbbb", "bbbbbbbbb.", ".bbbbbbb.."], head.x, head.y);
        if (o.ruffled) at3(["b.b.b", ".bbb."], head.x + 1, head.y - 2);
        at3(["cc.", "yyy", "yy."], head.x + 10, head.y + 3);
        const eyes = {
          open: ["ew", "ee", "ee"],
          wide: ["www", "wew", "www"],
          up: ["we", "ee", "ww"],
          shut: ["..", "..", "eee"],
          happy: [".e.", "e.e"],
          tired: ["sss", "eee", "wee"],
          dizzy: ["e.e", ".e.", "e.e"]
        };
        at3(eyes[o.eye ?? "open"], head.x + 6, head.y + 2);
      }
    };
    if (!low) drawHead(g);
    const wing = WINGS[o.wing ?? "fold"];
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
  var FONT = {
    "0": ["###", "#.#", "#.#", "#.#", "###"],
    "1": [".#.", "##.", ".#.", ".#.", "###"],
    "2": ["###", "..#", "###", "#..", "###"],
    "3": ["###", "..#", ".##", "..#", "###"],
    "4": ["#.#", "#.#", "###", "..#", "..#"],
    "5": ["###", "#..", "###", "..#", "###"],
    "6": ["###", "#..", "###", "#.#", "###"],
    "7": ["###", "..#", ".#.", ".#.", ".#."],
    "8": ["###", "#.#", "###", "#.#", "###"],
    "9": ["###", "#.#", "###", "..#", "###"],
    ":": [".", "#", ".", "#", "."],
    "-": ["...", "...", "###", "...", "..."],
    "+": ["...", ".#.", "###", ".#.", "..."],
    z: ["#####", "...#.", "..#..", ".#...", "#####"],
    // The z he snores facing left: drawn the wrong way round, right once he is turned.
    Z: ["#####", ".#...", "..#..", "...#.", "#####"]
  };
  var BIG = {
    "?": [".####.", "##..##", "....##", "...##.", "..##..", "......", "..##.."],
    "!": ["##", "##", "##", "##", "##", "..", "##"]
  };
  function text(g, s, x, y, ink) {
    let at2 = x;
    for (const ch of s) {
      const rows = FONT[ch];
      if (!rows) continue;
      g.stamp(rows, at2, y, { "#": ink });
      at2 += rows[0].length + 1;
    }
    return at2 - x - 1;
  }
  function sign(g, what, x, top, bottom) {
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
  var prop = (g, rows, x, y, key, line2 = P.ink) => {
    const s = new Grid(g.w, g.h);
    s.stamp(rows, x, y, key);
    if (line2) s.outline(line2);
    g.draw(s);
  };
  var letter = (g, x, y) => prop(g, ["qwwwwwwwwwq", "wqwwwwwwwqw", "wwqwwwwwqww", "wwwqqrqqwww", "wwwwwrwwwww", "wwwwwwwwwww", "ddddddddddd"], x, y, { w: P.paper, q: "#BFB59B", d: P.paperShade, r: P.red });
  var laptop = (g, x, y, blink) => {
    prop(g, ["...............ddd", "..............ggds", "..............ggds", ".............ggds.", ".............ggds.", "............ggds..", "............ggds..", "...........ggds...", "...........ggds...", "kskskskskskssss...", "ddddddddddddddd..."], x, y, { s: P.steel, d: P.steelDark, k: "#8B93A3", g: blink ? P.white : P.glow });
  };
  var book = (g, x, y, turn) => {
    prop(g, ["ww...........ww", "wwwww.....wwwww", "wllwwww.wwwwllw", "wwwllwwwwwllwww", "wllwwwwqwwwwllw", "wwwllwwqwwllwww", "rwwwwwwqwwwwwwr", "rrrwwwwqwwwwrrr", "..rrrrrrrrrrr.."], x, y, { w: P.paper, l: "#A9A08A", q: P.paperShade, r: "#8A4FC2" });
    if (turn) prop(g, turn === 1 ? ["..ww", ".www", "www.", "ww..", "w..."] : ["ww..", "www.", ".www", "..ww", "...w"], x + (turn === 1 ? 7 : 4), y - 2, { w: P.white });
  };
  var glasses = (g, x, y) => g.stamp(["....####.", "....#wwww", "#####weew", "....#weew", "....#wwww", "....####."].map((r) => r.padEnd(9, ".")).map((r, i) => i && i < 5 ? `${r}#` : `${r}.`), x - 4, y, { "#": P.ink, w: "#E8F4FF", e: P.ink });
  var hardHat = (g, x, y) => prop(g, ["....yyyy....", "..yyywyyyy..", ".yyywyyyyyy.", ".yyyyyyyyyy.", "ddddddddddddd"], x, y, { y: P.hat, w: "#FFE79A", d: P.hatShade });
  var hammer = (g, x, y, down2) => down2 ? prop(g, ["......sss", "wwwwwwsss", "......sss", "......ddd"], x, y, { w: P.wood, s: P.steel, d: P.steelDark }) : prop(g, [".....sss.", "....sssss", ".....wsss", "....w..s.", "...w.....", "..w......", "ww......."], x, y - 5, { w: P.wood, s: P.steel });
  var spanner = (g, x, y, turn) => {
    prop(g, [".ddd.", ".ddd.", "ddddd", "ddddd"], x + 11, y + 9, { d: P.steelDark });
    prop(g, [".nnn.", "nnnnn", "nnhnn", "nnnnn", ".nnn."], x + 11, y + 4, { n: P.hat, h: P.steelDark });
    const flat = [".........ss.", "........sss.", "sssssssss...", "sssssssss...", "........sss.", ".........ss."];
    const lift = [-4, -1, 2][turn];
    const rows = Array.from({ length: 13 }, (_, r) => [...flat[0]].map((_2, c) => flat[r - 4 - Math.round(lift * (9 - Math.min(c, 9)) / 9)]?.[c] ?? ".").join(""));
    prop(g, rows, x + 1, y, { s: P.steel });
  };
  var nail = (g, x, y, down2) => {
    prop(g, ["bbbbbbbbbbb", "bbbbbbbbbbb", "bbbbbbbbbbb", "bbbbbbbbbbb", "ddddddddddd"], x, y, { b: P.wood, d: "#7C5231" });
    prop(g, down2 ? ["sss"] : ["sss", ".s.", ".s."], x + 3, y - (down2 ? 2 : 4), { s: P.steel });
  };
  var binoculars = (g, x, y) => prop(g, ["dddddd..", "dssddddb", "ddddddbb"], x, y, { d: "#3D4252", s: "#5C6377", b: "#8FD3FF" });
  var bowl = (g, x, y) => prop(g, ["ddddddddddd", "rrrrrrrrrrr", ".rrrwwwrrr.", "..ddddddd.."], x, y, { r: P.bowl, d: P.bowlShade, w: "#F3B3AF" });
  var clock = (g, x, y, time, dots) => {
    prop(g, ["..r...............r..", ...Array(9).fill("sssssssssssssssssssss"), "..d...............d.."], x, y, { r: P.red, s: P.steel, d: P.steelDark });
    g.rect(x + 1, y + 2, 19, 7, P.screen);
    const [h, m] = time.split(":");
    text(g, h, x + 2, y + 3, "#FF8A6B");
    if (dots) text(g, ":", x + 10, y + 3, "#FF8A6B");
    text(g, m, x + 12, y + 3, "#FF8A6B");
  };
  var umbrella = (g, x, y, bottom) => {
    const s = new Grid(g.w, g.h);
    s.rect(x + 15, y + 9, 1, bottom - y - 9, P.wood);
    s.stamp(["...............a...............", "...........aaaabbbb............", "........aaaabbbbbaaaaa.........", "......aaaabbbbbbbbbaaaaa.......", "....aaaaabbbbbbbbbbbaaaaaa.....", "...aaaaabbbbbbbbbbbbbaaaaaaa...", "..aaaaaabbbbbbbbbbbbbaaaaaaaa..", ".aaaaaaabbbbbbbbbbbbbbaaaaaaaa.", ".aa.aaaa.bbbb.bbbb.bbb.aaaa.aa."], x, y, { a: "#E5615E", b: "#F6EFE2" });
    s.outline(P.ink);
    g.draw(s);
  };
  var rain = (g, step2, x0, x1, y0, y1, dry) => {
    for (let i = 0; i < 9; i++) {
      const x = x0 + (i * 13 + 5) % (x1 - x0);
      const y = y0 + (i * 11 + step2 * 4) % (y1 - y0);
      if (x > dry[0] && x < dry[1] && y > y0 + 6) continue;
      g.rect(x, y, 1, 3, "#7CB8EE");
    }
  };
  var parcel = (g, x, y) => prop(g, [...Array(3).fill("cccccccccctttcccccccccc"), "sssssssssstttssssssssss", ...Array(6).fill("cccccccccctttcccccccccc"), "sssssssssstttssssssssss"], x, y, { c: P.card, s: P.cardShade, t: P.tape });
  var sweat = (g, x, y) => prop(g, ["..w.", ".ww.", "wwww", "wWww", ".ww."], x, y, { w: P.sweat, W: P.white }, "#1F5F8C");
  function chick(coat, step2) {
    const c = COATS[coat];
    const g = new Grid(20, 20);
    const d = step2 === 1 ? 1 : 0;
    const key = { ...c, y: P.beak, p: P.leg, e: P.ink, w: P.white };
    g.stamp(["p...p", "pp..pp"], 6, 15, key);
    g.stamp(["...bbbbbbb..", "b.bbbbbbbbb.", "sbbbbbbbbbbb", ".sbbbbbbbbbb", "..ssbbbbbbb.", "....sssss..."], 2, 9, key);
    g.stamp([".bbbbb.", "bbbbbbb", "bbbbbbb", "bbbbbbb", "bbbbbbb", ".nnnnn."], 7 + d, 3 + d * 2, key);
    g.stamp(["yy", "y."], 14 + d, 6 + d * 2, key);
    g.stamp(["ew", "ee"], 11 + d, 5 + d * 2, key);
    g.outline(c.o);
    g.stamp([".lllll.", "llkllll", ".kkllll", "...kkk."], 3, 9 + (step2 === 2 ? -1 : 0), key);
    return g;
  }

  // src/pet/poses.ts
  var STAGE_W = 80;
  var STAGE_H = 48;
  var GROUND = STAGE_H - 1;
  function stand(g, o, x, up = 0, flip = false) {
    const y = GROUND - FLOOR - up;
    g.draw(bird(o), x, y, flip);
    const [hx, hy] = o.head ?? [0, 0];
    const sit = o.legs === "sit" ? 3 : 0;
    const left = 4 + 9 + hx;
    return { x: flip ? x + BIRD_W - left - 10 : x + left, y: y + 5 + sit - (o.lift ?? 0) + hy };
  }
  var frame = (ms, draw) => {
    const grid = new Grid(STAGE_W, STAGE_H);
    draw(grid);
    return { grid, ms };
  };
  function pose(name, o = {}) {
    const coat = o.coat ?? "percy";
    const tired = !!o.tired;
    const eye = (e = "open") => tired && (e === "open" || e === void 0) ? "tired" : e;
    const X = 22;
    const drip = (g, h, i) => {
      if (tired) sweat(g, h.x - 7, h.y - 3 + i % 3 * 2);
    };
    switch (name) {
      case "needs-you":
        return [0, 1, 2, 1].map(
          (s, i) => frame(110, (g) => {
            const lift = [0, 1, 2, 1][i];
            sign(g, "?", X + 33, 20 - lift, GROUND);
            const h = stand(g, { coat, eye: eye("wide"), wing: ["down", "mid", "up", "mid"][i], lift, legs: "stand" }, X);
            drip(g, h, i);
          })
        );
      case "error":
        return [0, 1].map(
          (i) => frame(i ? 160 : 900, (g) => {
            sign(g, "!", X + 33, 20, GROUND);
            const h = stand(g, { coat, eye: "dizzy", ruffled: true, lift: 0, head: [i ? 1 : 0, 1] }, X);
            drip(g, h, i);
          })
        );
      case "handoff": {
        const to = o.to ?? "codex";
        return [0, 1, 2, 3, 4].map(
          (i) => frame([500, 160, 260, 160, 900][i], (g) => {
            stand(g, { coat, eye: i > 2 ? "tired" : "open", head: [i === 1 || i === 2 ? 2 : 0, i === 2 ? 1 : 0] }, 1);
            stand(g, { coat: to, eye: i > 3 ? "happy" : "open", head: [i === 2 || i === 3 ? 2 : 0, 0] }, STAGE_W - BIRD_W - 1, 0, true);
            letter(g, [28, 31, 35, 39, 42][i], [26, 26, 27, 26, 26][i]);
          })
        );
      }
      case "limit":
        return [0, 1].map(
          (i) => frame(1e3, (g) => {
            stand(g, { coat, legs: "sit", eye: "tired", head: [1, 2 + i] }, 8);
            bowl(g, 42, GROUND - 4);
            clock(g, 56, GROUND - 11, o.time ?? "17:40", i === 0);
          })
        );
      case "finished":
        return [0, 1].map(
          (i) => frame(i ? 300 : 1400, (g) => {
            stand(g, { coat, eye: i ? "happy" : eye(), head: [0, i ? 1 : 0] }, X - 6);
            letter(g, X + 26, GROUND - 7);
          })
        );
      // He holds it up, for you to take.
      case "message":
        return [0, 1, 2, 1].map(
          (s, i) => frame([700, 140, 420, 140][i], (g) => {
            const h = stand(g, { coat, eye: s === 2 ? "happy" : "open", wing: "up", head: [0, -s] }, X - 4);
            letter(g, h.x + 12, h.y - 3);
          })
        );
      // A tiny spanner, on a nut.
      case "fixing":
        return [0, 1, 2, 1].map(
          (s, i) => frame([260, 120, 260, 120][i], (g) => {
            const h = stand(g, { coat, legs: "sit", wing: "type", head: [1, 2 + s] }, X - 6);
            spanner(g, h.x + 11, GROUND - 13, s);
          })
        );
      case "agents": {
        const list = o.agents ?? ["claude", "codex", "gemini", "claude", "gemini"];
        const shown = list.slice(0, 5);
        return [0, 1, 2, 3].map(
          (i) => frame(220, (g) => {
            const more = list.length - shown.length;
            if (more > 0) sign(g, `+${more}`, STAGE_W - 9, 16, GROUND);
            const from = more > 0 ? 0 : Math.round((5 - shown.length) * 13 / 2) + 6;
            shown.forEach((c, k) => g.draw(chick(c, [0, 1, 0, 2][(i + k) % 4]), from + k * 13 - 1, GROUND - 18));
            if (tired) sweat(g, from + 2, GROUND - 24 + i % 3 * 2);
          })
        );
      }
      case "typing":
        return [0, 1, 2, 1].map(
          (s, i) => frame(120, (g) => {
            laptop(g, X + 19, GROUND - 11, i === 3);
            const h = stand(g, { coat, legs: "sit", wing: s === 1 ? "type" : "fold", eye: eye(), head: [1, s === 2 ? 1 : 0] }, X - 4);
            drip(g, h, i);
          })
        );
      case "reading":
        return [0, 1, 2, 3].map(
          (i) => frame([1500, 130, 130, 900][i], (g) => {
            const h = stand(g, { coat, legs: "sit", eye: tired ? "tired" : "open", head: [1, i === 3 ? 2 : 1] }, X - 8);
            glasses(g, h.x + 4, h.y + 1);
            book(g, X + 23, GROUND - 9, i === 1 ? 1 : i === 2 ? 2 : 0);
            drip(g, h, i);
          })
        );
      case "running":
        return [0, 1, 2].map(
          (i) => frame([260, 80, 200][i], (g) => {
            const down2 = i > 0;
            nail(g, X + 26, GROUND - 5, down2);
            const h = stand(g, { coat, eye: eye(), head: [down2 ? 1 : 0, down2 ? 8 : 0] }, X - 4);
            hammer(g, h.x + 12, h.y + 3, down2);
            hardHat(g, h.x - 2, h.y - 4);
            drip(g, h, i);
          })
        );
      case "browsing":
        return [0, 1, 2, 1].map(
          (s) => frame(s === 1 ? 300 : 900, (g) => {
            const h = stand(g, { coat, wing: "type", head: [s - 1, s === 2 ? -1 : 0] }, X - 2);
            binoculars(g, h.x + 6, h.y);
            drip(g, h, s);
          })
        );
      // A letter in his beak, on its way.
      case "syncing":
        return [0, 1].map(
          (i) => frame(i ? 200 : 1400, (g) => {
            const h = stand(g, { coat, eye: "open", head: [0, i] }, X - 4);
            letter(g, h.x + 12, h.y + 5);
          })
        );
      case "offline":
        return [0, 1, 2].map(
          (i) => frame(180, (g) => {
            rain(g, i, 6, 72, 17, GROUND - 3, [20, 54]);
            umbrella(g, X - 1, 17, GROUND - 3);
            stand(g, { coat, legs: "sit", eye: "up", ruffled: false }, X - 2);
          })
        );
      case "update":
        return [0, 1].map(
          (i) => frame(i ? 260 : 1200, (g) => {
            parcel(g, X - 1, GROUND - 11);
            stand(g, { coat, legs: "sit", eye: i ? "happy" : "open", head: [0, i ? 1 : 0] }, X - 6, 12);
          })
        );
      case "idle":
        return [0, 1].map((i) => frame(i ? 120 : 2200, (g) => drip(g, stand(g, { coat, eye: i ? "shut" : eye() }, X), i)));
      case "walk":
        return [0, 1, 2, 3].map((i) => frame(130, (g) => void stand(g, { coat, eye: eye(), legs: ["a", "stand", "b", "stand"][i], head: [i % 2 ? 2 : 0, 0] }, X)));
      case "peck":
        return [0, 1, 2, 1].map((s) => frame([260, 90, 120][s], (g) => void stand(g, { coat, eye: eye(), head: [[0, 3, 5][s], [0, 8, 15][s]] }, X)));
      case "preen":
        return [0, 1].map((i) => frame(220, (g) => void stand(g, { coat, preen: true, head: [-3, 5 + i] }, X)));
      case "look":
        return [frame(900, (g) => void stand(g, { coat, eye: "up", head: [0, -1] }, X))];
      case "sleep":
        return [0, 1, 2].map(
          (i) => frame(900, (g) => {
            const h = stand(g, { coat, legs: "sit", eye: "shut", head: [-1, 4 + i % 2] }, X);
            const line2 = "#24262E";
            const z = o.turned ? "Z" : "z";
            for (const [k, [dx, dy]] of [[13, -5], [20, -13]].entries())
              if (i > k) {
                for (const [ax, ay] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) text(g, z, h.x + dx + ax, h.y + dy + ay, line2);
                text(g, z, h.x + dx, h.y + dy, "#FFFFFF");
              }
          })
        );
      case "held":
        return [0, 1].map((i) => frame(140, (g) => void stand(g, { coat, legs: i ? "a" : "b", eye: "wide", wing: i ? "mid" : "fold" }, X, 8)));
      case "flutter":
        return [0, 1, 2, 1].map((s) => frame(70, (g) => void stand(g, { coat, legs: "none", eye: "wide", wing: ["up", "mid", "down"][s] }, X, 8)));
    }
  }

  // src/pet/walk.ts
  var PER_PIXEL = { small: 1.6, medium: 2, large: 3 };
  var pixelSize = (size, scale) => Math.max(1, Math[size === "small" ? "floor" : "round"](PER_PIXEL[size] * scale));

  // src/renderer/icons/icons.ts
  var ICONS = {
    "archive": '<rect width="20" height="5" x="2" y="3" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8"/><path d="M10 12h4"/>',
    "bell": '<path d="M10.268 21a2 2 0 0 0 3.464 0"/><path d="M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326"/>',
    "smile-plus": '<path d="M22 11v1a10 10 0 1 1-9-10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><path d="M9 9h.01"/><path d="M15 9h.01"/><path d="M16 5h6"/><path d="M19 2v6"/>',
    "inbox": '<polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
    "phone": '<path d="M13.832 16.568a1 1 0 0 0 1.213-.303l.355-.465A2 2 0 0 1 17 15h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2A18 18 0 0 1 2 4a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v3a2 2 0 0 1-.8 1.6l-.468.351a1 1 0 0 0-.292 1.233 14 14 0 0 0 6.392 6.384"/>',
    "phone-hang-up": '<g transform="rotate(135 12 12)"><path d="M13.832 16.568a1 1 0 0 0 1.213-.303l.355-.465A2 2 0 0 1 17 15h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2A18 18 0 0 1 2 4a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v3a2 2 0 0 1-.8 1.6l-.468.351a1 1 0 0 0-.292 1.233 14 14 0 0 0 6.392 6.384"/></g>',
    "mic": '<path d="M12 19v3"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><rect x="9" y="2" width="6" height="13" rx="3"/>',
    "mic-off": '<path d="M12 19v3"/><path d="M15 9.34V5a3 3 0 0 0-5.68-1.33"/><path d="M16.95 16.95A7 7 0 0 1 5 12v-2"/><path d="M18.89 13.23A7 7 0 0 0 19 12v-2"/><path d="m2 2 20 20"/><path d="M9 9v3a3 3 0 0 0 5.12 2.12"/>',
    "volume-2": '<path d="M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z"/><path d="M16 9a5 5 0 0 1 0 6"/><path d="M19.364 18.364a9 9 0 0 0 0-12.728"/>',
    "tray": '<rect width="18" height="18" x="3" y="3" rx="5"/><path d="M3 13h4.2a2 2 0 0 1 1.7.9l.6.9a2 2 0 0 0 1.7.9h1.6a2 2 0 0 0 1.7-.9l.6-.9a2 2 0 0 1 1.7-.9H21"/>',
    "map-pin": '<path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0"/><circle cx="12" cy="10" r="3"/>',
    "menu": '<path d="M4 9h16"/><path d="M4 15h10"/>',
    "users": '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><path d="M16 3.128a4 4 0 0 1 0 7.744"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><circle cx="9" cy="7" r="4"/>',
    "arrow-down": '<path d="M12 5v14"/><path d="m19 12-7 7-7-7"/>',
    "arrow-right": '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
    "arrow-up": '<path d="m5 12 7-7 7 7"/><path d="M12 19V5"/>',
    "book-open": '<path d="M12 5v16"/><path d="M20.001 19A2 2 0 0022 17V5a2 2 0 00-1.999-2L16 3.002A5 5 0 0012 5a5 5 0 00-4-2H4a2 2 0 00-2 2v12a2 2 0 001.999 2H8a5 5 0 014 2 5 5 0 014-2z"/>',
    "bot": '<path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/>',
    "bird": '<path d="M16 7h.01"/><path d="M3.4 18H12a8 8 0 0 0 8-8V7a4 4 0 0 0-7.28-2.3L2 20"/><path d="m20 7 2 .5-2 .5"/><path d="M10 18v3"/><path d="M14 17.75V21"/><path d="M7 18a6 6 0 0 0 3.84-10.61"/>',
    "thumbs-down": '<path d="M17 14V2"/><path d="M9 18.12 10 14H4.17a2 2 0 0 1-1.92-2.56l2.33-8A2 2 0 0 1 6.5 2H20a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2.76a2 2 0 0 0-1.79 1.11L12 22a3.13 3.13 0 0 1-3-3.88Z"/>',
    "check": '<path d="M20 6 9 17l-5-5"/>',
    "chevron-down": '<path d="m6 9 6 6 6-6"/>',
    "chevron-left": '<path d="m15 18-6-6 6-6"/>',
    "chevron-right": '<path d="m9 18 6-6-6-6"/>',
    "chevron-up": '<path d="m18 15-6-6-6 6"/>',
    "chevrons-up-down": '<path d="m7 15 5 5 5-5"/><path d="m7 9 5-5 5 5"/>',
    "circle-check": '<circle cx="12" cy="12" r="10"/><path d="m16 9-5.5 5.5L8 12"/>',
    "circle-dashed": '<path d="M10.1 2.182a10 10 0 0 1 3.8 0"/><path d="M13.9 21.818a10 10 0 0 1-3.8 0"/><path d="M17.609 3.721a10 10 0 0 1 2.69 2.7"/><path d="M2.182 13.9a10 10 0 0 1 0-3.8"/><path d="M20.279 17.609a10 10 0 0 1-2.7 2.69"/><path d="M21.818 10.1a10 10 0 0 1 0 3.8"/><path d="M3.721 6.391a10 10 0 0 1 2.7-2.69"/><path d="M6.391 20.279a10 10 0 0 1-2.69-2.7"/>',
    "circle-pause": '<circle cx="12" cy="12" r="10"/><line x1="10" x2="10" y1="15" y2="9"/><line x1="14" x2="14" y1="15" y2="9"/>',
    "circle-stop": '<circle cx="12" cy="12" r="10"/><rect x="9" y="9" width="6" height="6" rx="1"/>',
    "clock": '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
    "cloud-check": '<path d="m17 15-5.5 5.5L9 18"/><path d="M5.516 16.07A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 3.501 7.327"/>',
    "cloud-download": '<path d="M12 13v8l-4-4"/><path d="m12 21 4-4"/><path d="M4.393 15.269A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.436 8.284"/>',
    "cloud-off": '<path d="M10.94 5.274A7 7 0 0 1 15.71 10h1.79a4.5 4.5 0 0 1 4.222 6.057"/><path d="M18.796 18.81A4.5 4.5 0 0 1 17.5 19H9A7 7 0 0 1 5.79 5.78"/><path d="m2 2 20 20"/>',
    "cloud-upload": '<path d="M12 13v8"/><path d="M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242"/><path d="m8 17 4-4 4 4"/>',
    "cloud": '<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/>',
    "command": '<path d="M15 6v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3V6a3 3 0 1 0-3 3h12a3 3 0 1 0-3-3"/>',
    "copy": '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
    "corner-down-left": '<path d="M20 4v7a4 4 0 0 1-4 4H4"/><path d="m9 10-5 5 5 5"/>',
    "ellipsis": '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
    "eye-off": '<path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49"/><path d="M14.084 14.158a3 3 0 0 1-4.242-4.242"/><path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143"/><path d="m2 2 20 20"/>',
    "eye": '<path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/>',
    "file-code": '<path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z"/><path d="M14 2v5a1 1 0 0 0 1 1h5"/><path d="M10 12.5 8 15l2 2.5"/><path d="m14 12.5 2 2.5-2 2.5"/>',
    "file-text": '<path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z"/><path d="M14 2v5a1 1 0 0 0 1 1h5"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>',
    "github": '<path d="M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.403 5.403 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4"/><path d="M9 18c-4.51 2-5-2-7-2"/>',
    "folder-git-2": '<path d="M18 19a5 5 0 0 1-5-5v8"/><path d="M9 20H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H20a2 2 0 0 1 2 2v5"/><circle cx="13" cy="12" r="2"/><circle cx="20" cy="19" r="2"/>',
    "folder-open": '<path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2"/>',
    "folder": '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
    "git-branch": '<path d="M15 6a9 9 0 0 0-9 9V3"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/>',
    "git-fork": '<circle cx="12" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><circle cx="18" cy="6" r="3"/><path d="M18 9v2c0 .6-.4 1-1 1H7c-.6 0-1-.4-1-1V9"/><path d="M12 12v3"/>',
    "globe": '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>',
    "hard-drive": '<path d="M10 16h.01"/><path d="M2.212 11.577a2 2 0 0 0-.212.896V18a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-5.527a2 2 0 0 0-.212-.896L18.55 5.11A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/><path d="M21.946 12.013H2.054"/><path d="M6 16h.01"/>',
    "history": '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
    "house": '<path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/><path d="M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    "camera": '<path d="M13.997 4a2 2 0 0 1 1.76 1.05l.486.9A2 2 0 0 0 18.003 7H20a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h1.997a2 2 0 0 0 1.759-1.048l.489-.904A2 2 0 0 1 10.004 4z"/><circle cx="12" cy="13" r="3"/>',
    "image": '<rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>',
    "info": '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
    "keyboard": '<path d="M10 8h.01"/><path d="M12 12h.01"/><path d="M14 8h.01"/><path d="M16 12h.01"/><path d="M18 8h.01"/><path d="M6 8h.01"/><path d="M7 16h10"/><path d="M8 12h.01"/><rect width="20" height="16" x="2" y="4" rx="2"/>',
    "laptop": '<path d="M18 5a2 2 0 0 1 2 2v8.526a2 2 0 0 0 .212.897l1.068 2.127a1 1 0 0 1-.9 1.45H3.62a1 1 0 0 1-.9-1.45l1.068-2.127A2 2 0 0 0 4 15.526V7a2 2 0 0 1 2-2z"/><path d="M20.054 15.987H3.946"/>',
    "unlink": '<path d="m18.84 12.25 1.72-1.71h-.02a5.004 5.004 0 0 0-.12-7.07 5.006 5.006 0 0 0-6.95 0l-1.72 1.71"/><path d="m5.17 11.75-1.71 1.71a5.004 5.004 0 0 0 .12 7.07 5.006 5.006 0 0 0 6.95 0l1.71-1.71"/><line x1="8" x2="8" y1="2" y2="5"/><line x1="2" x2="5" y1="8" y2="8"/><line x1="16" x2="16" y1="19" y2="22"/><line x1="19" x2="22" y1="16" y2="16"/>',
    "layers": '<path d="M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83z"/><path d="M2 12a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 12"/><path d="M2 17a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 17"/>',
    "list-filter": '<path d="M2 5h20"/><path d="M6 12h12"/><path d="M9 19h6"/>',
    "loader-circle": '<path d="M21 12a9 9 0 1 1-6.219-8.56"/>',
    "lock": '<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
    "key-round": '<path d="M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z"/><circle cx="16.5" cy="7.5" r=".5" fill="currentColor"/>',
    "circle-user-round": '<path d="M18 20a6 6 0 0 0-12 0"/><circle cx="12" cy="10" r="4"/><circle cx="12" cy="12" r="10"/>',
    "arrow-left-right": '<path d="M8 3 4 7l4 4"/><path d="M4 7h16"/><path d="m16 21 4-4-4-4"/><path d="M20 17H4"/>',
    "message-square": '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
    "messages-square": '<path d="M16 10a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 14.286V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/><path d="M20 9a2 2 0 0 1 2 2v10.286a.71.71 0 0 1-1.212.502l-2.202-2.202A2 2 0 0 0 17.172 19H10a2 2 0 0 1-2-2v-1"/>',
    "monitor": '<rect width="20" height="14" x="2" y="3" rx="2"/><line x1="8" x2="16" y1="21" y2="21"/><line x1="12" x2="12" y1="17" y2="21"/>',
    "smartphone": '<rect width="14" height="20" x="5" y="2" rx="2" ry="2"/><path d="M12 18h.01"/>',
    "power": '<path d="M12 2v10"/><path d="M18.4 6.6a9 9 0 1 1-12.77.04"/>',
    "moon": '<path d="M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401"/>',
    "mouse-pointer-click": '<path d="M14 4.1 12 6"/><path d="m5.1 8-2.9-.8"/><path d="m6 12-1.9 2"/><path d="M7.2 2.2 8 5.1"/><path d="M9.037 9.69a.498.498 0 0 1 .653-.653l11 4.5a.5.5 0 0 1-.074.949l-4.349 1.041a1 1 0 0 0-.74.739l-1.04 4.35a.5.5 0 0 1-.95.074z"/>',
    "panel-right": '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M15 3v18"/>',
    "panel-left": '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/>',
    "paperclip": '<path d="m16 6-8.414 8.586a2 2 0 0 0 2.829 2.829l8.414-8.586a4 4 0 1 0-5.657-5.657l-8.379 8.551a6 6 0 1 0 8.485 8.485l8.379-8.551"/>',
    "pause": '<rect x="14" y="3" width="5" height="18" rx="1"/><rect x="5" y="3" width="5" height="18" rx="1"/>',
    "play": '<path d="M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z"/>',
    "pencil": '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/>',
    "tag": '<path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z"/><circle cx="7.5" cy="7.5" r=".5" fill="currentColor"/>',
    "pin": '<path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>',
    "plus": '<path d="M5 12h14"/><path d="M12 5v14"/>',
    "refresh-cw": '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
    "search": '<path d="m21 21-4.34-4.34"/><circle cx="11" cy="11" r="8"/>',
    "settings": '<path d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915"/><circle cx="12" cy="12" r="3"/>',
    "shield": '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>',
    "shield-check": '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/>',
    "sparkle": '<path d="M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z"/>',
    "sparkles": '<path d="M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z"/><path d="M20 2v4"/><path d="M22 4h-4"/><circle cx="4" cy="20" r="2"/>',
    "split": '<path d="M16 3h5v5"/><path d="M8 3H3v5"/><path d="M12 22v-8.3a4 4 0 0 0-1.172-2.872L3 3"/><path d="m15 9 6-6"/>',
    "square-arrow-out-up-right": '<path d="M21 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h6"/><path d="m21 3-9 9"/><path d="M15 3h6v6"/>',
    "square-pen": '<path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z"/>',
    "square-terminal": '<path d="m7 11 2-2-2-2"/><path d="M11 13h4"/><rect width="18" height="18" x="3" y="3" rx="2" ry="2"/>',
    "square": '<rect width="18" height="18" x="3" y="3" rx="2"/>',
    "sun-moon": '<path d="M12 2v2"/><path d="M14.837 16.385a6 6 0 1 1-7.223-7.222c.624-.147.97.66.715 1.248a4 4 0 0 0 5.26 5.259c.589-.255 1.396.09 1.248.715"/><path d="M16 12a4 4 0 0 0-4-4"/><path d="m19 5-1.256 1.256"/><path d="M20 12h2"/>',
    "sun": '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
    "terminal": '<path d="M12 19h8"/><path d="m4 17 6-6-6-6"/>',
    "triangle-alert": '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
    "wifi-off": '<path d="M12 20h.01"/><path d="M8.5 16.429a5 5 0 0 1 7 0"/><path d="M5 12.859a10 10 0 0 1 5.17-2.69"/><path d="M19 12.859a10 10 0 0 0-2.007-1.523"/><path d="M2 8.82a15 15 0 0 1 4.177-2.643"/><path d="M22 8.82a15 15 0 0 0-11.288-3.764"/><path d="m2 2 20 20"/>',
    "wrench": '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.106-3.105c.32-.322.863-.22.983.218a6 6 0 0 1-8.259 7.057l-7.91 7.91a1 1 0 0 1-2.999-3l7.91-7.91a6 6 0 0 1 7.057-8.259c.438.12.54.662.219.984z"/>',
    "x": '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    "zap": '<path d="M15.914 4a1.5 1.5 0 00-2.474-1.561l-9 9A1.5 1.5 0 005.5 14h4.002a.5.5 0 01.471.666L8.086 20a1.5 1.5 0 002.475 1.56l9-9A1.5 1.5 0 0018.5 10h-3.997a.5.5 0 01-.472-.667z"/>',
    "gauge": '<path d="m12 14 4-4"/><path d="M3.34 19a10 10 0 1 1 17.32 0"/>',
    "x-window-minimize": 'F:<path d="M7 12h10" stroke-width="1.25"/>',
    "x-window-maximize": 'F:<rect x="7.5" y="7.5" width="9" height="9" rx="1.5" stroke-width="1.25"/>',
    "x-window-close": 'F:<path d="M7.5 7.5l9 9M16.5 7.5l-9 9" stroke-width="1.25"/>',
    "x-stop-fill": 'FILL:<rect x="6.5" y="6.5" width="11" height="11" rx="2.5"/>',
    "x-dot-fill": 'FILL:<circle cx="12" cy="12" r="4"/>',
    "x-sparkle-fill": 'FILL:<path d="M12 2.5c.5 4.6 2.9 7 9.5 9.5-6.6 2.5-9 4.9-9.5 9.5-.5-4.6-2.9-7-9.5-9.5 6.6-2.5 9-4.9 9.5-9.5z"/>',
    "shield-alert": '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="M12 8v4"/><path d="M12 16h.01"/>',
    "arrow-left": '<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
    "circle-alert": '<circle cx="12" cy="12" r="10"/><line x1="12" x2="12" y1="8" y2="12"/><line x1="12" x2="12.01" y1="16" y2="16"/>',
    "rotate-ccw": '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
    "trash-2": '<path d="M10 11v6"/><path d="M14 11v6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
    "archive-restore": '<rect width="20" height="5" x="2" y="3" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h2"/><path d="M20 8v11a2 2 0 0 1-2 2h-2"/><path d="m9 15 3-3 3 3"/><path d="M12 12v9"/>',
    "pin-off": '<path d="M12 17v5"/><path d="M15 9.34V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H7.89"/><path d="m2 2 20 20"/><path d="M9 9v1.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h11"/>',
    "plug": '<path d="M12 22v-5"/><path d="M15 8V2"/><path d="M17 8a1 1 0 0 1 1 1v4a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1z"/><path d="M9 8V2"/>',
    "send": '<path d="M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11z"/><path d="m21.854 2.147-10.94 10.939"/>',
    // Brand marks (Figma: Components > Logo; paths from @lobehub/icons-static-svg, MIT). Coloured by CSS.
    "logo-claude": 'FILL:<path d="M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z"/>',
    "logo-openai": 'FILL:<path fill-rule="evenodd" d="M9.205 8.658v-2.26c0-.19.072-.333.238-.428l4.543-2.616c.619-.357 1.356-.523 2.117-.523 2.854 0 4.662 2.212 4.662 4.566 0 .167 0 .357-.024.547l-4.71-2.759a.797.797 0 00-.856 0l-5.97 3.473zm10.609 8.8V12.06c0-.333-.143-.57-.429-.737l-5.97-3.473 1.95-1.118a.433.433 0 01.476 0l4.543 2.617c1.309.76 2.189 2.378 2.189 3.948 0 1.808-1.07 3.473-2.76 4.163zM7.802 12.703l-1.95-1.142c-.167-.095-.239-.238-.239-.428V5.899c0-2.545 1.95-4.472 4.591-4.472 1 0 1.927.333 2.712.928L8.23 5.067c-.285.166-.428.404-.428.737v6.898zM12 15.128l-2.795-1.57v-3.33L12 8.658l2.795 1.57v3.33L12 15.128zm1.796 7.23c-1 0-1.927-.332-2.712-.927l4.686-2.712c.285-.166.428-.404.428-.737v-6.898l1.974 1.142c.167.095.238.238.238.428v5.233c0 2.545-1.974 4.472-4.614 4.472zm-5.637-5.303l-4.544-2.617c-1.308-.761-2.188-2.378-2.188-3.948A4.482 4.482 0 014.21 6.327v5.423c0 .333.143.571.428.738l5.947 3.449-1.95 1.118a.432.432 0 01-.476 0zm-.262 3.9c-2.688 0-4.662-2.021-4.662-4.519 0-.19.024-.38.047-.57l4.686 2.71c.286.167.571.167.856 0l5.97-3.448v2.26c0 .19-.07.333-.237.428l-4.543 2.616c-.619.357-1.356.523-2.117.523zm5.899 2.83a5.947 5.947 0 005.827-4.756C22.287 18.339 24 15.84 24 13.296c0-1.665-.713-3.282-1.998-4.448.119-.5.19-.999.19-1.498 0-3.401-2.759-5.947-5.946-5.947-.642 0-1.26.095-1.88.31A5.962 5.962 0 0010.205 0a5.947 5.947 0 00-5.827 4.757C1.713 5.447 0 7.945 0 10.49c0 1.666.713 3.283 1.998 4.448-.119.5-.19 1-.19 1.499 0 3.401 2.759 5.946 5.946 5.946.642 0 1.26-.095 1.88-.309a5.96 5.96 0 004.162 1.713z"/>',
    "infinity": '<path d="M12 12c-2-2.67-4-4-6-4a4 4 0 1 0 0 8c2 0 4-1.33 6-4Zm0 0c2 2.67 4 4 6 4a4 4 0 0 0 0-8c-2 0-4 1.33-6 4Z"/>',
    "logo-gemini": 'FILL:<path d="M12 0.5C12.6 6.7 17.3 11.4 23.5 12C17.3 12.6 12.6 17.3 12 23.5C11.4 17.3 6.7 12.6 0.5 12C6.7 11.4 11.4 6.7 12 0.5Z"/>'
  };

  // src/pet/window.ts
  var canvas = document.getElementById("stage");
  var line = document.getElementById("line");
  var menu = document.getElementById("menu");
  var now = null;
  var frames = [];
  var framesOf = "";
  var at = 0;
  var timer = 0;
  function layout() {
    const dpr = devicePixelRatio;
    const px = pixelSize(now?.size ?? "small", dpr);
    return { dpr, px, left: Math.round((innerWidth * dpr - STAGE_W * px) / 2), top: Math.round(innerHeight * dpr) - STAGE_H * px };
  }
  function paint() {
    const { dpr, px, left, top } = layout();
    const [w, h] = [STAGE_W * px, STAGE_H * px];
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    Object.assign(canvas.style, { width: `${w / dpr}px`, height: `${h / dpr}px`, left: `${left / dpr}px`, top: `${top / dpr}px`, opacity: now ? "1" : "0" });
    const c = canvas.getContext("2d");
    c.clearRect(0, 0, w, h);
    const grid = frames[at]?.grid;
    if (!grid) return;
    const flip = now.scene.flip;
    for (let y = 0; y < STAGE_H; y++)
      for (let x = 0; x < STAGE_W; x++) {
        const ink = grid.px[y * STAGE_W + x];
        if (!ink) continue;
        c.fillStyle = ink;
        c.fillRect((flip ? STAGE_W - 1 - x : x) * px, y * px, px, px);
      }
  }
  var LIVELY_MS = 4e3;
  var REST_MS = { walk: 0, held: 0, flutter: 0, handoff: 0, "needs-you": 4e3, error: 4e3, idle: 5e3, sleep: 9e3 };
  var since = 0;
  function step() {
    clearTimeout(timer);
    if (now.still) at = 0;
    paint();
    hover();
    if (frames.length < 2 || now.still) return;
    timer = window.setTimeout(() => {
      at = (at + 1) % frames.length;
      const rest = REST_MS[now.scene.pose ?? ""] ?? 6e3;
      if (at || !rest || performance.now() - since < LIVELY_MS) return step();
      paint();
      hover();
      timer = window.setTimeout(() => (since = performance.now(), step()), rest);
    }, frames[at].ms);
  }
  var topRow = () => Math.min(STAGE_H, ...frames.map((f) => f.grid.px.findIndex(Boolean)).filter((i) => i >= 0).map((i) => Math.floor(i / STAGE_W)));
  function placeLine() {
    const text2 = now?.line ?? "";
    line.classList.toggle("on", !!text2);
    if (!text2) return;
    if (line.textContent !== text2) line.textContent = text2;
    const { dpr, px, top } = layout();
    const { left, right } = now.room;
    line.style.maxWidth = `${right - left}px`;
    const w = line.offsetWidth;
    line.style.left = `${Math.round(Math.max(left, Math.min(right - w, (innerWidth - w) / 2)))}px`;
    line.style.top = `${Math.max(2, Math.round((top + topRow() * px) / dpr) - 34)}px`;
  }
  percy.on("scene", (m) => {
    const stillWas = now?.still;
    now = m;
    const { pose: name, flip: _flip, ...options } = m.scene;
    const key = JSON.stringify([name, options]);
    if (key !== framesOf) {
      framesOf = key;
      at = 0;
      since = performance.now();
      frames = name ? pose(name, options) : [];
      document.body.dataset.pose = name ?? "away";
      step();
    } else if (stillWas !== m.still) step();
    else paint();
    placeLine();
  });
  addEventListener("resize", () => now && (paint(), placeLine()));
  var mouse = null;
  var over = false;
  var down = null;
  var lifted = false;
  function onHim() {
    const grid = frames[at]?.grid;
    if (!mouse || !grid || !now) return false;
    const { dpr, px, left, top } = layout();
    let x = Math.floor((mouse.x * dpr - left) / px);
    const y = Math.floor((mouse.y * dpr - top) / px);
    if (now.scene.flip) x = STAGE_W - 1 - x;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) if (grid.get(x + i, y + j)) return true;
    return false;
  }
  function hover() {
    const is = !!down || onHim();
    if (is === over) return;
    over = is;
    percy.send({ t: "over", on: is });
  }
  addEventListener("mousemove", (e) => {
    mouse = { x: e.clientX, y: e.clientY };
    if (down && !lifted && Math.hypot(e.screenX - down.x, e.screenY - down.y) > 4) {
      lifted = true;
      percy.send({ t: "lift" });
    }
    hover();
  });
  document.addEventListener("mouseleave", () => {
    if (down) return;
    mouse = null;
    hover();
  });
  percy.on("gone", () => {
    if (down) return;
    mouse = null;
    hover();
  });
  canvas.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    down = { x: e.screenX, y: e.screenY };
    lifted = false;
    canvas.setPointerCapture(e.pointerId);
  });
  var letGo = (clicked) => {
    if (!down) return;
    down = null;
    if (lifted) percy.send({ t: "drop" });
    else if (clicked) percy.send({ t: "click" });
    lifted = false;
  };
  canvas.addEventListener("pointerup", (e) => e.button === 0 && letGo(true));
  canvas.addEventListener("lostpointercapture", () => letGo(false));
  addEventListener("contextmenu", (e) => {
    e.preventDefault();
    if (!down && !document.body.classList.contains("menu")) percy.send({ t: "menu" });
  });
  percy.on("menu", (items) => {
    document.body.classList.add("menu");
    menu.replaceChildren(
      ...items.map((item) => {
        const b = document.createElement("button");
        b.setAttribute("role", "menuitem");
        const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "1.75", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) icon.setAttribute(k, v);
        icon.innerHTML = ICONS[item.icon];
        b.append(icon, item.label);
        b.addEventListener("click", () => percy.send({ t: "pick", id: item.id }));
        b.addEventListener("mousemove", (e) => (e.movementX || e.movementY) && b.focus());
        return b;
      })
    );
    menu.firstElementChild?.focus();
  });
  addEventListener("keydown", (e) => {
    if (!document.body.classList.contains("menu")) return;
    const all = [...menu.children];
    const i = all.indexOf(document.activeElement);
    const go = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: -1 }[e.key];
    if (go !== void 0) {
      e.preventDefault();
      all.at(go % all.length)?.focus();
    } else if (e.key === "Escape") percy.send({ t: "close" });
  });
  percy.on("sound", () => {
    const ctx = new AudioContext();
    const coo = (from, length, high) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      const t = ctx.currentTime + from;
      o.type = "sine";
      o.frequency.setValueAtTime(high * 0.8, t);
      o.frequency.linearRampToValueAtTime(high, t + length * 0.35);
      o.frequency.linearRampToValueAtTime(high * 0.72, t + length);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.07, t + length * 0.3);
      g.gain.linearRampToValueAtTime(0, t + length);
      const shake = ctx.createOscillator();
      const deep = ctx.createGain();
      shake.frequency.value = 24;
      deep.gain.value = 0.02;
      shake.connect(deep).connect(g.gain);
      o.connect(g).connect(ctx.destination);
      for (const n of [o, shake]) {
        n.start(t);
        n.stop(t + length);
      }
    };
    coo(0, 0.22, 420);
    coo(0.27, 0.5, 470);
    setTimeout(() => void ctx.close(), 1200);
  });
  var calm = matchMedia("(prefers-reduced-motion: reduce)");
  calm.addEventListener("change", () => percy.send({ t: "calm", on: calm.matches }));
  percy.send({ t: "calm", on: calm.matches });
  percy.send({ t: "ready" });
})();

// The app icon's one drawing (scripts/icon-art.mjs), which the icon files, the window's own
// badge and the Android app are all made from.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { COLORS, iconSvg, markSvg, squirclePath, trayIconSvg, trayTemplateSvg } from "../scripts/icon-art.mjs";

// Where the bird's 168 box lands on the 1024 canvas (markSvg's placing transform), and a point of
// the box on the canvas.
function placing(svg: string) {
  const [tx, ty, k, bx, by] = svg.match(/translate\(([-\d.]+) ([-\d.]+)\) scale\(([\d.]+)\) translate\(([-\d.]+) ([-\d.]+)\)/)!.slice(1).map(Number);
  return (x: number, y: number): [number, number] => [tx + (x + bx) * k, ty + (y + by) * k];
}

describe("the app icon's drawing", () => {
  it("draws the tile with continuous corners, closed, within its square", () => {
    const d = squirclePath(100, 100, 824, 185);
    expect(d.startsWith("M ")).toBe(true);
    expect(d.trim().endsWith("Z")).toBe(true);
    const nums = (d.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
    expect(nums.every((n) => Number.isFinite(n))).toBe(true);
    // Every point the path reaches (following its relative moves) stays inside the square.
    const tokens = d.split(" ");
    let x = 0, y = 0;
    const seen: [number, number][] = [];
    for (let i = 0; i < tokens.length; ) {
      const t = tokens[i++];
      const n = () => Number(tokens[i++]);
      if (t === "M" || t === "L") { x = n(); y = n(); seen.push([x, y]); }
      else if (t === "c") { n(); n(); n(); n(); x += n(); y += n(); seen.push([x, y]); }
      else if (t === "a") { n(); n(); n(); n(); n(); x += n(); y += n(); seen.push([x, y]); }
    }
    expect(seen.length).toBeGreaterThan(8);
    for (const [px, py] of seen) {
      expect(px).toBeGreaterThanOrEqual(100 - 0.01);
      expect(px).toBeLessThanOrEqual(924 + 0.01);
      expect(py).toBeGreaterThanOrEqual(100 - 0.01);
      expect(py).toBeLessThanOrEqual(924 + 0.01);
    }
    // And it comes back round to the top edge it began on (Z draws the rest of that edge).
    expect(Math.abs(y - seen[0][1])).toBeLessThan(0.05);
    expect(x).toBeLessThan(seen[0][0]);
  });

  it("is the bird with its wing when large, the flat bird alone when small", () => {
    const big = iconSvg({ size: 256 });
    const small = iconSvg({ size: 16, small: true });
    expect(big).toContain("url(#ci-w)");
    expect(big).toContain("url(#ci-b)");
    expect(small).not.toContain("url(#ci-w)");
    expect(small).toContain("url(#ci-s)");
    expect(small).not.toContain("glow)");
  });

  it("keeps each copy's gradients to itself", () => {
    const a = iconSvg({ ids: "one" });
    const b = iconSvg({ ids: "two" });
    expect(a).toContain('id="one-tile"');
    expect(a).not.toContain("two-");
    expect(b).toContain("url(#two-b)");
  });

  it("only the Mac's drawing has the grid's margin and shadow", () => {
    expect(iconSvg({ grid: "mac" })).toContain("tshadow");
    expect(iconSvg({ grid: "full" })).not.toContain("tshadow");
  });

  it("menu bar icons are black on clear, so macOS can draw them light or dark", () => {
    for (const badge of [false, true]) {
      const svg = trayTemplateSvg(18, badge);
      const colours = new Set((svg.match(/(fill|stroke)="(#[0-9a-fA-F]{3,6})"/g) ?? []).map((m) => m.split('"')[1].toLowerCase()));
      // (White only inside the mask, which cuts the eye out.)
      expect([...colours].every((c) => c === "#000" || c === "#fff")).toBe(true);
    }
    // Waiting: a dot of its own, in the mask and drawn.
    expect(trayTemplateSvg(36, true).match(/<circle cx="11.02"/g)).toHaveLength(2);
    expect(trayTemplateSvg(36, false)).not.toContain('cx="11.02"');
  });

  it("the Windows tray icon gets an orange dot when Claude is waiting, in a gap cut out of the bird", () => {
    const svg = trayIconSvg(16, true);
    const circle = (fill: string) => svg.match(new RegExp(`<circle cx="([\\d.]+)" cy="([\\d.]+)" r="([\\d.]+)" fill="${fill}"/>`))!.slice(1).map(Number);
    const [gx, gy, gr] = circle("#000");
    const [dx, dy, dr] = circle("#ff9500");
    expect([gx, gy]).toEqual([dx, dy]);
    // A clear ring round the dot, and the dot wholly inside the icon.
    expect(gr - dr).toBeGreaterThanOrEqual(40);
    expect(Math.min(dx - dr, dy - dr)).toBeGreaterThanOrEqual(0);
    expect(Math.max(dx + dr, dy + dr)).toBeLessThanOrEqual(1024);
    // The gap is over the bird's back: it never reaches the eye or the beak.
    const at = placing(svg);
    const [ex, ey] = at(174, 99.5);
    const [bx, by] = at(213, 103.5);
    expect(Math.hypot(ex - gx, ey - gy)).toBeGreaterThan(gr + 6.4 * 6.1);
    expect(Math.hypot(bx - gx, by - gy)).toBeGreaterThan(gr);
    expect(svg).toContain('mask="url(#tb-gap)"');
    const plain = trayIconSvg(16, false);
    expect(plain).not.toContain("#ff9500");
    expect(plain).not.toContain("<mask");
  });

  it("Windows' icon is the bird alone: no tile, the wing when large, a larger eye when small", () => {
    for (const svg of [markSvg({ size: 256 }), markSvg({ size: 16, small: true })]) expect(svg).not.toContain("-tile");
    expect(markSvg({ size: 256 })).toContain("url(#mk-w)");
    expect(markSvg({ size: 16, small: true })).not.toContain("url(#mk-w)");
    const eye = (svg: string) => Number(svg.match(/<circle cx="[\d.]+" cy="[\d.]+" r="([\d.]+)" fill="#fff"/)![1]);
    expect(eye(markSvg({ size: 16, small: true }))).toBeGreaterThan(eye(markSvg({ size: 256 })));
  });

  it("the bird fills the square without leaving it", () => {
    const at = placing(markSvg());
    // Its box's corners land on the canvas's.
    expect(at(50, 40).map((v) => Math.round(v))).toEqual([0, 0]);
    expect(at(218, 208).map((v) => Math.round(v))).toEqual([1024, 1024]);
  });

  it("each copy's mask and gradient follow its ids", () => {
    const svg = markSvg({ ids: "a", gap: { x: 800, y: 200, r: 100 } });
    expect(svg).toContain('id="a-gap"');
    expect(svg).toContain('mask="url(#a-gap)"');
    expect(svg).toContain("url(#a-b)");
    expect(svg).not.toContain("mk-");
  });

  it("the Mac's tile is a mid graphite, not near-black", () => {
    const lum = (hex: string) => { const n = parseInt(hex.slice(1), 16); return 0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255); };
    expect(lum(COLORS.tileTop)).toBeGreaterThan(80);
    expect(lum(COLORS.tileBottom)).toBeGreaterThan(35);
    expect(iconSvg({ grid: "mac" })).toContain(COLORS.tileTop);
  });

  it("the workspace letter badge is on the same tile colours", () => {
    const css = fs.readFileSync(path.resolve(__dirname, "..", "src", "renderer", "styles", "layout.css"), "utf8").toLowerCase();
    expect(css).toContain(`linear-gradient(180deg, ${COLORS.tileTop.toLowerCase()}, ${COLORS.tileBottom.toLowerCase()})`);
  });
});

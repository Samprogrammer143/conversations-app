// The app icon, drawn once: Pigeon's dusty-blue bird (as on the website, conversations-landing's
// assets/icon.svg). On the Mac it sits on a graphite tile, because macOS 26 puts any app icon that
// isn't a full tile on a plain grey one. On Windows, whose app icons are free shapes, and on the
// website, it is the bird alone (markSvg). Everything that shows the icon is made from these: the
// Windows and Mac icons and the tray icons (scripts/make-icons.cjs, scripts/make-mac-icons.mjs),
// the window's own badge (src/renderer/components/AppMark.tsx) and the Android app's.
//
// Drawn on a 1024 canvas. The tile's corners are continuous, as Apple's are (Figma's corner
// smoothing at 60%), not plain rounded.

/** A rounded square with continuous corners (the figma-squircle construction). */
export function squirclePath(x, y, size, radius, smoothing = 0.6) {
  const r = radius;
  const p = Math.min((1 + smoothing) * r, size / 2);
  const rad = (deg) => (deg * Math.PI) / 180;
  const arcMeasure = 90 * (1 - smoothing);
  const arc = Math.sin(rad(arcMeasure / 2)) * r * Math.sqrt(2);
  const alpha = (90 - arcMeasure) / 2;
  const p3p4 = r * Math.tan(rad(alpha / 2));
  const beta = 45 * smoothing;
  const c = p3p4 * Math.cos(rad(beta));
  const d = c * Math.tan(rad(beta));
  const b = (p - arc - c - d) / 3;
  const a = 2 * b;
  const n = (v) => +v.toFixed(3);
  const w = size;
  return [
    `M ${n(x + w - p)} ${n(y)}`,
    `c ${n(a)} 0 ${n(a + b)} 0 ${n(a + b + c)} ${n(d)}`,
    `a ${n(r)} ${n(r)} 0 0 1 ${n(arc)} ${n(arc)}`,
    `c ${n(d)} ${n(c)} ${n(d)} ${n(b + c)} ${n(d)} ${n(a + b + c)}`,
    `L ${n(x + w)} ${n(y + w - p)}`,
    `c 0 ${n(a)} 0 ${n(a + b)} ${n(-d)} ${n(a + b + c)}`,
    `a ${n(r)} ${n(r)} 0 0 1 ${n(-arc)} ${n(arc)}`,
    `c ${n(-c)} ${n(d)} ${n(-(b + c))} ${n(d)} ${n(-(a + b + c))} ${n(d)}`,
    `L ${n(x + p)} ${n(y + w)}`,
    `c ${n(-a)} 0 ${n(-(a + b))} 0 ${n(-(a + b + c))} ${n(-d)}`,
    `a ${n(r)} ${n(r)} 0 0 1 ${n(-arc)} ${n(-arc)}`,
    `c ${n(-d)} ${n(-c)} ${n(-d)} ${n(-(b + c))} ${n(-d)} ${n(-(a + b + c))}`,
    `L ${n(x)} ${n(y + p)}`,
    `c 0 ${n(-a)} 0 ${n(-(a + b))} ${n(d)} ${n(-(a + b + c))}`,
    `a ${n(r)} ${n(r)} 0 0 1 ${n(arc)} ${n(-arc)}`,
    `c ${n(c)} ${n(-d)} ${n(b + c)} ${n(-d)} ${n(a + b + c)} ${n(-d)}`,
    "Z",
  ].join(" ");
}

// The bird, as drawn for the website: a 168 box from (50, 40). Big, its body with the wing in a
// lighter blue over it; small (32 px and under, and the tray), one flat shape with a larger eye.
const BOX = { x: 50, y: 40, size: 168 };
const BODY = "M 211.5 101.6 C 213.4 102.4 213.4 104.6 211.5 105.4 L 193 111 C 192.5 142 175 168 146 171 C 132 172.5 114 171.5 104 169 C 98 170.5 95 174 90 175.5 C 86 176.5 81 176 77 174 C 72 171.5 66 168.5 62 165.5 C 57 162 57 156 62 154 C 72 150.5 86 148 94 145.6 C 96 145 96.2 144.4 95.2 143.5 C 83.5 133 70.5 108 67.5 82 C 66.8 74.5 72.5 70.5 78.5 74 C 100 88 116 102 133 107.5 C 139 109.5 144.5 108 146 101.5 C 149 90 158 84 171 83.5 C 183 83 191 89 193 96.5 Z";
const WING = "M 75.9 78 C 97 92 113.5 105.5 128 111 C 132 112.5 134.5 115 134 119 C 132 129 126 136 117 138.5 C 109 140.5 103.5 143 99.2 141.5 C 88.3 132.1 75.1 106.6 72.3 82.5 C 72 79.6 73.4 77.6 75.9 78 Z";
const EYE = { cx: 174.5, cy: 99.5, r: 4.9 };
const BODY_SMALL = "M 211 100.4 C 214.2 101.4 214.2 105.6 211 106.6 L 193 112.5 C 192.5 142 175 168 146 171 C 132 172.5 114 171.5 104 169 C 98 170.5 95 174 90 175.5 C 86 176.5 81 176 77 174 C 72 171.5 66 168.5 62 165.5 C 57 162 57 156 62 154 C 72 150.5 86 148 94 145.6 C 96 145 96.2 144.4 95.2 143.5 C 83.5 133 70.5 108 67.5 82 C 66.8 74.5 72.5 70.5 78.5 74 C 100 88 116 102 133 107.5 C 139 109.5 144.5 108 146 101.5 C 149 90 158 84 171 83.5 C 183 83 190.5 88 192.5 95 Z";
const EYE_SMALL = { cx: 174, cy: 99.5, r: 6.4 };
// (The tile is a mid graphite, not near-black, so the icon doesn't sink into a dark Dock.)
export const COLORS = {
  tileTop: "#5B5B62",
  tileBottom: "#2A2A2F",
  bodyTop: "#8396BC",
  bodyBottom: "#5B6A8E",
  wingTop: "#AABAD6",
  wingBottom: "#7A8CB0",
  smallTop: "#A3B3D4",
  smallBottom: "#7183AB",
  glow: "#6E80AC",
};

/** The bird's gradients and shapes, in its own 168 box (place it with a transform). */
function bird(ids, small) {
  const defs = small
    ? `<linearGradient id="${ids}-s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${COLORS.smallTop}"/><stop offset="1" stop-color="${COLORS.smallBottom}"/></linearGradient>`
    : `<linearGradient id="${ids}-b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${COLORS.bodyTop}"/><stop offset="1" stop-color="${COLORS.bodyBottom}"/></linearGradient><linearGradient id="${ids}-w" x1=".3" y1="0" x2=".6" y2="1"><stop offset="0" stop-color="${COLORS.wingTop}"/><stop offset="1" stop-color="${COLORS.wingBottom}"/></linearGradient>`;
  const eye = small ? EYE_SMALL : EYE;
  const shapes = small
    ? `<path d="${BODY_SMALL}" fill="url(#${ids}-s)"/>`
    : `<path d="${BODY}" fill="url(#${ids}-b)"/><path d="${WING}" fill="url(#${ids}-w)"/>`;
  return { defs, shapes: `${shapes}<circle cx="${eye.cx}" cy="${eye.cy}" r="${eye.r}" fill="#fff"/>` };
}

/** Places the bird's 168 box as a square of `side` centred on (cx, cy) of the canvas. */
const place = (cx, cy, side) => {
  const k = side / BOX.size;
  return `translate(${(cx - side / 2).toFixed(2)} ${(cy - side / 2).toFixed(2)}) scale(${k.toFixed(5)}) translate(${-BOX.x} ${-BOX.y})`;
};

/**
 * The icon as SVG markup.
 *   grid "mac": Apple's grid, the tile 824 of 1024 with its soft shadow (the .icns).
 *   grid "full": the tile almost to the edges (Windows, the web); inset is a share of the size.
 *   small: for 32 px and under: no glow or shadows, the flat bird, a little larger.
 * ids: a prefix for the gradient and filter ids, so several icons can share one page.
 */
export function iconSvg({ size = 1024, grid = "full", inset = 0.06, small = false, ids = "ci" } = {}) {
  const tileSize = grid === "mac" ? 824 : 1024 * (1 - inset * 2);
  const tileX = (1024 - tileSize) / 2;
  const radius = tileSize * (185 / 824);
  const tile = squirclePath(tileX, tileX, tileSize, radius);
  // The bird's box (with its own margin) fills most of the tile; small, a little more of it.
  const side = tileSize * (small ? 0.96 : 0.9);
  const shadow = grid === "mac" && !small;
  const b = bird(ids, small);
  const defs = `
    <linearGradient id="${ids}-tile" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${COLORS.tileTop}"/><stop offset="1" stop-color="${COLORS.tileBottom}"/></linearGradient>
    ${b.defs}
    <radialGradient id="${ids}-glow" cx="512" cy="490" r="420" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${COLORS.glow}" stop-opacity="0.3"/><stop offset="1" stop-color="${COLORS.glow}" stop-opacity="0"/></radialGradient>
    <clipPath id="${ids}-clip"><path d="${tile}"/></clipPath>
    ${shadow ? `<filter id="${ids}-tshadow" x="-20%" y="-20%" width="140%" height="150%"><feDropShadow dx="0" dy="12" stdDeviation="12" flood-color="#000" flood-opacity="0.22"/><feDropShadow dx="0" dy="2" stdDeviation="2" flood-color="#000" flood-opacity="0.18"/></filter>` : ""}
    ${small ? "" : `<filter id="${ids}-cshadow" x="-30%" y="-30%" width="160%" height="170%"><feDropShadow dx="0" dy="16" stdDeviation="18" flood-color="#000" flood-opacity="0.45"/></filter>`}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 1024 1024">
  <defs>${defs}</defs>
  <path d="${tile}" fill="url(#${ids}-tile)"${shadow ? ` filter="url(#${ids}-tshadow)"` : ""}/>
  <g clip-path="url(#${ids}-clip)">
    ${small ? "" : `<rect x="0" y="0" width="1024" height="1024" fill="url(#${ids}-glow)"/>`}
    <g${small ? "" : ` filter="url(#${ids}-cshadow)"`}><g transform="${place(512, 512, side)}">${b.shapes}</g></g>
  </g>
  <path d="${tile}" fill="none" stroke="#fff" stroke-opacity="${small ? 0.14 : 0.1}" stroke-width="${small ? 24 : 8}" clip-path="url(#${ids}-clip)"/>
</svg>`;
}

/**
 * The mark alone: the bird, no tile, filling the square. The Windows icons, and the website, where
 * a tab bar may be dark or light and a dark tile would vanish on a dark one.
 *   small: for 32 px and under (and the tray), the flat bird with the larger eye.
 *   gap: a clear circle cut out of the bird (x, y, r on the 1024 canvas), for the tray's dot to sit in.
 */
export function markSvg({ size = 1024, ids = "mk", small = false, gap = null } = {}) {
  const b = bird(ids, small);
  const mask = gap ? `<mask id="${ids}-gap" maskUnits="userSpaceOnUse" x="0" y="0" width="1024" height="1024"><rect width="1024" height="1024" fill="#fff"/><circle cx="${gap.x}" cy="${gap.y}" r="${gap.r}" fill="#000"/></mask>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 1024 1024">
  <defs>${b.defs}${mask}</defs>
  <g${gap ? ` mask="url(#${ids}-gap)"` : ""}><g transform="${place(512, 512, 1024)}">${b.shapes}</g></g>
</svg>`;
}

// Where the tray's dot goes: over the bird's back, between the raised tail and the head (on the
// 1024 canvas; the box's top band is clear there).
const DOT = { x: 470, y: 170 };

/**
 * The Mac menu bar icon: a template image (black on clear; macOS draws it light or dark). The
 * bird in black with its eye cut out; with a dot over its back, cut clear of it, when Claude is
 * waiting for you (a template can't be orange: the dot says it by shape).
 */
export function trayTemplateSvg(px, badge = false) {
  const k = 24 / 1024;
  const at = place(12, 12, 24);
  const d = { x: DOT.x * k, y: DOT.y * k };
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 24 24">
  <defs>
    <mask id="m" maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
      <rect width="24" height="24" fill="#fff"/>
      <g transform="${at}"><circle cx="${EYE_SMALL.cx}" cy="${EYE_SMALL.cy}" r="${EYE_SMALL.r}" fill="#000"/></g>
      ${badge ? `<circle cx="${d.x.toFixed(2)}" cy="${d.y.toFixed(2)}" r="5.4" fill="#000"/>` : ""}
    </mask>
  </defs>
  <g mask="url(#m)"><g transform="${at}"><path d="${BODY_SMALL}" fill="#000"/></g></g>
  ${badge ? `<circle cx="${d.x.toFixed(2)}" cy="${d.y.toFixed(2)}" r="3.7" fill="#000"/>` : ""}
</svg>`;
}

/**
 * The Windows tray icon: the bird alone, with an orange dot over its back when Claude is waiting
 * for you. The dot sits in a gap cut out of the bird, so it stands apart from the blue on a light
 * or a dark taskbar.
 */
export function trayIconSvg(size, badge = false) {
  const base = markSvg({ size, small: true, ids: badge ? "tb" : "t", gap: badge ? { ...DOT, r: 225 } : null });
  if (!badge) return base;
  return base.replace("</svg>", `<circle cx="${DOT.x}" cy="${DOT.y}" r="160" fill="#ff9500"/></svg>`);
}

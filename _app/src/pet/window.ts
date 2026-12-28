// Percy's page: draws the scene it is sent, frame by frame, and says when the cursor is on him.
// It knows no chats, and has no network.

import type { FromPage, MenuItem, ToPage } from "./messages.ts";
import { pose, STAGE_H, STAGE_W, type Frame } from "./poses.ts";
import { pixelSize } from "./walk.ts";
import { ICONS } from "../renderer/icons/icons.ts";

declare const percy: { send(m: FromPage): void; on(kind: string, cb: (m: never) => void): void };

const canvas = document.getElementById("stage") as HTMLCanvasElement;
const line = document.getElementById("line")!;
const menu = document.getElementById("menu")!;

// ------------------------------------------------------------------ drawing

let now: ToPage | null = null;
let frames: Frame[] = [];
let framesOf = "";
let at = 0;
let timer = 0;

/** Screen pixels to an art pixel, and where the drawing's top left corner is (in screen pixels). */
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
  const c = canvas.getContext("2d")!;
  c.clearRect(0, 0, w, h);
  const grid = frames[at]?.grid;
  if (!grid) return;
  const flip = now!.scene.flip;
  for (let y = 0; y < STAGE_H; y++)
    for (let x = 0; x < STAGE_W; x++) {
      const ink = grid.px[y * STAGE_W + x];
      if (!ink) continue;
      c.fillStyle = ink;
      c.fillRect((flip ? STAGE_W - 1 - x : x) * px, y * px, px, px);
    }
}

/** Lively for a moment, then he rests between two rounds: something always moving draws the eye. */
const LIVELY_MS = 4000;
const REST_MS: Partial<Record<string, number>> = { walk: 0, held: 0, flutter: 0, handoff: 0, "needs-you": 4000, error: 4000, idle: 5000, sleep: 9000 };
let since = 0;
function step() {
  clearTimeout(timer);
  if (now!.still) at = 0;
  paint();
  hover();
  // One picture, or less motion: nothing more to do until the next scene.
  if (frames.length < 2 || now!.still) return;
  timer = window.setTimeout(() => {
    at = (at + 1) % frames.length;
    const rest = REST_MS[now!.scene.pose ?? ""] ?? 6000;
    if (at || !rest || performance.now() - since < LIVELY_MS) return step();
    paint();
    hover();
    timer = window.setTimeout(() => ((since = performance.now()), step()), rest);
  }, frames[at].ms);
}

/** The first row anything is drawn on, over all frames: the line stays put while he moves. */
const topRow = () => Math.min(STAGE_H, ...frames.map((f) => f.grid.px.findIndex(Boolean)).filter((i) => i >= 0).map((i) => Math.floor(i / STAGE_W)));

function placeLine() {
  const text = now?.line ?? "";
  line.classList.toggle("on", !!text);
  if (!text) return;
  if (line.textContent !== text) line.textContent = text;
  const { dpr, px, top } = layout();
  const { left, right } = now!.room;
  line.style.maxWidth = `${right - left}px`;
  const w = line.offsetWidth;
  line.style.left = `${Math.round(Math.max(left, Math.min(right - w, (innerWidth - w) / 2)))}px`;
  line.style.top = `${Math.max(2, Math.round((top + topRow() * px) / dpr) - 34)}px`;
}

percy.on("scene", (m: ToPage) => {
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

// ------------------------------------------------------------------ the cursor

let mouse: { x: number; y: number } | null = null;
let over = false;
let down: { x: number; y: number } | null = null;
let lifted = false;

/** On him, or a pixel beside him: the gaps under his neck and between his legs count as him. */
function onHim(): boolean {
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
// The app knows better where the cursor is: outside this window.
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
const letGo = (clicked: boolean) => {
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

// ------------------------------------------------------------------ the menu (a window of its own)

percy.on("menu", (items: MenuItem[]) => {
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
      // (Only a cursor that moves: one resting where the menu opens leaves the keys alone.)
      b.addEventListener("mousemove", (e) => (e.movementX || e.movementY) && b.focus());
      return b;
    }),
  );
  (menu.firstElementChild as HTMLElement | null)?.focus();
});
addEventListener("keydown", (e) => {
  if (!document.body.classList.contains("menu")) return;
  const all = [...menu.children] as HTMLElement[];
  const i = all.indexOf(document.activeElement as HTMLElement);
  const go = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: -1 }[e.key];
  if (go !== undefined) {
    e.preventDefault();
    all.at(go % all.length)?.focus();
  } else if (e.key === "Escape") percy.send({ t: "close" });
});

// ------------------------------------------------------------------ sound: a soft coo, made here

percy.on("sound", () => {
  const ctx = new AudioContext();
  const coo = (from: number, length: number, high: number) => {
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
    // A pigeon's r: a quick shake of the volume.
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

const calm = matchMedia("(prefers-reduced-motion: reduce)");
calm.addEventListener("change", () => percy.send({ t: "calm", on: calm.matches }));
percy.send({ t: "calm", on: calm.matches });
percy.send({ t: "ready" });

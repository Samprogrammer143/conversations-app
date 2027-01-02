// Percy's window: a small, clear one that moves with him, never takes the keyboard and lets
// clicks through everywhere but on him. What he shows comes from src/pet (state, director).
// Nothing in here may reach the app: every call and timer is caught, his page is a process of
// its own, and after three crashes in ten minutes he stays away until the next start.

import path from "node:path";
import { app, BrowserWindow, ipcMain, nativeTheme, screen } from "electron";
import { demoSteps } from "../../pet/demo.ts";
import { Director } from "../../pet/director.ts";
import { LINE_ROOM, WINDOW_W, type FromPage, type MenuItem, type ToPage } from "../../pet/messages.ts";
import type { PetHidden, PetSettings } from "../../pet/settings.ts";
import { Mind, NO_FACTS, SHOW_ALL, Turns, type Facts, type StateName, type View } from "../../pet/state.ts";
import { chosenScreen, groundOf, screenAt, stageSize, Walker, type Screen } from "../../pet/walk.ts";
import { WindowsFeed, type WindowsState } from "./windows.ts";

export interface PetDeps {
  /** dist/, where his page and its bridge are. */
  dist: string;
  /** Opens a chat (null: the app). */
  open: (chat: { ws: string; id: string } | null) => void;
  /** Opens the assistant's chat at a message. */
  openPercy: (ws: string, message: string) => void;
  openSettings: () => void;
  save: (patch: Partial<PetSettings>) => void;
  /** He can be seen, or not (and why), for Settings. */
  hiddenChanged: () => void;
  log: (text: string) => void;
}

const windows = new WeakSet<BrowserWindow>();
/** His windows get none of the app's events: those carry the chats' text. */
export const isPetWindow = (w: BrowserWindow) => windows.has(w);

const MENU = { width: 220 + 40, height: 122 + 40 };
const REST_MS = 2000;
const CRASHES = 3;
const CRASH_MS = 10 * 60_000;
const SNOOZE_MS = 60 * 60_000;
const RAISE_MS = 2000;

export class Pet {
  private win: BrowserWindow | null = null;
  private menu: BrowserWindow | null = null;
  private ready = false;
  private director: Director | null = null;
  private mind = new Mind();
  private turns = new Turns();
  private facts: Facts = NO_FACTS;
  /** The real ones, while the demo shows its own. */
  private real: Facts = NO_FACTS;
  private settings: PetSettings | null = null;
  /** This copy of the app is the one that shows him. */
  private mine = true;
  private windowsState: WindowsState | null = null;
  private helper: WindowsFeed;
  private timer: NodeJS.Timeout | null = null;
  private lookTimer: NodeJS.Timeout | null = null;
  private lineTimer: NodeJS.Timeout | null = null;
  private lastTick = 0;
  private over = false;
  private through: boolean | null = null;
  private line = false;
  /** Less motion: Windows' animations are off. (Do Not Disturb only silences him.) */
  private calm = false;
  private raiser: NodeJS.Timeout | null = null;
  private sent = "";
  private placed = "";
  private crashes: number[] = [];
  private restUntil = 0;
  /** He crashed too often in this copy of the app. */
  gaveUp = false;
  private overTimer: NodeJS.Timeout | null = null;
  private lastState: StateName | null = null;
  private demoRun: { step: number; from: number; at: number; names: string[]; timer: NodeJS.Timeout | null; ms: number } | null = null;

  constructor(private deps: PetDeps) {
    this.helper = new WindowsFeed((s) => this.guard("windows", () => this.onWindows(s)), deps.log, app.isPackaged ? null : (process.env.PIGEON_TEST_WINDOWS_STATE ?? null));
    ipcMain.on("pet", (e, m: FromPage) => this.guard("page", () => this.onPage(e.sender, m)));
    const moved = () => this.guard("screens", () => this.replace());
    for (const ev of ["display-added", "display-removed", "display-metrics-changed"] as const) screen.on(ev as "display-added", moved);
    // (A change of theme reaches his page by itself; the menu closes, as Windows' own do.)
    nativeTheme.on("updated", () => this.guard("theme", () => this.closeMenu()));
  }

  // ---------------------------------------------------------------- from the app

  apply(s: PetSettings, mine: boolean) {
    this.guard("settings", () => {
      const before = this.settings;
      this.settings = s;
      this.mine = mine;
      this.refresh();
      if (before && (before.size !== s.size || before.screen !== s.screen)) this.replace(before.screen !== s.screen);
      if (before && before.shares !== s.shares) this.protect();
      this.look();
    });
  }

  news(f: Facts) {
    this.guard("facts", () => {
      this.real = f;
      if (this.demoRun) return;
      this.facts = f;
      this.look();
    });
  }

  /** Every state, one after the other, `ms` each: whatever the settings are, and in screenshots too. */
  demo(ms: number) {
    this.guard("demo", () => {
      this.endDemo();
      this.gaveUp = false;
      this.mind = new Mind();
      this.demoRun = { step: -1, from: Date.now(), at: Date.now(), names: [], timer: null, ms };
      this.refresh();
      this.protect();
      if (this.ready) this.nextDemo();
    });
  }

  stop() {
    this.guard("stop", () => {
      this.endDemo();
      this.settings = null;
      this.refresh();
    });
  }

  /** You asked him for quiet, until then. */
  private get snoozing(): number | null {
    const until = this.demoRun ? null : this.settings?.snoozeUntil;
    return until && until > Date.now() ? until : null;
  }
  get hidden(): PetHidden {
    const s = this.settings;
    if (!s?.on || this.demoRun) return null;
    if (this.gaveUp) return "crashed";
    if (this.windowsState?.fullscreen) return "fullscreen";
    if (this.snoozing) return "snoozed";
    return null;
  }

  private calmChanged() {
    const w = this.director?.walker;
    if (!w || w.calm === this.calm) return;
    w.calm = this.calm;
    if (w.calm && w.move !== "held") w.land();
    if (this.ready) this.tick();
  }

  private screens(): Screen[] {
    const main = screen.getPrimaryDisplay().id;
    const gaps = (this.windowsState?.gaps ?? []).map((g) => screen.screenToDipRect(null, g));
    return screen.getAllDisplays().map((d) => {
      const b = d.bounds;
      const gap = gaps.find((g) => g.x >= b.x - 1 && g.x < b.x + b.width && g.y >= b.y && g.y < b.y + b.height);
      return { id: d.id, bounds: b, work: d.workArea, scale: d.scaleFactor, primary: d.id === main, ...(gap ? { gap } : {}) };
    });
  }

  // ---------------------------------------------------------------- there or not

  private guard(what: string, f: () => void) {
    try {
      f();
    } catch (e) {
      try {
        this.deps.log(`${what}: ${(e as Error).stack ?? e}`);
        this.crashed(what);
      } catch {}
    }
  }

  private crashed(what: string) {
    const now = Date.now();
    this.crashes = [...this.crashes.filter((t) => now - t < CRASH_MS), now];
    this.close();
    if (this.crashes.length >= CRASHES) {
      this.gaveUp = true;
      this.endDemo();
      this.helper.stop();
      this.deps.log(`${this.crashes.length} crashes in ten minutes (${what}): he stays away until the next start`);
      this.deps.hiddenChanged();
      return;
    }
    // A moment's rest, whatever news comes in meanwhile.
    this.restUntil = now + REST_MS;
    setTimeout(() => this.guard("again", () => this.refresh()), REST_MS + 50).unref();
  }

  private lastHidden: PetHidden = null;
  private helperAt = 0;
  /** Where he stood before he was hidden. */
  private lastPlace: { screen: number; x: number } | null = null;
  private snoozeTimer: NodeJS.Timeout | null = null;
  /** Makes him, shows him, hides him or takes him away, as things are now. */
  private refresh() {
    const s = this.settings;
    const wanted = !!this.demoRun || (!!s?.on && this.mine && !this.gaveUp);
    if (this.snoozeTimer) clearTimeout(this.snoozeTimer);
    this.snoozeTimer = null;
    if (wanted && s?.on && this.mine) {
      if (!this.helperAt) this.helperAt = Date.now();
      this.helper.start();
    } else {
      this.helper.stop();
      this.helperAt = 0;
      this.windowsState = null;
    }
    const hidden = this.hidden;
    if (hidden === "snoozed") this.snoozeTimer = setTimeout(() => this.guard("snooze", () => (this.refresh(), this.look())), Math.min(s!.snoozeUntil! - Date.now() + 50, 2 ** 31 - 1));
    if (hidden !== this.lastHidden) {
      this.lastHidden = hidden;
      this.deps.hiddenChanged();
    }
    if (!wanted || (hidden && hidden !== "snoozed") || Date.now() < this.restUntil) return this.close();
    // He waits for Windows to say whether something is on the whole screen (four seconds at most).
    if (!this.demoRun && !this.windowsState && Date.now() - this.helperAt < 4000) {
      if (this.snoozeTimer) clearTimeout(this.snoozeTimer);
      this.snoozeTimer = setTimeout(() => this.guard("windows", () => this.refresh()), 4100);
      return;
    }
    if (!this.win) this.make();
  }

  private make() {
    const at = this.home();
    if (!at) return;
    const size = this.size(at.scale);
    this.director = new Director(new Walker(groundOf(at, this.sizeName), stageSize(this.sizeName, at.scale).width, this.lastPlace?.screen === at.id ? this.lastPlace.x : undefined));
    this.director.walker.calm = this.calm;
    const win = new BrowserWindow({
      ...size,
      show: false,
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      closable: true,
      focusable: false,
      skipTaskbar: true,
      hasShadow: false,
      roundedCorners: false,
      title: "Percy",
      webPreferences: { preload: path.join(this.deps.dist, "preload", "pet.cjs"), sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false, autoplayPolicy: "no-user-gesture-required" },
    });
    windows.add(win);
    this.win = win;
    this.ready = false;
    this.sent = this.placed = "";
    this.over = this.line = false;
    this.through = null;
    win.setAlwaysOnTop(true, "screen-saver");
    // The taskbar comes to the front of everything when it is used, and he stands in it. The helper
    // (windows.ts) puts him back at once; this is for when it can't run.
    this.raiser = setInterval(() => this.guard("raise", () => {
      if (this.ready && this.director?.walker.ground.inside && !this.menu && !win.isDestroyed()) win.moveTop();
    }), RAISE_MS);
    this.letThrough(true);
    this.protect();
    this.lock(win);
    win.webContents.on("render-process-gone", (_e, d) => {
      if (this.win === win && d.reason !== "clean-exit") this.guard("page", () => (this.deps.log(`his page went away (${d.reason})`), this.crashed("page")));
    });
    win.on("closed", () => {
      if (this.win === win) this.close();
    });
    void win.loadFile(path.join(this.deps.dist, "pet", "index.html")).catch((e: Error) => {
      if (this.win === win) this.guard("page", () => (this.deps.log(`his page didn't load: ${e.message}`), this.crashed("page")));
    });
  }

  private lock(win: BrowserWindow) {
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (e) => e.preventDefault());
  }

  private close() {
    for (const t of [this.timer, this.lookTimer, this.lineTimer, this.overTimer]) if (t) clearTimeout(t);
    this.timer = this.lookTimer = this.lineTimer = this.overTimer = null;
    if (this.raiser) clearInterval(this.raiser);
    this.raiser = null;
    this.closeMenu();
    const w = this.win;
    this.win = null;
    if (this.director) this.lastPlace = { screen: this.director.walker.ground.screen, x: this.director.walker.x };
    this.director = null;
    this.ready = false;
    if (w && !w.isDestroyed()) w.destroy();
  }

  /** Screenshots, recordings and screen shares leave him out, unless you want him in them. */
  private protect() {
    for (const w of [this.win, this.menu]) if (w && !w.isDestroyed()) w.setContentProtection(!this.demoRun && !this.settings?.shares);
  }

  private onWindows(s: WindowsState) {
    const before = this.windowsState;
    this.windowsState = s;
    this.refresh();
    if (before && JSON.stringify(before.gaps) !== JSON.stringify(s.gaps)) this.replace();
    // Explorer started again: its new taskbar is above him, and may be elsewhere.
    if (before && before.taskbar !== s.taskbar && this.win) {
      this.win.setAlwaysOnTop(true, "screen-saver");
      this.win.moveTop();
      this.replace();
    }
  }

  // ---------------------------------------------------------------- where

  private get sizeName() {
    return this.settings?.size ?? "small";
  }
  private home() {
    return chosenScreen(this.screens(), this.settings?.screen ?? null);
  }
  private size(scale: number) {
    const s = stageSize(this.sizeName, scale);
    return { width: Math.max(WINDOW_W, s.width), height: s.height + LINE_ROOM };
  }
  private scaleHere() {
    const all = this.screens();
    return (all.find((s) => s.id === this.director?.walker.ground.screen) ?? this.home())?.scale ?? 1;
  }

  /** The screens, the taskbar or his size changed. `home`: back to the screen chosen in Settings. */
  private replace(home = false) {
    const d = this.director;
    if (!d) return this.refresh();
    const all = this.screens();
    const at = (home ? null : all.find((s) => s.id === d.walker.ground.screen)) ?? this.home();
    if (!at) return;
    d.walker.place(groundOf(at, this.sizeName), stageSize(this.sizeName, at.scale).width);
    this.draw();
  }

  private place() {
    const w = this.win;
    const d = this.director;
    if (!w || w.isDestroyed() || !d) return;
    const b = d.walker.bounds(this.size(this.scaleHere()));
    const key = JSON.stringify(b);
    if (key === this.placed) return;
    this.placed = key;
    // (setBounds, never setPosition: at 125% or 150% that lets the window grow a little each time.)
    w.setBounds(b);
  }

  // ---------------------------------------------------------------- what

  private demoClock() {
    const r = this.demoRun!;
    return r.from + (Date.now() - r.at);
  }
  private look() {
    if (!this.director || !this.ready) return;
    if (this.lookTimer) clearTimeout(this.lookTimer);
    this.lookTimer = null;
    const now = this.demoRun ? this.demoClock() : Date.now();
    const quiet = this.snoozing;
    const v = quiet ? this.mind.snoozed(quiet) : this.mind.look(this.facts, this.demoRun ? SHOW_ALL : this.settings!.show, now, this.turns.opened);
    this.turns.see(v.chats);
    this.director.show(v, Date.now());
    if (v.until !== null) this.lookTimer = setTimeout(() => this.guard("look", () => this.look()), Math.min(Math.max(20, v.until - now), 2 ** 31 - 1));
    this.sound(v);
    this.tickSoon(0);
  }

  private sound(v: View) {
    const entered = v.state !== this.lastState;
    this.lastState = v.state;
    if (entered && this.settings?.sounds && !this.demoRun && !this.windowsState?.dnd && (v.state === "needs-you" || v.state === "finished")) this.win?.webContents.send("pet:sound", v.state);
  }

  private tickSoon(ms: number | null) {
    if (this.timer) clearTimeout(this.timer);
    this.timer = ms === null ? null : setTimeout(() => this.guard("tick", () => this.tick()), ms);
  }

  private tick() {
    const d = this.director;
    if (!d || !this.ready) return;
    const now = Date.now();
    const c = screen.getCursorScreenPoint();
    const w = d.walker;
    if (w.move === "held") this.follow(c);
    // (After standing still a while the first step is a short one.)
    d.tick(w.moving ? now - this.lastTick : 0, now, { x: c.x - w.x, y: c.y - w.ground.y });
    this.lastTick = now;
    this.draw();
    this.tickSoon(d.wait(now));
  }

  private draw() {
    const d = this.director;
    const win = this.win;
    if (!d || !win || win.isDestroyed() || !this.ready) return;
    this.place();
    const b = win.getBounds();
    const g = d.walker.ground;
    const m: ToPage = {
      scene: d.scene(),
      size: this.sizeName,
      still: this.calm,
      line: this.line && !this.menu && d.walker.move !== "held" ? (d.view?.line ?? null) : null,
      room: { left: Math.max(4, g.left - b.x + 4), right: Math.min(b.width - 4, g.right - b.x - 4) },
    };
    const key = JSON.stringify(m);
    if (key === this.sent) return;
    this.sent = key;
    win.webContents.send("pet:scene", m);
  }

  // ---------------------------------------------------------------- the cursor

  private letThrough(on: boolean) {
    if (this.through === on || !this.win) return;
    this.through = on;
    // forward: the page still hears where the cursor is, and says when it is on him.
    this.win.setIgnoreMouseEvents(on, { forward: true });
  }

  private onPage(from: Electron.WebContents, m: FromPage) {
    if (this.menu && !this.menu.isDestroyed() && from === this.menu.webContents) return this.onMenu(m);
    const d = this.director;
    if (!d || !this.win || this.win.isDestroyed() || from !== this.win.webContents || !m) return;
    switch (m.t) {
      case "calm":
        this.calm = m.on === true;
        return this.calmChanged();
      case "ready":
        this.ready = true;
        if (this.demoRun) this.nextDemo();
        else this.look();
        this.tick();
        this.win.showInactive();
        return;
      case "over":
        // (His page only hears a cursor inside the window: it may be long gone when he lands there.)
        if (m.on === true && !this.cursorHere()) return this.win.webContents.send("pet:gone");
        this.watchCursor(m.on === true);
        this.over = d.hovered = m.on === true;
        this.letThrough(!this.over);
        if (this.over && d.walker.move === "walk") d.walker.stop();
        if (this.lineTimer) clearTimeout(this.lineTimer);
        this.lineTimer = null;
        if (this.over) this.lineTimer = setTimeout(() => this.guard("line", () => ((this.line = true), this.draw())), 250);
        else this.line = false;
        return this.tick();
      case "lift":
        this.poke();
        this.follow(screen.getCursorScreenPoint());
        return this.tick();
      case "drop": {
        const all = this.screens();
        const at = screenAt(all, screen.getCursorScreenPoint().x, screen.getCursorScreenPoint().y);
        if (at) d.walker.drop(groundOf(at, this.sizeName));
        this.placed = "";
        this.lastTick = Date.now();
        d.walker.place(d.walker.ground, stageSize(this.sizeName, this.scaleHere()).width);
        // What he showed goes on where he lands.
        return this.look();
      }
      case "click":
        this.poke();
        return this.openShown();
      case "menu":
        return this.showMenu();
    }
  }

  private cursorHere() {
    const c = screen.getCursorScreenPoint();
    const b = this.win!.getBounds();
    return c.x >= b.x - 1 && c.y >= b.y - 1 && c.x <= b.x + b.width && c.y <= b.y + b.height;
  }
  /** While the cursor is on him: has it left without his page hearing of it? */
  private watchCursor(on: boolean) {
    if (this.overTimer) clearTimeout(this.overTimer);
    this.overTimer = !on
      ? null
      : setTimeout(
          () =>
            this.guard("cursor", () => {
              if (!this.win || !this.over) return;
              if (this.director?.walker.move !== "held" && !this.cursorHere()) this.win.webContents.send("pet:gone");
              this.watchCursor(true);
            }),
          500,
        );
  }

  private poke() {
    this.mind.poke(this.demoRun ? this.demoClock() : Date.now());
    this.look();
  }

  /** Held by the back: the cursor is a little above his middle. */
  private follow(c: { x: number; y: number }) {
    const w = this.director!.walker;
    this.director!.pickUp(c.x, w.ground.y - c.y - Math.round(stageSize(this.sizeName, this.scaleHere()).height * 0.42));
  }

  private openShown() {
    const chat = this.turns.next(this.director?.view?.chats ?? []);
    if (this.demoRun) return;
    const m = this.director?.view?.message;
    if (m) this.deps.openPercy(m.ws, m.id);
    else this.deps.open(chat);
    // The next one that needs you, if there is one.
    this.look();
  }

  // ---------------------------------------------------------------- the menu

  private showMenu() {
    const win = this.win;
    const d = this.director;
    if (!win || !d || this.menu) return;
    const area = (this.screens().find((s) => s.id === d.walker.ground.screen) ?? this.home())!.work;
    const top = d.walker.ground.y - stageSize(this.sizeName, this.scaleHere()).height;
    const x = Math.round(Math.max(area.x, Math.min(area.x + area.width - MENU.width, d.walker.x - MENU.width / 2)));
    const menu = new BrowserWindow({
      ...MENU,
      x,
      y: Math.round(Math.max(area.y, top - MENU.height + 36)),
      show: false,
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      skipTaskbar: true,
      hasShadow: false,
      title: "Percy",
      webPreferences: { preload: path.join(this.deps.dist, "preload", "pet.cjs"), sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false },
    });
    windows.add(menu);
    this.menu = menu;
    this.protect();
    this.lock(menu);
    menu.setAlwaysOnTop(true, "screen-saver");
    menu.on("blur", () => this.guard("menu", () => this.closeMenu()));
    menu.on("closed", () => {
      if (this.menu === menu) this.menu = null;
    });
    const items: MenuItem[] = [
      { id: "open", label: d.view?.message ? "Open message" : d.view?.chats.length ? "Open chat" : "Open Pigeon", icon: "message-square" },
      this.snoozing ? { id: "wake", label: "Wake him", icon: "moon" } : { id: "snooze", label: "Snooze for an hour", icon: "moon" },
      { id: "hide", label: "Hide Percy", icon: "eye" },
      { id: "settings", label: "Settings", icon: "settings" },
    ];
    void menu.loadFile(path.join(this.deps.dist, "pet", "index.html")).then(
      () =>
        this.guard("menu", () => {
          if (this.menu !== menu || menu.isDestroyed()) return;
          menu.webContents.send("pet:menu", items);
          menu.show();
        }),
      () => this.closeMenu(),
    );
    this.draw();
  }

  private closeMenu() {
    const m = this.menu;
    this.menu = null;
    if (m && !m.isDestroyed()) m.destroy();
  }

  private onMenu(m: FromPage) {
    if (m?.t !== "pick" && m?.t !== "close") return;
    this.closeMenu();
    if (m.t !== "pick") return;
    if (this.demoRun) {
      if (m.id !== "open") this.endDemo();
      return;
    }
    if (m.id === "open") this.openShown();
    else if (m.id === "snooze") this.deps.save({ snoozeUntil: Date.now() + SNOOZE_MS });
    else if (m.id === "wake") this.deps.save({ snoozeUntil: null });
    else if (m.id === "hide") this.deps.save({ on: false });
    else if (m.id === "settings") this.deps.openSettings();
  }

  // ---------------------------------------------------------------- the demo

  private nextDemo() {
    const r = this.demoRun;
    if (!r) return;
    const started = new Map<string, number>();
    const next = r.step + 1;
    // The demo's clock starts at noon, so he isn't asleep because it is night.
    const noon = new Date(new Date().setHours(12, 0, 0, 0)).getTime();
    if (r.step < 0) Object.assign(r, { from: noon, at: Date.now() });
    const steps = demoSteps((name) => started.get(name) ?? this.demoClock(), noon);
    const s = steps[next];
    if (!s) {
      this.deps.log("the demo is over");
      return this.endDemo();
    }
    r.step = next;
    if (s.skip) r.from += s.skip;
    this.facts = s.facts;
    this.deps.log(`demo: ${s.name}`);
    if (this.win) this.win.setTitle(`Percy · ${s.name}`);
    r.timer = setTimeout(() => this.guard("demo", () => this.nextDemo()), r.ms * (s.times ?? 1));
    this.look();
  }

  private endDemo() {
    const r = this.demoRun;
    if (!r) return;
    if (r.timer) clearTimeout(r.timer);
    this.demoRun = null;
    this.facts = this.real;
    this.mind = new Mind();
    this.lastState = null;
    this.protect();
    this.refresh();
    this.deps.hiddenChanged();
    this.look();
  }
}

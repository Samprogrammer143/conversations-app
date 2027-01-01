// App settings, kept in the app's data folder (never synced: some are per PC).
import fs from "node:fs";
import path from "node:path";
import { EventEmitter } from "node:events";
import type { Settings } from "../shared/types";
import type { Protector } from "./browser/vault";
import { appDataDir } from "./paths";
import { isModelName, isStartingMode } from "./validate";

export const DEFAULT_SETTINGS: Settings = {
  theme: "system",
  windowMaterial: "mica",
  syncAutomatically: true,
  checkWhileOpenSeconds: 30,
  checkFromTraySeconds: 300,
  uploadDelay: "after-quiet",
  keepResumeUpToDate: true,
  startAtLogin: true,
  showArchived: false,
  defaultModel: null,
  defaultPermissionMode: "default",
  switchOnLimit: true,
  carryOnAtReset: true,
  sortNewChats: true,
  switchHandover: "whole",
  goalTokenBudget: 5_000_000,
  shareInstructions: true,
  shareTools: true,
  agentsStartModels: true,
  agentsStartClaude: true,
  agentsStartOpenAI: true,
  agentsStartGoogle: true,
  folders: {},
  projects: [],
  projectNames: {},
  welcomed: false,
  termsAcceptedAt: null,
  storeSetupDone: false,
  removeOther: false,
};

const isBool = (v: unknown) => typeof v === "boolean";
const isInt = (v: unknown, min: number, max: number) => typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;

/** Project id -> absolute folder on this PC. */
function isFolders(v: unknown): boolean {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const entries = Object.entries(v as Record<string, unknown>);
  return entries.length <= 1000 && entries.every(([k, p]) => k.length > 0 && k.length <= 400 && typeof p === "string" && p.length <= 1000 && path.isAbsolute(p));
}

const isId = (v: unknown) => typeof v === "string" && v.length > 0 && v.length <= 400;

/** Project id -> the name it was given. */
function isNames(v: unknown): boolean {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const entries = Object.entries(v as Record<string, unknown>);
  return entries.length <= 1000 && entries.every(([k, n]) => isId(k) && typeof n === "string" && n.length > 0 && n.length <= 80);
}

// What each setting accepts. A setting not listed here can't be set from the window.
const CHECKS: { [K in keyof Settings]: (v: unknown) => boolean } = {
  theme: (v) => v === "system" || v === "light" || v === "dark",
  windowMaterial: (v) => v === "mica" || v === "solid",
  syncAutomatically: isBool,
  checkWhileOpenSeconds: (v) => isInt(v, 10, 3600),
  checkFromTraySeconds: (v) => isInt(v, 30, 86_400),
  uploadDelay: (v) => v === "after-quiet" || v === "fast",
  keepResumeUpToDate: isBool,
  startAtLogin: isBool,
  showArchived: isBool,
  defaultModel: (v) => v === null || isModelName(v),
  defaultPermissionMode: isStartingMode,
  switchOnLimit: isBool,
  carryOnAtReset: isBool,
  sortNewChats: isBool,
  switchHandover: (v: unknown) => v === "whole" || v === "handoff" || v === "ask",
  goalTokenBudget: (v: unknown) => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 1_000_000_000,
  shareInstructions: isBool,
  shareTools: isBool,
  agentsStartModels: isBool,
  agentsStartClaude: isBool,
  agentsStartOpenAI: isBool,
  agentsStartGoogle: isBool,
  folders: isFolders,
  projects: (v) => Array.isArray(v) && v.length <= 1000 && v.every(isId),
  projectNames: isNames,
  welcomed: isBool,
  storeSetupDone: isBool,
  removeOther: isBool,
  // Set by the welcome screen's "I accept" (app:finishWelcome); kept as a date.
  termsAcceptedAt: (v) => v === null || (typeof v === "string" && v.length <= 40 && !Number.isNaN(Date.parse(v))),
};

/** The known, well-formed part of a settings change from the window, and the names of what was refused. */
export function sanitizeSettingsPatch(patch: unknown): { patch: Partial<Settings>; rejected: string[] } {
  const out: Record<string, unknown> = {};
  const rejected: string[] = [];
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) return { patch: {}, rejected: ["(not an object)"] };
  for (const [k, v] of Object.entries(patch as Record<string, unknown>)) {
    const check = (CHECKS as Record<string, (v: unknown) => boolean>)[k];
    if (check && Object.prototype.hasOwnProperty.call(CHECKS, k) && check(v)) out[k] = k === "folders" ? { ...(v as Record<string, string>) } : v;
    else rejected.push(k);
  }
  return { patch: out as Partial<Settings>, rejected };
}

export class SettingsStore extends EventEmitter {
  private value: Settings = { ...DEFAULT_SETTINGS };
  private file = "";
  private lock?: Protector;
  private confirmation?: string;

  // This receipt stays in this workspace on this PC. A raw settings patch or
  // project file can't opt in. No receipt is exposed to windows or the phone.
  private receipt() {
    return "Pigeon: bypass for personal new chats\n" + this.file;
  }

  load(lock?: Protector, file = path.join(appDataDir(), "settings.json")): Settings {
    this.file = file;
    this.lock = lock;
    this.confirmation = undefined;
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, "utf8"));
      // A hand-edited or older file keeps only what is still valid.
      this.value = { ...DEFAULT_SETTINGS, ...sanitizeSettingsPatch(raw).patch };
      try {
        const saved = raw.bypassConfirmation;
        if (typeof saved === "string" && saved.length < 16384 && lock?.available() && lock.decrypt(Buffer.from(saved, "base64")) === this.receipt()) {
          this.confirmation = saved;
          this.value = { ...this.value, bypassNewChats: true };
        }
      } catch {
        // Another PC, or protection unavailable. Keep the ordinary mode.
      }
    } catch {
      this.value = { ...DEFAULT_SETTINGS };
    }
    return this.value;
  }

  get(): Settings {
    return this.value;
  }

  set(patch: Partial<Settings>): Settings {
    // Picking even the same ordinary mode switches bypass off.
    return this.write(patch, patch.defaultPermissionMode ? undefined : this.confirmation);
  }

  /** Called only by the Settings window's dedicated confirmation handler. */
  confirmBypass(): Settings {
    if (!this.lock?.available()) throw new Error("Secure storage is unavailable");
    return this.write({}, this.lock.encrypt(this.receipt()).toString("base64"));
  }

  private write(patch: Partial<Settings>, confirmation?: string): Settings {
    const { bypassNewChats: _, ...next } = { ...this.value, ...patch };
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ ...next, bypassConfirmation: confirmation }, null, 2));
    fs.renameSync(tmp, this.file);
    this.confirmation = confirmation;
    this.value = confirmation ? { ...next, bypassNewChats: true } : next;
    this.emit("change", this.value, patch);
    return this.value;
  }
}

export const settings = new SettingsStore();

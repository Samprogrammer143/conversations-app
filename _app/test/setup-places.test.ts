import { describe, expect, it } from "vitest";
import os from "node:os";
import path from "node:path";
import { placeOf, planPlaces, syncedBy, tooWide } from "../src/main/follow/places";
import { because, cleanRemote } from "../src/main/setup/leftover-projects";

const home = path.join(os.homedir());
const docs = path.join(home, "Documents");
const env = { OneDrive: path.join(home, "OneDrive") } as NodeJS.ProcessEnv;

describe("where projects go", () => {
  it("is the same place under your own folder", () => {
    expect(placeOf(path.join(docs, "Work", "web"), home, env)).toEqual(["Documents", "Work", "web"]);
    expect(placeOf(path.join(home, "OneDrive", "Documents", "web"), home, env)).toEqual(["Documents", "web"]);
    expect(placeOf(path.resolve("/elsewhere/web"), home, env)).toBeNull();
  });
  it("never gives two projects one folder, nor one inside another", () => {
    const m = planPlaces([{ id: "a", name: "web", place: ["Work", "web"] }, { id: "b", name: "web", place: ["Work", "WEB"] }, { id: "c", name: "in", place: ["Work", "web", "in"] }], { home, documents: docs, env });
    expect(m.get("a")).toBe(path.join(home, "Work", "web"));
    expect(m.get("b")).toBe(path.join(home, "Work", "WEB 2"));
    expect(path.relative(m.get("a")!, m.get("c")!).startsWith("..")).toBe(true);
  });
  it("keeps out of OneDrive, and ignores places another PC made up", () => {
    const m = planPlaces([{ id: "a", name: "web", place: ["Documents", "web"] }, { id: "b", name: "x", place: ["..", "..", "Windows"] }], { home, documents: path.join(home, "OneDrive", "Documents"), env });
    expect(m.get("a")).toBe(path.join(home, "Pigeon", "web"));
    expect(m.get("b")).toBe(path.join(home, "Pigeon", "Windows"));
    expect(syncedBy(path.join(home, "OneDrive", "x"), env)).toBe("OneDrive");
    expect(syncedBy(path.join(home, "Dropbox", "x"), env)).toBe("Dropbox");
  });
  it("one folder for all", () => {
    const m = planPlaces([{ id: "a", name: "web", place: ["Work", "web"] }], { home, documents: docs, env, into: path.join(home, "Code") });
    expect(m.get("a")).toBe(path.join(home, "Code", "web"));
  });
  it("knows folders that are more than a project", () => {
    for (const p of [home, path.dirname(home), docs, path.join(home, "OneDrive", "Documents"), path.join(home, ".ssh"), path.join(home, "AppData", "Local", "x")]) expect(tooWide(p, home)).toBe(true);
    expect(tooWide(path.join(docs, "web"), home)).toBe(false);
  });
});

it("says why a download failed, and keeps sign-ins out", () => {
  expect(because("fatal: Could not resolve host: github.com")).toBe("offline");
  expect(because("remote: Repository not found.")).toBe("gone");
  expect(because("error: invalid path 'a:b'")).toBe("names");
  expect(because("EBUSY rename")).toBe("blocked");
  expect(cleanRemote("https://me:secret@github.com/a/b.git")).toBe("https://github.com/a/b.git");
});

// The real Claude on made-up lists (costs a little of your plan): TIDY_REAL=1 npx vitest run test/tidy.real.test.ts
import path from "node:path";
import { describe, expect, it } from "vitest";
import { claudeInstall } from "../src/main/claude";
import { loadSdk } from "../src/main/chat/sdk";
import { SYSTEM, planFrom, tidyAsk, type TidyChat, type TidyProject } from "../src/main/tidy";
import { askClaude } from "../src/main/tidy-claude";

const day = (n: number) => new Date(Date.now() - n * 86400_000).toISOString();
let n = 0;
const list = (id: string, chats: [string, string, number][]): TidyChat[] => chats.map(([title, began, ago]) => ({ id: `c${++n}`, title, began, projectId: id || null, lastAt: day(ago) }));
const P = (id: string, label: string, folder: string): TidyProject => ({ id, label, folder, group: null });

describe.skipIf(!process.env.TIDY_REAL)("the real Claude", () => {
  it("a bakery owner's messy list", async () => {
    await loadSdk(path.resolve(import.meta.dirname, ".."));
    const projects = [P("site", "crumbandco", "Documents\\Web\\crumbandco"), P("sync", "claude-conversations", "Documents\\claude-conversations"), P("site2", "crumbandco-old-copy", "Desktop\\crumbandco-old-copy"), P("thesis", "University Work", "Documents\\University Work"), P("bridge", "bridgepartsforprint", "Desktop\\bridgepartsforprint"), P("bridge2", "CAD files for truss", "Downloads\\CAD files for truss"), P("quiz", "pubquiz", "Documents\\pubquiz"), P("lock", "screenlock test", "Desktop\\screenlock test"), P("app", "Ovenly", "Documents\\Apps\\Ovenly")];
    const chats = [
      ...list("site", [["Checkout page fails on phones", "The checkout button does nothing on my phone", 1], ["Christmas hamper page", "Make a page for the hampers", 3], ["Google reviews on the home page", "Show our reviews", 9], ["Delivery areas map", "Add a map", 15]]),
      ...list("sync", [["Fix the oven timer app's alarm", "In Ovenly the alarm is silent when the phone is locked", 2]]),
      ...list("site2", [["Change the opening hours", "Put the new hours on the bakery site", 200]]),
      ...list("thesis", [["Truss load table", "Work out the loads for my model bridge coursework", 12]]),
      ...list("bridge", [["Split the truss for the printer", "The bridge part is too long for the print bed", 10]]),
      ...list("bridge2", [["Hole size for M4 bolts", "What hole should the truss joints have for M4", 11]]),
      ...list("quiz", [["Thirty questions about the 90s", "Write a pub quiz", 260]]),
      ...list("lock", [["Does this lock the screen", "test", 310]]),
      ...list("app", [["Ovenly: two timers at once", "Let me run two timers", 1], ["Ovenly icon", "Make an icon", 5], ["Ovenly in the Play Store", "What do I need to publish it", 6]]),
      ...list("", [["Hamper prices", "Work out what to charge for the hampers on the site", 4], ["Timer sound files", "Find me a softer alarm sound for Ovenly", 4], ["What wine goes with duck", "What wine goes with duck", 40]]),
    ];
    const ask = tidyAsk(projects, chats, "all");
    const at = Date.now();
    const r = await askClaude(claudeInstall().path ?? null, SYSTEM, ask.prompt);
    const counts = new Map(projects.map((p) => [p.id, chats.filter((c) => c.projectId === p.id).length]));
    const plan = "text" in r ? planFrom(r.text, ask, "all", counts) : null;
    console.log(Math.round((Date.now() - at) / 1000), "s", JSON.stringify(plan ?? r, null, 1));
    expect(plan).not.toBeNull();
    const goes = plan!.combine.flatMap((c) => c.projects.map((p) => p.id));
    expect(goes).toContain("site2");
    expect(goes.filter((x) => ["thesis", "bridge", "bridge2"].includes(x)).length).toBeGreaterThanOrEqual(2);
    expect(plan!.archive.map((p) => p.id)).toEqual(expect.arrayContaining(["quiz", "lock"]));
    expect([...goes, ...plan!.archive.map((p) => p.id)]).not.toEqual(expect.arrayContaining(["site"]));
    expect(plan!.chats.flatMap((g) => g.chats.map((c) => c.title))).not.toContain("What wine goes with duck");
  }, 330_000);

  it("nearly everything started in one folder", async () => {
    await loadSdk(path.resolve(import.meta.dirname, ".."));
    const projects = [P("site", "crumbandco", "Documents\\Web\\crumbandco"), P("app", "Ovenly", "Documents\\Apps\\Ovenly"), P("uni", "University Work", "Documents\\University Work")];
    const right = ["Checkout page fails on phones", "Christmas hamper page", "Google reviews on the home page", "Google Ads login", "Outlook puts our emails in junk", "Hamper photos brighter", "Search ranking", "Flour supplier email"];
    const chats = [
      ...list("site", [...right.map((t, i): [string, string, number] => [t, `${t}, for the bakery`, i + 1]), ["Bridge CAD project", "Draw the clamps for my bridge test rig in SolidWorks", 12], ["Oven timer sounds twice", "The Ovenly alarm plays twice", 8], ["Browser theme CSS", "Make my browser tabs smaller with custom CSS", 14], ["Half marathon plan", "Make me a 12 week running plan", 9], ["Is this mushroom edible", "Is this mushroom edible", 30]]),
      ...list("app", [["Two timers at once", "Let me run two timers", 1], ["Ovenly icon", "Make an icon", 5]]),
      ...list("uni", [["Lab report on beams", "Check my lab report", 11]]),
      ...list("", [["Physio exercises for my knee", "Build me a weekly plan for my knee before the race", 10], ["Van insurance quotes", "Compare quotes for the delivery van of the bakery", 6], ["Dad's laptop is slow", "Why is this laptop slow", 7], ["Short film script", "Help me write scene one of my short film", 13]]),
    ];
    chats.find((c) => c.title === "Bridge CAD project")!.worked = ["Documents/Uni bridge/CAD (31 files)"];
    const ask = tidyAsk(projects, chats, "all");
    const at = Date.now();
    const r = await askClaude(claudeInstall().path ?? null, SYSTEM, ask.prompt);
    const plan = "text" in r ? planFrom(r.text, ask, "all", new Map(projects.map((p) => [p.id, chats.filter((c) => c.projectId === p.id).length]))) : null;
    const where = new Map(plan!.chats.flatMap((g) => g.chats.map((c) => [c.title, g.projectId ?? g.newName!])));
    console.log(Math.round((Date.now() - at) / 1000), "s", JSON.stringify({ moves: Object.fromEntries(where), rename: plan!.rename, combine: plan!.combine, archive: plan!.archive, groups: plan!.groups }, null, 1));
    expect(where.get("Bridge CAD project")).toBe("uni");
    expect(where.get("Oven timer sounds twice")).toBe("app");
    expect(where.get("Van insurance quotes")).toBe("site");
    for (const t of ["Browser theme CSS", "Half marathon plan", "Short film script"]) expect(where.has(t)).toBe(true);
    expect(where.get("Half marathon plan")).toBe(where.get("Physio exercises for my knee"));
    for (const t of right) expect(where.has(t)).toBe(false);
  }, 330_000);
});

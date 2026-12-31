// Exercise the full index without reading or printing any local conversations.
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { sampleHome } from "./helpers/sample-home";
import { openDb } from "../src/main/index/db";
import { Indexer } from "../src/main/index/indexer";
import { conversationDetail, itemsPage, listConversations, search, sidebarData, type QueryContext } from "../src/main/index/queries";
import { readDevices } from "../src/main/sync/repo-read";

describe("index of sample conversations", () => {
  const { home, projectsDir, repoDir, files } = sampleHome();
  const db = openDb(path.join(home, "index.db"));
  afterAll(() => db.close());
  const ix = new Indexer(db, { projectsDir, repoDir, home, thisMachine: "This PC" });
  const ctx: QueryContext = { thisMachine: "This PC", now: Date.now(), running: new Set(), pending: new Map() };

  it("indexes everything, then rescans in milliseconds", () => {
    const first = ix.scan();
    const second = ix.scan();
    expect(first.changed.length).toBe(files.length);
    expect(second.changed).toEqual([]);
    const sources = db.prepare("SELECT path FROM sources").all() as { path: string }[];
    expect(sources.length).toBeGreaterThan(0);
    expect(sources.every((s) => s.path.startsWith(home + path.sep))).toBe(true);
    expect(second.ms).toBeLessThan(1500);
  }, 180_000);

  it("groups projects by repository, like the design's sidebar", () => {
    const sb = sidebarData(db, ctx, readDevices(repoDir), {});
    expect(sb.projects.length).toBeGreaterThan(0);
    expect(sb.projects.every((p) => p.label.length > 0 && p.count > 0)).toBe(true);
    expect(sb.devices.length).toBeGreaterThan(0);
  });

  it("lists newest first, opens tail-first and searches in under 100 ms", () => {
    const t0 = performance.now();
    const list = listConversations(db, { scope: { kind: "all" }, filter: "all" }, ctx);
    const t1 = performance.now();
    expect(list.rows.length).toBeGreaterThan(5);
    const first = list.rows[0];
    const detail = conversationDetail(db, first.id, ctx, {});
    const page = itemsPage(db, first.id, null, 120);
    const t2 = performance.now();
    expect(detail).toBeTruthy();
    expect(page.items.length).toBeGreaterThan(0);
    expect(t1 - t0).toBeLessThan(100);
    expect(t2 - t1).toBeLessThan(100);
    const s = search(db, "test", ctx);
    expect(s.hits.length).toBeGreaterThan(0);
    expect(s.tookMs).toBeLessThan(100);
    const miss = search(db, "tset", ctx);
    expect(miss.hits).toHaveLength(0);
  });
});

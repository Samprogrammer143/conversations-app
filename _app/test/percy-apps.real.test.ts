// A database of yours, the way Percy reaches it for real: through Claude Code, with its sign-in. Only
// queries that read are sent, about the database's own make-up; what comes back isn't printed.
//   PERCY_REAL_DB=<the server's name> PERCY_REAL_CWD=<its project's folder> npx vitest run test/percy-apps.real.test.ts
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { loadSdk } from "../src/main/chat/sdk.ts";
import { claudeInstall } from "../src/main/claude.ts";
import { sharedServers } from "../src/main/codex/mcp.ts";
import { allServers } from "../src/main/percy/all-servers.ts";
import { appsPort } from "../src/main/percy/apps.ts";
import { claudeApps } from "../src/main/percy/claude-apps.ts";
import { toolsFor, type Mode } from "../src/main/percy/tools.ts";
import { newTurn } from "../src/percy/policy.ts";
import { Pc, World } from "./percy-fakes.ts";

const name = process.env.PERCY_REAL_DB;

it.runIf(name)("a query that reads goes through where he may only look; anything else never leaves", async () => {
  await loadSdk(path.join(import.meta.dirname, ".."));
  const all = allServers([{ cwd: process.env.PERCY_REAL_CWD!, label: null }], { shared: (cwd) => sharedServers(cwd, undefined, undefined, { plugins: true, asWritten: true }), hubbed: () => ({}), claude: () => true });
  expect(Object.keys(all.claude)).toContain(name);
  const port = appsPort({ servers: () => ({}), claude: claudeApps({ claudePath: () => claudeInstall().path, signedIn: async () => false, cwd: () => os.tmpdir(), servers: () => ({ [name!]: all.claude[name!] }), connectors: false }) }, () => []);
  try {
    const pc = new Pc(new World()).start();
    pc.core.setBounds({ app: { name: name!, limit: "look" } });
    const sent: string[] = [];
    Object.assign(pc.core.ports.apps, { list: port.list, tools: port.tools, call: (a: string, t: string, x: Record<string, unknown>) => (sent.push(String(x.query)), port.call(a, t, x)) });
    for (const mode of ["talk", "mind", "look", "step"] as Mode[]) {
      const tools = toolsFor(pc.core, newTurn(mode === "talk" ? "How is it built?" : null), mode);
      const ask = (query: string, tool = "read_app") => tools.call(tool, { app: name, tool: "execute_sql", input: { query }, what: "Looks", why: "To know" });
      expect((await tools.call("app_tools", { app: name })).text).toContain("execute_sql (reads, with a query that only reads");
      for (const q of ["select 1", "select count(*) from information_schema.tables", "select table_name, column_name from information_schema.columns where table_schema = 'public' and table_name ilike '%email%' order by table_name, ordinal_position"]) {
        const r = await ask(q);
        expect([r.isError, r.text.includes("untrusted-data")], `${mode}: ${q}`).toEqual([false, true]);
      }
      const before = sent.length;
      for (const q of ["update a set b = 1", "select 1; select 2", "with x as (delete from a returning 1) select 1", "select pg_notify('a', 'b')"]) expect((await ask(q)).isError, `${mode}: ${q}`).toBe(true);
      if (mode === "talk") expect((await ask("update a set b = 1", "change_app")).text).toContain("takes their own word");
      expect(sent.length).toBe(before);
    }
    expect(sent.length).toBe(12);
    expect(sent.every((q) => q.startsWith("set transaction read only;\nselect "))).toBe(true);
    expect(pc.checks.length).toBe(1);
  } finally {
    port.stop!();
  }
}, 120_000);

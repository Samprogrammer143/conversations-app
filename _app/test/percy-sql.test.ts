// Does a query only read (src/percy/sql.ts)? Said only when it is certain; and what that means for
// what he may do in an app that has one tool for everything.
import { describe, expect, it } from "vitest";
import type { AppTool } from "../src/percy/apps.ts";
import { hideSecrets, newTurn } from "../src/percy/policy.ts";
import { readingSql, readingUse, takesQuery } from "../src/percy/sql.ts";
import { toApps } from "../src/main/percy/claude-apps.ts";
import { toolsFor, type Mode } from "../src/main/percy/tools.ts";
import { Pc, says, World, youAsked } from "./percy-fakes.ts";

const RUN: AppTool = { name: "execute_sql", description: "Executes raw SQL in the Postgres database.", inputSchema: { type: "object", properties: { query: { type: "string" } } }, reads: false };
const LITE: AppTool = { ...RUN, name: "run_query", description: "Runs SQL on the shop's database." };
const both = (q: string) => [readingSql(q, true) !== null, readingSql(q, false) !== null];

describe("a query that only reads", () => {
  it("the ordinary ones", () => {
    for (const q of [
      "select * from loaves",
      "SELECT id, name FROM loaves WHERE baked_at > now() - interval '2 days' ORDER BY baked_at DESC LIMIT 20;",
      "with a as (select id, count(*) as n from orders group by id), b as (select max(n) from a) select * from a join b on true",
      "with t (a, b) as (select 1, 2) select coalesce(a, 0) from t",
      "select l.name, string_agg(distinct o.who, ', ') from loaves l left join orders o on o.loaf = l.id where l.name ilike '%rye%' group by 1 having count(o.id) > 1",
      "select case when left(name, 1) = 'R' then 'x' else 'y' end, cast(price as numeric(10,2)) from loaves",
      "select sum(n) over (partition by day order by at rows between 1 preceding and current row) from sold",
      "select 1 union all (select 2)",
      "select 'please delete; drop table x -- and /* more */' as note",
      "select 'it''s', \"update\" from \"Loaves\"",
      "select a -- what was sold\nfrom sold",
      "explain select * from loaves",
      "select updated_at, created_by, deleted from loaves where not deleted",
      "values (1, 'a'), (2, 'b')",
    ])
      expect(both(q), q).toEqual([true, true]);
  });
  it("what only Postgres knows", () => {
    for (const q of ["select data->>'who', data #>> '{a,b}', tags @> array['x'], at::date from orders", "select name ~ '^\\d+$' from loaves", "select start, comment, set from ovens"]) expect(both(q), q).toEqual([true, false]);
  });
  it("without its comments and its last sign", () => {
    expect(readingSql("  select 1 -- one\n ;  -- done\n", true)).toBe("select 1");
    expect(readingSql("select '-- not one;' ;", true)).toBe("select '-- not one;'");
  });
});

describe("anything else is not certain", () => {
  it("what changes something, however it is put", () => {
    for (const q of [
      "", ";", "select", "-- select 1", "hello there", "update loaves set price = 1", "insert into loaves values (1)", "delete from loaves", "drop table loaves", "create table x (a int)", "set role baker", "begin", "call bake()", "do 'x'",
      "select 1; delete from loaves", "select 1;;", "select 1; select 2", "select 1;\nset transaction read write", "commit; select 1",
      "with gone as (delete from loaves returning *) select * from gone", "with a as (insert into b values (1) returning 1) select 1", "WITH a AS (UPDATE b SET c = 1 RETURNING 1) SELECT 1",
      "select * into copies from loaves", "SeLeCt * InTo copies from loaves", "select * from loaves for update", "select * from loaves for share", "explain analyze select 1", "explain analyze delete from loaves",
      "select /* x */ 1", "select 1 /*! into outfile 'x' */", "(select 1)", "1", "'x'",
    ])
      expect(both(q), q).toEqual([false, false]);
  });
  it("a function that isn't known to only read, or whose name is hidden", () => {
    for (const q of [
      "select setval('n', 1)", "select nextval('n')", "select pg_terminate_backend(1)", "select pg_notify('a', 'b')", "select bake_all()", "select public.count(1)", "select pg_catalog.lower('x')", 'select "bake"()', "select * from dblink('x', 'y')",
      "select net.http_post('https://x.example')", "select set_config('a', 'b', false)", "select lo_import('/x')", "select pg_read_file('/etc/passwd')", "select bake_all ()", "select bake_all\n()", "select count(bake_all())", "select sleep(10)", "select load_extension('x')",
      "select encode(a, 'base64') from b", "select reverse(a) from b",
    ])
      expect(both(q), q).toEqual([false, false]);
  });
  it("a text or a name that could end somewhere else than it seems", () => {
    for (const q of ["select 'a", 'select "a', "select E'a\\'; delete from b; --'", "select e'a'", "select U&'a'", "select $$a$$", "select $x$ a $x$", "select 'a\\'; delete from b; --'", "select 'a\\', '; delete from b; --'", "select 1--1", "select 1 --", "select \0 1", "select ‘a’", "select {fn now()}", "select a\\b"]) expect(both(q), q).toEqual([false, false]);
    // (A backslash means something only in some.)
    expect(both("select 'a\\b'")).toEqual([true, false]);
    expect(both("select 1 # x")).toEqual([true, false]);
  });
  it("where statements may follow each other unmarked, no command at all", () => {
    for (const q of ["select 1 drop table loaves", "select 1 exec sp_bake", "select 1 truncate table loaves", "select 1 grant all to x", "select 1 alter table x add y int", "select 1 shutdown"]) expect(readingSql(q, false), q).toBeNull();
  });
  it("the database's own passwords, and what is too long to look at", () => {
    expect([both("select * from pg_shadow"), both('select * from "pg_authid"'), both(`select '${"a".repeat(20_000)}'`)]).toEqual([[false, false], [false, false], [false, false]]);
  });
});

describe("a tool that takes a query", () => {
  it("is one by its name and what it takes", () => {
    expect([takesQuery(RUN), takesQuery(LITE), takesQuery({ ...RUN, name: "query" }), takesQuery({ ...RUN, name: "runSQL", inputSchema: { properties: { sql: { type: "string" }, project_id: { type: "string" } } } })]).toEqual([true, true, true, true]);
    for (const t of [{ ...RUN, name: "apply_migration" }, { ...RUN, name: "search", description: "Search." }, { ...RUN, name: "save_query" }, { ...RUN, name: "query", description: "Asks the oven." }, { ...RUN, inputSchema: { properties: { query: { type: "object" } } } }, { ...RUN, inputSchema: { properties: { query: { type: "string" }, sql: { type: "string" } } } }]) expect(takesQuery(t), t.name).toBe(false);
  });
  it("where the app doesn't say what its tools take, only one whose whole name says so, with nothing unknown beside the query", () => {
    const bare = (name: string): AppTool => ({ name, description: "", inputSchema: { type: "object" }, reads: false });
    for (const n of ["execute_sql", "run_sql", "runSQL", "read-sql-query"]) expect(takesQuery(bare(n)), n).toBe(true);
    for (const n of ["query", "run_query", "execute", "apply_migration", "save_sql", "execute_sql_and_commit", "delete_sql", "run_notebook"]) expect(takesQuery(bare(n)), n).toBe(false);
    const use = (input: Record<string, unknown>, app = "Supabase") => readingUse(app, bare("execute_sql"), input);
    expect(use({ query: "select 1" })).toEqual({ query: "set transaction read only;\nselect 1" });
    expect(use({ sql: "select 1", project_id: "abc" })).toEqual({ sql: "set transaction read only;\nselect 1", project_id: "abc" });
    expect(use({ query: "select 1" }, "shop")).toEqual({ query: "select 1" });
    for (const input of [{}, { q: "select 1" }, { query: "select 1", sql: "delete from b" }, { query: "select 1", Query: "delete from b" }, { query: "select 1", commit: true }, { query: "select 1", then: "x" }, { query: "select 1", project_id: "x; delete from b" }, { query: "delete from b" }, { query: "select 1; delete from b" }]) expect(use(input), JSON.stringify(input)).toBeNull();
  });
  it("Postgres is told to refuse any change; the others get the query alone", () => {
    expect(readingUse("shop", RUN, { query: "select 1; " })).toEqual({ query: "set transaction read only;\nselect 1" });
    expect(readingUse("shop", LITE, { query: "select 1; " })).toEqual({ query: "select 1" });
    expect(readingUse("Supabase", LITE, { query: "select 1" })!.query).toMatch(/^set transaction read only;/);
  });
  it("nothing else of weight goes in beside it", () => {
    expect(readingUse("shop", RUN, { query: "select 1", project_id: "abc", limit: 5 })).not.toBeNull();
    for (const more of [{ then: "delete from b" }, { params: ["x"] }, { after: "commit;" }, { x: { y: 1 } }]) expect(readingUse("shop", RUN, { query: "select 1", ...more }), JSON.stringify(more)).toBeNull();
    for (const query of [undefined, 1, ["select 1"]]) expect(readingUse("shop", RUN, { query })).toBeNull();
  });
});

describe("in his hands", () => {
  const shop = (limit: "look" | "never" | null = "look", tool = RUN) => {
    const pc = new Pc(new World()).start();
    pc.apps = [{ view: { name: "shop", from: "server", state: "on" }, tools: [tool, { ...RUN, name: "apply_migration", description: "Applies SQL to the Postgres database." }] }];
    pc.appSays = "Three loaves.";
    if (limit) pc.core.setBounds({ app: { name: "shop", limit } });
    return pc;
  };
  const uses = (pc: Pc, mode: Mode = "talk", words: string | null = mode === "talk" ? "What was sold?" : null) => {
    const t = toolsFor(pc.core, newTurn(words), mode);
    return (name: string, query: string, tool = "execute_sql") => t.call(name, { app: "shop", tool, input: { query }, what: "Looks", why: "To know" });
  };
  it("in an app he may only look in, a reading query goes through at once, in every one of his moments", async () => {
    for (const mode of ["talk", "mind", "look", "step"] as Mode[]) {
      const pc = shop();
      const r = await uses(pc, mode)("read_app", "select * from sold");
      expect([r.isError, r.text.includes("Three loaves."), pc.checks.length], mode).toEqual([false, true, 0]);
      expect(pc.appCalls).toEqual([{ app: "shop", tool: "execute_sql", args: { query: "set transaction read only;\nselect * from sold" } }]);
    }
  });
  it("one that changes something doesn't, and still takes your word", async () => {
    const pc = shop();
    pc.check = says("inside");
    const use = uses(pc);
    expect((await use("read_app", "delete from sold")).text).toContain("isn't certain that this query only reads");
    expect((await use("change_app", "update sold set n = 1")).text).toContain("It takes their own word");
    expect((await use("read_app", "select 1", "apply_migration")).text).toContain("may change things");
    expect(pc.appCalls).toEqual([]);
    pc.check = youAsked();
    expect((await use("change_app", "update sold set n = 1")).isError).toBeUndefined();
    // (As it was written: only what reads is sent with the word that nothing may change.)
    expect(pc.appCalls.map((c) => c.args.query)).toEqual(["update sold set n = 1"]);
  });
  it("sent the wrong way it is shown the right one; where the database won't have it, the old way is open", async () => {
    const pc = shop();
    pc.check = youAsked();
    const use = uses(pc);
    expect((await use("change_app", "select 1")).text).toContain("use read_app");
    pc.appFails = true;
    pc.appSays = "column x does not exist";
    await use("read_app", "select x from sold");
    expect((await use("change_app", "select 1")).text).toContain("use read_app");
    pc.appSays = "cannot insert multiple commands into a prepared statement";
    await use("read_app", "select 1");
    pc.appFails = false;
    expect((await use("change_app", "select 1")).isError).toBeUndefined();
    expect(pc.appCalls.at(-1)!.args.query).toBe("select 1");
  });
  it("never where the app is off for him, and never a password", async () => {
    const off = shop("never");
    expect((await uses(off)("read_app", "select 1")).isError).toBe(true);
    const pc = shop(null);
    for (const q of ["select password from people", "select secret from keys", "select u.api_key from u"]) expect((await uses(pc)("read_app", q)).text, q).toContain("never looks at saved passwords");
    expect([off.appCalls, pc.appCalls]).toEqual([[], []]);
    pc.appSays = JSON.stringify({ result: JSON.stringify([{ who: "Ann", encrypted_password: "$2a$10$abcdefghijklmnopqrstuuABCDEFGHIJKLMNOPQRSTUVWXYZ01234" }]) });
    expect((await uses(pc)("read_app", "select * from people")).text).not.toContain("abcdefghij");
  });
  it("an app as Claude Code hands it over, with names alone", async () => {
    const status = [{ name: "shop", status: "connected", serverInfo: { name: "supabase", title: "Supabase", version: "1" }, tools: [{ name: "list_tables", annotations: { readOnly: true } }, { name: "execute_sql", annotations: { destructive: true, openWorld: true } }, { name: "apply_migration", annotations: { destructive: true } }] }];
    const [a] = toApps(status as unknown as Parameters<typeof toApps>[0]);
    for (const mode of ["talk", "mind", "look", "step"] as Mode[]) {
      const pc = shop();
      pc.apps = [{ view: { name: a.name, from: a.from, state: "on" }, tools: a.tools }];
      const use = uses(pc, mode);
      expect((await use("read_app", "select * from sold")).isError, mode).toBe(false);
      for (const q of ["delete from sold", "select 1; drop table sold", "select bake()"]) expect((await use("read_app", q)).text, q).toContain("isn't certain that this query only reads");
      expect((await use("read_app", "select 1", "apply_migration")).isError).toBe(true);
      // (That it is Postgres it says itself.)
      expect(pc.appCalls.map((c) => c.args.query)).toEqual(["set transaction read only;\nselect * from sold"]);
      expect((await toolsFor(pc.core, newTurn(null), mode).call("app_tools", { app: "shop" })).text).toContain("execute_sql (reads, with a query that only reads; otherwise it changes things)");
    }
  });
  it("he is told what the tool is", async () => {
    const pc = shop();
    const list = (mode: Mode) => toolsFor(pc.core, newTurn(null), mode).call("app_tools", { app: "shop" });
    for (const mode of ["talk", "look"] as Mode[]) expect((await list(mode)).text).toContain("execute_sql (reads, with a query that only reads; otherwise it changes things)");
    expect((await list("look")).text).not.toContain("apply_migration");
  });
  it("a kept password is blanked however deep it is quoted", () => {
    for (const t of ['{"password":"hunter22x"}', '{\\"password\\":\\"hunter22x\\"}', '{\\\\\\"password\\\\\\":\\\\\\"hunter22x\\\\\\"}', "(1,ann,$2b$12$abcdefghijklmnopqrstuuABCDEFGHIJKLMNOPQRSTUVWXYZ01234)"]) expect(hideSecrets(t), t).not.toMatch(/hunter22x|abcdefghijkl/);
  });
});

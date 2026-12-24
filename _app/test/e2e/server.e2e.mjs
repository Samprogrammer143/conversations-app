// End-to-end: chats on your own server, against a throwaway SSH machine (never a real one: Pigeon's
// folder on it is wiped first). Claude Code there talks to a pretend API on the machine itself.
//
//   node test/e2e/server.e2e.mjs <wsl distro> <screenshot folder> [claude|codex|agy ...]
//
// The machine: see test/helpers/ssh-machine.mjs. Its screens: server-ui.e2e.mjs.
import { machine } from "../helpers/ssh-machine.mjs";

const { check, zz, until, there, start, close, call, status, texts, servers, done, asked, allow, cut, wants, shot, password, finish } = machine("server.e2e.mjs");

try {
  await start();
  const c1 = await call((password) => window.conversations.server.connect({ address: "ssh sam@127.0.0.1 -p 2222", name: "cloud-worker", auth: "password", keyFile: null, password, remember: true }), password);
  check("an unknown server shows its fingerprint", !c1.ok && /^SHA256:/.test(c1.fingerprint?.sha256 ?? ""), JSON.stringify(c1));
  const c2 = await call((id) => window.conversations.server.confirm(id), c1.id);
  check("confirmed: connected with the password", c2.ok, JSON.stringify(c2));
  const srv = c2.id;
  const ready = await until(async () => ((s) => (s?.setup.signedIn ? s : null))((await servers())[0]), 180_000);
  check("Claude Code, Codex and Antigravity are there", ready && Object.values(ready.tools).every(Boolean), JSON.stringify(ready));
  const f = await call((id) => window.conversations.server.openFolder(id, "~/code/api"), srv);
  check("a folder there becomes a project", f.ok && f.id, JSON.stringify(f));
  const projectId = f.id;
  const send = (id, text, o = {}) => call(({ id, text, o }) => window.conversations.chat.send(id, text, o), { id, text, o: { projectId, ...o } });

  // The three companies' chats go through the same at the same time.
  const all = [
    { name: "Claude", key: "claude", model: "haiku", ask: "Make the file", later: "Make the file again", slow: "slow please", ran: /All finished/g },
    { name: "Codex", key: "codex", model: "gpt-6-sol", ask: "approve touch a.txt", later: "later touch b.txt", slow: "count", ran: /ran|exec/g },
    { name: "Gemini", key: "agy", model: "gemini-helium-high", ask: "approve touch a.txt", later: "later touch b.txt", slow: "count", ran: /Done\./g },
  ].filter((e) => wants(e.key));
  const each = (f) => Promise.all(all.map((e) => f(e).catch((err) => check(`${e.name}: no error`, false, err.stack))));
  const whole = /slow 1 slow 2 slow 3 slow 4 slow 5 slow 6 slow 7 slow 8/g;
  const count = async (e, re) => ((await texts(e.id)).match(re) ?? []).length;
  const working = (e) => until(async () => ["thinking", "writing", "running-tool"].includes((await status(e.id))?.state), 15_000);

  // (The app starts one new chat at a time in a folder.)
  for (const e of all) {
    const s1 = await send(null, e.ask, { model: e.model, permissionMode: "default" });
    check(`${e.name}: a chat on the server starts`, s1.ok && s1.conversationId, JSON.stringify(s1));
    if (!s1.conversationId) throw new Error("no chat to go on with");
    e.id = s1.conversationId;
  }
  await each(async (e) => {
    const p1 = await asked(e.id);
    check(`${e.name}: the server's command asks here`, p1 && /touch/.test(p1.body) && /in api/.test(p1.context) && /cloud-worker/.test(p1.context), JSON.stringify(await status(e.id)));
    if (p1) await allow(p1);
    const e1 = await done(e.id);
    check(`${e.name}: the turn finishes`, e1?.state === "idle" && !e1.error, JSON.stringify(e1));
    check(`${e.name}: the chat is here`, await until(() => count(e, e.ran)));
    check(`${e.name}: and on the server`, await until(() => e.ran.test(there(`cat ~/.claude/projects/-home-sam-code-api/${e.id}.jsonl 2>/dev/null; true`)), 5000));
  });
  if (wants("claude")) {
    const id = all[0].id;
    check("the file is on the server", there("ls ~/code/api").includes("made-on-server"));
    check("as you'd have made it: open to those yours are open to", new Set(there("stat -c %a ~/code/api/made-on-server* ~/code/api/README.md").split("\n")).size === 1, there("ls -l ~/code/api"));
    check("the chat there is yours alone", there(`stat -c %a ~/.claude/projects/-home-sam-code-api/${id}.jsonl`) === "600");
    const args = there("ps -eo args", "root");
    check("nobody else there can see the way to Pigeon's tools", /mcp-config/.test(args) && !/\/t\/[\w-]{20}|pigeon\.invalid/.test(args), args.split("\n").filter((l) => /mcp-config/.test(l)).join("\n"));
    check("which is in a file of yours alone", there("stat -c %a ~/.pigeon-server ~/.pigeon-server/run ~/.pigeon-server/run/*").split("\n").sort().join() === "600,700,700", there("ls -lR ~/.pigeon-server/run"));
    const sh = await send(id, "uname -s; pwd", { shell: true });
    check("a ! command runs there", sh.ok && (await until(async () => /Linux/.test(await texts(id)))), JSON.stringify(sh));
    await done(id);
    await send(id, "ls /no-such-place", { shell: true });
    check("its errors are shown as errors", await until(async () => /"stderr":"[^"]*No such file/.test(await texts(id)), 5000), (await texts(id)).slice(-600));
    await done(id);
  }

  // An automation in a server's folder runs there.
  if (wants("claude")) {
    const made = await call((projectId) => window.conversations.automations.create({ name: "Nightly", prompt: "Hello there", projectId, folder: null, model: "haiku", permissionMode: "default", ownCopy: false, switchOnLimit: false, tellMe: "never", paused: false, schedule: { kind: "daily", time: "03:00" } }), projectId);
    const ran = made.ok && (await call((id) => window.conversations.automations.run(id), made.automation.id));
    const run = await until(async () => (await call(() => window.conversations.automations.list())).runs.find((r) => r.state !== "running"), 20_000);
    check("an automation runs on the server", run?.state === "done" && there(`ls ~/.claude/projects/-home-sam-code-api/${run.conversationId}.jsonl`), JSON.stringify([made, ran, run]));
  }

  // An agent handed off from a chat there works there too; its card asks here.
  if (wants("codex") && wants("claude")) {
    const { id } = all.find((e) => e.key === "codex");
    for (const model of ["haiku", "gpt-6-luna"]) {
      await send(id, `start-agent ${model} wait Say something`);
      const p = await asked(id);
      check(`an agent on ${model}: asks to start, in the server's folder`, p && /in api\b(?! @)/.test(p.context), JSON.stringify(await status(id)));
      if (p) await allow(p);
      await done(id);
      check(`an agent on ${model} answers from the server`, await until(async () => (model === "haiku" ? /Its answer:\\+nHello\./ : /echo: Say something/).test(await texts(id)), 5000), (await texts(id)).slice(-900));
    }
    // The chat goes to another company and back, with a brief written there.
    const claude = all[0].id;
    await send(claude, "over to you", { model: "gpt-6-sol", handoff: true });
    await until(async () => (await count(all[0], /echo: [^"]*over to you/g)) > 0, 25_000);
    check("Claude's chat goes on with Codex there, after a handoff", (await count(all[0], /echo: [^"]*over to you/g)) === 1, JSON.stringify(await status(claude)) + (await texts(claude)).slice(-900));
    await done(claude);
    await send(claude, "and back", { model: "haiku" });
    await zz(300);
    const b = await done(claude);
    check("and back with Claude", b?.state === "idle" && !b.error && /haiku/.test(b.model), JSON.stringify(b));
    check("the server's copy has all of it", await until(() => ((t) => /over to you/.test(t) && /and back/.test(t))(there(`cat ~/.claude/projects/-home-sam-code-api/${claude}.jsonl`)), 5000));
  }

  // The line goes in the middle of an answer.
  await each(async (e) => {
    await send(e.id, e.slow);
    await working(e);
  });
  await zz(1200);
  cut();
  const lost = await until(async () => (await servers())[0].state !== "on", 8000);
  check("a cut connection shows", lost, JSON.stringify(await servers()));
  await each(async (e) => {
    const e2 = await done(e.id, 60_000);
    check(`${e.name}: an answer cut in the middle still arrives whole, once`, e2?.state === "idle" && !e2.error && (await until(async () => (await count(e, whole)) === 1, 5000)), JSON.stringify(e2) + (await texts(e.id)).slice(-900));
  });

  // Pigeon closes in the middle, and is started again when the answer waits for a yes.
  await each(async (e) => {
    e.had = await count(e, e.ran);
    await send(e.id, e.later);
    await working(e);
  });
  await zz(500);
  await close();
  await zz(4000);
  await start();
  await each(async (e) => {
    const p2 = await asked(e.id, 30_000);
    check(`${e.name}: Pigeon started again, its question is here`, p2, JSON.stringify(await status(e.id)) + JSON.stringify(await servers()));
    if (p2) await allow(p2);
    const e3 = await done(e.id);
    check(`${e.name}: and it finishes`, e3?.state === "idle" && !e3.error && (await until(async () => (await count(e, e.ran)) > e.had, 8000)), JSON.stringify(e3) + (await texts(e.id)).slice(-900));
    if (e.key === "agy") check("Gemini: what it said before is there once", (await count(e, /First\./g)) === 1, (await texts(e.id)).slice(-900));
  });

  // Bypassing permissions: with Pigeon closed nobody has to say yes.
  await each(async (e) => {
    e.had = await count(e, e.ran);
    await send(e.id, e.later, { model: e.model, permissionMode: "bypassPermissions" });
    await call((id) => window.conversations.chat.setPermissionMode(id, "bypassPermissions"), e.id);
    await working(e);
  });
  await zz(300);
  await close();
  await zz(7000);
  if (wants("claude")) check("Claude: bypassing, it got to its end there with Pigeon closed", (there(`cat ~/.claude/projects/-home-sam-code-api/${all[0].id}.jsonl`).match(all[0].ran) ?? []).length > all[0].had);
  await start();
  await each(async (e) => {
    const e6 = await until(async () => ((await count(e, e.ran)) > e.had ? { ...(await status(e.id)) } : null), 30_000);
    check(`${e.name}: bypassing, it finished with Pigeon closed, and nothing asks`, e6 && !e6.permission && !e6.error, JSON.stringify(await status(e.id)) + (await texts(e.id)).slice(-900));
    await until(async () => ((s) => !s || s.state === "idle")(await status(e.id)), 5000);
    await call((id) => window.conversations.chat.setPermissionMode(id, "default"), e.id);
    await send(e.id, e.ask, { model: e.model, permissionMode: "default" });
    const p3 = await asked(e.id);
    check(`${e.name}: switched back, it asks again`, p3, JSON.stringify(await status(e.id)));
    if (p3) await allow(p3);
    await done(e.id);
  });

  // Closed for the whole answer.
  await each(async (e) => {
    await send(e.id, e.slow);
    await working(e);
  });
  await zz(300);
  await close();
  await zz(6500);
  await start();
  await each(async (e) => check(`${e.name}: an answer given while Pigeon was closed is there, once`, (await until(async () => (await count(e, whole)) === 2, 30_000)) && (await zz(1500), (await count(e, whole)) === 2), (await texts(e.id)).slice(-900)));
  check("connected again by itself, with the password it kept", await until(async () => (await servers())[0].state === "on"));
  await each(async (e) => {
    await until(async () => ((s) => !s || s.state === "idle")(await status(e.id)), 5000);
    await send(e.id, "Hello again");
    const e5 = await done(e.id);
    check(`${e.name}: and the chat goes on`, e5?.state === "idle" && !e5.error && (await until(() => count(e, /Hello\.|echo: Hello again/g), 5000)), JSON.stringify(e5));
  });
  await shot("server-after");
} catch (e) {
  check("no crash of the test", false, e.stack);
} finally {
  await finish();
}

// End-to-end: the line to your server goes at every bad moment: with a card open, as you answer it,
// and at random in the middle of answers. Nothing is asked twice, lost, or there twice.
//
//   node test/e2e/server-cuts.e2e.mjs <wsl distro> <screenshot folder> [claude|codex|agy ...]
//
// CUTS_SEED=<n>: the same moments again. CUTS_ROUNDS=<n>: more of them. (See server.e2e.mjs.)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { machine } from "../helpers/ssh-machine.mjs";

const { check, zz, until, there, start, call, status, texts, servers, done, asked, allow, cut, wants, password, local, down, up, close, finish } = machine("server-cuts.e2e.mjs");
let seed = Number(process.env.CUTS_SEED) || (Date.now() % 100_000) + 1;
console.log(`note  CUTS_SEED=${seed}`);
const random = (n) => (seed = (seed * 48271) % 2147483647) % n;

// (A program nobody is connected to and with nothing to do ends after 6 seconds here, not 30 minutes.)
const idle = (on) => there(`sed -i '/PIGEON_IDLE_MS/d' ~/.bashrc${on ? "; sed -i '1i export PIGEON_IDLE_MS=6000' ~/.bashrc" : ""}`);
idle(true);

try {
  await start();
  const c1 = await call((password) => window.conversations.server.connect({ address: "ssh sam@127.0.0.1 -p 2222", name: "cloud-worker", auth: "password", keyFile: null, password, remember: true }), password);
  const { id: srv } = await call((id) => window.conversations.server.confirm(id), c1.id);
  await until(async () => (await servers())[0]?.setup.signedIn, 180_000);
  const f = await call((id) => window.conversations.server.openFolder(id, "~/code/api"), srv);
  const send = async (id, text, o = {}) => {
    const r = await call(({ id, text, o }) => window.conversations.chat.send(id, text, o), { id, text, o: { projectId: f.id, ...o } });
    if (!r.ok) check(`"${text}" is taken`, false, JSON.stringify(r));
    return r;
  };
  const on = () => until(async () => (await servers())[0].state === "on", 20_000);

  const all = [
    { name: "Claude", key: "claude", model: "haiku", ask: "Make the file", slow: "slow please" },
    { name: "Codex", key: "codex", model: "gpt-6-sol", ask: "approve touch a.txt", slow: "count" },
    { name: "Gemini", key: "agy", model: "gemini-helium-high", ask: "approve touch a.txt", slow: "count" },
  ].filter((e) => wants(e.key));
  const each = (g) => Promise.all(all.map((e) => g(e).catch((err) => check(`${e.name}: no error`, false, err.stack))));
  const whole = /slow 1 slow 2 slow 3 slow 4 slow 5 slow 6 slow 7 slow 8/g;
  const count = async (e, re) => ((await texts(e.id)).match(re) ?? []).length;

  for (const e of all) {
    const s = await send(null, "Hello there", { model: e.model, permissionMode: "default" });
    if (!s.conversationId) throw new Error(`${e.name}: ${JSON.stringify(s)}`);
    e.id = s.conversationId;
  }
  await each((e) => done(e.id));


  // A card is open, the line goes and comes back: the same card, and No still means no.
  await each(async (e) => {
    await send(e.id, e.ask);
    e.card = await asked(e.id);
  });
  cut();
  await zz(500);
  await on();
  await zz(1500);
  await each(async (e) => {
    const now = (await status(e.id))?.permission;
    check(`${e.name}: the open card is still the same one`, e.card && now?.requestId === e.card.requestId, JSON.stringify(await status(e.id)));
    if (now) await allow(now, "deny");
    const d = await done(e.id);
    await zz(800);
    check(`${e.name}: a No is final`, d?.state === "idle" && !(await status(e.id))?.permission, JSON.stringify(await status(e.id)));
  });

  // Answered while nobody can hear it.
  await each(async (e) => {
    await send(e.id, e.ask);
    e.card = await asked(e.id);
  });
  cut();
  await each((e) => allow(e.card));
  await on();
  await each(async (e) => {
    const d = await done(e.id);
    await zz(1500);
    const s = await status(e.id);
    check(`${e.name}: a Yes said while the line was down counts, and isn't asked for again`, d?.state === "idle" && !d.error && s.state === "idle" && !s.permission, JSON.stringify(s));
  });

  // At random.
  const rounds = Number(process.env.CUTS_ROUNDS) || 3;
  for (let n = 1; n <= rounds; n++) {
    await each((e) => send(e.id, e.slow));
    for (let i = 0; i < 3; i++) {
      await zz(random(1800));
      cut();
    }
    await each(async (e) => {
      const d = await done(e.id, 60_000);
      const got = d?.state === "idle" && !d.error && (await until(async () => (await count(e, whole)) === n, 6000));
      check(`${e.name}: cut three times in answer ${n}: whole, once`, got, `${await count(e, whole)} ${JSON.stringify(d)}`);
    });
  }

  // The two copies of each chat say the same, each line once.
  await zz(2500);
  await each(async (e) => {
    const ids = (t) => t.split("\n").filter(Boolean).map((l) => JSON.parse(l).uuid).filter(Boolean);
    const both = () => [ids(local(e.id)), ids(there(`cat ~/.claude/projects/-home-sam-code-api/${e.id}.jsonl`))];
    await until(() => ((x) => x[0].length === x[1].length)(both()), 6000);
    const [here, far] = both();
    check(`${e.name}: both copies have every line, once`, here.length > 5 && new Set(here).size === here.length && new Set(far).size === far.length && [...here].sort().join() === [...far].sort().join(), `${here.length} here (${new Set(here).size}), ${far.length} there (${new Set(far).size})`);
  });

  // This PC sleeps for longer than the server keeps an idle program: nothing went wrong.
  down();
  await zz(14_000);
  up();
  await on();
  await zz(1500);
  await each(async (e) => {
    const s = await status(e.id);
    check(`${e.name}: back after a long sleep, no error on a chat that had finished`, !s || (s.state === "idle" && !s.error), JSON.stringify(s));
    await send(e.id, "Hello there");
    const d = await done(e.id);
    check(`${e.name}: and it goes on`, d?.state === "idle" && !d.error, JSON.stringify(d));
  });

  // Taken out of Pigeon the moment an answer ends, and connected again: the same chats go on.
  await each(async (e) => {
    await send(e.id, "Hello there");
    await done(e.id);
  });
  await call((id) => window.conversations.server.remove(id), srv);
  const c2 = await call((password) => window.conversations.server.connect({ address: "ssh sam@127.0.0.1 -p 2222", name: "cloud-worker", auth: "password", keyFile: null, password, remember: true }), password);
  await call((id) => window.conversations.server.confirm(id), c2.id);
  check("connected again: the same server, with its folder", c2.id === srv && (await until(async () => (await servers())[0]?.folders.some((x) => x.projectId === f.id), 10_000)), JSON.stringify(await servers()));
  await on();
  await each(async (e) => {
    const lines = () => local(e.id).split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((x) => x.type === "assistant").length;
    const before = lines();
    await send(e.id, "Hello there");
    const answered = await until(() => lines() > before, 20_000);
    const d = await done(e.id, 30_000);
    check(`${e.name}: an old chat goes on after its server was connected again`, answered && d?.state === "idle" && !d.error, `${before} ${lines()} ${JSON.stringify(d)}`);
  });

  // More folders, two of the same name (this PC's data is inside a repository: see ssh-machine.mjs).
  there("mkdir -p ~/code/other/api ~/code/third/api ~/code/gone");
  const more = [];
  for (const p of ["~/code/other/api", "~/code/third/api", "~/code/gone"]) more.push(await Promise.race([call(([id, p]) => window.conversations.server.openFolder(id, p), [srv, p]), zz(8000).then(() => null)]));
  check("each folder is a project of its own", new Set([f.id, ...more.map((x) => x?.id)]).size === 4 && more.every((x) => x?.id), JSON.stringify([f, ...more]));
  there("rm -rf ~/code/gone");
  for (const e of all) {
    const s = await call(({ o }) => window.conversations.chat.send(null, "Hello there", o), { o: { model: e.model, permissionMode: "default", projectId: more[2].id } });
    const d = s.conversationId ? await done(s.conversationId) : s;
    check(`${e.name}: a folder deleted on the server is what it says`, /isn.t on (the server|cloud-worker) any more/.test(JSON.stringify(d)), JSON.stringify(d));
  }
  there("rm -rf ~/code/other ~/code/third");

  // Another sign-in on the same computer comes and goes: the first one carries on by itself.
  there(`id bob >/dev/null 2>&1 || useradd -m -s /bin/bash bob; echo 'bob:${password}' | chpasswd; mkdir -p /home/bob/.pigeon-server; cp -r /home/sam/.pigeon-server/node /home/sam/.pigeon-server/tools /home/bob/.pigeon-server/ 2>/dev/null; chown -R bob:bob /home/bob`, "root");
  const bob = await call((password) => window.conversations.server.connect({ address: "bob@127.0.0.1 -p 2222", name: "bob", auth: "password", keyFile: null, password, remember: false }), password);
  check("a second sign-in on a computer whose key was confirmed gets in", bob.ok, JSON.stringify(bob));
  await call((id) => window.conversations.server.remove(id), bob.id);
  cut();
  await zz(500);
  check("the second taken out, the first still comes back by itself", await on(), JSON.stringify(await servers()));
  there("pkill -u bob; sleep 0.3; userdel -r bob 2>/dev/null; true", "root");

  // Taken out in the first moment of a new chat: what was said is kept.
  const quick = await send(null, "Hello there", { model: all[0].model, permissionMode: "default" });
  await done(quick.conversationId);
  const t1 = Date.now();
  await call((id) => window.conversations.server.remove(id), srv);
  check("a chat that has just begun is kept when its server is taken out", local(quick.conversationId).includes("Hello there") && Date.now() - t1 < 12_000, `${Date.now() - t1} ms`);
  const c3 = await call((password) => window.conversations.server.connect({ address: "ssh sam@127.0.0.1 -p 2222", name: "cloud-worker", auth: "password", keyFile: null, password, remember: true }), password);
  check("and the last one taken out: its fingerprint is asked about again", !!c3.fingerprint, JSON.stringify(c3));
  await call((id) => window.conversations.server.confirm(id), c3.id);
  await on();

  // Claude goes into a subfolder that has the name of a folder of this PC.
  if (wants("claude")) {
    const { id } = all[0];
    there("mkdir -p ~/code/api/web");
    const here = fs.mkdtempSync(path.join(os.tmpdir(), "server-cuts-e2e-"));
    fs.mkdirSync(path.join(here, "web"));
    await call((dir) => window.conversations.settings.get().then((s) => window.conversations.settings.set({ folders: { ...s.folders, "folder:web": dir } })), path.join(here, "web"));
    await send(id, "Go into web");
    const p = await asked(id);
    if (p) await allow(p);
    await done(id);
    check("Claude went into the subfolder", await until(() => /"cwd":"[^"]*web"/.test(local(id)), 6000), local(id).slice(-600));
    const kept = async () => (await until(async () => ((d) => d?.row?.server === "cloud-worker" && d.row.projectId === f.id)(await call((id) => window.conversations.list.detail(id), id)), 5000)) !== null;
    await zz(1500);
    check("the chat is still that server's, in its project", await kept(), JSON.stringify((await call((id) => window.conversations.list.detail(id), id))?.row));
    await close();
    await start();
    await on();
    await until(async () => (await status(id))?.state === "idle", 10_000); // (for a moment it goes through the last turn)
    await send(id, "uname -s; pwd; touch which-machine.txt", { shell: true });
    check("a ! command still runs on the server, after a restart too", (await until(async () => /Linux/.test(await texts(id)), 10_000)) && there("find ~/code/api -name which-machine.txt") && !fs.readdirSync(path.join(here, "web")).length, (await texts(id)).slice(-500));
    there("rm -rf ~/code/api/web ~/code/api/which-machine.txt");
  }
} catch (e) {
  check("no crash of the test", false, e.stack);
} finally {
  up();
  idle(false);
  await finish();
}

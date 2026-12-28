// Checks pushes end to end against a made-up Google: starts its own relay (wrangler dev) and stops it.
//   node test-push.mjs
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { createVerify, generateKeyPairSync } from "node:crypto";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
let signIns = 0;
const sent = [];
const google = http.createServer((q, r) => {
  let body = "";
  q.on("data", (d) => (body += d));
  q.on("end", () => {
    const say = (code, v) => (r.writeHead(code, { "content-type": "application/json" }), r.end(JSON.stringify(v)));
    if (q.url === "/token") {
      const [h, p, s] = new URLSearchParams(body).get("assertion").split(".");
      const good = createVerify("RSA-SHA256").update(`${h}.${p}`).verify(publicKey, Buffer.from(s, "base64url"));
      signIns++;
      return good ? say(200, { access_token: "yes", expires_in: 3600 }) : say(400, {});
    }
    if (q.headers.authorization !== "Bearer yes") return say(401, {});
    const m = JSON.parse(body).message;
    if (m.token.startsWith("gone")) return say(404, { error: { details: [{ errorCode: "UNREGISTERED" }] } });
    sent.push({ url: q.url, ...m });
    say(200, { name: "x" });
  });
});
await new Promise((r) => google.listen(8799, "127.0.0.1", r));

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "relay-push-"));
const vars = path.join(dir, "vars");
fs.writeFileSync(vars, `FCM_URL=http://127.0.0.1:8799\nFCM_SERVICE_ACCOUNT='${JSON.stringify({ project_id: "p1", client_email: "a@b", private_key: privateKey.export({ type: "pkcs8", format: "pem" }), token_uri: "http://127.0.0.1:8799/token" })}'\n`);
const relay = spawn(`npx wrangler dev --port 8788 --env-file "${vars}" --persist-to "${path.join(dir, "state")}"`, { shell: true, stdio: ["ignore", "pipe", "pipe"] });
let failed = 0;
const ok = (c, what) => (console.log(`${c ? "ok  " : "FAIL"} ${what}`), c || failed++);
try {
  for (let i = 0; ; i++) {
    if (await fetch("http://127.0.0.1:8788/health").then((r) => r.ok, () => false)) break;
    if (i > 60) throw new Error("the relay didn't start");
    await new Promise((r) => setTimeout(r, 500));
  }
  const join = async (device, kind) => {
    const ws = new WebSocket(`ws://127.0.0.1:8788/room/${"r".repeat(30)}/ws?device=${device}&kind=${kind}&name=x`);
    await new Promise((r, j) => (ws.addEventListener("open", r), ws.addEventListener("error", j)));
    return ws;
  };
  const push = (ws, ref, token, data, wait = 4000, ttl) =>
    new Promise((r) => {
      const t = setTimeout(() => r(null), wait);
      ws.addEventListener("message", (e) => {
        const m = JSON.parse(e.data);
        if (m.t === "pushed" && m.ref === ref) (clearTimeout(t), r(m.how));
      });
      ws.send(JSON.stringify({ t: "push", ref, token, data, urgent: true, ttl }));
    });
  const pc = await join("pc-home-01", "pc");
  const phone = await join("phone-abc-1", "phone");
  ok((await push(pc, "1", "good".repeat(10), "sealed")) === "ok", "a push gets through");
  ok(sent[0]?.url === "/v1/projects/p1/messages:send" && sent[0].data.d === "sealed" && sent[0].android.priority === "HIGH", "as Google wants it, with only the sealed words in it");
  ok((await push(pc, "2", "gone".repeat(10), "x")) === "gone", "an app that's gone from the phone is said");
  ok((await push(pc, "3", "good".repeat(10), "x".repeat(5000))) === "failed", "too big is refused");
  ok((await push(pc, "4", "bad token!", "x")) === "failed", "an address that isn't one is refused");
  ok((await push(phone, "5", "good".repeat(10), "x", 800)) === null && sent.length === 1, "a phone can't push");
  ok(sent[0].android.ttl === "86400s", "it waits a day for a phone that's off");
  ok((await push(pc, "6", "good".repeat(10), "ring", 4000, 45)) === "ok" && sent[1]?.android.ttl === "45s", "or as long as the PC says");
  // A phone's own code, without the app: a few sealed words to a PC.
  const say = (to, from, body, method = "POST") => fetch(`http://127.0.0.1:8788/room/${"r".repeat(30)}/say?to=${to}&from=${from}`, { method, body: method === "POST" ? body : undefined }).then((r) => r.status);
  const saw = (ws) => { const all = []; ws.addEventListener("message", (e) => { const m = JSON.parse(e.data); if (m.t === "said") all.push(m); }); return all; };
  const [atPc, atPhone] = [saw(pc), saw(phone)];
  ok((await say("pc-home-01", "phone-abc-1", "sealed words")) === 204, "a phone says something without its app");
  await new Promise((r) => setTimeout(r, 300));
  ok(atPc.length === 1 && atPc[0].from === "phone-abc-1" && atPc[0].data === "sealed words" && !atPhone.length, "that PC hears it, and nobody else");
  ok((await say("phone-abc-1", "phone-abc-1", "x")) === 404 && (await say("pc-other-1", "phone-abc-1", "x")) === 404, "only a PC that's there can be told");
  ok((await say("pc-home-01", "phone-abc-1", "x".repeat(2001))) === 413 && (await say("x", "phone-abc-1", "x")) === 400 && (await say("pc-home-01", "phone-abc-1", "", "GET")) === 405, "too big, no such device, not a POST: refused");
  let last = 0;
  for (let i = 0; i < 60; i++) last = await say("pc-home-01", "phone-abc-1", "again");
  ok(last === 429, "and not without end");
  ok(signIns === 1, "signed in to Google once");
  pc.close();
  phone.close();
} catch (e) {
  ok(false, e.message);
} finally {
  if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(relay.pid), "/t", "/f"]);
  else relay.kill();
  google.close();
  await new Promise((r) => setTimeout(r, 500));
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);

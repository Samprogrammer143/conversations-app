// The phone app on Android (an emulator that's on), the sandbox app as its PC, and a stand-in for OpenAI
// on this PC with a real WebRTC line to the phone: what the tests of calls start from.
import fs from "node:fs";
import path from "node:path";
import { answerPhones } from "../helpers/phone-card.mjs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { chromium, _electron as electron } from "playwright";
import { launchEnv, sandboxEnv } from "../../scripts/dev-sandbox.mjs";
import { standin } from "../openai-standin.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const APP = "com.samcan.conversations";
export const KEY = `sk-test-${"a1".repeat(12)}`;
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
export const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await wait(250)) {
    const v = await Promise.resolve(fn()).catch(() => null);
    if (v) return v;
  }
  return null;
};
const json = (p) => JSON.parse(fs.readFileSync(p, "utf8"));

/**
 * `run` gets the rig with the phone let in by the PC and Percy on, and everything is put away after it.
 * `relay`: another one than the sandbox's; `answers`: what he says when he is asked (and how long he takes).
 */
export async function onPhone({ out, serial, relay = null, env = {}, answers = "Fine.", thinks = 0 }, run) {
  if (!/^emulator-\d+$/.test(serial ?? "")) throw new Error("Only on an emulator");
  fs.mkdirSync(out, { recursive: true });
  const adbExe = path.join(process.env.LOCALAPPDATA, "Android", "Sdk", "platform-tools", "adb.exe");
  const adb = (...a) => spawnSync(adbExe, ["-s", serial, ...a], { encoding: "utf8" }).stdout;
  const screen = (name) => fs.writeFileSync(path.join(out, `${name}.png`), spawnSync(adbExe, ["-s", serial, "exec-out", "screencap", "-p"], { maxBuffer: 1 << 26 }).stdout);
  let failed = 0;
  const check = (name, ok, detail = "") => (console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail && !ok ? `  (${detail})` : ""}`), ok || failed++);
  const devices = path.join(sandboxEnv.CLAUDE_SYNC_HOME, "repo", "_devices");

  // The far side of the sound: a page in Chrome that hums, and says what the voice would.
  const browser = await chromium.launch({ channel: "chrome", args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required", "--disable-features=WebRtcHideLocalIpsWithMdns"] });
  const far = await browser.newPage();
  const openai = await standin({
    key: KEY,
    answer: (sdp) =>
      far.evaluate(async (offer) => {
        window.p?.close();
        const p = (window.p = new RTCPeerConnection());
        const ctx = (window.ctx ??= new AudioContext());
        const osc = ctx.createOscillator(), to = ctx.createMediaStreamDestination();
        osc.connect(to);
        osc.start();
        p.addTrack(to.stream.getAudioTracks()[0], to.stream);
        p.ondatachannel = ({ channel }) => {
          window.ch = channel;
          window.closed = false;
          channel.onmessage = ({ data }) => (JSON.parse(data).type === "session.close" && ((window.closed = true), channel.send(JSON.stringify({ type: "session.closed", reason: "close_requested" }))));
          const begin = () => channel.send(JSON.stringify({ type: "session.started" }));
          channel.readyState === "open" ? begin() : (channel.onopen = begin);
        };
        await p.setRemoteDescription({ type: "offer", sdp: offer });
        await p.setLocalDescription(await p.createAnswer());
        if (p.iceGatheringState !== "complete") await Promise.race([new Promise((r) => (p.onicegatheringstatechange = () => p.iceGatheringState === "complete" && r())), new Promise((r) => setTimeout(r, 3000))]);
        return p.localDescription.sdp;
      }, sdp),
    on: (e, it) => {
      if (e.type === "session.close") it.send({ type: "session.closed", reason: "close_requested", usage: { seconds: 130 } });
      if (e.type === "session.commentary.append") it.send({ type: "session.output_transcript.delta", delta: e.content, start_ms: 9000, end_ms: 12_000 });
    },
  });
  /** Sound that reaches the far side from the phone: bytes until now. */
  const inBytes = () => far.evaluate(async () => [...(await window.p.getStats()).values()].filter((s) => s.type === "inbound-rtp" && s.kind === "audio").reduce((n, s) => n + s.packetsReceived, 0));

  adb("shell", "pm", "clear", APP);
  adb("shell", "am", "start", "-n", `${APP}/.MainActivity`);
  const app = await electron.launch({ args: [root], cwd: root, env: launchEnv({ CONVERSATIONS_PHONE_LINK_DELAY_MS: "1000", CONVERSATIONS_FAKE_POWER: "1", CONVERSATIONS_TEST_PERCY: "1", CONVERSATIONS_TEST_OPENAI: openai.base, ...(relay ? { CONVERSATIONS_TEST_RELAY: relay } : {}), ...env }), timeout: 60_000 });
  async function page() {
    const [t] = await (await fetch("http://127.0.0.1:9333/json")).json();
    const ws = new WebSocket(t.webSocketDebuggerUrl);
    await new Promise((r, j) => (ws.addEventListener("open", r), ws.addEventListener("error", j)));
    let n = 0;
    const waits = new Map();
    ws.addEventListener("message", (e) => {
      const m = JSON.parse(e.data);
      waits.get(m.id)?.(m.result);
      waits.delete(m.id);
    });
    const send = (method, params) => new Promise((r, j) => (waits.set(++n, r), ws.send(JSON.stringify({ id: n, method, params })), setTimeout(() => j(new Error(`${method}: no answer`)), 10_000)));
    const evaluate = async (fn, arg) => {
      const r = await send("Runtime.evaluate", { expression: `(${fn})(${JSON.stringify(arg)})`, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? "threw");
      return r.result.value;
    };
    const click = async (sel, i = 0) => {
      const at = await evaluate(([s, k]) => { const b = [...document.querySelectorAll(s)].at(k)?.getBoundingClientRect(); return b && { x: b.x + b.width / 2, y: b.y + b.height / 2 }; }, [sel, i]);
      if (!at) throw new Error(`${sel} isn't there`);
      await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
      await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    };
    return { evaluate, click, close: () => ws.close() };
  }
  let phone;
  const has = (sel, text = "") => phone.evaluate(([s, t]) => [...document.querySelectorAll(s)].some((e) => e.textContent.includes(t)), [sel, text]);
  const service = () => adb("shell", "dumpsys", "activity", "services", APP);
  /** A button on Android's own screen, by its words. */
  const tapNative = (re) =>
    until(() => {
      adb("shell", "uiautomator", "dump", "/sdcard/ui.xml");
      const node = [...adb("shell", "cat", "/sdcard/ui.xml").matchAll(/<node [^>]*>/g)].map((m) => m[0]).find((x) => re.test(/ text="([^"]*)"/.exec(x)?.[1] ?? "") || re.test(/content-desc="([^"]*)"/.exec(x)?.[1] ?? ""));
      const at = node && /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(node);
      if (!at) return null;
      adb("shell", "input", "tap", String((+at[1] + +at[3]) >> 1), String((+at[2] + +at[4]) >> 1));
      return true;
    }, 15_000);
  /** The app's window, which may have come anew. */
  const attach = async () => {
    phone?.close();
    phone = await until(() => {
      const pid = adb("shell", "pidof", APP).trim();
      if (!pid) return null;
      adb("forward", "tcp:9333", `localabstract:webview_devtools_remote_${pid}`);
      return page();
    }, 30_000);
    if (!phone) throw new Error("the app didn't open");
  };
  let win;
  try {
    await far.goto("about:blank");
    win = await app.firstWindow();
    answerPhones(win);
    await app.evaluate(({ powerMonitor }, { answers, thinks }) => {
      powerMonitor.getSystemIdleTime = () => 9999;
      // (No model thinks in a test. What he is asked is kept, to look at.)
      const t = globalThis.percyTest;
      t.asked = [];
      t.ports.brain = { think: async (a) => (/The user now says:/.test(a.prompt) ? (t.asked.push({ system: a.system, prompt: a.prompt }), await new Promise((r) => setTimeout(r, thinks)), { text: answers, tokens: 10 }) : { text: null, tokens: 0, error: { kind: "other", message: "test" } }) };
      t.service().setSettings({ on: true });
    }, { answers, thinks });
    const room = json(path.join(devices, "relay.json"));
    const pcs = fs.readdirSync(path.join(devices, "keys")).map((f) => ({ slug: f.replace(/\.json$/, ""), ...json(path.join(devices, "keys", f)) }));
    const link = Buffer.from(JSON.stringify({ name: "Sandbox", repo: "sandbox/standin", ...room, ...(relay ? { url: relay } : {}), pcs })).toString("base64");
    await attach();
    await until(() => phone.evaluate(() => location.host === "localhost" && document.readyState === "complete" && !!document.querySelector("#root button, body button")));
    await phone.evaluate((l) => ((location.hash = `link=${encodeURIComponent(l)}`), location.reload()), link);
    const pub = await until(() => phone.evaluate(() => JSON.parse(localStorage.getItem("conversations.phone.key"))?.publicKey));
    const id = Buffer.from(await crypto.subtle.digest("SHA-256", Buffer.from(pub, "base64url"))).toString("base64url").slice(0, 22);
    const changes = Buffer.from(JSON.stringify([{ path: `requests/${id}.json`, value: { id, key: pub, name: "Emulator", at: new Date().toISOString() } }])).toString("base64");
    await wait(1500);
    spawnSync(process.execPath, [sandboxEnv.CONVERSATIONS_ENGINE, "devices-write", "--json", "--changes", changes], { env: launchEnv() });
    check("the phone gets in", !!(await until(() => has(".ph-bar"), 60_000)));
    adb("shell", "pm", "grant", APP, "android.permission.POST_NOTIFICATIONS");
    await phone.click(".ph-bar button", 2);
    await until(() => has(".ph-percy .who"), 20_000);
    await run({ adb, screen, check, out, app, win, openai, far, inBytes, service, tapNative, has, attach, id, phone: { evaluate: (...a) => phone.evaluate(...a), click: (...a) => phone.click(...a) } });
  } catch (e) {
    check("the run", false, e.stack);
    screen("wrong");
  } finally {
    await app
      .evaluate(() => void globalThis.percyTest?.service()?.setSettings({ on: false }))
      .catch(() => {});
    await (await app.firstWindow()).evaluate(() => window.conversations.percy.callKey(null)).catch(() => {});
    await wait(500);
    phone?.close();
    await app.close().catch(() => {});
    await browser.close();
    await openai.close();
    adb("shell", "am", "force-stop", APP);
  }
  console.log(failed ? `${failed} failed` : "all passed");
  return failed;
}

// A call with Percy, all of it: the app on Android (an emulator that's on), the sandbox app as its PC,
// and a stand-in for OpenAI on this PC with a real WebRTC line to the phone. No key, no cost, no model.
//   node test/e2e/phone-call.e2e.mjs <shots dir> <emulator serial>
import fs from "node:fs";
import path from "node:path";
import { sandboxEnv } from "../../scripts/dev-sandbox.mjs";
import { APP, KEY, onPhone, until, wait } from "./phone-rig.mjs";

const failed = await onPhone({ out: path.resolve(process.argv[2]), serial: process.argv[3], answers: "The poster is ready since nine.", thinks: 4000 }, async ({ adb, screen, check, out, app, win, openai, inBytes, service, tapNative, has, phone }) => {
  // No key yet: he says where it goes.
  await phone.click('.ph-percy .ph-header [aria-label="Call Percy"]');
  check("without a key, it says where to put one", !!(await until(() => has(".ph-sheet .sub", "needs a key of your own"), 5000)));
  await wait(500); // (it is still sliding in)
  await phone.click(".ph-sheet .ph-big");
  await until(async () => !(await has(".ph-sheet")), 5000);
  // On the PC: his settings, Calls.
  await win.evaluate(() => window.conversations.percy.state());
  const settings = app.waitForEvent("window");
  await win.evaluate(() => window.conversations.app.showSettings("connections"));
  const rows = await settings;
  await rows.getByRole("button", { name: "Connect calls" }).click();
  await rows.getByLabel("Your OpenAI key").fill(`sk-wrong-${"b2".repeat(12)}`);
  await rows.getByRole("button", { name: "Save" }).click();
  check("a key OpenAI doesn't know is refused", await rows.getByText("OpenAI doesn’t accept this key.").waitFor({ timeout: 10_000 }).then(() => true, () => false));
  await rows.screenshot({ path: path.join(out, "pc-key.png") });
  await rows.getByLabel("Your OpenAI key").fill(KEY);
  await rows.getByRole("button", { name: "Save" }).click();
  await rows.getByRole("button", { name: /^Calls/ }).click();
  check("the right one is kept, and what it was used for is shown", await rows.getByText("This month").waitFor({ timeout: 10_000 }).then(() => true, () => false));
  await rows.screenshot({ path: path.join(out, "pc-calls.png") });
  check("the window can't read it back", !(await rows.content()).includes(KEY));
  await rows.close();

  // The first call: what it costs, the microphone, and then him.
  await wait(700);
  await until(async () => (await has('.ph-percy .ph-header [aria-label="Call Percy"]')) && !(await has(".ph-sheet")));
  await phone.click('.ph-percy .ph-header [aria-label="Call Percy"]');
  check("the first time it says what it costs", !!(await until(() => has(".ph-sheet .sub", "5 cents a minute"), 5000)));
  await wait(400);
  screen("sheet");
  await phone.click(".ph-sheet .ph-big.accent");
  check("Android asks for the microphone", !!(await tapNative(/while using the app/i)));
  check("he picks up", !!(await until(() => has(".ph-call .time", "0:0"), 30_000)), await phone.evaluate(() => document.body.innerText.slice(0, 300)));
  const voice = openai.asked.find((a) => a.url === "/v1/live/sessions").body.session;
  check("with Willow", voice.audio.output.voice === "willow");
  await wait(1500);
  screen("on");
  check("his sound arrives, and moves the circles", !!(await until(() => phone.evaluate(() => Number(document.querySelector(".ph-call .him").style.getPropertyValue("--loud")) > 0.05), 10_000)));
  const heard = await inBytes();
  await wait(1500);
  check("yours arrives there", (await inBytes()) > heard + 20);
  const state = service();
  check("Android knows it as a call that uses the microphone", /isForeground=true/.test(state) && /types=0x0*80\b/.test(state), state.slice(0, 1500));
  check("the sound goes where a phone call's does", /MODE_IN_COMMUNICATION/.test(adb("shell", "dumpsys", "audio")));

  // You ask him something, and he looks.
  openai.send({ type: "session.output_transcript.delta", delta: "Hey you.", start_ms: 200, end_ms: 900 });
  openai.send({ type: "session.input_transcript.delta", delta: "Is the poster ready?", start_ms: 1500, end_ms: 2500 });
  openai.send({ type: "session.delegation.created", delegation: { id: "d1" } });
  check("the phone shows that he looks something up", !!(await until(() => has(".ph-call .doing", "Looking something up"), 5000)));
  screen("looking");
  check("his answer goes to his voice", !!(await until(() => openai.got.some((e) => e.type === "session.commentary.append" && e.delegation_id === "d1" && e.content === "The poster is ready since nine."), 15_000)));
  const [asked] = await app.evaluate(() => globalThis.percyTest.asked);
  check("he knew that you were on the phone, and what was said", asked.system.includes("talking to you on the phone") && asked.prompt.includes("User: Is the poster ready?"));
  check("the PC says it too", await win.getByText("On the phone with you").waitFor({ timeout: 5000 }).then(() => true, () => false));

  // Mute, speaker, and the rest of the app meanwhile.
  await phone.click(".ph-call .do button", 0);
  check("muted", !!(await until(() => has(".ph-call .time", "Muted"), 3000)));
  await phone.click(".ph-call .do button", 0);
  await phone.click(".ph-call .do button", 1);
  check("the loudspeaker", !!(await until(() => /setCommunicationDevice|speaker/i.test(adb("shell", "dumpsys", "audio").match(/Communication route[\s\S]{0,400}|mCommunicationDevice[^\n]*|Active communication device[^\n]*/i)?.[0] ?? ""), 5000)), adb("shell", "dumpsys", "audio").match(/ommunication[^\n]*/g)?.slice(0, 12).join(" | "));
  // A real phone call comes, is taken, and ends.
  adb("emu", "gsm", "call", "5551234");
  await wait(2500);
  adb("shell", "input", "keyevent", "5");
  const held = await until(() => has(".ph-call .time, .ph-callbar .v", "On hold"), 10_000);
  adb("emu", "gsm", "cancel", "5551234");
  check("a real phone call puts him on hold", !!held, adb("shell", "dumpsys", "audio").match(/[^\n]*MODE_IN[^\n]*/g)?.slice(-6).join(" | "));
  check("and he is back after it", !!(await until(async () => !(await has(".ph-call .time, .ph-callbar .v", "On hold")), 15_000)));
  adb("shell", "am", "start", "-n", `${APP}/.MainActivity`);
  await wait(1000);
  const goes = await inBytes();
  await wait(1000);
  check("...and hears you again", (await inBytes()) > goes + 20 && /MODE_IN_COMMUNICATION/.test(adb("shell", "dumpsys", "audio")));
  if (!(await has(".ph-call"))) await phone.click(".ph-callbar");
  adb("shell", "input", "keyevent", "4");
  check("back puts it in a bar", !!(await until(() => has(".ph-write .ph-callbar", "On the phone with Percy"), 3000)));
  await wait(400);
  screen("bar");
  await phone.click(".ph-bar button", 0);
  check("on the home screen too", !!(await until(() => has(".composer-wrap .ph-callbar"), 3000)));

  // Another app, and a dark screen: it goes on.
  adb("shell", "input", "keyevent", "3");
  await wait(6000);
  const away = await inBytes();
  await wait(3000);
  const later = await inBytes();
  check("behind another app he still hears you", later > away + 60, `${away} ${later}`);
  adb("shell", "input", "keyevent", "223");
  await wait(8000);
  const dark = await inBytes();
  await wait(3000);
  const still = await inBytes();
  check("and with the screen off", still > dark + 60, `${dark} ${still}`);
  check("and Android doesn't silence it", /pack:com\.samcan\.conversations[^\n]*(silenced:false|not silenced)|client[^\n]*silenced:false/.test(adb("shell", "dumpsys", "audio")), adb("shell", "dumpsys", "audio").match(/[^\n]*silenced[^\n]*/g)?.slice(-6).join(" | "));
  adb("shell", "input", "keyevent", "224");
  adb("shell", "wm", "dismiss-keyguard");
  await wait(800);
  adb("shell", "cmd", "statusbar", "expand-notifications");
  await wait(1500);
  screen("notification");
  const before = openai.got.length;
  // (Its clock counts, so Android's reader of the screen never comes to rest: pressed where it stands.)
  const [w, h] = /(\d+)x(\d+)/.exec(adb("shell", "wm", "size")).slice(1).map(Number);
  check("the notification is a call's, with his name", /category=call/.test(adb("shell", "dumpsys", "notification", "--noredact")));
  adb("shell", "input", "tap", String(Math.round(w * 0.5)), String(Math.round(h * 0.402)));
  check("and it hangs up", !!(await until(() => openai.got.slice(before).some((e) => e.type === "session.close"), 8000)));
  check("Android's side of it is over", !!(await until(() => !/CallService/.test(service()) && !/mode=MODE_IN_COMM/i.test(adb("shell", "dumpsys", "audio").match(/Audio mode[\s\S]{0,200}/)?.[0] ?? ""), 8000)));
  adb("shell", "cmd", "statusbar", "collapse");
  adb("shell", "am", "start", "-n", `${APP}/.MainActivity`);
  await wait(1200);

  // In his chat, on both.
  await phone.click(".ph-bar button", 2);
  check("the call stands in his chat", !!(await until(() => has(".ph-percy .percy-call", "You called, 2 min"), 8000)));
  await wait(500);
  screen("line");
  await phone.click(".ph-percy button.percy-call", -1);
  check("with what was said", !!(await until(async () => (await has(".percy-words", "Is the poster ready?")) && (await has(".percy-words", "The poster is ready since nine.")), 8000)));
  await wait(500);
  screen("words");
  const lineOnPc = win.locator(".percy-call").last();
  await lineOnPc.click();
  check("on the PC too", await win.locator(".percy-call-sheet").getByText("Is the poster ready?").waitFor({ timeout: 5000 }).then(() => true, () => false));
  await wait(400);
  await win.screenshot({ path: path.join(out, "pc-words.png") });
  await win.keyboard.press("Escape");

  // A second one needs no sheet; the PC goes, and so does he (also from calls so short that the PC never told of them).
  adb("shell", "input", "keyevent", "4");
  const took = [];
  for (let i = 0; i < 8; i++) {
    await wait(600);
    await phone.click('.ph-percy .ph-header [aria-label="Call Percy"]');
    const on = await until(() => has(".ph-call .time", "0:0"), 20_000);
    if (!i) check("the next call starts at once", !!on);
    await app.evaluate(() => globalThis.percyTest.service().calls.end());
    const at = Date.now();
    await until(async () => !(await has(".ph-call")), 20_000);
    took.push(Date.now() - at);
  }
  check(`ended from the PC's side, it is over on the phone at once, every time (${took.join(", ")} ms)`, took.every((ms) => ms < 4000));
  const logs = path.join(sandboxEnv.CONVERSATIONS_DATA_DIR, "app.log");
  check("the key is in no log", !fs.existsSync(logs) || !fs.readFileSync(logs, "utf8").includes(KEY));
});
process.exit(failed ? 1 : 0);

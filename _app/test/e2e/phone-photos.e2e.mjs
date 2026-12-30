// Photos from the phone, to Percy and into a chat: chosen or taken, seen before they go, taken off again,
// big ones, several at once, one without words, and a connection that is gone. (On Android itself, with its
// own picker and camera: phone-photos-android.e2e.mjs.)
//   node test/e2e/phone-photos.e2e.mjs <shots dir> [ws://127.0.0.1:8787]     (what it needs: phone-window.mjs)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { inWindow, until, wait } from "./phone-window.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
// (Its chats are its own: none goes among the real ones on this PC.)
const claude = fs.mkdtempSync(path.join(os.tmpdir(), "pigeon-phone-photos-e2e-"));
const failed = await inWindow(
  {
    out: process.argv[2],
    relay: process.argv[3],
    env: { CLAUDE_CONFIG_DIR: claude, CONVERSATIONS_SDK_DIR: path.join(here, "..", "helpers", "fake-claude-sdk") },
    ready: ({ powerMonitor }) => {
      powerMonitor.getSystemIdleTime = () => 9999;
      const t = globalThis.percyTest;
      t.asked = [];
      t.ports.brain = { think: async (a) => (a.tools?.list.some((x) => x.name === "react") ? (t.asked.push((a.images ?? []).map((i) => ({ name: i.name, mediaType: i.mediaType, data: i.data }))), { text: "I see it.", tokens: 10 }) : { text: null, tokens: 0, error: { kind: "other", message: "test" } }) };
      t.service().setSettings({ on: true });
      const c = t.service().core;
      for (const kind of ["msg", "rx"]) for (const k of c.store.keys(kind)) c.store.set(`${kind}:${k}`, null);
    },
  },
  async ({ app, phone, ctx, check, shot }) => {
    /** A picture as a phone's camera makes them: `grain` makes it as heavy as a real one. */
    const make = async (name, w, h, colour, { type = "image/jpeg", grain = false } = {}) => ({
      name,
      mimeType: type,
      buffer: Buffer.from(
        await phone.evaluate(
          async ([w, h, colour, type, grain]) => {
            const c = new OffscreenCanvas(w, h), x = c.getContext("2d");
            x.fillStyle = colour;
            x.fillRect(0, 0, w, h);
            if (grain) {
              const d = x.getImageData(0, 0, w, h);
              for (let i = 0; i < d.data.length; i++) if (i % 4 !== 3) d.data[i] = Math.max(0, Math.min(255, d.data[i] + (Math.random() - 0.5) * 70));
              x.putImageData(d, 0, 0);
            }
            x.fillStyle = "white";
            x.fillRect(w * 0.1, h * 0.1, w * 0.3, h * 0.1);
            const b = new Uint8Array(await (await c.convertToBlob({ type, quality: 0.95 })).arrayBuffer());
            let s = "";
            for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768));
            return btoa(s);
          },
          [w, h, colour, type, grain],
        ),
        "base64",
      ),
    });
    const small = await make("beach.png", 600, 400, "#2f6f9f", { type: "image/png" });
    const big = await make("IMG_1.jpg", 4000, 3000, "#a05030", { grain: true });
    const more = [await make("IMG_2.jpg", 3000, 4000, "#407040", { grain: true }), await make("IMG_3.jpg", 4000, 3000, "#604080", { grain: true }), await make("IMG_4.jpg", 4000, 3000, "#808020", { grain: true })];
    const sheet = phone.getByRole("dialog", { name: "Add photos" });
    const choose = async (files, what = "Choose photos", scope = ".ph-percy") => {
      await phone.locator(`${scope} button[aria-label="${scope === ".ph-percy" ? "Add photos" : "Attach an image or file"}"]`).tap();
      const [chooser] = await Promise.all([phone.waitForEvent("filechooser"), sheet.getByText(what).tap()]);
      await chooser.setFiles(files);
      return chooser;
    };
    const asked = () => app.evaluate(() => globalThis.percyTest.asked);
    const sizeOf = (i) => phone.evaluate(async (src) => { const i = new Image(); i.src = src; await i.decode(); return [i.naturalWidth, i.naturalHeight]; }, `data:${i.mediaType};base64,${i.data}`).catch(() => null);
    const thumbs = phone.locator(".ph-pill .photos img"), send = phone.locator(".ph-percy .go"), box = phone.getByLabel("Message Percy");
    const colour = (scheme) => phone.emulateMedia({ colorScheme: scheme });

    await phone.locator(".ph-bar button").nth(2).click();
    await box.waitFor();
    await wait(500);
    await shot("photo-empty");
    // The choice, and thinking better of it.
    await phone.getByLabel("Add photos").tap();
    await sheet.waitFor();
    await wait(400);
    await shot("photo-choice");
    await colour("dark");
    await wait(200);
    await shot("photo-choice-dark");
    await colour("light");
    await phone.touchscreen.tap(200, 200);
    await sheet.waitFor({ state: "detached" });
    check("closed without choosing: nothing is added, and the button works again", !(await thumbs.count()) && (await phone.getByLabel("Add photos").isEnabled()));

    const camera = await choose(small, "Take a photo");
    check("Take a photo asks for one, from the camera", !camera.isMultiple() && (await camera.element().getAttribute("capture")) === "environment");
    await thumbs.first().waitFor();
    check("a photo shows before it goes", (await thumbs.count()) === 1);
    check("and can go without a word", await send.isEnabled());
    await wait(200);
    await shot("photo-one");
    const chosen = await choose([big]);
    check("Choose photos takes several", chosen.isMultiple());
    await until(async () => (await thumbs.count()) === 2);
    await phone.getByLabel("Remove photo 1").tap();
    check("one taken off again leaves the other", (await thumbs.count()) === 1 && (await thumbs.first().getAttribute("alt")) === "IMG_1.jpg");

    // One without a word, big.
    await send.tap();
    const first = await until(async () => (await asked())[0]);
    check("a photo without words reaches Percy", first?.length === 1, first?.map((x) => x.name));
    const s = first && (await sizeOf(first[0]));
    check("smaller, but sharp", !!s && Math.max(...s) <= 2000 && Math.max(...s) >= 900 && first[0].data.length < 1.4e6, { was: big.buffer.length, is: first?.[0].data.length, s });
    check("the box is empty again", !!(await until(async () => !(await thumbs.count()) && (await phone.getByLabel("Add photos").isEnabled()))));
    check("what you sent shows in the chat", !!(await until(() => phone.locator(".ph-percy .you .bubble-image img").count())));
    await phone.locator(".ph-percy .you .bubble-image").first().tap();
    check("and opens whole", !!(await until(() => phone.locator('[role="dialog"] img').count())));
    await wait(300);
    await shot("photo-open");
    await phone.keyboard.press("Escape");
    await wait(300);

    // Four with words; a fifth has no place.
    await choose([small, ...more, big]);
    await until(async () => (await thumbs.count()) === 4, 60_000);
    check("four fit, and it says so", (await thumbs.count()) === 4 && !!(await until(() => phone.getByText("Only 4 pictures fit").count(), 3000)));
    await box.fill("Which of these is the best one for the front page, do you think? The first is from the boat, the rest from the beach.");
    await wait(200);
    await shot("photo-four");
    await colour("dark");
    await wait(200);
    await shot("photo-four-dark");
    await colour("light");
    await phone.getByLabel("Add photos").tap();
    check("no more than four", !(await sheet.count()) && !!(await phone.getByText("4 pictures at a time").count()));
    const t0 = Date.now();
    await send.tap();
    const four = await until(async () => (await asked())[1], 60_000);
    check("all four reach him, in order", four?.map((x) => x.name).join() === "beach.png,IMG 2.jpg,IMG 3.jpg,IMG 4.jpg", four?.map((x) => x.name));
    console.log(`      (${Date.now() - t0} ms, ${Math.round(four.reduce((n, x) => n + x.data.length, 0) / 1000)} kB)`);
    await until(() => phone.evaluate(() => document.querySelectorAll(".ph-percy .bubble-image img").length === 5));
    await wait(600);
    await shot("photo-sent");
    await colour("dark");
    await wait(200);
    await shot("photo-sent-dark");
    await colour("light");

    // Something that is no picture at all.
    await choose([{ name: "broken.jpg", mimeType: "image/jpeg", buffer: Buffer.alloc(3_000_000, 7) }]);
    check("one that can't be read is said, not sent", !!(await until(() => phone.getByText("One picture couldn’t be read").count(), 5000)) && !(await thumbs.count()));

    // The connection goes while it is on its way: the PC gets it, and its word is lost, or it never gets it.
    await choose([small]);
    await box.fill("From the train");
    await app.evaluate(() => {
      const c = globalThis.percyTest.service().core;
      globalThis.kept = c.write;
      c.write = () => { throw new Error("test: lost"); };
    });
    await send.tap();
    check("it didn't get there: it says so, and photo and words are still in the box", !!(await until(() => phone.getByText("That didn’t reach your PC. Try again.").count(), 10_000)) && (await thumbs.count()) === 1 && (await box.inputValue()) === "From the train");
    await wait(300);
    await shot("photo-failed");
    await app.evaluate(() => (globalThis.percyTest.service().core.write = globalThis.kept));
    await send.tap();
    check("again, and it is there, once", !!(await until(async () => (await asked()).length === 3)) && !!(await until(async () => !(await thumbs.count()))) && (await box.inputValue()) === "");

    // An ordinary chat: the same choice, the same photos.
    await phone.locator(".ph-bar button").nth(0).click();
    const chat = phone.locator(".composer textarea").first();
    await chat.waitFor();
    await wait(500);
    await choose([big], "Choose photos", ".composer");
    const chips = phone.locator(".composer .attach-chip");
    check("a photo goes into a chat's message box, too", !!(await until(() => chips.count())));
    await shot("photo-chat");
    await colour("dark");
    await wait(200);
    await shot("photo-chat-dark");
    await colour("light");
    await choose([small], "Take a photo", ".composer");
    await until(async () => (await chips.count()) === 2);
    await phone.locator(".composer .attach-chip .remove").first().tap();
    check("and is taken off again", (await chips.count()) === 1);
    await choose([big], "Choose photos", ".composer");
    await until(async () => (await chips.count()) === 2);
    await phone.locator(".composer .send").first().tap();
    check("and is sent, and shows in that chat", !!(await until(async () => (await phone.locator(".bubble-image img").count()) >= 2, 40_000)));
    await wait(800);
    await shot("photo-chat-sent");
  },
);
fs.rmSync(claude, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
process.exit(failed ? 1 : 0);

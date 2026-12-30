// Percy typing, on the phone: every bubble with the dots is as small as the dots, the one before his
// answer starts as much as the ones between its bubbles, and the last is gone when the answer is there.
//   node test/e2e/phone-typing.e2e.mjs <shots dir> [ws://127.0.0.1:8787]     (what it needs: phone-window.mjs)
import { inWindow, until, wait } from "./phone-window.mjs";

const failed = await inWindow(
  {
    out: process.argv[2],
    relay: process.argv[3],
    ready: ({ powerMonitor }) => {
      powerMonitor.getSystemIdleTime = () => 9999;
      const t = globalThis.percyTest;
      t.ports.brain = { think: async (a) => (a.tools?.list.some((x) => x.name === "react") ? (await new Promise((r) => setTimeout(r, 1500)), { text: "Sure.\n\nThe second one takes a little longer to say than the first.\n\nThat's all.", tokens: 10 }) : { text: null, tokens: 0, error: { kind: "other", message: "test" } }) };
      t.service().setSettings({ on: true });
      const c = t.service().core;
      for (const kind of ["msg", "rx"]) for (const k of c.store.keys(kind)) c.store.set(`${kind}:${k}`, null);
    },
  },
  async ({ phone, check, shot }) => {
    await phone.locator(".ph-bar button").nth(2).click();
    await phone.getByLabel("Message Percy").waitFor();
    // Every size a bubble with dots has, and whether it came before his first words of this answer.
    await phone.evaluate(() => {
      window.seen = [];
      const look = () => {
        const all = [...document.querySelectorAll(".ph-percy .percy-typing")];
        const said = document.querySelectorAll(".ph-percy .percy-bubble[data-n]").length;
        for (const e of all) window.seen.push({ said, w: Math.round(e.getBoundingClientRect().width), h: Math.round(e.getBoundingClientRect().height), both: all.length });
        requestAnimationFrame(look);
      };
      look();
    });
    for (const [n, scheme] of [[1, "light"], [2, "dark"]]) {
      const before = (n - 1) * 3;
      await phone.emulateMedia({ colorScheme: scheme });
      await phone.evaluate(() => (window.seen = []));
      await phone.getByLabel("Message Percy").fill(`Question ${n}`);
      await phone.locator(".ph-percy .go").tap();
      await phone.locator(".percy-typing").first().waitFor();
      await wait(200);
      await shot(`typing-first-${scheme}`);
      await until(() => phone.evaluate((b) => window.seen.some((x) => x.said > b), before));
      await wait(200);
      await shot(`typing-later-${scheme}`);
      const done = await until(() => phone.evaluate((b) => document.querySelectorAll(".percy-bubble[data-n]").length === b + 3 && performance.now(), before));
      await wait(50);
      check(`answer ${n}: no dots once all of it is there`, !!done && !(await phone.locator(".percy-typing").count()));
      const seen = await phone.evaluate(() => window.seen);
      const first = seen.filter((x) => x.said === before), later = seen.filter((x) => x.said > before);
      const wide = (l) => [...new Set(l.map((x) => x.w))].join();
      check(`answer ${n}: the dots before it starts are in a small bubble`, first.length > 5 && first.every((x) => x.w < 70 && x.h <= 44), `${wide(first)} wide`);
      check(`answer ${n}: and so are the ones between its bubbles, just as big`, later.length > 5 && wide(later) === wide(first), `${wide(later)} wide`);
      check(`answer ${n}: never two at once`, seen.every((x) => x.both === 1));
    }
  },
);
process.exit(failed ? 1 : 0);

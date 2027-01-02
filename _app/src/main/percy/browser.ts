// What Percy does on a page, through the browser's own tools. What his refs stand for is read from the
// page by the app, never taken from a model: once before the check looks (that is what the check and the
// Log are shown), and again right before each step. If it isn't the same then, nothing more is done.

import { pressesIt, type AskedStep, type PageDeed, type PageStep, type PageTarget } from "../../percy/browser.ts";
import { noWord } from "../../percy/apps.ts";
import type { BrowserPort } from "./ports.ts";

export const PAGE_CHANGED = "The page is no longer as it was when this was looked at, so nothing was done.";
const same = (a: PageTarget | null | undefined, b: PageTarget | null | undefined) => (!a || !b ? !a && !b : a.name === b.name && a.role === b.role && a.secret === b.secret && a.frame === b.frame && a.goes === b.goes && a.form === b.form);

/** His steps with what each is done to, on the page as it is now. A sentence: why not. */
export async function pageDeed(web: BrowserPort, steps: AskedStep[]): Promise<PageDeed | string> {
  const seen = await web.targets([...steps.map((s) => (s.do === "key" ? null : s.ref)), null]);
  if (typeof seen === "string") return seen;
  // (A key goes where the keyboard is: where it is now, or on what the step before it was done to.)
  let at = seen.targets.at(-1) ?? undefined;
  const out: PageStep[] = [];
  for (const [i, s] of steps.entries()) {
    if (s.do === "key") {
      // (Other keys may have moved the keyboard to something nobody has looked at.)
      if (pressesIt(s.keys) && steps[i - 1]?.do === "key") return `Step ${i + 1}: after other keys it can’t be said what Enter or Space would set off. Do the keys before it first, and look at the page again.`;
      out.push({ ...s, ...(at ? { on: at } : {}) });
      continue;
    }
    const on = seen.targets[i];
    if (!on) return `There is no ${s.ref} on the page now. Read the page again.`;
    if (s.do === "click" && s.answer !== undefined) {
      if (typeof seen.asks !== "string") return `Step ${i + 1}: the page hasn’t asked anything in a pop-up box, so there is nothing to answer. Click first: if it asks, you are told what.`;
      out.push({ ...s, on, asks: seen.asks });
    } else out.push({ ...s, on } as PageStep);
    at = on;
  }
  return { url: seen.url, title: seen.title, steps: out };
}

/** Does it, step by step. It stops at the first step that doesn't work, and says how far it got. */
export async function actOn(web: BrowserPort, p: PageDeed): Promise<{ ok: boolean; text: string; /** The step it stopped at gave no answer. */ unsure?: boolean }> {
  const off = web.off();
  if (off) return { ok: false, text: off };
  const first = await web.targets(p.steps.map((s) => (s.do === "key" ? null : s.ref)));
  if (typeof first === "string") return { ok: false, text: first };
  // Everything it names must still be there, and be what it was: otherwise not even the first step is done.
  if (first.url !== p.url || p.steps.some((s, i) => s.do !== "key" && !same(first.targets[i], s.on))) return { ok: false, text: PAGE_CHANGED };
  let done = 0;
  const tab = () => ((t) => (typeof t === "string" ? undefined : t.find((x) => x.current)?.id))(web.tabs());
  const from = tab();
  // (What the browser stopped on the way: a step can work and still lead nowhere.)
  let held = "";
  const stopped = (why: string) => ({ ok: false, text: done ? `Step ${done + 1} of ${p.steps.length} didn’t work, and the ones after it weren’t done: ${why}` : why });
  for (const s of p.steps) {
    // (An earlier step may have changed the page under the later ones.)
    const now = await web.targets([s.do === "key" ? null : s.ref]);
    if (typeof now === "string") return stopped(now);
    if (s.do === "click" && s.answer !== undefined && now.asks !== s.asks) return stopped(PAGE_CHANGED);
    if (!same(now.targets[0], s.on)) return stopped(s.do === "key" ? "The keyboard isn’t where it was expected to be, so no key was pressed." : PAGE_CHANGED);
    let r = s.do === "set" ? await web.call("form_input", { ref: s.ref, value: s.value }) : s.do === "key" ? await web.call("computer", { action: "key", text: s.keys }) : await web.call("computer", { action: "left_click", ref: s.ref, ...(s.do === "click" && s.answer !== undefined ? { prompt_answer: s.answer } : {}) });
    if (s.do === "type" && !r.isError) {
      // (The click must have put the keyboard into that very field.)
      const at = await web.targets([null]);
      if (typeof at === "string" || !same(at.targets[0], s.on)) return stopped("The click didn’t put the keyboard into that field, so nothing was typed.");
      r = await web.call("computer", { action: "type", text: s.text });
    }
    if (r.isError) return { ...stopped(r.text), ...(noWord(r.text) ? { unsure: true } : {}) };
    try {
      const told = JSON.parse(r.text) as { stopped?: unknown; note?: unknown };
      held = [told.stopped, told.note].filter(Boolean).join(" ").replace("do the same press again and give your answer with it (prompt_answer)", "do the same click again with your answer") || held;
    } catch {}
    done++;
  }
  const end = await web.targets([]);
  const now = tab();
  const where = now !== undefined && now !== from ? "It opened in a new tab, which is the one you are in now. It" : "The tab now";
  return { ok: true, text: (held ? `${held} ` : "") + (typeof end === "string" ? "" : `${where} shows “${end.title.replace(/\s+/g, " ").trim().slice(0, 160)}”, ${end.url.slice(0, 300)}`) };
}

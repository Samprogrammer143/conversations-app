// Percy in the built-in browser: a tab of his own, those his clicks open, and a few of the browser's own tools in it. He is
// there as a chat on Auto is, but with nobody to ask: whatever the browser itself would put to you first
// (paying, buying, deleting, another site's page inside a page) is refused. What he may do at all is
// decided before, by his own boundaries (tools.ts, policy.ts). Blocked sites stay blocked, and there is
// no script, no upload and no sign-in with a saved password in here.

import type { BrowserPreferences } from "../../shared/api";
import { KEPT, SEARCH } from "../../percy/browser";
import { AgentRefused, type AgentOwner, type BrowserPane } from "../browser/pane";
import { runTool } from "../browser/tools";
import type { BrowserPort, Picture } from "./ports";

/** His key among the browser's tabs. No chat can have it, or name it to the browser's tool server (those keys are longer). */
export const PERCY_TAB = "percy";
const TOOLS = new Set(["navigate", "read_page", "find", "get_page_text", "form_input", "computer"]);
const ACTIONS = new Set(["screenshot", "scroll", "scroll_to", "left_click", "type", "key"]);
/** The longest one step in the browser may take: after that he is told that it didn't answer, and thinks on. */
const STEP_MS = 30_000;
/** His own tab and those his clicks opened, at most. */
const TABS = 4;
const NO_PAGE = "No page is open in your tab of the browser yet.";

/** `existing`: the browser if it has been made already (his tab is closed without making one). */
export function browserPort(d: { pane: () => BrowserPane; existing: () => BrowserPane | null; preferences: () => BrowserPreferences }, stepMs = STEP_MS): BrowserPort {
  let stop = new AbortController();
  async function bounded<T>(pane: BrowserPane, o: AgentOwner, id: number, action: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        action,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            if (stop.signal === o.signal) {
              pane.markStalled(PERCY_TAB, id);
              stop.abort();
              stop = new AbortController();
            }
            reject(new AgentRefused("This step timed out. The tab was left open. Open an address to continue in a fresh tab."));
          }, stepMs);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
  const off = () => (d.preferences().enabled ? null : "Models may not use the built-in browser here: the user switched that off in Pigeon’s settings.");
  /** `search`: the one thing that goes ahead where the browser would ask, a search of his own (its words are in the address). */
  const owner = (search: boolean, held: { why?: string }): AgentOwner => ({
    model: "percy",
    conversationId: null,
    mode: "auto",
    name: "Percy",
    quiet: true,
    tabs: TABS,
    signal: stop.signal,
    confirm: async (request) => {
      if (!search) held.why = (request.why ?? request.title).replace(/^Asks even on Auto: /, "").replace(/[.?]$/, "");
      return search;
    },
  });
  const fail = (text: string) => ({ text, isError: true, images: [] as Picture[] });
  const words = (e: unknown) => (e instanceof AgentRefused ? e.message : `The browser couldn’t do that: ${(e as Error).message}`);
  return {
    off,
    async call(tool, args) {
      const no = off();
      if (no) return fail(no);
      if (!TOOLS.has(tool) || (tool === "computer" && !ACTIONS.has(String(args.action)))) return fail("Percy has no such tool in the browser.");
      const held: { why?: string } = {};
      const o = owner(tool === "navigate" && typeof args.url === "string" && args.url.startsWith(SEARCH), held);
      try {
        const pane = d.pane();
        // (His own tab is opened when he first needs it. A click may have opened another: then he is in that one.)
        let tab = pane.agentTabsContext(PERCY_TAB, o, true).availableTabs[0];
        if (!tab) return fail("The browser couldn’t open a tab.");
        if (tool === "navigate" && typeof args.url === "string" && !/^(back|forward)$/i.test(args.url.trim())) {
          pane.recoverTab(PERCY_TAB, o, tab.tabId);
          tab = pane.agentTabsContext(PERCY_TAB, o, true).availableTabs[0];
        }
        // (Reading an empty tab never answers.)
        if (tool !== "navigate" && ["", "about:blank"].includes(pane.agentTabsContext(PERCY_TAB, o, false).availableTabs[0]?.url ?? "")) return fail(NO_PAGE);
        const r = await bounded(pane, o, tab.tabId, runTool(pane, PERCY_TAB, o, tool, { ...args, tabId: tab.tabId }));
        const text = r.content.flatMap((c) => (c.type === "text" ? [c.text] : [])).join("\n");
        return { text: r.isError && held.why ? `${KEPT}: ${held.why}.` : text, isError: !!r.isError, images: r.content.flatMap((c) => (c.type === "image" ? [{ data: c.data, mimeType: c.mimeType }] : [])) };
      } catch (e) {
        return fail(words(e));
      }
    },
    async targets(refs) {
      const no = off();
      if (no) return no;
      try {
        const pane = d.pane();
        const o = owner(false, {});
        const tab = pane.agentTabsContext(PERCY_TAB, o, false).availableTabs[0];
        if (!tab) return NO_PAGE;
        const ids = refs.map((x) => (x === null ? null : Number(/^ref_(\d{1,6})$/.exec(x)?.[1] ?? 0)));
        const r = await bounded(pane, o, tab.tabId, pane.agentDescribe(PERCY_TAB, o, ids));
        return { url: r.url, title: r.title, targets: r.targets, asks: pane.agentQuestion(PERCY_TAB, o) };
      } catch (e) {
        return words(e);
      }
    },
    tabs(to = {}) {
      const no = off();
      if (no) return no;
      try {
        const pane = d.pane();
        const o = owner(false, {});
        if (to.close !== undefined) pane.agentTurnTo(PERCY_TAB, o, to.close, true);
        if (to.show !== undefined) pane.agentTurnTo(PERCY_TAB, o, to.show, false);
        return pane.agentTabs(PERCY_TAB, o).map((t) => ({ id: t.tabId, title: t.title, url: t.url, current: t.current }));
      } catch (e) {
        return words(e);
      }
    },
    holds: (at) => {
      try {
        return d.existing()?.heldOnAuto({ url: at.url, label: at.label, ...(at.goes ? { destination: at.goes } : {}) }) ?? null;
      } catch {
        return null;
      }
    },
    close() {
      stop.abort();
      stop = new AbortController();
      try {
        d.existing()?.closeOwn(PERCY_TAB);
      } catch {}
    },
  };
}

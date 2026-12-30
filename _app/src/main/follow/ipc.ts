// What the windows ask about your projects' files (shared/follow.ts); the work is index.ts's.

import type { FollowChoice } from "../../shared/follow";
import type { Follow } from "./index";

const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 400;
const isPath = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 4000;
const NO = { ok: false, err: "That can’t be done." };
function choices<T extends null | never>(v: unknown, nulls: boolean): Record<string, FollowChoice | T> {
  const out: Record<string, FollowChoice | T> = {};
  if (v && typeof v === "object") for (const [p, c] of Object.entries(v).slice(0, 100_000)) if (isPath(p) && (c === "ordinary" || c === "private" || c === "out" || c === "in" || (nulls && c === null))) out[p] = c as FollowChoice | T;
  return out;
}

export function registerFollow(d: { handle: (channel: string, fn: (...args: any[]) => unknown) => void; follow: Follow; pickFolder: (title: string) => Promise<string | null>; open: (project: string | null) => void }) {
  const { handle, follow } = d;
  const picked = (list: unknown) => (Array.isArray(list) ? list : []).filter((x) => isId(x?.id)).map((x) => ({ id: x.id as string, choices: choices<never>(x.choices, false) }));
  /** Whatever goes wrong is said, in words. */
  const said = (channel: string, fn: (...args: any[]) => Promise<{ ok: boolean; err?: string }> | { ok: boolean; err?: string }) =>
    handle(channel, async (...args: unknown[]) => {
      try {
        return await fn(...args);
      } catch (e) {
        return { ok: false, err: (e as Error).message };
      }
    });
  handle("follow:view", () => follow.view());
  handle("follow:count", () => void follow.count());
  handle("follow:look", (id: unknown, c: unknown) => (isId(id) ? follow.look(id, choices<never>(c, false)) : { err: NO.err }));
  said("follow:add", (list: unknown) => {
    const all = picked(list);
    return all.length ? follow.add(all) : NO;
  });
  said("follow:stop", (id: unknown) => (isId(id) ? follow.stopSaving(id) : NO));
  said("follow:choose", (id: unknown, c: unknown) => (isId(id) ? follow.choose(id, choices<null>(c, true)) : NO));
  said("follow:answer", (id: unknown, file: unknown, how: unknown) => (isId(id) && isPath(file) && (how === "mine" || how === "theirs" || how === "separate") ? follow.answer(id, file, how) : NO));
  said("follow:allowGone", (id: unknown) => (isId(id) ? follow.allowGone(id) : NO));
  said("follow:confirm", (id: unknown, what: unknown) => (isId(id) && (what === "same" || what === "again" || what === "first") ? follow.confirm(id, what) : NO));
  said("follow:mend", () => follow.mend());
  handle("follow:sync", async (id: unknown) => {
    await follow.refresh(true).catch(() => undefined);
    if (isId(id)) await follow.sync(id);
    else void follow.all();
  });
  handle("follow:bringList", async () => {
    await follow.refresh().catch(() => undefined);
    return follow.bringList();
  });
  handle("follow:bringPick", async (id: unknown) => {
    const folder = await d.pickFolder(isId(id) ? "Where is it, or where should it go?" : "One folder for all of them");
    if (!folder) return null;
    await follow.place(isId(id) ? id : null, folder);
    return follow.bringList();
  });
  said("follow:bring", (ids: unknown) => follow.bring((Array.isArray(ids) ? ids : []).filter(isId)));
  said("follow:askOther", (id: unknown) => (isId(id) ? follow.askOther(id) : NO));
  said("follow:cancelAsk", (id: unknown) => (isId(id) ? follow.cancelAsk(id) : NO));
  said("follow:everyday", (yes: unknown, list: unknown, unticked: unknown) => follow.setEveryday(yes === true, picked(list), (Array.isArray(unticked) ? unticked : []).filter(isId)));
  said("follow:leave", (id: unknown) => (isId(id) ? follow.leave(id) : NO));
  handle("follow:kept", (id: unknown) => (isId(id) ? follow.keptOf(id).slice(0, 500) : []));
  said("follow:putBack", (id: unknown) => (typeof id === "string" && /^\d{13}-[0-9a-f]{8}$/.test(id) ? follow.putBack(id) : NO));
  handle("follow:open", (id: unknown) => d.open(isId(id) ? id : null));
}

// Chats kept private on this PC stay off your phone too: a call that names one is refused, and
// whatever a phone is sent (an answer, or something that happened) leaves them out.

/** Does this call name a private chat (its id, a link to it, or an image's place in it)? */
export function namesPrivate(args: unknown, ids: ReadonlySet<string>): boolean {
  if (!ids.size) return false;
  const walk = (v: unknown): boolean => {
    if (typeof v === "string") {
      if (v.length < 36) return false;
      const low = v.toLowerCase();
      for (const id of ids) if (low.includes(id)) return true;
      return false;
    }
    if (Array.isArray(v)) return v.some(walk);
    return !!v && typeof v === "object" && Object.entries(v).some(([k, x]) => walk(k) || walk(x));
  };
  return walk(args);
}

const NOTHING = Symbol("nothing");

/** `value` without its private chats; undefined when all of it was about one. */
export function withoutPrivate(value: unknown, ids: ReadonlySet<string>): unknown {
  if (!ids.size) return value;
  const secret = (v: unknown) => typeof v === "string" && ids.has(v.toLowerCase());
  const walk = (v: unknown): unknown => {
    if (secret(v)) return NOTHING;
    if (Array.isArray(v)) return v.map(walk).filter((x) => x !== NOTHING);
    if (!v || typeof v !== "object") return v;
    const o = v as Record<string, unknown>;
    if (secret(o.id) || secret(o.conversationId)) return NOTHING;
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(o)) {
      if (secret(k)) continue;
      const w = walk(x);
      if (w !== NOTHING) out[k] = w;
    }
    return out;
  };
  const out = walk(value);
  return out === NOTHING ? undefined : out;
}

// A chat that carries on by itself when a usage limit resets (Figma "Antigravity (for review)"
// G3): the card above the message box, with the time and a way to call it off.
import { useEffect, useState } from "react";
import { Icon } from "../components/Icon";
import { Button } from "../components/controls";
import { api } from "../lib/api";
import { time24 } from "../lib/format";

type Wait = { at: string; label: string | null };
const waits = new Map<string, Wait>();
const listeners = new Set<() => void>();
const changed = () => {
  for (const l of listeners) l();
};
let started = false;
/** Follows the waits: the ones under way when the window opened, then each change. */
function follow() {
  if (started) return;
  started = true;
  api.on("chat-resume", (r) => {
    if (r.at) waits.set(r.conversationId, { at: r.at, label: r.label });
    else waits.delete(r.conversationId);
    changed();
  });
  void api.chat.resumes().then((list) => {
    for (const w of list) if (!waits.has(w.conversationId)) waits.set(w.conversationId, { at: w.at, label: w.label });
    changed();
  }, () => {});
}

/** The wait for a chat, if it has one (re-rendering the caller when it changes). */
export function useResume(id: string): Wait | null {
  const [, bump] = useState(0);
  useEffect(() => {
    follow();
    const l = () => bump((n) => n + 1);
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);
  return waits.get(id) ?? null;
}

export function ResumeBanner({ id, wait }: { id: string; wait: Wait | null }) {
  if (!wait) return null;
  return (
    <div className="banner accent" role="status">
      <Icon name="clock" />
      <div className="text">
        <span className="title">{`Carries on at ${time24(wait.at)}, when the limit resets`}</span>
        <span className="sub">{`The chat sends “Carry on” to ${wait.label ?? "the model"} by itself. Sending anything first cancels it.`}</span>
      </div>
      <Button kind="plain" onClick={() => void api.chat.cancelResume(id).catch(() => {})}>
        Don't carry on
      </Button>
    </div>
  );
}

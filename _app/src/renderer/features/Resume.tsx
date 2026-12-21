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
api.on("chat-resume", (r) => {
  if (r.at) waits.set(r.conversationId, { at: r.at, label: r.label });
  else waits.delete(r.conversationId);
  for (const l of listeners) l();
});

/** The wait for a chat, if it has one. */
export const resumeFor = (id: string): Wait | null => waits.get(id) ?? null;

export function ResumeBanner({ id }: { id: string }) {
  const [, bump] = useState(0);
  useEffect(() => {
    const l = () => bump((n) => n + 1);
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);
  const w = waits.get(id);
  if (!w) return null;
  return (
    <div className="banner accent" role="status">
      <Icon name="clock" />
      <div className="text">
        <span className="title">{`Carries on at ${time24(w.at)}, when the limit resets`}</span>
        <span className="sub">{`The chat sends “Carry on” to ${w.label ?? "the model"} by itself. Sending anything first cancels it.`}</span>
      </div>
      <Button kind="plain" onClick={() => void api.chat.cancelResume(id)}>
        Don't carry on
      </Button>
    </div>
  );
}

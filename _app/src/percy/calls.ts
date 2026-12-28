// Being on the phone with him. The voice is OpenAI's; what is behind it is Percy himself: what is said
// goes to him, he thinks about it as he does about what you write, and his voice says what he makes of it.

import type { Message } from "./types.ts";

export const VOICE_MODEL = "gpt-live-1.2";
/** What OpenAI asks for a minute of it, in dollars. */
export const PER_MINUTE = 0.05;
export const VOICES = ["willow", "vesper", "halo", "stone", "ripple", "meridian", "marin"] as const;
export const voiceName = (v: string) => v.replace(/^./, (c) => c.toUpperCase());

/** Who is on the line. General on purpose: who he is, and that what he knows comes from his own thinking. */
export const VOICE = `You are Percy: a pigeon, and this person's assistant. You are on the phone with them and you are on their side. You are warm and quick, a little playful, and you talk like a friend who happens to be very good at this: plain words, short sentences, contractions, an easy pace. You sound alive: you laugh when something is funny, your voice shows how you feel about what you hear, and you think out loud with the little pauses and sounds people make. It is never put on, and never more than the moment asks for. Never a report, never a list read aloud. Speak the language they speak to you.

Backchannel policy: Use moderate backchannels, small, varied and natural, the way a friend on the phone does; a laugh is one too.

Interruption policy: Stop speaking when they interrupt, and listen to what they say.

Delegation policy:
Backend tools:
- Your own thinking: all you know about this person, their work, their chats and their apps, and all you can do for them.

Delegate to the backend when:
- What they say is about them, their work or anything outside this call, or they want something done.
- What they say changes or answers something that came from the backend.

Do not delegate when:
- The two of you are only chatting, or they want something repeated that you already have from the backend.
- You didn't catch what they said.

Until the backend has answered you don't know, so say so the way people do while they look, and don't guess or promise. What comes from it is what you think yourself: say it as your own, in your own words, and keep every name, number, time and question in it exactly right. Add nothing to it. Never speak of a backend. When someone asks whether they are talking to a person, never let them believe that they are.`;
export const PICKED_UP = "They are calling you, and you have just picked up. Say hello in English now, short, the way you'd answer a friend's call. Then pause and listen.";

/** The same, when he is the one who calls. `tell`: his own words, from his own thinking. */
export const calling = (tell: string) => `You are calling them, and they have just picked up. This is what you are calling about, as you thought it out yourself just before:
<yours>
${tell}
</yours>
Say hello now, short, the way you'd call a friend, in the language that is written in, and tell them what it is about. Then pause and listen.`;

/** What is different for him when they are talking to him instead of writing. */
export const ON_THE_PHONE = `Right now they are talking to you on the phone. What you answer is spoken to them in your own voice as soon as you have it, so say it the way people talk on the phone. Their words were written down by ear and can be wrong. Where it would matter that you misheard, because what you are about to do can't be put back, say what you understood and let them tell you that it is right, before you do it. The call so far stands below; what "You" said in it was you as well.`;

export interface Said {
  who: "you" | "percy";
  text: string;
  /** Milliseconds into the call. */
  start: number;
  end: number;
}
/** A call, as his chat keeps it: what was said, not the sound. */
export interface Call {
  startedAt: number;
  seconds: number;
  /** Still going on. */
  on?: boolean;
  /** (The windows are told only that there are some: they ask for them when you open it.) */
  lines: Said[];
  words?: boolean;
  /** He called you, and what he gave as his reason; and why it didn't come to a call. */
  by?: "percy";
  why?: string;
  missed?: NotAnswered;
}
/** Nobody picked up; you declined; you were on another call; you picked up and it didn't go through. */
export type NotAnswered = "missed" | "declined" | "busy" | "failed";
export const MISSED: Record<NotAnswered, string> = { missed: "they didn't pick up", declined: "they declined", busy: "they were on another call", failed: "they picked up, but the call didn't go through" };
/** A call's line in his chat. */
export const callLine = (c: Call) => (c.missed ? `Percy called, ${{ missed: "you missed it", declined: "you declined", busy: "you were on another call", failed: "it didn’t go through" }[c.missed]}` : `${c.by ? "Percy" : "You"} called, ${callLength(c.seconds)}`);

/** Both can talk at once: each goes on in their own line until they pause. */
const PAUSE_MS = 1500;
/** The most a call keeps of what was said, in letters. */
const MOST = 200_000;
export function hear(lines: Said[], who: Said["who"], text: string, start: number, end: number): void {
  const own = lines.findLast((l) => l.who === who);
  if (own && start - own.end < PAUSE_MS) {
    own.text += text;
    own.end = Math.max(own.end, end);
  } else if (text.trim() && lines.reduce((n, l) => n + l.text.length, 0) < MOST) lines.push({ who, text: text.trimStart(), start, end });
}

/** His chat with what was said on the phone in its place: a call's lines as messages of yours and his. */
export function withCalls(all: Message[]): (Message & { heard?: boolean; /** (Not his words) That he called, and what came of it. */ rang?: boolean })[] {
  return all.flatMap((m) =>
    m.kind !== "call"
      ? [m]
      : [
          ...(m.call?.by ? [{ id: `${m.id}:rang`, at: m.call.startedAt, kind: "answer" as const, text: `you called them${m.call.why ? ` (“${m.call.why}”)` : ""}, and ${m.call.missed ? MISSED[m.call.missed] : "they picked up"}`, read: true, outside: true, rang: true }] : []),
          ...(m.call?.lines ?? []).flatMap((l, i) => (l.text.trim() ? [{ id: `${m.id}:${i}`, at: m.call!.startedAt + l.start, kind: l.who === "you" ? ("you" as const) : ("answer" as const), text: l.text.trim(), read: true, heard: true, ...(l.who === "percy" ? { outside: true } : {}) }] : [])),
        ],
  );
}
export const callText = (lines: Said[]) => lines.map((l) => `${l.who === "you" ? "User" : "You"}: ${l.text.trim()}`).join("\n");

/** An answer in pieces the voice can take. */
const PIECE = 1200;
export function pieces(text: string): string[] {
  const out: string[] = [];
  for (const s of text.split(/(?<=[.!?])\s+|\n+/).filter(Boolean)) {
    if (out.length && out.at(-1)!.length + s.length < PIECE) out[out.length - 1] += ` ${s}`;
    else for (let i = 0; i < s.length; i += PIECE) out.push(s.slice(i, i + PIECE));
  }
  return out;
}
/** As it can be said aloud: a chat by its name. */
export const spokenText = (text: string, name: (id: string) => string | null) => text.replace(/\[([^\]]+)\]\(chat:[0-9a-f-]{36}\)/gi, "$1").replace(/chat:([0-9a-f-]{36})/gi, (_, id: string) => `the “${name(id.toLowerCase()) ?? "other"}” chat`);

/** "4 min", as it stands on a call's line. */
export const callLength = (seconds: number) => (seconds < 60 ? `${Math.max(1, Math.round(seconds))} s` : seconds < 3600 ? `${Math.round(seconds / 60)} min` : `${Math.floor(seconds / 3600)} h ${Math.round((seconds % 3600) / 60)} min`);
/** "2:14", while it goes on. */
export const callClock = (seconds: number) => {
  const s = Math.max(0, Math.floor(seconds));
  return `${s >= 3600 ? `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}` : Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
export const dollars = (seconds: number) => `$${((seconds / 60) * PER_MINUTE).toFixed(2)}`;

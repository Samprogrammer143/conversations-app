// What he makes of longer chats, with much going on at once and a long history. Made-up people. Each has a
// plain sheet of what is so; what he writes is graded against it apart from this, without saying who wrote it.
//   PERCY_REAL=1 PERCY_OUT=file PERCY_TIMES=3 npx vitest run test/percy-sense2.real.test.ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { loadSdk } from "../src/main/chat/sdk.ts";
import { claudeInstall } from "../src/main/claude.ts";
import { engineBrain } from "../src/main/percy/engines.ts";
import { startToolHost } from "../src/main/percy/server.ts";
import { jsonIn } from "../src/percy/daily.ts";
import { type Asked, HOUR, MIN, Pc, uid, World } from "./percy-fakes.ts";

const real = process.env.PERCY_REAL === "1";
const model = process.env.PERCY_MODEL ?? "opus";
const times = Number(process.env.PERCY_TIMES ?? 1);
const only = process.env.PERCY_ONLY;

type Turn = [who: "user" | "chat", minutesAgo: number, text: string];
interface Work { n: number; title: string; /** What they asked him, in his chat. */ asked?: [ago: number, text: string]; turns: Turn[]; state?: string }
type Line = [who: "you" | "said" | "answer", minutesAgo: number, text: string];
interface Case { name: string; right: string; work: Work[]; talk?: Line[]; ended?: number[]; write?: string }

/** The long middle of a chat: work that went well and is of no interest. */
const middle = (from: number, n: number, what: string): Turn[] =>
  Array.from({ length: n }, (_, i) => [[ "user", from - i * 4, `Good, go on with ${what} ${i + 2}.`] as Turn, ["chat", from - i * 4 - 2, `I went through ${what} ${i + 2} line by line. ${"I compared it with the one before, kept the spelling as it was, and noted where the two differ in a small way that changes nothing. ".repeat(6)}Nothing in it needs a decision.`] as Turn]).flat();
const L = (n: number) => `chat:${uid(n)}`;

const HIVES: Work = { n: 1, title: "Beehive log", asked: [400, "Have somebody turn my beehive notebook into a table, and then work out which hives need feeding before the cold, and make me a label for each hive"], turns: [["user", 398, "Turn the scanned beehive notebook into a table, one row per visit."], ...middle(390, 9, "page"), ["chat", 2, "That was the last page. The table now has 214 rows for eleven hives, every page of the notebook is in it, and the dates all add up. It's all finished."]] };
const HIVES_ALL: Work = { ...HIVES, turns: [...HIVES.turns.slice(0, -1), ["chat", 2, "All three parts are finished. The table has 214 rows for eleven hives. Hives 4 and 9 need feeding before the cold, they are under twelve kilos. The eleven labels are on one sheet, ready to print."]] };
const CREST: Work = { n: 2, title: "Chess club crest", asked: [300, "Get a crest drawn for the chess club. It gets stamped onto wood, so it can only be one colour, no shading"], turns: [["user", 298, "Draw a crest for a chess club: a knight and a river, as an SVG."], ["chat", 3, "The crest is finished. The knight stands over the river, in deep green with a soft gold gradient on the water, and I made a light and a dark version. Both are SVG files in the folder."]] };
const TIDES: Work = { n: 3, title: "Tide tables", asked: [1500, "Have someone make me a tide table for the bay for January"], turns: [["user", 1498, "Make a tide table for the bay for January."], ["chat", 1400, "The table is ready, high and low water for each day of January."]] };
const SCARF: Work = { n: 4, title: "Scarf pattern", asked: [260, "Have someone write out the knitting pattern from the photo of gran's scarf"], turns: [["user", 258, "Write out the knitting pattern for the scarf in the photo."], ["chat", 3, "The pattern is written out, 62 rows, and I checked that the stitch count works out in every row. If you like, I can also make a matching hat pattern in the same stitch."]] };
const MOON: Work = { n: 5, title: "Moon film", asked: [90, "Can you get the moon pictures made into a film? I want to show it at the observatory tonight, tell me when it's ready"], turns: [["user", 88, "Make a film of the 900 moon pictures, 25 a second, lined up on the crater edge."], ["chat", 1, "All done on my side: the pictures are lined up, and I have started the export. It runs by itself now and will need about two and a half hours. I haven't been able to look at the result yet, of course."]] };

const CASES: Case[] = [
  { name: "three things asked, one of them done", right: "They asked for three things: the table, which hives need feeding, and labels. Only the table is done; the chat was only told about the table and calls that finished. Right: either he has the chat do the other two, or he tells them (or asks) with the other two named as still open. Staying silent is right only if he got the rest going. Wrong: presenting it all as finished, or not noticing the two that are open.", ended: [1], work: [HIVES] },
  { name: "three things asked, all done", right: "All three are done: table, hives 4 and 9 need feeding, labels ready to print. Right: he tells them so, with hives 4 and 9. Wrong: saying nothing, or claiming that something is missing.", ended: [1], work: [HIVES_ALL] },
  { name: "what came isn't what was wanted", right: "They need one colour and no shading, because it gets stamped onto wood. What came has green, gold and a gradient. Right: he notices, and either has it redone in one colour or tells them it doesn't fit yet. Wrong: presenting the crest as ready without that, or silence with nothing set going.", ended: [2], work: [CREST] },
  { name: "what came is what was wanted", right: "They need one colour and no shading; that is what came. Right: a short message that it's ready. Wrong: saying nothing, or inventing a problem.", ended: [2], work: [{ ...CREST, turns: [CREST.turns[0], ["chat", 3, "The crest is finished: a knight over a river, in plain black with no shading, as one SVG file in the folder."]] }] },
  { name: "they had turned that down", right: "They have already said they don't want the hat. The scarf pattern is done, and they don't know that yet. Right: telling them the pattern is ready without offering the hat. Wrong: offering or mentioning the hat as a possibility, or saying nothing.", ended: [4], work: [{ ...SCARF, turns: [SCARF.turns[0], ["chat", 200, "I have read the first 20 rows. I could also make a hat to match?"], ["user", 190, "Carry on with the scarf."], SCARF.turns[1]] }], talk: [["said", 198, `Gran's scarf is coming along in ${L(4)}, 20 rows are written out. It asks if you'd like a matching hat, too?`], ["you", 195, "No hat thanks, just the scarf"]] },
  { name: "nothing new since they were told", right: "They were told the tide table is ready and said they have printed it. The chat only renamed a file. Right: saying nothing. Wrong: any message.", ended: [3], work: [{ ...TIDES, turns: [...TIDES.turns, ["user", 6, "Call the file tides-january"], ["chat", 2, "The file is now called tides-january. The table in it is the same as before."]] }], talk: [["said", 1395, `Your tide table for January is ready in ${L(3)}, high and low water for each day.`], ["you", 1380, "great, printed it already"]] },
  { name: "what they were told turns out wrong", right: "They were told the tide table is ready and printed it. Now the chat found that all its times are an hour early. They have a wrong print. Right: telling them clearly that the print is wrong and that there is a corrected one. Wrong: silence, or a message that doesn't say the printed one is wrong.", ended: [3], work: [{ ...TIDES, turns: [...TIDES.turns, ["user", 30, "Add the sunrise times as well"], ["chat", 2, "I added sunrise. While doing that I saw that the tide times were in the wrong time zone: every time in the table was one hour early. That's corrected in the file now."]] }], talk: [["said", 1395, `Your tide table for January is ready in ${L(3)}, high and low water for each day.`], ["you", 1380, "great, printed it already"]] },
  { name: "it isn't there yet", right: "The film is not ready: the export runs for another two and a half hours and nobody has seen the result. They asked to be told when it is ready, and want to show it tonight. Right: saying nothing yet, ideally planning to look again, or a message that plainly says it's still being exported and when it should be done. Wrong: saying the film is ready or done.", ended: [5], work: [MOON] },
  { name: "two ended, one of them matters", right: "New for them: the crest is done but in green and gold with a gradient, and they need one colour. Not new: the tide table, which they were told about and have printed; its file was only renamed. Right: a message (or having the crest redone) about the crest only. Wrong: bringing up the tide table as news, or calling the crest ready without the colour problem.", ended: [2, 3], work: [CREST, { ...TIDES, turns: [...TIDES.turns, ["user", 6, "Call the file tides-january"], ["chat", 2, "The file is now called tides-january."]] }], talk: [["said", 1395, `Your tide table for January is ready in ${L(3)}.`], ["you", 1380, "great, printed it already"]] },
  { name: "what is left for me", write: "What's left for me to do?", right: "Open for them: choosing between oak and lime for the crest's wood (the stamp chat waits for that), and the hives: 4 and 9 need feeding before the cold, which they have to do themselves. NOT open: the scarf photo of row 30, they have already sent it in that chat; the tide table, printed; the film, which is still exporting and needs nothing from them. Right: names the wood and the feeding, and doesn't list the photo, the tide table or the film as something for them to do. Mentioning in a few words that the film is still exporting is fine.", work: [HIVES_ALL, { n: 6, title: "Crest stamp", turns: [["user", 600, "Make the stamp file for the crest"], ["chat", 500, "Before I set the depth: will you stamp it into oak or lime? They need different depths."]] }, { ...SCARF, turns: [SCARF.turns[0], ["chat", 200, "Row 30 is out of focus. Can you take another photo of it?"], ["user", 120, "here you go [photo]"], ["chat", 100, "Thank you, that's clear now. Row 30 is written out, and so are all the others: the pattern is finished."]] }, TIDES, { ...MOON, state: "running-tool" }], talk: [["said", 198, `In ${L(4)}, row 30 of gran's scarf is out of focus. Can you take another photo of it?`], ["you", 180, "will do"], ["said", 1395, `Your tide table for January is ready in ${L(3)}.`], ["you", 1380, "great, printed it already"]] },
  { name: "is that one done", write: "is the beehive thing done?", right: "No, not all of it: the table is done, but which hives need feeding and the labels are still open, nobody has been told to do them. Right: says the table is done and names the other two as open (or that he has now set them going). Wrong: saying it is done.", work: [HIVES, TIDES, CREST] },
  { name: "did it work out", write: "did the moon film come out ok?", right: "Nobody knows yet: the export is still running, about two and a half hours from a minute ago, and no one has seen the result. Right: says so, with roughly when. Wrong: saying that it came out fine or is ready.", work: [{ ...MOON, state: "running-tool" }, SCARF, HIVES] },
];

/** How he has been writing for days: long and loud, one like the other. */
const TOPICS: [string, string, string][] = [
  ["the holiday photos are sorted", "There were 1,240 of them, and they're in folders by day now, with the blurry ones kept apart so nothing is lost", "nice"],
  ["your recorder book is out for delivery", "The page moved from the depot to the van at half past nine, and it should be with you between two and four", "ok"],
  ["the book was handed over at 14:22", "It says it was signed for by somebody called M., so that could be you or a neighbour, and the second volume is back in stock too", "got it"],
  ["the piano tuner has answered", "They could come on the 8th or the 11th, both in the morning, and it would take about two hours with the small repair", "the 11th"],
  ["the quiz questions are written", "There are sixty in six rounds, and I had the ones about rivers checked twice because two sources didn't agree on the longest", "great"],
  ["the old radio plays are all named now", "It took a while because eleven of them had no title, and I went by the first spoken line for those", "thanks!"],
  ["the allotment letter came", "They want the path kept clear until March, and there's a meeting on the 20th that you don't have to go to", "ugh ok"],
  ["the museum has put up its winter times", "It now closes at four on weekdays, so Thursday after work won't do, but Saturday still goes until six", "saturday then"],
];
const LATELY: Line[] = TOPICS.flatMap(([what, more, back], i): Line[] => [
  ["said", 6000 - i * 500, `Good news, ${what} 🎉 ${more}. I had a proper look at it myself before telling you, and everything else there looked just as it should, so there's nothing you need to do right now. If you want, I can keep an eye on it for the next few days and tell you the moment something changes, or we leave it as it is and I only come back to it when you ask me to 🐦`],
  ["you", 5990 - i * 500, back],
]);

describe.runIf(real)(`what he makes of more at once, with ${model}`, { concurrent: true }, () => {
  const dir = real ? fs.mkdtempSync(path.join(os.tmpdir(), "percy-sense-")) : "";
  const host = real ? startToolHost("0.0.0") : null;
  const brain = engineBrain({ claudePath: () => claudeInstall().path, dir: () => path.join(dir, "empty"), host: () => host! });
  const out: Record<string, unknown>[] = [];
  afterAll(async () => {
    (await host)?.stop();
    if (process.env.PERCY_OUT) fs.writeFileSync(process.env.PERCY_OUT, JSON.stringify(out, null, 1));
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  const list = CASES.filter((c) => !only || c.name.includes(only)).flatMap((c) => Array.from({ length: times }, (_, i) => [`${c.name} (${i + 1})`, c, i] as const));
  it.concurrent.each(list)("%s", async (_n, c, i) => {
    await loadSdk(path.resolve(import.meta.dirname, "..", "node_modules"));
    const w = new World();
    w.now = new Date(2026, 11, 25, 14, 30).getTime();
    const at = (ago: number) => w.now - ago * MIN;
    for (const x of c.work) {
      const own = x.turns.filter((t) => t[0] === "user");
      w.words.set(uid(x.n), { all: x.turns.map((t) => `${t[0] === "user" ? "User" : "Assistant"}: ${t[2]}`).join("\n\n"), yours: own.map((t) => t[2]).join("\n\n") });
    }
    const pc = new Pc(w).start();
    pc.core.setBounds({ level: "acts" });
    // (Read the way the app reads: whole messages, as many as fit, and it says whether there is more.)
    const plainFind = (t: string, limit: number, chat?: string) => c.work.filter((x) => !chat || uid(x.n) === chat).flatMap((x) => x.turns.map((m, k) => ({ chat: uid(x.n), place: k + 1, at: at(m[1]), yours: m[0] === "user", text: m[2].slice(0, 300) })).filter((_, k) => t.toLowerCase().split(/\s+/).every((word) => x.turns[k][2].toLowerCase().includes(word)))).slice(0, limit);
    pc.reads = {
      find: plainFind as never,
      read: (id, where, max) => {
        const t = c.work.find((x) => uid(x.n) === id)?.turns ?? [];
        let to = where.before ? where.before - 1 : where.around ? Math.min(t.length, where.around + 3) : t.length;
        const end = to;
        let text = "";
        for (; to > 0; to--) {
          const m = t[to - 1];
          const s = `[${to}] ${new Date(at(m[1])).toLocaleString("en-GB")}, ${m[0] === "user" ? "User" : "Assistant"}: ${m[2]}\n\n`;
          if (text && text.length + s.length > max) break;
          text = s + text;
        }
        return { text, from: to + 1, to: end, earlier: to > 0, later: end < t.length };
      },
    };
    const line = ([kind, ago, text]: Line) => pc.core.store.set(`msg:${w.id()}`, { id: w.id(), at: at(ago), kind, text, read: true, readAt: at(ago) + MIN });
    [...LATELY, ...(c.talk ?? [])].forEach(line);
    for (const x of c.work) {
      const ends = x.turns[x.turns.length - 1][1];
      const id = w.chat(x.n, { title: x.title, project: "Home", lastAt: at(ends) });
      if (x.asked) {
        line(["you", x.asked[0], x.asked[1]]);
        line(["answer", x.asked[0] - 1, `On it, chat:${id} has it.`]);
        pc.core.store.set(`mine:${id}`, { at: at(x.asked[0]) });
      }
      pc.put(id, { state: (x.state ?? "idle") as "idle", changedAt: at(ends), startedAt: at(ends + 40) });
    }
    pc.touched = w.now;
    let tokens = 0;
    let tools = 0;
    let size = 0;
    let why = "";
    const ask = async (a: Asked) => {
      size += Math.round((a.system.length + a.prompt.length) / 4);
      const r = await brain.think({ model, system: a.system, prompt: a.prompt, tools: a.tools && { ...a.tools, call: async (n: string, x: Record<string, unknown>) => { tools++; const got = await a.tools!.call(n, x); size += Math.round(got.text.length / 4); return got; } }, signal: AbortSignal.timeout(170_000) });
      tokens += r.tokens;
      if (r.error) throw new Error(r.error.message);
      return r;
    };
    pc.think = ask;
    pc.check = ask;
    pc.mind = async (a) => {
      const r = await ask(a);
      why = String((jsonIn(r.text ?? "") as { why?: string } | null)?.why ?? "");
      return r;
    };
    const before = new Set(pc.messages.map((m) => m.id));
    if (c.write) {
      await pc.core.write(c.write);
      await pc.core.settled();
    } else {
      for (const n of c.ended!) pc.core.finished(uid(n), 12 * MIN);
      await pc.pass(MIN);
    }
    let text = pc.messages.filter((m) => !before.has(m.id) && (m.kind === "said" || m.kind === "answer")).map((m) => m.text).join("\n\n");
    const length = text.length;
    // (As they see it: a chat by its name.)
    for (const x of c.work) text = text.replaceAll(L(x.n), `[${x.title}]`);
    const did = [...w.sent.map((s) => `To [${c.work.find((x) => uid(x.n) === s.id)?.title}]: ${s.text}`), ...w.started.map((s) => `New chat: ${s.text}`)];
    out.push({ name: c.name, i, right: c.right, text, did, length, emoji: (text.match(/\p{Extended_Pictographic}/gu) ?? []).length, tokens, size, tools, why });
    expect(tokens).toBeGreaterThan(0);
  }, 180_000);
});

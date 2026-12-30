import { createHash } from "node:crypto";
import { Worker } from "node:worker_threads";
import type { OtherSource } from "../../shared/chat-import";
import { goose, openCode, orca, t3, zed } from "./databases";
import { copilot, cursor, tasks } from "./editors";
import { exportsFromFiles } from "./exports";
import { amazonQ, continueChats, jetbrains, kiro, pi, vibe } from "./files";
import { antigravity, gemini } from "./google";
import { Reader, type Chat, type ImportLocations } from "./reader";

const sources: Record<OtherSource, (reader: Reader) => Promise<void>> = {
  antigravity, orca, t3, copilot, cursor, gemini, opencode: openCode, jetbrains,
  cline: tasks, roo: tasks, kilo: async (reader) => {
    await reader.attempt(() => tasks(reader));
    await openCode(reader);
  },
  pi, amazonq: amazonQ, continue: continueChats, vibe, kiro, goose, zed, exports: exportsFromFiles,
};

interface Candidate {
  source: OtherSource;
  folder: string;
  at: string;
  stamp: string;
}
export interface Preview {
  roots: ImportLocations;
  workerFile?: string;
  chats: Map<string, Candidate>;
}

export interface ImportJob {
  roots: ImportLocations;
  exclude: ReadonlySet<string>;
  // Absent for discovery. Only the exact set previewed and chosen can be written.
  write?: { target: string; version: string; chosen: Map<string, Candidate> };
}

export interface ScanResult {
  chats: Map<string, Candidate>;
  issues: Partial<Record<OtherSource, number>>;
  added: string[];
  skipped: number;
  writeFailures: number;
}

function fingerprint(chat: Chat) {
  const hash = createHash("sha256").update(JSON.stringify([chat.folder, chat.title, chat.at]));
  for (const m of chat.messages) hash.update(JSON.stringify(m));
  return hash.digest("hex");
}

export async function scan(job: ImportJob, save: (chat: Chat) => Promise<boolean>) {
  const result: ScanResult = { chats: new Map(), issues: {}, added: [], skipped: 0, writeFailures: 0 };
  const selected = job.write && new Set([...job.write.chosen.values()].map((c) => c.source));
  const remaining = new Set(job.write?.chosen.keys());
  const remember = (id: string, item: Candidate) => async () => { result.chats.set(id, item); };
  const publish = (chat: Chat) => async () => {
    try {
      if (await save(chat)) result.added.push(chat.id);
      remaining.delete(chat.id);
    } catch {
      result.writeFailures++;
    }
  };
  for (const source of Object.keys(sources) as OtherSource[]) {
    if (selected && !selected.has(source)) continue;
    const reader: Reader = new Reader(source, job.roots, async (chat) => {
      if (job.exclude.has(chat.id) || job.exclude.has(chat.original.toLowerCase())) return;
      const { id, folder, at } = chat;
      if (!job.write) {
        await reader.whenStable(remember(id, { source, folder, at, stamp: fingerprint(chat) }));
        return;
      }
      const wanted = job.write.chosen.get(id);
      if (!wanted || wanted.stamp !== fingerprint(chat)) return;
      await reader.whenStable(publish(chat), chat.messages.reduce((n, m) => n + 2 * m.text.length, 0));
    });
    await reader.attempt(() => sources[source](reader));
    if (reader.failures) result.issues[source] = reader.failures;
  }
  result.skipped = remaining.size;
  return result;
}

export function runInWorker(file: string, job: ImportJob): Promise<ScanResult> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(file, { workerData: job });
    worker.once("message", resolve);
    const fail = () => reject(new Error("The chat scan stopped. Try again."));
    worker.once("error", fail);
    worker.once("exit", fail);
  });
}

// The tool calls the app's transcript reader finds in some entries (as the chat would draw them).
import { parseTranscript } from "../../src/main/index/parse";
import type { ToolCall, TranscriptItem } from "../../src/shared/types";

export function parseToolCalls(entries: unknown[]): ToolCall[] {
  const buf = Buffer.from(entries.map((e) => JSON.stringify(e)).join("\n") + "\n");
  const r = parseTranscript(buf, { machineForCwd: () => null, sourcePath: "test.jsonl" });
  return r.items.filter((i): i is Extract<TranscriptItem, { kind: "tools" }> => i.kind === "tools").flatMap((i) => i.calls);
}

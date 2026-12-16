// A run's summary: the last line of the model's last reply, read from the end of the chat's
// transcript (the index may not have it yet when the run ends).

import fs from "node:fs";

const TAIL = 256 * 1024;

/** The reply's last non-empty line, plain (no markdown marks), or null. */
export function lastReplyLine(file: string | null): string | null {
  if (!file) return null;
  let text: string;
  try {
    const fd = fs.openSync(file, "r");
    try {
      const size = fs.fstatSync(fd).size;
      const start = Math.max(0, size - TAIL);
      const buf = Buffer.alloc(size - start);
      fs.readSync(fd, buf, 0, buf.length, start);
      text = buf.toString("utf8");
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return null;
  }
  const lines = text.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    let e: { type?: string; isSidechain?: boolean; message?: { content?: unknown } };
    try {
      e = JSON.parse(lines[i]);
    } catch {
      continue;
    }
    if (e.type !== "assistant" || e.isSidechain) continue;
    const content = Array.isArray(e.message?.content) ? (e.message!.content as { type?: string; text?: string }[]) : [];
    const said = content
      .filter((b) => b.type === "text" && typeof b.text === "string")
      .map((b) => b.text!)
      .join("\n");
    const last = said
      .split(/\r?\n/)
      .map((l) => l.replace(/^\s*(#+|[-*>]|\d+\.)\s+/, "").replace(/[*_`]/g, "").trim())
      .filter(Boolean)
      .pop();
    if (last) return last;
  }
  return null;
}

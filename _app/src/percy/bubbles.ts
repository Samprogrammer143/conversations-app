// What he says, as the separate messages a person would send: a bubble for each paragraph. What
// belongs together stays together: a list and the line above it, code, a table, a quote.

const MOST = 6;
const LISTED = /^\s*(?:[-*+]|\d+[.)])\s/;
const CARRIES_ON = /^(?:\s{2,}|\t|\||>)/;

export function bubbles(text: string): string[] {
  const parts: string[] = [];
  let now: string[] = [];
  let fence: string | null = null;
  const end = () => {
    if (now.some((l) => l.trim())) parts.push(now.join("\n"));
    now = [];
  };
  for (const line of text.replace(/\r\n/g, "\n").split("\n")) {
    const mark = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (mark && !fence) fence = mark;
    else if (mark && fence && mark[0] === fence[0] && mark.length >= fence.length) fence = null;
    else if (!fence && !line.trim()) {
      end();
      continue;
    }
    now.push(line);
  }
  end();
  const out: string[] = [];
  let before = "";
  for (const p of parts) {
    const together = out.length > 0 && (CARRIES_ON.test(p) || /:\**\s*$/.test(before) || /^#{1,6}\s[^\n]*$/.test(before) || (LISTED.test(p) && LISTED.test(before)));
    if (together || out.length === MOST) out[out.length - 1] += `\n\n${p}`;
    else out.push(p);
    // (A list's next item may come after a paragraph that is still part of the item before.)
    if (!(together && CARRIES_ON.test(p))) before = p;
  }
  return out;
}

/** How long he "types" the next one: longer for a longer one, never long enough to wait for. */
export const typingMs = (text: string) => Math.min(1300, 450 + text.length * 7);

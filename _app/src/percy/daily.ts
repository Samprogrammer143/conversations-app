// Two small things several parts of him need: which day it is, and the JSON in a model's answer.

const two = (n: number) => String(n).padStart(2, "0");
export const dayOf = (now: number) => {
  const d = new Date(now);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
};

/** A model's JSON, whatever it wrote around it. */
export function jsonIn(text: string | null): unknown {
  if (!text) return null;
  const from = text.indexOf("{");
  for (let to = text.lastIndexOf("}"); from >= 0 && to > from; to = text.lastIndexOf("}", to - 1)) {
    try {
      return JSON.parse(text.slice(from, to + 1));
    } catch {}
  }
  return null;
}

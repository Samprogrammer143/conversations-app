import { useEffect, useState } from "react";

/** How long a closing pane or view takes to leave (brisk). */
export const LEAVE_MS = 180;

/**
 * While `value` is set it's returned; once it goes, the last one stays for LEAVE_MS (so what
 * closes can animate out) with `leaving` true, from the very render it goes (no frame without
 * it). Reduced motion: it goes at once.
 */
export function useLeaving<T>(value: T | null): { shown: T | null; leaving: boolean } {
  const [last, setLast] = useState<T | null>(value);
  if (value != null && value !== last) setLast(value);
  useEffect(() => {
    if (value != null || last == null) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return void setLast(null);
    const t = setTimeout(() => setLast(null), LEAVE_MS);
    return () => clearTimeout(t);
  }, [value, last]);
  return { shown: value ?? last, leaving: value == null && last != null };
}

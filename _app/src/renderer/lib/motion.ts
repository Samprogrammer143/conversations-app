import { useEffect, useRef, useState } from "react";

/** How long a closing pane or view takes to leave (--dur-slow less a little: brisk). */
export const LEAVE_MS = 180;

/**
 * While `value` is set it's returned; once it goes, the last one stays for LEAVE_MS (so what
 * closes can animate out) with `leaving` true. Reduced motion: it goes at once.
 */
export function useLeaving<T>(value: T | null): { shown: T | null; leaving: boolean } {
  const last = useRef<T | null>(value);
  const [leaving, setLeaving] = useState(false);
  if (value != null) last.current = value;
  useEffect(() => {
    if (value != null) return void setLeaving(false);
    if (last.current == null || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      last.current = null;
      return;
    }
    setLeaving(true);
    const t = setTimeout(() => {
      last.current = null;
      setLeaving(false);
    }, LEAVE_MS);
    return () => clearTimeout(t);
  }, [value]);
  return { shown: value ?? (leaving ? last.current : null), leaving: value == null && leaving };
}

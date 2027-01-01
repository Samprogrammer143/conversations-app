import type { ReactNode } from "react";
import { createPortal } from "react-dom";

/** Always above the composer, the browser pane and the phone header. */
export function OverAll({ children }: { children: ReactNode }) {
  return createPortal(children, document.body);
}

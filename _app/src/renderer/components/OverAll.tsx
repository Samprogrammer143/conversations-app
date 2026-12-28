import type { ReactNode } from "react";
import { createPortal } from "react-dom";

/** A question over everything. On the phone the chat is one layer of the screen, under the header and the bar: there it goes on top of them. */
export function OverAll({ children }: { children: ReactNode }) {
  return document.body.dataset.platform === "android" ? createPortal(children, document.body) : <>{children}</>;
}

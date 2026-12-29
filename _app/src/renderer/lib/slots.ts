// Places where another shell of the window (the phone app) puts its own pieces in. The
// desktop leaves them empty.
import type { ComponentType } from "react";
import type { AppOffer } from "../../shared/connections";
import type { ChatStatus, ConversationDetail } from "../../shared/types";

export const slots: {
  /** A chat's top, instead of the desktop's toolbar. */
  chatHeader?: ComponentType<{ detail: ConversationDetail; status: ChatStatus | null; running: boolean }>;
  /** A new chat's top, and what fills it before the first message. */
  draftHeader?: ComponentType;
  draftBody?: ComponentType;
  /** Over a chat's message box (null: a new one's): what else goes on. */
  chatBar?: ComponentType<{ chat: string | null }>;
  /** What was said on a call with Percy, on a page of its own (the desktop: a sheet). */
  callWords?: (message: string) => void;
  /** Your reaction on one bubble of a message of Percy's, chosen in a way of its own (the desktop: from the smile beside it). */
  react?: (message: string, bubble: number) => void;
  /** The PC the window works on, when that is another device than the one it is shown on. */
  here?: () => string | null;
  /** Connecting an app, or signing in to it again, where that is done on another device (the desktop: its own sheet). */
  connectApp?: ComponentType<{ app: AppOffer; close: () => void }>;
  /** On the card of a project that PC doesn't have: another PC to use. */
  otherPc?: ComponentType;
} = {};

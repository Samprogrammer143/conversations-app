// Where you are in the phone app: the tab, the pages open over it, the drawer and the sheet.
// (Which chat is open is the window's own store's business: a draft is the home screen.)
import { create } from "zustand";

export type Tab = "chats" | "needs" | "percy";
export type Page =
  | { k: "search" }
  | { k: "settings" }
  | { k: "connections" }
  | { k: "connection"; id: string }
  | { k: "connection-tools"; id: string }
  | { k: "pcs" }
  | { k: "people" }
  | { k: "server"; id: string }
  | { k: "files"; project: string; title: string }
  | { k: "project"; id: string; title: string }
  | { k: "all-chats" }
  | { k: "automations" }
  | { k: "automation"; id: string }
  | { k: "percy" }
  | { k: "percy-eyes" }
  | { k: "percy-knows" }
  | { k: "percy-log" }
  | { k: "percy-bounds" }
  | { k: "percy-settings" }
  | { k: "percy-calls" }
  | { k: "percy-place" }
  | { k: "percy-call"; id: string };
export type SheetKind =
  | { k: "usage" }
  | { k: "run-on" }
  | { k: "workspaces" }
  | { k: "add-account" }
  | { k: "move"; chat: string }
  | { k: "tags"; chat: string }
  | { k: "rename"; chat: string }
  | { k: "automation"; chat: string };

interface Nav {
  tab: Tab;
  /** One stack a tab: coming back to a tab finds it as it was left. */
  pages: Record<Tab, Page[]>;
  drawer: boolean;
  sheet: SheetKind | null;
  /** The menu of a chat: from its title, or from its row held down in the drawer. */
  menu: { chat: string; from: "title" | "row"; top: number; bottom: number } | null;
  /** The PC whose request to join was put aside ("Look" in Needs you brings it back). */
  joinHidden: string | null;
  goTab(t: Tab): void;
  push(p: Page, tab?: Tab): void;
  pop(): void;
  setDrawer(open: boolean): void;
  open(sheet: SheetKind | null): void;
}

export const useNav = create<Nav>((set, get) => ({
  tab: "chats",
  pages: { chats: [], needs: [], percy: [] },
  drawer: false,
  sheet: null,
  menu: null,
  joinHidden: null,
  // The tab you are on, tapped again: its first screen.
  goTab: (t) => set(get().tab === t ? { pages: { ...get().pages, [t]: [] }, drawer: false, menu: null } : { tab: t, drawer: false, menu: null }),
  push: (p, tab = get().tab) => set({ tab, pages: { ...get().pages, [tab]: [...get().pages[tab], p] }, drawer: false, menu: null, sheet: null }),
  pop: () => {
    const { tab, pages } = get();
    if (pages[tab].length) set({ pages: { ...pages, [tab]: pages[tab].slice(0, -1) } });
  },
  setDrawer: (drawer) => set({ drawer, menu: null }),
  open: (sheet) => set({ sheet, menu: null }),
}));

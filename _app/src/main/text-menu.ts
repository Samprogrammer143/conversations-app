// The right-click menu of the app's own text fields: spelling suggestions for a word
// underlined in red, then Undo, Redo, Cut, Copy, Paste and Select all. Electron shows no
// menu by itself, so without this a right-click in the message box did nothing.
// Only for the app's windows: pages in the built-in browser are left as they are.

import { Menu, type BrowserWindow, type ContextMenuParams, type MenuItemConstructorOptions, type WebContents } from "electron";

/** The most suggestions listed (the spellchecker can give more). */
const MOST = 5;

export interface TextMenuActions {
  /** Puts `word` in place of the misspelled one, as an edit the field can undo. */
  replace(word: string): void;
  /** The word is no longer marked as misspelled, here or later. */
  learn(word: string): void;
}

type Asked = Pick<ContextMenuParams, "isEditable" | "misspelledWord" | "dictionarySuggestions" | "editFlags" | "selectionText"> & { spellcheckEnabled?: boolean };

/** What the menu holds for this right-click; empty when it isn't in a text field. */
export function textMenuTemplate(p: Asked, actions: TextMenuActions): MenuItemConstructorOptions[] {
  if (!p.isEditable) return [];
  const items: MenuItemConstructorOptions[] = [];
  const word = p.misspelledWord?.trim();
  if (word) {
    const suggestions = [...new Set((p.dictionarySuggestions ?? []).map((s) => s.trim()).filter(Boolean))].slice(0, MOST);
    if (suggestions.length) for (const s of suggestions) items.push({ label: s, click: () => actions.replace(s) });
    else items.push({ label: "No spelling suggestions", enabled: false });
    items.push({ type: "separator" }, { label: "Add to dictionary", click: () => actions.learn(word) }, { type: "separator" });
  }
  const can = p.editFlags;
  items.push(
    { label: "Undo", role: "undo", enabled: can.canUndo },
    { label: "Redo", role: "redo", enabled: can.canRedo },
    { type: "separator" },
    { label: "Cut", role: "cut", enabled: can.canCut },
    { label: "Copy", role: "copy", enabled: can.canCopy },
    { label: "Paste", role: "paste", enabled: can.canPaste },
    { type: "separator" },
    { label: "Select all", role: "selectAll", enabled: can.canSelectAll },
  );
  return items;
}

/** Gives a window's text fields their right-click menu. */
export function addTextMenu(win: BrowserWindow) {
  const contents: WebContents = win.webContents;
  contents.on("context-menu", (_e, params) => {
    const template = textMenuTemplate(params, {
      replace: (word) => contents.replaceMisspelling(word),
      learn: (word) => void contents.session.addWordToSpellCheckerDictionary(word),
    });
    if (!template.length) return;
    const menu = Menu.buildFromTemplate(template);
    // (The tests click the menu's rows themselves: an open menu would hold the window until a person closed it.)
    if (process.env.CONVERSATIONS_TEST_TEXT_MENU) {
      (globalThis as { conversationsTextMenu?: Menu }).conversationsTextMenu = menu;
      return;
    }
    if (win.isDestroyed()) return;
    menu.popup({ window: win, x: params.x, y: params.y });
  });
}

// The right-click menu of the app's text fields: what it lists for a misspelled word,
// for a word with no suggestions, and for plain text.
import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ Menu: { buildFromTemplate: (t: unknown) => t } }));

const { textMenuTemplate } = await import("../src/main/text-menu");

const flags = { canUndo: true, canRedo: false, canCut: true, canCopy: true, canPaste: true, canDelete: true, canSelectAll: true, canEditRichly: false };
const asked = (over: Record<string, unknown> = {}) => ({ isEditable: true, misspelledWord: "", dictionarySuggestions: [] as string[], editFlags: flags, selectionText: "", ...over });
const labels = (t: Electron.MenuItemConstructorOptions[]) => t.map((i) => (i.type === "separator" ? "-" : i.label));

describe("the right-click menu of a text field", () => {
  it("lists the suggestions first, then Add to dictionary, then the editing rows", () => {
    const t = textMenuTemplate(asked({ misspelledWord: "recieve", dictionarySuggestions: ["receive", "relieve"] }), { replace: () => {}, learn: () => {} });
    expect(labels(t)).toEqual(["receive", "relieve", "-", "Add to dictionary", "-", "Undo", "Redo", "-", "Cut", "Copy", "Paste", "-", "Select all"]);
  });

  it("puts the chosen suggestion in place of the word", () => {
    const replace = vi.fn();
    const t = textMenuTemplate(asked({ misspelledWord: "recieve", dictionarySuggestions: ["receive", "relieve"] }), { replace, learn: () => {} });
    (t[1].click as () => void)();
    expect(replace).toHaveBeenCalledExactlyOnceWith("relieve");
  });

  it("says so when the spellchecker has no suggestions, and still offers the dictionary", () => {
    const learn = vi.fn();
    const t = textMenuTemplate(asked({ misspelledWord: "xqzvkw" }), { replace: () => {}, learn });
    expect(t[0]).toMatchObject({ label: "No spelling suggestions", enabled: false });
    expect(labels(t).slice(0, 4)).toEqual(["No spelling suggestions", "-", "Add to dictionary", "-"]);
    (t[2].click as () => void)();
    expect(learn).toHaveBeenCalledExactlyOnceWith("xqzvkw");
  });

  it("lists five suggestions at most, each once", () => {
    const t = textMenuTemplate(asked({ misspelledWord: "teh", dictionarySuggestions: ["the", "the", "ten", "tea", "tech", "eh", "te", ""] }), { replace: () => {}, learn: () => {} });
    expect(labels(t).slice(0, 6)).toEqual(["the", "ten", "tea", "tech", "eh", "-"]);
  });

  it("has only the editing rows when the word is spelled right, greyed as the field says", () => {
    const t = textMenuTemplate(asked({ editFlags: { ...flags, canCut: false, canCopy: false, canUndo: false } }), { replace: () => {}, learn: () => {} });
    expect(labels(t)).toEqual(["Undo", "Redo", "-", "Cut", "Copy", "Paste", "-", "Select all"]);
    const row = (label: string) => t.find((i) => i.label === label)!;
    expect(row("Cut").enabled).toBe(false);
    expect(row("Copy").enabled).toBe(false);
    expect(row("Undo").enabled).toBe(false);
    expect(row("Paste").enabled).toBe(true);
    expect(row("Paste").role).toBe("paste");
  });

  it("shows nothing outside a text field", () => {
    expect(textMenuTemplate(asked({ isEditable: false, selectionText: "some words" }), { replace: () => {}, learn: () => {} })).toEqual([]);
  });
});

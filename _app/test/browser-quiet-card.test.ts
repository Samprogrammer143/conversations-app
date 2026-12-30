import { expect, it, vi } from "vitest";
vi.mock("electron", () => ({ app: { getPath: () => "", on: () => {} }, session: {}, WebContentsView: class {}, BrowserWindow: class {}, Menu: {}, clipboard: {}, dialog: {}, shell: {}, nativeTheme: { on: () => {} }, webContents: {}, ipcMain: {}, net: {}, screen: {}, nativeImage: {} }));
import { namedOnce, oneLine } from "../src/main/browser/pane";

it("a card names what it opens: this one first, repeats once, five at most, each on one short line", () => {
  const a = (n: number, u = "sam") => ({ origin: `https://${n}.example`, username: u, mark: String(n) });
  const all = [a(1), a(1), a(1, "sam\n\n "), a(2), a(3), a(4), a(5), a(6), a(9, "me")];
  expect(namedOnce(all, "https://9.example", "me").map((x) => x.origin)).toEqual([9, 1, 2, 3, 4].map((n) => `https://${n}.example`));
  expect(oneLine("sam\n\nAfter that\u2028nothing\u202E\u200B else")).toBe("sam After that nothing else");
  expect(oneLine("x".repeat(500))).toHaveLength(60);
});

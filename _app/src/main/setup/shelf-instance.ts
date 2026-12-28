// This workspace's sealed store of your own (main/follow/store.ts), or null while there is none.
import type { Shelf } from "./shelf";

let shelf: Shelf | null = null;
export const setPersonalShelf = (s: Shelf) => void (shelf = s);
export const personalShelf = (): Shelf | null => shelf;

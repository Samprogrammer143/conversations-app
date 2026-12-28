// The sealed store of your own (a private repository only you have), as the parts that keep
// something in it see it. What is behind it is setup/shelf-instance.ts's to give.

export interface ShelfEntry { value: unknown; rev: number; pc: string; at: string }
export interface Shelf {
  /** "ready", or why not: no keys on this PC yet, no store made yet, no connection. */
  state(): Promise<"ready" | "no-keys" | "no-store" | "offline">;
  read(kind: string): Promise<Map<string, ShelfEntry>>;
  /** All or none. `expect`: the rev it had when you read it (0: none). `value` null removes it. Values up to 50 MB of JSON; everything is sealed, names and ids too. */
  write(changes: { kind: string; id: string; value: unknown | null; expect: number }[]): Promise<{ ok: true } | { ok: false; conflict?: string[]; err: string }>;
}

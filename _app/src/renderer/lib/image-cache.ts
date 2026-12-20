// Thumbnails already read, kept while the app runs up to a total size (data: URLs of pictures
// add up): the least recently used go first. Values are promises; each counts once it is read.

/** What the chat keeps of thumbnails while the app runs: 64 MB. */
export const THUMB_CACHE_BYTES = 64 * 1024 * 1024;

export class ByteCache<V> {
  private items = new Map<string, { value: Promise<V>; bytes: number }>();
  private total = 0;

  constructor(
    readonly maxBytes: number,
    private size: (v: V) => number,
  ) {}

  get bytes() {
    return this.total;
  }

  get count() {
    return this.items.size;
  }

  get(key: string): Promise<V> | undefined {
    const hit = this.items.get(key);
    if (!hit) return undefined;
    // Used again: newest.
    this.items.delete(key);
    this.items.set(key, hit);
    return hit.value;
  }

  set(key: string, value: Promise<V>) {
    this.delete(key);
    const entry = { value, bytes: 0 };
    this.items.set(key, entry);
    void value.then(
      (v) => {
        if (this.items.get(key) !== entry) return;
        entry.bytes = this.size(v);
        this.total += entry.bytes;
        this.trim(key);
      },
      () => this.items.get(key) === entry && this.delete(key),
    );
  }

  delete(key: string) {
    const hit = this.items.get(key);
    if (!hit) return;
    this.total -= hit.bytes;
    this.items.delete(key);
  }

  /** Oldest first, until the total fits (the one just read stays, even alone over the limit). */
  private trim(keep: string) {
    for (const k of [...this.items.keys()]) {
      if (this.total <= this.maxBytes) return;
      if (k !== keep) this.delete(k);
    }
  }
}

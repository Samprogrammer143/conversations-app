// Is the call still on at the PC? It names the call that is on whenever something about Percy changes, and
// answers "call him" with the call's id: the two can come in either order.
export class Named {
  private id: string | null = null;
  private seen = new Set<string>();
  /** What it said last. Undefined: nothing yet that counts for this call. */
  private told: string | null | undefined;

  /** The call has its id. True: it is over already. */
  is(id: string): boolean {
    this.id = id;
    if (this.told === id) return false;
    this.told = undefined;
    return this.seen.has(id);
  }
  /** The PC names the call that is on, and the one that ended last. True: ours was, and isn't any more. */
  got(id: string | null, ended?: string | null): boolean {
    for (const x of [id, ended]) if (x) this.seen.add(x);
    this.told = id;
    return !!this.id && id !== this.id && this.seen.has(this.id);
  }
  /** It speaks of no such call, and never has: over, if that stays so. */
  get missing(): boolean {
    return !!this.id && this.told !== undefined && this.told !== this.id;
  }
}

import type { ChatStatus, PermissionRequest } from "../../shared/types.ts";

/** Time for the check to answer: then you get the card. */
export const REVIEW_MS = 90_000;

/** Local to this run. The provider keeps the real request and is the only source of
 * pending cards. A review changes who sees it, never the provider's decision. */
export class CommandReviews {
  private pending = new Map<string, { request: PermissionRequest; looking: boolean; /** Why it was left for you. */ why?: string; timer?: ReturnType<typeof setTimeout>; show: () => void }>();

  begin(request: PermissionRequest, looking: boolean, show: () => void, why?: string) {
    const id = request.conversationId;
    const old = this.pending.get(id);
    if (old?.request === request) return;
    if (old) clearTimeout(old.timer);
    const timer = looking ? setTimeout(() => this.pass(request), REVIEW_MS) : undefined;
    timer?.unref?.();
    this.pending.set(id, { request, looking, timer, show, why });
  }

  userRequests(waiting: PermissionRequest[]) {
    for (const [id, r] of this.pending) {
      if (waiting.includes(r.request)) continue;
      clearTimeout(r.timer);
      this.pending.delete(id);
    }
    return waiting.filter((p) => !this.checking(p));
  }

  current(id: string) {
    return this.pending.get(id);
  }
  /** Those being looked at now. */
  looking() {
    return [...this.pending.values()].flatMap((r) => r.looking ? [r.request] : []);
  }
  /** It is yours to answer. A timeout or an old look must never reveal or answer the next request. */
  pass(request: PermissionRequest, why?: string) {
    const r = this.pending.get(request.conversationId);
    if (r?.request !== request || !r.looking) return;
    clearTimeout(r.timer);
    r.looking = false;
    r.why = why;
    r.show();
  }

  checking(p: PermissionRequest) {
    const r = this.pending.get(p.conversationId);
    return r?.request === p && r.looking;
  }
  status(st: ChatStatus) {
    // The desktop and already-installed phones both render a running tool's activity.
    return st.permission && this.checking(st.permission)
      ? { ...st, state: "running-tool" as const, activity: "Percy is checking this", permission: null }
      : st;
  }
}

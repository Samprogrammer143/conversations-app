import type { ChatStatus, PermissionRequest } from "../../shared/types.ts";
import type { Noticed } from "../../percy/mind.ts";

/** Time for Percy to read the request and for the independent check to answer. */
export const REVIEW_MS = 90_000;

/** Local to this run. The provider keeps the real request and is the only source of
 * pending cards. A review changes who sees it, never the provider's decision. */
export class CommandReviews {
  private pending = new Map<string, { request: PermissionRequest; notice: Noticed | null; timer?: ReturnType<typeof setTimeout>; show: () => void }>();

  begin(request: PermissionRequest, notice: Noticed | null, show: () => void) {
    const id = request.conversationId;
    const old = this.pending.get(id);
    if (old?.request === request) return;
    if (old) clearTimeout(old.timer);
    const timer = notice ? setTimeout(() => this.pass(notice), REVIEW_MS) : undefined;
    timer?.unref?.();
    this.pending.set(id, { request, notice, timer, show });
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
  notices() {
    return [...this.pending.values()].flatMap((r) => r.notice ? [r.notice] : []);
  }
  /** A timeout or an old thought must never reveal or answer the next request. */
  pass(notice: Noticed) {
    const r = this.pending.get(notice.chat!);
    if (r?.notice !== notice) return;
    clearTimeout(r.timer);
    r.notice = null;
    r.show();
  }

  checking(p: PermissionRequest) {
    const r = this.pending.get(p.conversationId);
    return r?.request === p && !!r.notice;
  }
  status(st: ChatStatus) {
    // The desktop and already-installed phones both render a running tool's activity.
    return st.permission && this.checking(st.permission)
      ? { ...st, state: "running-tool" as const, activity: "Percy is checking this command", permission: null }
      : st;
  }
}

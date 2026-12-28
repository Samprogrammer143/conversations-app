// The first screen (a new chat with nothing in it yet): what you'd like to do, the last three
// chats, and your usage. The message box under it is the window's own.
import { useMemo } from "react";
import type { ConversationRow } from "../../shared/types";
import { rowTime } from "../../renderer/lib/format";
import { useStore, visibleRows } from "../../renderer/lib/store";
import { usePhone } from "../state";
import { cls, Dot, Header, MenuButton, Round, Working } from "./kit";
import { finished, isBusy, liveRow, useLive } from "./live";
import { useNav } from "./nav";
import { openChat } from "./open";
import { RingsRow } from "./Usage";
import type { ChatStatus } from "../../shared/types";

const DOING: Record<string, string> = { starting: "Starting", thinking: "Thinking", "running-tool": "Working", writing: "Writing", "waiting-approval": "Waiting for you" };
/** What a chat is up to, or what it said last. */
export function lineOf(r: ConversationRow, st: ChatStatus | undefined): string {
  const at = r.server ?? r.lastPc;
  if (isBusy(st)) return `${(st!.state === "running-tool" && st!.activity) || DOING[st!.state]}${at ? ` on ${at}` : ""}`;
  if (r.live || r.runningHere) return `Working${at ? ` on ${at}` : ""}`;
  return r.preview;
}

export function HomeHeader() {
  const { state } = usePhone();
  const on = !!state?.pcs.some((p) => p.online);
  return <Header left={<MenuButton />} right={<Round icon="monitor" label={on ? "Where new chats run" : "Your PCs: none is on"} dot={on ? "on" : null} onClick={() => useNav.getState().open({ k: "run-on" })} />} />;
}

/** A chat as the first screen shows it: how it is, its last words, when. */
export function RecentChat({ r, st, fresh }: { r: ConversationRow; st: Record<string, ChatStatus>; fresh: boolean }) {
  const live = liveRow(r, st);
  return (
    <button type="button" className={cls("ph-recent", (live || fresh) && "new")} onClick={() => openChat(r.id)}>
      <span className="slot">{live ? <Working /> : fresh ? <Dot label="Finished" /> : null}</span>
      <span className="text">
        <span className="t ellipsis">{r.title}</span>
        <span className="s ellipsis">{lineOf(r, st[r.id])}</span>
      </span>
      <span className={cls("when", live && "now")}>{live ? "Now" : rowTime(r.lastAt)}</span>
    </button>
  );
}

export function HomeBody() {
  const { state } = usePhone();
  const list = useStore((s) => s.list);
  const hidden = useStore((s) => s.hidden);
  const status = useLive((s) => s.status);
  const news = useLive((s) => s.news);
  const rows = useMemo(() => visibleRows({ list, hidden }).filter((r) => !r.archived), [list, hidden]);
  // The ones at work first, then the newest.
  const three = useMemo(() => [...rows].sort((a, b) => Number(liveRow(b, status)) - Number(liveRow(a, status)) || String(b.lastAt).localeCompare(String(a.lastAt))).slice(0, 3), [rows, status]);
  const fresh = useMemo(() => new Set(finished(news, rows, status).map((n) => n.chat)), [news, rows, status]);
  const offline = !!state && state.link !== "open";
  const off = !!state && state.link === "open" && !state.pcs.some((p) => p.online);
  const project = useStore((s) => (s.draft?.projectId ? s.draft.label : null));
  return (
    <div className="ph-home">
      <h1>What would you like to do?</h1>
      {project && (
        <button type="button" className="ph-in" onClick={() => useStore.getState().startDraft(null)}>
          In {project}
          <span aria-hidden>×</span>
        </button>
      )}
      {(off || offline) && (
        <p className="ph-off" role="status">
          {off ? "All your PCs are off. Turn one on to carry on." : state!.link === "connecting" ? "Connecting…" : "You’re offline."}
        </p>
      )}
      {three.length > 0 && (
        <div className="ph-card recent">
          {three.map((r) => (
            <RecentChat key={r.id} r={r} st={status} fresh={fresh.has(r.id)} />
          ))}
        </div>
      )}
      <RingsRow />
    </div>
  );
}

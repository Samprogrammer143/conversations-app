// Plan usage as clock rings: the thin hand outside is the session, the thick one inside the week.
import { useMemo } from "react";
import { limitsOf, type Limits } from "../../shared/plan-limits";
import { Icon } from "../../renderer/components/Icon";
import { LOGO, type Company } from "../../shared/models";
import { ago, time24 } from "../../renderer/lib/format";
import { useStore } from "../../renderer/lib/store";
import { Sheet } from "./kit";
import { useLive } from "./live";
import { useNav } from "./nav";

export type { Limits };

export function useLimits(): Limits[] {
  const claude = useStore((s) => s.usage);
  const chatgpt = useLive((s) => s.chatgpt);
  const google = useLive((s) => s.google);
  return useMemo(() => [limitsOf("Anthropic", claude), limitsOf("OpenAI", chatgpt), limitsOf("Google", google)].filter((x): x is Limits => !!x), [claude, chatgpt, google]);
}

/** The same, outside of React. */
export const limitsNow = (): Limits[] => [limitsOf("Anthropic", useStore.getState().usage), limitsOf("OpenAI", useLive.getState().chatgpt), limitsOf("Google", useLive.getState().google)].filter((x): x is Limits => !!x);

const tone = (pct: number) => (pct >= 90 ? " hot" : pct >= 70 ? " warm" : "");
export const said = (l: Limits) => `${l.name}: ${[l.session && `session ${l.session.pct}% used`, l.week && `week ${l.week.pct}% used`].filter(Boolean).join(", ")}`;

/** The rings at 72 across, scaled; small ones are drawn a little thicker so they stay crisp. */
export function Rings({ l, size }: { l: Limits; size: number }) {
  const small = size <= 32;
  const [ro, wo, ri, wi, logo] = small ? [13, 1.75, 9.4, 3.2, 10] : [34, 3, 25.5, 8, 20];
  const box = small ? 28 : 72;
  const hand = (r: number, w: number, pct: number, kind: string) => {
    const c = 2 * Math.PI * r;
    return (
      <>
        <circle cx={box / 2} cy={box / 2} r={r} strokeWidth={w} className="track" />
        {pct > 0 && <circle cx={box / 2} cy={box / 2} r={r} strokeWidth={w} className={`hand ${kind}${tone(pct)}`} strokeDasharray={`${(c * pct) / 100} ${c}`} transform={`rotate(-90 ${box / 2} ${box / 2})`} />}
      </>
    );
  };
  return (
    <span className="ph-rings" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${box} ${box}`} aria-hidden>
        {l.session && hand(ro, wo, l.session.pct, "session")}
        {l.week && hand(ri, wi, l.week.pct, "week")}
      </svg>
      <Icon name={LOGO[l.company]} size={Math.round((logo * size) / box)} className={`logo ${LOGO[l.company]}`} />
    </span>
  );
}

export function RingsRow() {
  const all = useLimits();
  if (!all.length) return null;
  return (
    <button type="button" className="ph-rings-row" aria-label={`Usage. ${all.map(said).join(". ")}`} onClick={() => useNav.getState().open({ k: "usage" })}>
      {all.map((l) => (
        <Rings key={l.company} l={l} size={48} />
      ))}
    </button>
  );
}

/** "Resets at 16:39", "Resets tomorrow", "Resets Tuesday", "Resets 3 Jan". */
export function resets(iso: string | null, now = new Date()): string {
  if (!iso) return "";
  const at = new Date(iso);
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day(at) - day(now)) / 86_400_000);
  if (days <= 0) return `Resets at ${time24(iso)}`;
  if (days === 1) return "Resets tomorrow";
  if (days < 7) return `Resets ${at.toLocaleDateString("en-GB", { weekday: "long" })}`;
  return `Resets ${at.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`;
}

export function UsageSheet({ onClose }: { onClose: () => void }) {
  const all = useLimits();
  const claudeAt = useStore((s) => s.usage?.at ?? 0);
  const at = Math.max(useLive((s) => s.usageAt), claudeAt);
  const part = (kind: "session" | "week", x: NonNullable<Limits["session"]>) => (
    <div className="part">
      <div>
        <span className={`key ${kind}${tone(x.pct)}`} aria-hidden />
        {kind === "session" ? "Session" : "Week"} <b>{x.pct}%</b>
      </div>
      <div className="when">{resets(x.resets)}</div>
    </div>
  );
  return (
    <Sheet title="Usage" sub={at ? `Updated ${ago(new Date(at).toISOString())}` : undefined} onClose={onClose}>
      <div className="ph-usage">
        {all.map((l) => (
          <div key={l.company} className="plan">
            <Rings l={l} size={72} />
            <div className="text">
              <div className="name">{l.name}</div>
              <div className="parts">
                {l.session && part("session", l.session)}
                {l.week && part("week", l.week)}
              </div>
            </div>
          </div>
        ))}
        {!all.length && <p className="ph-none">None of your plans has said how much is used yet.</p>}
      </div>
    </Sheet>
  );
}

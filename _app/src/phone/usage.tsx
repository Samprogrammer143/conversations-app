// Settings > Plan usage on the phone (Figma P3): each plan of the PC the phone talks to, ChatGPT,
// Claude and Google, every limit with its bar and the day it resets. Amber from 70%, red from 90%.

import { useEffect, useState } from "react";
import type { PlanUsage } from "../shared/types";
import { Icon } from "../renderer/components/Icon";
import { api } from "../renderer/lib/api";
import { resetDay } from "../renderer/lib/format";
import { useStore } from "../renderer/lib/store";

const meterName = (key: string, label: string) => (key === "session" ? "Session" : key === "week" ? "Weekly" : label.startsWith("Weekly · ") ? `${label.slice(9)} weekly` : label);

export function PhoneUsage() {
  const claude = useStore((s) => s.usage);
  const [openai, setOpenai] = useState<PlanUsage | null>(null);
  // Google's (Antigravity's): read every few minutes, as on the PC (it has no live feed).
  const [google, setGoogle] = useState<PlanUsage | null>(null);
  useEffect(() => {
    const read = () => void api.agy.usage().then(setGoogle, () => {});
    read();
    const off = api.on("agy-account", () => void api.agy.account().then((a) => (a.signedIn ? read() : setGoogle(null)), () => {}));
    const t = window.setInterval(read, 5 * 60_000);
    return () => {
      off();
      window.clearInterval(t);
    };
  }, []);
  useEffect(() => {
    void api.codex.usage().then(setOpenai, () => setOpenai(null));
    const off = api.on("codex-usage", (u) => u && setOpenai(u));
    const offAccount = api.on("codex-account", () => void api.codex.usage().then(setOpenai, () => setOpenai(null)));
    return () => {
      off();
      offAccount();
    };
  }, []);
  const plans = [
    ...(openai?.meters.length ? [{ name: "ChatGPT", logo: "logo-openai", usage: openai }] : []),
    ...(claude?.meters.length ? [{ name: "Claude", logo: "logo-claude", usage: claude }] : []),
    ...(google?.meters.length ? [{ name: "Google", logo: "logo-gemini", usage: google }] : []),
  ];
  if (!plans.length) return null;
  const now = Date.now();
  return (
    <div className="settings-group">
      <div className="label">Plan usage</div>
      <div className="card">
        {plans.map((p) => (
          <div key={p.name} className="settings-row phone-usage" role="group" aria-label={`${p.name} usage`}>
            <div className="usage-head">
              <Icon name={p.logo} size={20} className={`logo ${p.logo}`} />
              <span className="name">{p.name}</span>
            </div>
            {p.usage.meters.map((m) => {
              const over = !!m.resetsAt && Date.parse(m.resetsAt) <= now;
              const pct = over ? 0 : m.percent;
              return (
                <div key={m.key} className="usage-meter">
                  <div className="usage-line">
                    <span>
                      {meterName(m.key, m.label)} {over ? "" : `${pct}%`}
                    </span>
                    <span className="when">{over ? "reset, new reading soon" : m.resetsAt ? resetDay(m.resetsAt, now) : ""}</span>
                  </div>
                  <div className="usage-bar" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={meterName(m.key, m.label)}>
                    <span className={pct >= 90 ? "hot" : pct >= 70 ? "warm" : ""} style={{ width: `${Math.max(2, pct)}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

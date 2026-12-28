// A phone asks to be let in: the question over the window, with the code to compare. Nothing but
// the Allow button says yes: the keyboard starts on the other one, and a click outside does nothing.
import { useEffect, useRef, useState } from "react";
import type { PhoneAsking } from "../../shared/api";
import { Button } from "../components/controls";
import { Icon } from "../components/Icon";
import { OverAll } from "../components/OverAll";
import { api } from "../lib/api";
import { giveBackFocus } from "../lib/focus";
import { pcWord } from "../lib/platform";

export function PhoneAsk() {
  const [q, setQ] = useState<PhoneAsking | null>(null);
  useEffect(() => {
    // (What was pushed meanwhile is newer than the answer.)
    let pushed = false;
    const off = api.on("phone-asking", (x) => ((pushed = true), setQ(x)));
    void api.app.phoneAsking().then((x) => !pushed && setQ(x), () => {});
    return off;
  }, []);
  return q ? <Ask key={q.id} q={q} done={() => setQ(null)} /> : null;
}

function Ask({ q, done }: { q: PhoneAsking; done: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const say = (yes: boolean) => {
    done();
    void api.app.phoneAnswer(q.id, yes);
  };
  const no = useRef(say);
  no.current = say;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && (e.stopPropagation(), no.current(false));
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      giveBackFocus(before);
    };
  }, []);
  const trap = (e: React.KeyboardEvent) => {
    if (e.key !== "Tab") return;
    e.preventDefault();
    const all = [...(box.current?.querySelectorAll<HTMLElement>("button") ?? [])];
    all[(all.indexOf(document.activeElement as HTMLElement) + 1) % all.length]?.focus();
  };
  return (
    <OverAll>
      <div className="scrim">
        <div ref={box} className="s-dialog phone-ask" role="alertdialog" aria-modal="true" aria-labelledby="phone-ask-title" aria-describedby="phone-ask-why" onKeyDown={trap}>
          <span className="tile" aria-hidden>
            <Icon name="smartphone" size={22} />
          </span>
          <h2 id="phone-ask-title">Allow this phone?</h2>
          <p className="s-detail" id="phone-ask-why">
            {`${q.name} wants to read your chats and run them on this ${pcWord()}.${q.before ? ` ${q.before}` : ""}`}
          </p>
          <div className="code" role="group" aria-label={`Code: ${q.code.split("").join(" ")}`}>
            {q.code.split("").map((c, i) => (
              <span key={i} aria-hidden>
                {c}
              </span>
            ))}
          </div>
          <p className="s-detail">{q.shared ? "Other people use this workspace. Only allow a phone that is yours, in your hand, and shows this code." : "Only allow it if your phone shows this code."}</p>
          <div className="s-actions-row">
            <Button autoFocus onClick={() => say(false)}>
              Don’t allow
            </Button>
            <Button kind="primary" onClick={() => say(true)}>
              Allow
            </Button>
          </div>
        </div>
      </div>
    </OverAll>
  );
}

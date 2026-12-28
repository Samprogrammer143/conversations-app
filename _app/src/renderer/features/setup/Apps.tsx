// "Connect your apps" (Figma D1): the ones on this PC and the well-known ones, or any you search for.
import { useEffect, useRef, useState } from "react";
import type { FoundApp } from "../../../shared/connections";
import { AppTile } from "../../components/AppTile";
import { Icon } from "../../components/Icon";
import { Button } from "../../components/controls";
import { api } from "../../lib/api";
import { ConnectApp, useApps, useSearch } from "../settings/Apps";
import { Foot, GuideActions, Heading } from "./parts";
import type { StepProps } from "./steps";

const ROWS = 5;

function AppRow({ f, on, connect }: { f: FoundApp; on: boolean; connect: () => void }) {
  const [logo, setLogo] = useState(f.logo);
  useEffect(() => {
    if (f.id.startsWith("r:")) void api.connections.logo(f.id).then(setLogo, () => {});
  }, [f.id]);
  return (
    <div className="check-row with-action account">
      <AppTile name={f.title} logo={logo} />
      <div className="text">
        <div className="t1">{f.title}</div>
        <div className={on ? "t2 in" : "t2 one"}>{on ? "Connected" : f.by === "community" || f.from ? `By ${f.from}` : f.about}</div>
      </div>
      {on ? <Icon name="check" label="Connected" /> : <Button aria-label={`Connect ${f.title}`} onClick={connect}>Connect</Button>}
    </div>
  );
}

export function AppsStep({ next, skip, back }: StepProps) {
  const apps = useApps();
  const [text, setText] = useState("");
  const [popular, setPopular] = useState<FoundApp[]>([]);
  const [open, setOpen] = useState<FoundApp | null>(null);
  const r = useSearch(text);
  // (Asked for once: a row doesn't go while you connect it, it gets its tick.)
  const asked = useRef(false);
  useEffect(() => {
    if (!apps || asked.current) return;
    asked.current = true;
    const have = apps.map((a): FoundApp => ({ id: a.id, title: a.title, about: "", logo: a.logo, by: "app", from: null, keys: [] }));
    void api.connections.suggestions().then((s) => setPopular([...have, ...s.popular].slice(0, Math.max(ROWS, Math.min(have.length, 8)))), () => setPopular(have));
  }, [apps]);
  const on = (f: FoundApp) => !!apps?.some((a) => (a.id === f.id || a.title === f.title) && a.accounts.some((x) => x.state === "on"));
  const list = r ? r.found.slice(0, ROWS) : popular;
  return (
    <>
      <Heading title="Connect your apps">So your models and Percy can use them.</Heading>
      <label className="step-search">
        <Icon name="search" size={14} />
        <input type="search" aria-label="Search apps" placeholder="Search apps" value={text} spellCheck={false} onChange={(e) => setText(e.target.value)} />
      </label>
      <div className="checklist" aria-busy={r?.busy || undefined}>
        {list.map((f) => (
          <AppRow key={f.id} f={f} on={on(f)} connect={() => setOpen(f)} />
        ))}
        {!list.length && (
          <div className="check-row" role="status">
            <div className="text">
              <div className="t2">{!r || r.busy ? "Looking…" : r.offline ? "Couldn’t search right now. Check your internet connection." : `Nothing found for “${text.trim()}”.`}</div>
            </div>
          </div>
        )}
      </div>
      <GuideActions back={back}>
        <Button
          kind="primary"
          onClick={() => {
            if (!apps?.some((a) => a.accounts.some((x) => x.state === "on"))) return skip();
            void api.guide.mark("apps", "done");
            next();
          }}
        >
          Continue
        </Button>
      </GuideActions>
      <Foot>You can skip this, and add apps later in Settings.</Foot>
      {open && <ConnectApp f={open} plain close={() => setOpen(null)} />}
    </>
  );
}

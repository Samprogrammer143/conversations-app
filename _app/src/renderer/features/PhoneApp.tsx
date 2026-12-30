// "Get the phone app" (Figma G1 to G7): the line under Devices, the button in a chat that asked for it,
// and the sheet with the code to scan. All of it only when there is a page to send a phone to.
import qrcode from "qrcode-generator";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Icon } from "../components/Icon";
import { Button, IconButton, Segmented, Spinner, Tile } from "../components/controls";
import { api } from "../lib/api";
import { pcWord } from "../lib/platform";
import { useStore } from "../lib/store";
import { Dialog } from "./settings/parts";

type Phone = { id: string; name: string; online: boolean };
let phones: Phone[] | null = null;
const heard = new Set<() => void>();
let listening = false;
function listen(cb: () => void) {
  heard.add(cb);
  if (!listening) {
    listening = true;
    const set = (p: Phone[]) => ((phones = p), heard.forEach((f) => f()));
    api.on("phones", set);
    void api.app.phones().then(set, () => {});
  }
  return () => void heard.delete(cb);
}
/** The phones that are let in (null: not known yet). */
const usePhones = () => useSyncExternalStore(listen, () => phones);
export const openPhoneApp = () => useStore.setState({ phoneApp: true });

/** Under Devices: your phones, or how to get the app onto one (G1, G7). */
export function PhoneLines() {
  const page = useStore((s) => s.info?.phonePage ?? null);
  return page ? <Lines /> : null;
}
function Lines() {
  const all = usePhones();
  if (!all) return null;
  if (!all.length)
    return (
      <button type="button" className="sb-item" onClick={openPhoneApp}>
        <Icon name="smartphone" className="lead-plain" />
        <span className="sb-label ellipsis">Get the phone app</span>
      </button>
    );
  return all.map((p) => (
    <button key={p.id} type="button" className="sb-item" onClick={() => void api.app.showSettings("devices")}>
      <Tile size={16} glyphSize={13} glyph="smartphone" />
      <span className="sb-label ellipsis">{p.name}</span>
      {p.online && <span className="sb-trail">On now</span>}
    </button>
  ));
}

/** In a chat where you asked for it (G2). */
export function usePhoneOffer(chat: string): boolean {
  const offered = useStore((s) => s.phoneOffers.includes(chat) && !!s.info?.phonePage);
  const all = usePhones();
  return offered && !all?.length;
}
export function PhoneChatCard() {
  return (
    <div className="phone-offer">
      <Button kind="primary" onClick={openPhoneApp}>Get the phone app</Button>
    </div>
  );
}

export function PhoneAppSheet() {
  const open = useStore((s) => s.phoneApp);
  const page = useStore((s) => s.info?.phonePage ?? null);
  return open && page ? <Sheet page={page} close={() => useStore.setState({ phoneApp: false })} /> : null;
}

/** The code, drawn as one shape: black on white in the dark too, or a camera may not read it. */
function Code({ text }: { text: string }) {
  const { n, d } = useMemo(() => {
    const q = qrcode(0, "M");
    q.addData(text);
    q.make();
    const n = q.getModuleCount();
    let d = "";
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`;
    return { n, d };
  }, [text]);
  return (
    <svg className="phone-code" role="img" aria-label={`A code that opens ${text}`} viewBox={`-2 -2 ${n + 4} ${n + 4}`} shapeRendering="crispEdges">
      <path d={d} fill="#14171c" />
    </svg>
  );
}

const STEPS = [
  ["Point your phone’s camera here", "Then tap the link that comes up."],
  ["Tap Download, then Install", "The page shows what your phone will ask."],
  ["Open Pigeon and sign in", "Use the same GitHub account as on this PC."],
] as const;

function Sheet({ page, close }: { page: string; close: () => void }) {
  const [kind, setKind] = useState<"android" | "iphone">("android");
  const all = usePhones();
  // Those that were there when it opened: one more is yours, just now.
  const [had, setHad] = useState<string[] | null>(null);
  useEffect(() => {
    if (all && !had) setHad(all.map((p) => p.id));
  }, [all, had]);
  const fresh = had && all?.find((p) => !had.includes(p.id));
  // (The main window takes some of the Esc keys for itself: here it closes the sheet, wherever you are in it.)
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && (e.preventDefault(), close());
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, []);
  const ours = (s: string) => s.replace(/\bthis PC\b/g, `this ${pcWord()}`);
  if (fresh)
    return (
      <Dialog title="Your phone is connected" close={close} buttons={<Button kind="primary" onClick={close}>Done</Button>}>
        <p className="s-detail">{ours(`Your chats are on your ${fresh.name} now. Answer from there while this PC is on.`)}</p>
      </Dialog>
    );
  return (
    <Dialog title="Pigeon on your phone" className="phone-app" close={close}>
      <IconButton icon="x" label="Close" className="close" onClick={close} />
      <p className="s-detail lead">{ours("Your chats go with you, and Claude keeps working on this PC.")}</p>
      <Segmented label="Which phone" value={kind} onChange={setKind} options={[{ value: "android", label: "Android" }, { value: "iphone", label: "iPhone" }]} />
      {kind === "iphone" ? (
        <div className="phone-none">
          <strong>There’s no iPhone app yet</strong>
          <span className="s-detail">{ours("Pigeon’s phone app only works on Android for now. Your chats are safe on this PC.")}</span>
        </div>
      ) : (
        <>
          <div className="phone-how">
            <Code text={page} />
            <ol>
              {STEPS.map(([title, detail]) => (
                <li key={title}>
                  <strong>{title}</strong>
                  <span className="s-detail">{ours(detail)}</span>
                </li>
              ))}
            </ol>
          </div>
          <p className="s-detail phone-wait" role="status"><Spinner size={14} /> {`Waiting for your phone. No camera? Open ${page.replace(/^https:\/\//, "")} on it.`}</p>
        </>
      )}
    </Dialog>
  );
}

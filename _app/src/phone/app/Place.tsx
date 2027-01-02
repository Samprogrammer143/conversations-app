// Percy may know where you are: a switch of this phone's, off until you turn it on. The phone finds
// out by itself what building that is (Place.java) and tells his PCs, whether this app is open or not.
import { useEffect } from "react";
import { create } from "zustand";
import { readPlace, type Place } from "../../percy/place";
import { Cell, Group, PageOf, Switch } from "./kit";
import { native, type PlaceState } from "../native";
import { session } from "../state";

const OFF: PlaceState = { on: false, may: false, always: false, precise: false };
const usePlaceState = create<{ s: PlaceState; looking: boolean }>(() => ({ s: OFF, looking: false }));
const took = (s: PlaceState) => usePlaceState.setState({ s });
export const usePlace = () => usePlaceState((x) => x.s);

const KEY = "conversations.phone.place.pcs";
/** Where each PC that has let this phone in hears it while the app is closed (those that are off now as well). */
function say(): string[] {
  const s = session();
  if (!s) return [];
  let before: string[] = [];
  try {
    before = JSON.parse(localStorage.getItem(KEY) ?? "[]") as string[];
  } catch {}
  const now = s.state.pcs.filter((p) => p.allowed || before.includes(p.device)).map((p) => p.device);
  localStorage.setItem(KEY, JSON.stringify(now));
  const at = `${s.ws.url.replace(/^ws/, "http").replace(/\/+$/, "")}/room/${s.ws.room}/say`;
  return now.map((d) => `${at}?to=${d}&from=${s.me.id}`);
}

async function look() {
  if (!native) return;
  usePlaceState.setState({ looking: true });
  await native.placeLook().then(took, () => {});
  usePlaceState.setState({ looking: false });
}
/** His PCs may have changed, and Android's own settings too. */
async function fresh() {
  if (!native) return;
  const s = await native.placeState().catch(() => null);
  if (!s) return;
  took(s);
  if (!s.on) return;
  await native.place({ on: true, say: say() }).then(took, () => {});
  if (s.may) await look();
}
let started = false;
export function startPlace() {
  if (started || !native) return;
  started = true;
  void fresh();
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && void fresh());
  let on = "";
  session()?.onState((s) => {
    const now = s.pcs.filter((p) => p.allowed).map((p) => p.device).join();
    if (now === on) return;
    on = now;
    if (usePlaceState.getState().s.on) void fresh();
  });
}

async function turn(on: boolean) {
  if (!native) return;
  if (!on) return void (await native.place({ on: false }).then(took, () => {}));
  let s = await native.placeAsk({ always: false }).catch(() => null);
  // (Android asks twice at most; after that only its settings can.)
  if (!s?.may) return void (await native.openAppSettings());
  took((s = await native.place({ on: true, say: say() })));
  void look();
}

const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
/** What he sees, in two lines. */
export function placeLines(p: Place): [string, string] {
  if (p.moving) return ["On the move", "No building while you’re on your way"];
  const first = p.in[0] ?? p.near.find((x) => x[0]) ?? p.near[0];
  const where = p.area.slice(0, 2).join(", ");
  if (!first) return [where || "Somewhere", "Only the area, not the building"];
  const kind = first[1] ? cap(first[1]) : "";
  return [first[0] || "A building without a name", [kind, where].filter(Boolean).join(" · ")];
}
function ago(ms: number): string {
  const min = Math.round(ms / 60_000);
  return min < 1 ? "Just now" : min < 90 ? `${min} min ago` : `${Math.round(min / 60)} h ago`;
}

export function PlacePage() {
  const s = usePlace();
  const looking = usePlaceState((x) => x.looking);
  useEffect(() => void fresh(), []);
  const raw = s.place as { at?: number } | undefined;
  const p = raw ? readPlace(raw, Date.now()) : null;
  const note = (
    <>
      This phone looks your position up on a public map, without your name or anything else. Percy gets the names, never the position. Places are counted for two weeks, on this phone only, so he can tell a usual one from a new one.
      <br />
      Map data © OpenStreetMap contributors
    </>
  );
  return (
    <PageOf title="Location" sub="With Percy">
      <Group note={s.on ? undefined : note}>
        <Cell title="Percy may know where you are" sub="Which building, and what it is" trailing={<Switch label="Percy may know where you are" on={s.on} onChange={(on) => void turn(on)} />} />
        {s.on && !s.may && <Cell title="Android doesn’t let it" sub="Allow location for Pigeon in its settings" end="go" onClick={() => void native?.openAppSettings()} />}
        {s.on && s.may && !s.always && <Cell title="Only while Pigeon is open" sub="Choose “Allow all the time” for the rest" end="go" onClick={() => void native?.placeAsk({ always: true }).then(took, () => {})} />}
        {s.on && s.may && !s.precise && <Cell title="Only roughly" sub="Allow your precise location for the building" end="go" onClick={() => void native?.openAppSettings()} />}
      </Group>
      {s.on && (
        <Group label="He sees now" note={note}>
          {p ? <Cell title={placeLines(p)[0]} sub={placeLines(p)[1]} value={ago(Date.now() - (raw?.at ?? Date.now()))} /> : <Cell title={looking ? "Looking…" : "Nothing yet"} quiet />}
        </Group>
      )}
    </PageOf>
  );
}

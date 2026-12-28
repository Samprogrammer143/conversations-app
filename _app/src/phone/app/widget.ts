// The home-screen widget's numbers: each plan's usage, handed to Android whenever it changes
// (PigeonWidget.java draws them). While the app is closed, a PC sends newer ones as a push.
import { useStore } from "../../renderer/lib/store";
import { widgetUsage } from "../../shared/plan-limits";
import { native } from "../native";
import { useLive } from "./live";
import { limitsNow } from "./Usage";

let last = "";
let t = 0;
function tell() {
  const usage = widgetUsage(limitsNow());
  const said = JSON.stringify(usage);
  if (!native || !usage.length || said === last) return;
  last = said;
  void native.widget({ data: JSON.stringify({ usage, at: Date.now() }) }).catch(() => {});
}
export function startWidget() {
  if (!native) return;
  const soon = () => {
    window.clearTimeout(t);
    t = window.setTimeout(tell, 1500);
  };
  useStore.subscribe((s, was) => s.usage !== was.usage && soon());
  useLive.subscribe((s, was) => (s.chatgpt !== was.chatgpt || s.google !== was.google) && soon());
  soon();
}

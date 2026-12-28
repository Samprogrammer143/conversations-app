import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/layout.css";
import "./styles/detail.css";
import "./styles/overlays.css";
import "./styles/percy.css";
import "./styles/windows.css";
import "./styles/setup.css";
import "./styles/mac.css";
import { App } from "./App";
import { SettingsApp } from "./features/SettingsApp";
import { FlyoutApp } from "./features/FlyoutApp";
import { WelcomeApp } from "./features/Overlays";
import { api } from "./lib/api";
import { useStore } from "./lib/store";
import { installOverlayScrollbars } from "./lib/scrollbars";

const kind = api.app.windowKind();
const Root = kind === "settings" ? SettingsApp : kind === "flyout" ? FlyoutApp : kind === "welcome" ? WelcomeApp : App;
document.body.dataset.window = kind;
// The Mac's window buttons sit at the top left, Windows' at the top right (styles/mac.css).
document.body.dataset.platform = api.app.platform();
installOverlayScrollbars();

// Percy lets go of a chat's letter once it is open here.
if (kind === "main" && api.app.platform() === "win32") {
  const say = (id: string | null) => void api.pet.open(id).catch(() => {});
  // (Behind Percy's own view, or the automations, it isn't on the screen.)
  const shown = (s: ReturnType<typeof useStore.getState>) => ((s.percy || s.automations) && !s.focus ? null : s.selectedId);
  say(shown(useStore.getState()));
  useStore.subscribe((s, was) => shown(s) !== shown(was) && say(shown(s)));
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);

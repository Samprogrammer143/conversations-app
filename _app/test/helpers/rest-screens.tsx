// The page of test/e2e/setup-rest.e2e.mjs: one screen by its address (#setup, #settings).
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "../../src/renderer/styles/tokens.css";
import "../../src/renderer/styles/base.css";
import "../../src/renderer/styles/layout.css";
import "../../src/renderer/styles/detail.css";
import "../../src/renderer/styles/overlays.css";
import "../../src/renderer/styles/setup.css";
import "../../src/renderer/styles/windows.css";
import "../../src/renderer/styles/mac.css";
import { SetupRest, SetupRestSettings } from "../../src/renderer/features/SetupRest";
import { api } from "../../src/renderer/lib/api";

document.body.dataset.window = "welcome";
document.body.dataset.platform = api.app.platform();
// (What the other parts of the set-up bring to these two screens.)
const more = [{ key: "env", icon: "lock", title: "3 .env files", detail: "For web and api. They come locked, like your passwords." }];
const already = [
  { key: "web", icon: "folder", title: "web has changes GitHub doesn’t", detail: "Left exactly as it is on this PC" },
  { key: "api", icon: "folder", title: "Another folder is called api", detail: "Yours will be “api 2”", act: { label: "Change…", does: "get" as const, ids: [] } },
];
function Page() {
  const [at, setAt] = useState(location.hash);
  useEffect(() => {
    const on = () => setAt(location.hash);
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  if (at.startsWith("#settings")) return <div className="settings-page" style={{ padding: 24, overflow: "auto", height: "100vh", display: "flex", flexDirection: "column", gap: 24, background: "var(--bg-content)" }}><SetupRestSettings key={at} /></div>;
  if (at.startsWith("#done")) return <h1>{at}</h1>;
  const alone = at.startsWith("#alone");
  return <SetupRest key={at} step="Step 5 of 5" more={alone ? [] : more} already={alone ? [] : already} onDone={(r) => (location.hash = `#done-${r.later ? "later" : "now"}`)} onClose={() => (location.hash = "#done-closed")} />;
}
createRoot(document.getElementById("root")!).render(<StrictMode><Page /></StrictMode>);

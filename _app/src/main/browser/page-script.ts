// Scripts the app runs in a page's isolated world (the page's own scripts can't see or change
// them): reading the page for a model, finding what it means to click, and drawing the ring and
// cursor that show you what it is doing. A password field's value is never read.

/** The page as a model reads it: its text, and what can be clicked or typed in, numbered. */
export const READ_PAGE = String.raw`(() => {
  const vis = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none"; };
  const sel = 'a[href], button, input:not([type=hidden]), textarea, select, [role=button], [role=link], [role=tab], [role=menuitem], [role=checkbox], [role=radio], [role=switch], [role=option], [contenteditable=""], [contenteditable=true], summary';
  const els = [...document.querySelectorAll(sel)].filter(vis).slice(0, 400);
  window.__cvRefs = els;
  const name = (el) => (el.getAttribute("aria-label") || el.innerText || el.value && el.type !== "password" && el.value || el.getAttribute("placeholder") || el.getAttribute("title") || el.getAttribute("alt") || el.getAttribute("name") || "").replace(/\s+/g, " ").trim().slice(0, 120);
  const items = els.map((el, i) => {
    const tag = el.tagName.toLowerCase();
    const role = el.getAttribute("role") || (tag === "a" ? "link" : tag === "input" ? (el.type || "text") : tag);
    const out = { ref: i + 1, role, name: name(el) };
    if (tag === "a") out.href = el.href;
    if ((tag === "input" || tag === "textarea") && el.type !== "password" && el.value) out.value = String(el.value).slice(0, 200);
    if (el.type === "password") out.password = true;
    if (el.disabled) out.disabled = true;
    if (el.checked) out.checked = true;
    return out;
  });
  const text = (document.body ? document.body.innerText : "").replace(/\n{3,}/g, "\n\n").slice(0, 20000);
  return { title: document.title, url: location.href, text, items };
})()`;

/** Where a numbered element is now (scrolled into view first), in the view's coordinates. */
export const LOCATE = (ref: number) => String.raw`(() => {
  const el = (window.__cvRefs || [])[${ref} - 1];
  if (!el || !el.isConnected) return null;
  el.scrollIntoView({ block: "center", inline: "center" });
  const r = el.getBoundingClientRect();
  const name = (el.getAttribute("aria-label") || el.innerText || el.getAttribute("placeholder") || el.getAttribute("title") || "").replace(/\s+/g, " ").trim().slice(0, 60);
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, left: r.left, top: r.top, width: r.width, height: r.height, name, password: el.type === "password", editable: el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName) };
})()`;

/** The ring around what it is about to click, its cursor and a label; gone after a moment. */
export const SHOW_ACTION = (box: { left: number; top: number; width: number; height: number; x: number; y: number }, label: string, color: string) => String.raw`(() => {
  const old = document.getElementById("__cv-agent"); if (old) old.remove();
  const host = document.createElement("div"); host.id = "__cv-agent";
  host.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:2147483647";
  const root = host.attachShadow({ mode: "closed" });
  const c = ${JSON.stringify(color)};
  root.innerHTML = '<div style="position:fixed;left:${box.left - 4}px;top:${box.top - 4}px;width:${box.width + 8}px;height:${box.height + 8}px;border:2px solid ' + c + ';border-radius:9px;box-sizing:border-box"></div>'
    + '<svg style="position:fixed;left:${box.x}px;top:${box.y}px" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="' + c + '" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4.1 12 6"/><path d="m5.1 8-2.9-.8"/><path d="m6 12-1.9 2"/><path d="M7.2 2.2 8 5.1"/><path d="M9.037 9.69a.498.498 0 0 1 .653-.653l11 4.5a.5.5 0 0 1-.074.949l-4.349 1.041a1 1 0 0 0-.74.739l-1.04 4.35a.5.5 0 0 1-.95.074z"/></svg>'
    + '<div style="position:fixed;left:${box.x + 22}px;top:${box.y + 18}px;padding:4px 8px;border-radius:6px;background:' + c + ';color:#fff;font:500 11px/14px system-ui,sans-serif;white-space:nowrap"></div>';
  root.lastChild.textContent = ${JSON.stringify(label)};
  document.documentElement.appendChild(host);
  setTimeout(() => host.remove(), 1800);
  return true;
})()`;

/**
 * Types into whatever has the keyboard, in one step with the check (so a page can't move the
 * keyboard to a password field in between): replaces what was there. "password": refused;
 * "frame" or "other": the field is in a frame, or isn't one this can type into directly.
 */
export const TYPE_FOCUSED = (text: string) => String.raw`(() => {
  let a = document.activeElement;
  while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement;
  if (!a || a === document.body) return "other";
  if (a.tagName === "INPUT" && a.type === "password") return "password";
  if (a.tagName === "IFRAME" || a.tagName === "FRAME") return "frame";
  if (a.tagName === "INPUT" || a.tagName === "TEXTAREA") a.select();
  else if (a.isContentEditable) document.execCommand("selectAll");
  else return "other";
  return document.execCommand("insertText", false, ${JSON.stringify(text)}) ? "ok" : "other";
})()`;

/** A numbered element's name, without moving the page (for the approval card). */
export const NAME_OF = (ref: number) => String.raw`(() => {
  const el = (window.__cvRefs || [])[${ref} - 1];
  if (!el || !el.isConnected) return null;
  return (el.getAttribute("aria-label") || el.innerText || el.getAttribute("placeholder") || el.getAttribute("title") || el.getAttribute("name") || "").replace(/\s+/g, " ").trim().slice(0, 80);
})()`;

/**
 * A key that changes a field's text (Backspace, Delete, Space), checked and done in one step like
 * TYPE_FOCUSED. "password" and "frame": refused; "none": nothing editable has the keyboard, so the
 * key goes to the page as a key (Space scrolls, or presses a button).
 */
export const KEY_FOCUSED = (key: "Backspace" | "Delete" | "Space") => String.raw`(() => {
  let a = document.activeElement;
  while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement;
  if (!a || a === document.body) return "none";
  if (a.tagName === "INPUT" && a.type === "password") return "password";
  if (a.tagName === "IFRAME" || a.tagName === "FRAME") return "frame";
  const editable = a.isContentEditable || a.tagName === "TEXTAREA" || (a.tagName === "INPUT" && !["checkbox", "radio", "button", "submit", "reset", "range", "color", "file", "image"].includes(a.type));
  if (!editable) return "none";
  ${key === "Space" ? 'document.execCommand("insertText", false, " ")' : key === "Backspace" ? 'document.execCommand("delete")' : 'document.execCommand("forwardDelete")'};
  return "ok";
})()`;

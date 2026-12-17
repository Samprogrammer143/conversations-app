// Scripts the app runs in a page's isolated world (the page's own scripts can't see or change
// them): reading the page for a model, finding what it means to click, and drawing the ring and
// cursor that show you what it is doing. A password field's value is never read.

const SECRET_FIELD = String.raw`
  function secretField(el) {
    if (window.__cvFilledEls && window.__cvFilledEls.has(el)) return true;
    if (window.__cvFilled && typeof el.value === "string" && el.value && el.value === window.__cvFilled) return true;
    // "cardNumber", "card_number" and "card-number" all read as the words "card number".
    const name = (el.id + " " + (el.getAttribute("name") || "")).replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_\-.]+/g, " ");
    return el.type === "password" ||
      /(?:^|\s)(?:current-password|new-password|one-time-code|cc-number|cc-csc|cc-exp|cc-exp-month|cc-exp-year)(?:\s|$)/i.test(el.autocomplete || "") ||
      /(?:^|\s)(?:password|passwd|pwd|pass|passcode|pin|otp|totp|mfa|2fa|cvc|cvv|csc|card ?(?:number|num|no)|cc ?(?:number|num|no)|security ?code|verification ?code)(?:\s|$)/i.test(name);
  }
`;

/** The page as a model reads it: its text and numbered controls. */
export const READ_PAGE = String.raw`(() => {
  ${SECRET_FIELD}
  const vis = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none"; };
  const sel = 'a[href], button, input:not([type=hidden]), textarea, select, [role=button], [role=link], [role=tab], [role=menuitem], [role=checkbox], [role=radio], [role=switch], [role=option], [contenteditable=""], [contenteditable=true], summary, label:has(input[type=file])';
  const els = [...document.querySelectorAll(sel)].filter(vis).slice(0, 400);
  window.__cvRefs = els;
  const name = (el) => (el.getAttribute("aria-label") || el.innerText || el.value && !secretField(el) && el.value || el.getAttribute("placeholder") || el.getAttribute("title") || el.getAttribute("alt") || el.getAttribute("name") || "").replace(/\s+/g, " ").trim().slice(0, 120);
  const items = els.map((el, i) => {
    const tag = el.tagName.toLowerCase();
    const role = el.getAttribute("role") || (tag === "a" ? "link" : tag === "input" ? (el.type || "text") : tag);
    const out = { ref: i + 1, role, name: name(el) };
    if (tag === "a") out.href = el.href;
    if ((tag === "input" || tag === "textarea") && !secretField(el) && el.value) out.value = String(el.value).slice(0, 200);
    if (secretField(el)) out.password = true;
    if (el.disabled) out.disabled = true;
    if (el.checked) out.checked = true;
    return out;
  });
  const text = (document.body ? document.body.innerText : "").replace(/\n{3,}/g, "\n\n").slice(0, 20000);
  return { title: document.title, url: location.href, text, items };
})()`;

/**
 * The element at a point of the page (CSS pixels, as on the last screenshot), numbered like
 * browser_read's so a click there goes through the same checks: the nearest one you can act on,
 * or what's there. null when nothing is (off the page, or another site's frame).
 */
export const POINT_TARGET = (x: number, y: number) => String.raw`(() => {
  const x = ${Math.round(x)}, y = ${Math.round(y)};
  if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) return null;
  const hit = document.elementFromPoint(x, y);
  if (!hit || hit === document.documentElement || hit === document.body) return null;
  // The nearest thing you act on (as browser_read lists them), never a whole dialog or row.
  const sel = 'a[href], button, input:not([type=hidden]), textarea, select, summary, label, [role=button], [role=link], [role=tab], [role=menuitem], [role=menuitemcheckbox], [role=menuitemradio], [role=option], [role=checkbox], [role=radio], [role=switch], [role=slider], [role=treeitem], [contenteditable=""], [contenteditable=true]';
  const canvas = hit.closest("canvas");
  const el = canvas || hit.closest(sel) || hit;
  const refs = window.__cvRefs || (window.__cvRefs = []);
  let at = refs.indexOf(el);
  if (at < 0) {
    if (refs.length >= 1000) refs.splice(400, refs.length - 400);
    refs.push(el);
    at = refs.length - 1;
  }
  return { ref: at + 1, canvas: !!canvas };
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

// The selected element and document are kept in the isolated world while the card is open.
const TARGET_STATE = String.raw`
  ${SECRET_FIELD}
  function activeTarget() {
    let el = document.activeElement;
    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
    return el;
  }
  function target(ref) {
    return ref === null ? activeTarget() : (window.__cvRefs || [])[ref - 1];
  }
  function describe(el) {
    const clean = (v) => (v || "").replace(/\s+/g, " ").trim();
    const button = el.tagName === "INPUT" && ["submit", "button", "reset", "image"].includes(el.type);
    const text = clean(el.innerText) || (button ? clean(el.value || el.alt) : ""), label = clean(el.getAttribute("aria-label"));
    // What you see first; a different label the page gave it is shown too, so it can't pass as something else.
    const name = text && label && label !== text ? text + ' (labelled "' + label + '")' : text || label || clean(el.getAttribute("placeholder")) || clean(el.getAttribute("title")) || clean(el.getAttribute("name"));
    const web = (u) => (/^https?:/i.test(u || "") ? u : "");
    const submitter = (el.tagName === "BUTTON" && el.type === "submit") || (el.tagName === "INPUT" && ["submit", "image"].includes(el.type));
    const entry = el.tagName === "INPUT" && !submitter && !!el.form;
    return {
      name: name.slice(0, 160),
      // Where it can take the page: a link's address, or the form a submit button (or Enter in its field) sends.
      destination: web(el.href) || (submitter ? web(el.formAction) : entry ? web(el.form.action) : ""),
      type: el.type || el.tagName,
      secret: secretField(el),
    };
  }
  function confirmed(ref) {
    const saved = window.__cvTarget;
    const el = target(ref);
    return !!saved && saved.ref === ref && saved.url === location.href && el?.isConnected && saved.el === el
      && saved.description === JSON.stringify(describe(el));
  }
  function covered(el) {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !hit || (hit !== el && !el.contains(hit));
  }
`;

export const PREPARE_TARGET = (ref: number | null) => String.raw`(() => {
  ${TARGET_STATE}
  const ref = ${JSON.stringify(ref)}, el = target(ref);
  if (!el?.isConnected) return null;
  const description = describe(el);
  window.__cvTarget = { ref, el, url: location.href, description: JSON.stringify(description) };
  // What Auto looks at besides (not part of the description kept to confirm it: these change as it types).
  const clean = (v) => (v || "").replace(/\s+/g, " ").trim();
  const form = el.form || el.closest("form");
  const facts = {
    editor: el.tagName === "TEXTAREA" || !!el.isContentEditable,
    rich: !!el.isContentEditable,
    filled: "value" in el && el.tagName !== "BUTTON" ? !!el.value : !!el.isContentEditable && !!clean(el.innerText),
    formSends: !!form && (form.getAttribute("method") || "get").toLowerCase() !== "get",
    formWords: form ? [...form.querySelectorAll("button,input[type=submit],input[type=image]")].map((b) => clean(b.innerText || b.value || b.getAttribute("aria-label") || b.alt)).join(" ").slice(0, 300) : "",
    // A link to a web page (the app opens its address itself: none of the page's code runs).
    link: el.tagName === "A" && /^https?:/i.test(el.href || "") && !el.hasAttribute("download"),
  };
  // Only changes what's shown: such a link, a section that opens and closes, or a tab of a panel.
  // (These are clicked, so the page's code does run: what they're called is still checked on Auto.)
  const panel = el.hasAttribute("aria-controls") && el.getAttribute("role") !== "menuitem" && (el.getAttribute("role") === "tab" || el.hasAttribute("aria-expanded"));
  facts.viewOnly = !form && (facts.link || el.tagName === "SUMMARY" || panel);
  // Something a second click would undo or repeat (a box, a switch, a link, a tab): no double-click.
  facts.toggles = /^(checkbox|switch|radio|link|tab|menuitemcheckbox|menuitemradio)$/.test(el.getAttribute("role") || "") || el.hasAttribute("aria-pressed") || el.hasAttribute("aria-expanded") || el.tagName === "SUMMARY";
  facts.inForm = !!form;
  return { ...description, facts };
})()`;

/**
 * The file field an approved element stands for (itself, one inside it, the one its label points
 * to, or the only one in its form or drop area), marked with `nonce` so the app can hand it the
 * file; null when there's none.
 */
export const MARK_UPLOAD = (ref: number, nonce: string | null) => String.raw`(() => {
  ${TARGET_STATE}
  const ref = ${ref};
  if (!confirmed(ref)) return "changed";
  const el = target(ref);
  const only = (scope) => { const all = scope ? [...scope.querySelectorAll("input[type=file]")] : []; return all.length === 1 ? all[0] : null; };
  const input = el.matches("input[type=file]") ? el : only(el) || (el.htmlFor ? document.getElementById(el.htmlFor) : null) || only(el.closest("form"));
  if (!input || !input.matches("input[type=file]") || input.disabled) return null;
  // null: only whether there is one (before you're asked); a nonce: marked for the app (after).
  const nonce = ${JSON.stringify(nonce)};
  if (nonce) {
    document.querySelectorAll("[data-cv-upload]").forEach((n) => n.removeAttribute("data-cv-upload"));
    input.setAttribute("data-cv-upload", nonce);
  }
  return { multiple: !!input.multiple, accept: input.accept || "" };
})()`;

/** Activate the confirmed node directly, so layout shifts cannot redirect a click. */
export const CLICK_TARGET = (ref: number, double = false) => String.raw`(() => {
  ${TARGET_STATE}
  const ref = ${ref};
  if (!confirmed(ref)) return "changed";
  const el = target(ref);
  if (covered(el)) return "covered";
  if (secretField(el) || el.type === "file") return "sensitive";
  if (!${double}) {
    el.click();
    return "ok";
  }
  // A double-click (a file in a list opens on one): what a mouse sends, twice, then dblclick.
  const r = el.getBoundingClientRect();
  const at = { bubbles: true, cancelable: true, composed: true, view: window, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 0 };
  for (const detail of [1, 2]) {
    el.dispatchEvent(new PointerEvent("pointerdown", { ...at, detail, buttons: 1, pointerType: "mouse", isPrimary: true }));
    el.dispatchEvent(new MouseEvent("mousedown", { ...at, detail, buttons: 1 }));
    el.dispatchEvent(new PointerEvent("pointerup", { ...at, detail, pointerType: "mouse", isPrimary: true }));
    el.dispatchEvent(new MouseEvent("mouseup", { ...at, detail }));
    el.dispatchEvent(new MouseEvent("click", { ...at, detail }));
  }
  el.dispatchEvent(new MouseEvent("dblclick", { ...at, detail: 2 }));
  return "ok";
})()`;

/** Focus and edit the exact approved field in one renderer call. */
export const TYPE_FOCUSED = (text: string, ref: number) => String.raw`(() => {
  ${TARGET_STATE}
  const ref = ${ref};
  if (!confirmed(ref)) return "changed";
  const field = target(ref);
  if (covered(field)) return "covered";
  if (secretField(field) || field.type === "file") return "password";
  field.focus({ preventScroll: true });
  const active = activeTarget();
  if (active && secretField(active)) return "password";
  if (active?.matches("iframe,frame")) return "frame";
  if (active !== field || !confirmed(ref)) return "changed";
  if (field.matches("input,textarea")) field.select();
  else if (field.isContentEditable) {
    const range = document.createRange();
    range.selectNodeContents(field);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  } else return "unsupported";
  if (activeTarget() !== field || !confirmed(ref)) return "changed";
  return document.execCommand("insertText", false, ${JSON.stringify(text)}) ? "ok" : "unsupported";
})()`;

/** Send the key to the confirmed node and handle its default without a native focus race. */
export const KEY_FOCUSED = (key: string, ref: number | null = null) => String.raw`(() => {
  ${TARGET_STATE}
  const approvedRef = ${JSON.stringify(ref)}, key = ${JSON.stringify(key)};
  const el = activeTarget();
  if (!el || !confirmed(approvedRef) || target(approvedRef) !== el) return "changed";
  if (el.matches("iframe,frame")) return "frame";
  if (secretField(el) && ["Enter", "Space", "Backspace", "Delete"].includes(key)) return "password";
  const event = { key: key === "Space" ? " " : key, code: key, bubbles: true, cancelable: true };
  const performDefault = el.dispatchEvent(new KeyboardEvent("keydown", event));
  if (performDefault && activeTarget() === el && confirmed(approvedRef)) {
    const activation = el.matches("button,a[href],summary,input[type=button],input[type=checkbox],input[type=radio],input[type=reset],input[type=submit]");
    const edit = el.isContentEditable || el.matches("textarea,input:not([type=button],[type=checkbox],[type=radio],[type=reset],[type=submit],[type=file])");
    if ((key === "Enter" || key === "Space") && activation) el.click();
    else if (key === "Enter" && el.matches("input") && el.form?.requestSubmit && el.type !== "file") el.form.requestSubmit();
    else if (key === "Enter" && edit) document.execCommand("insertLineBreak");
    else if (key === "Space" && edit) document.execCommand("insertText", false, " ");
    else if (key === "Backspace" && edit) document.execCommand("delete");
    else if (key === "Delete" && edit) document.execCommand("forwardDelete");
    else if (key === "Tab") {
      const controls = [...document.querySelectorAll("a[href],button,input,textarea,select,summary,[tabindex],[contenteditable=true]")]
        .filter((item) => item.tabIndex >= 0 && !item.disabled && item.getClientRects().length && getComputedStyle(item).visibility === "visible");
      const next = controls[(controls.indexOf(el) + 1) % controls.length];
      next?.focus();
    } else if (key === "Home") window.scrollTo({ top: 0 });
    else if (key === "End") window.scrollTo({ top: document.documentElement.scrollHeight });
    else if (key === "ArrowLeft" || key === "ArrowRight") window.scrollBy({ left: key === "ArrowLeft" ? -40 : 40 });
    else {
      const step = { ArrowUp: -40, ArrowDown: 40, PageUp: -innerHeight * .8, PageDown: innerHeight * .8, Space: innerHeight * .8 }[key];
      if (step) window.scrollBy({ top: step });
    }
  }
  el.dispatchEvent(new KeyboardEvent("keyup", event));
  return "ok";
})()`;

/**
 * Whether a screenshot may be taken: no visible credential or card field (in the page, its open
 * shadow roots or its readable frames), and no visible frame from a sign-in or payment page.
 */
export const SENSITIVE_FRAME_HOST = /(?:^|\.)(?:paypal\.com|stripe\.com|stripe\.network|braintreegateway\.com|adyen\.com|checkout\.com|squareup\.com|squarecdn\.com|recurly\.com|auth0\.com|okta\.com|oktacdn\.com|accounts\.google\.com|appleid\.apple\.com|id\.atlassian\.com|login\.microsoftonline\.com|login\.live\.com)$|(?:^|[.-])(?:login|signin|auth|auth0|sso|pay|payment|payments|checkout|secure|billing)[.-]/i;

export const CAN_CAPTURE = String.raw`(() => {
  ${SECRET_FIELD}
  const SENSITIVE_FRAME = new RegExp(${JSON.stringify(SENSITIVE_FRAME_HOST.source)}, "i");
  function visible(el) {
    const r = el.getBoundingClientRect();
    return r.width && r.height && getComputedStyle(el).visibility !== "hidden";
  }
  function safe(root) {
    for (const field of root.querySelectorAll("input,textarea")) {
      if (secretField(field) && visible(field)) return false;
    }
    for (const host of root.querySelectorAll("*")) {
      if (host.shadowRoot && !safe(host.shadowRoot)) return false;
    }
    for (const frame of root.querySelectorAll("iframe,frame")) {
      if (!visible(frame)) continue;
      let doc = null;
      try { doc = frame.contentDocument; } catch {}
      if (doc) { if (!safe(doc)) return false; continue; }
      let host = "";
      try { host = new URL(frame.src, location.href).hostname; } catch {}
      // Another site's frame can't be looked into: only a sign-in or payment one stops the picture.
      if (!host || SENSITIVE_FRAME.test(host)) return false;
    }
    return true;
  }
  return safe(document);
})()`;

/**
 * Watches this page for a sign-in you send yourself (a real form submit, Enter in a sign-in
 * field, a click on a submit button: never one a page script fakes). The username and password
 * are kept in the app's own world of the page, out of the page's reach, until the app takes them.
 * A form with a new password (sign-up, change password) keeps the new one, never the old.
 */
export const WATCH_LOGIN = String.raw`(() => {
  if (window.__cvWatching) return true;
  window.__cvWatching = true;
  const grab = (from) => {
    const form = from && from.closest ? from.closest("form") : null;
    const scope = form || document;
    const pws = [...scope.querySelectorAll("input[type=password]")].filter((f) => f.value);
    const pw = pws.find((f) => /new-password/i.test(f.autocomplete || "")) || pws.find((f) => /current-password/i.test(f.autocomplete || "")) || (pws.length > 1 ? pws[pws.length - 1] : pws[0]);
    if (!pw || pw.value === window.__cvFilled) return;
    const fields = [...scope.querySelectorAll("input")].filter((f) => !["password", "hidden", "submit", "button", "checkbox", "radio", "image", "file"].includes(f.type) && f.value);
    const before = fields.filter((f) => f.compareDocumentPosition(pw) & Node.DOCUMENT_POSITION_FOLLOWING);
    const user = fields.find((f) => /username|email/i.test(f.autocomplete || "")) || before.find((f) => f.type === "email") || before[before.length - 1] || fields[0];
    // Each sign-in you send is numbered: only the latest one is ever offered.
    window.__cvLoginSeq = (window.__cvLoginSeq || 0) + 1;
    window.__cvLogin = { origin: location.origin, username: user ? String(user.value).slice(0, 200) : "", password: String(pw.value).slice(0, 1000), seq: window.__cvLoginSeq };
  };
  document.addEventListener("submit", (e) => { if (e.isTrusted) grab(e.target); }, true);
  document.addEventListener("keydown", (e) => { if (e.isTrusted && e.key === "Enter" && e.target instanceof HTMLInputElement && e.target.type === "password") grab(e.target); }, true);
  document.addEventListener("click", (e) => {
    if (!e.isTrusted || !e.target || !e.target.closest) return;
    const b = e.target.closest("button, input[type=submit], input[type=image]");
    if (b && (b.type === "submit" || b.type === "image")) grab(b);
  }, true);
  return true;
})()`;

/** Whether this page still shows a sign-in form (after a sign-in that failed, it does), and the number of the latest sign-in you sent on it. */
export const HAS_LOGIN_FORM = String.raw`(() => ({
  form: [...document.querySelectorAll("input[type=password]")].some((f) => { const r = f.getBoundingClientRect(); return r.width && r.height && getComputedStyle(f).visibility !== "hidden"; }),
  seq: window.__cvLoginSeq || 0,
}))()`;

/** The sign-in noticed on this page, if any (taken: asked once). */
export const TAKE_LOGIN = String.raw`(() => { const l = window.__cvLogin || null; window.__cvLogin = null; return l; })()`;

/**
 * Fills a saved sign-in into this page and sends it, only on the site it was saved for, over
 * https (or this PC), and only into a form that posts back to the same site (never a GET that
 * puts the password in the address, never another site's form). "ok": filled and sent;
 * "username": a page asking for the username first (filled, not sent: the model presses Next);
 * "moved": the page is now another site; "unsafe": the form would send it elsewhere;
 * "no-form": nothing to sign in with here.
 */
export const FILL_LOGIN = (expectedOrigin: string, username: string, password: string) => String.raw`(() => {
  if (location.origin !== ${JSON.stringify(expectedOrigin)}) return "moved";
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
  if (location.protocol !== "https:" && !local) return "unsafe";
  const vis = (el) => { const r = el.getBoundingClientRect(); return r.width && r.height && getComputedStyle(el).visibility !== "hidden"; };
  const typed = (f) => !["password", "hidden", "submit", "button", "checkbox", "radio", "image", "file"].includes(f.type);
  const set = (el, v) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, v);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  };
  const safeForm = (form) => {
    if (!form) return true;
    if ((form.getAttribute("method") || "get").toLowerCase() !== "post" && form.getAttribute("action") !== null) return false;
    try { return new URL(form.action, location.href).origin === location.origin; } catch { return false; }
  };
  const U = ${JSON.stringify(username)}, P = ${JSON.stringify(password)};
  const pw = [...document.querySelectorAll("input[type=password]")].find(vis);
  if (!pw) {
    // A username-first page: only a field that says it is the username, inside a sign-in form.
    const user = [...document.querySelectorAll("form input")].filter((f) => vis(f) && typed(f)).find((f) => /(^|\s)(username|email)(\s|$)/i.test(f.autocomplete || ""));
    if (!user || !U) return "no-form";
    if (!safeForm(user.closest("form"))) return "unsafe";
    set(user, U);
    return "username";
  }
  const form = pw.closest("form");
  const button = (form || document).querySelector("button[type=submit], input[type=submit], form button:not([type])");
  if (form) {
    // Where it really goes: the button's own formaction / formmethod win over the form's.
    const action = button && form.contains(button) && button.hasAttribute("formaction") ? button.formAction : form.action;
    const method = ((button && form.contains(button) && button.getAttribute("formmethod")) || form.getAttribute("method") || "get").toLowerCase();
    try { if (new URL(action, location.href).origin !== location.origin) return "unsafe"; } catch { return "unsafe"; }
    // GET to an address puts the password in it. (A GET form with no action is a script's sign-in;
    // should it send itself anyway, the app stops any request with the password in it.)
    if (method !== "post" && (form.hasAttribute("action") || (button && button.hasAttribute("formaction")))) return "unsafe";
  }
  const scope = form || document;
  const user = [...scope.querySelectorAll("input")].filter((f) => vis(f) && typed(f) && f.compareDocumentPosition(pw) & Node.DOCUMENT_POSITION_FOLLOWING).pop();
  if (user && U) set(user, U);
  set(pw, P);
  window.__cvFilled = P;
  window.__cvFilledEls = window.__cvFilledEls || new WeakSet();
  window.__cvFilledEls.add(pw);
  if (form && form.requestSubmit) button && form.contains(button) ? form.requestSubmit(button) : form.requestSubmit();
  else if (button) button.click();
  else pw.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true }));
  return "ok";
})()`;

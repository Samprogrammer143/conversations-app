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

// A page may leave what isn't on screen undrawn (content-visibility: auto; Gmail's list does), and in
// a tab out of sight that is all of it: it then says nothing at all. While the page is read, nothing
// is left out. (Put on and taken off within one script: nothing is drawn in between, and the page
// can't tell. What a page hides until it is found stays hidden.)
const DRAWN = String.raw`
  function drawn(read) {
    let sheet = null;
    try {
      sheet = new CSSStyleSheet();
      sheet.replaceSync("*:not([hidden]) { content-visibility: visible !important; }");
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    } catch {}
    try {
      return read();
    } finally {
      if (sheet) document.adoptedStyleSheets = [...document.adoptedStyleSheets].filter((s) => s !== sheet);
    }
  }
`;

// Each element a model is told about keeps its number for the page's life (ref_12 stays ref_12
// across reads), as Claude in Chrome's refs do.
const REF_OF = String.raw`
  function refOf(el) {
    const refs = window.__cvRefs || (window.__cvRefs = []);
    const ids = window.__cvRefIds || (window.__cvRefIds = new WeakMap());
    const n = ids.get(el);
    if (n && refs[n - 1] === el) return n;
    if (refs.length >= 20000) refs.length = 0;
    refs.push(el);
    ids.set(el, refs.length);
    return refs.length;
  }
`;

// The page as an accessibility tree: each element's role and name, a ref to act on it, and
// what it holds (never a password field's value).
const TREE = String.raw`
  ${DRAWN}
  ${SECRET_FIELD}
  ${REF_OF}
  const clean = (v) => (v || "").replace(/\s+/g, " ").trim();
  const INTERACTIVE = 'a[href], button, input:not([type=hidden]), textarea, select, summary, [role=button], [role=link], [role=tab], [role=menuitem], [role=menuitemcheckbox], [role=menuitemradio], [role=checkbox], [role=radio], [role=switch], [role=option], [role=slider], [role=combobox], [role=textbox], [role=searchbox], [contenteditable=""], [contenteditable=true], label:has(input[type=file]), [onclick], [tabindex]:not([tabindex="-1"])';
  const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "HEAD", "META", "LINK", "BR", "WBR"]);
  // Named by what they show (their text), and not looked into further.
  const LEAF = new Set(["button", "link", "img", "heading", "textbox", "searchbox", "spinbutton", "checkbox", "radio", "switch", "slider", "menuitem", "menuitemcheckbox", "menuitemradio", "tab", "option", "file"]);
  const TEXT_NAMED = new Set(["button", "link", "heading", "paragraph", "label", "cell", "columnheader", "option", "menuitem", "menuitemcheckbox", "menuitemradio", "tab", "generic", "switch", "checkbox", "radio", "summary"]);
  const TAGS = { NAV: "navigation", MAIN: "main", HEADER: "banner", FOOTER: "contentinfo", ASIDE: "complementary", FORM: "form", DIALOG: "dialog", UL: "list", OL: "list", LI: "listitem", TABLE: "table", TR: "row", TD: "cell", TH: "columnheader", P: "paragraph", LABEL: "label", OPTION: "option", IFRAME: "iframe", CANVAS: "canvas", TEXTAREA: "textbox", SUMMARY: "button", IMG: "img", ARTICLE: "article" };
  function roleOf(el) {
    const own = (el.getAttribute("role") || "").split(" ")[0];
    if (own && own !== "presentation" && own !== "none") return own;
    const tag = el.tagName;
    if (tag === "A") return el.hasAttribute("href") ? "link" : null;
    if (/^H[1-6]$/.test(tag)) return "heading";
    if (tag === "BUTTON") return "button";
    if (tag === "SELECT") return el.multiple ? "listbox" : "combobox";
    if (tag === "INPUT") {
      const t = (el.type || "text").toLowerCase();
      return { checkbox: "checkbox", radio: "radio", button: "button", submit: "button", reset: "button", image: "button", range: "slider", search: "searchbox", number: "spinbutton", file: "file", color: "button" }[t] || "textbox";
    }
    if (tag === "SECTION" && (el.hasAttribute("aria-label") || el.hasAttribute("aria-labelledby"))) return "region";
    if (el.isContentEditable && (el.getAttribute("contenteditable") === "" || el.getAttribute("contenteditable") === "true")) return "textbox";
    return TAGS[tag] || null;
  }
  function ownText(el) {
    let t = "";
    for (const n of el.childNodes) if (n.nodeType === 3) t += n.nodeValue + " ";
    return clean(t);
  }
  function nameOf(el, role) {
    const aria = clean(el.getAttribute("aria-label"));
    if (aria) return aria;
    const by = el.getAttribute("aria-labelledby");
    if (by) {
      const t = clean(by.split(/\s+/).map((id) => document.getElementById(id)?.innerText || "").join(" "));
      if (t) return t;
    }
    if (el.tagName === "IMG") return clean(el.getAttribute("alt") || el.getAttribute("title"));
    if (el.tagName === "INPUT" && ["submit", "button", "reset"].includes(el.type)) return clean(el.value);
    if (el.tagName === "INPUT" && el.type === "image") return clean(el.alt || el.value);
    if (["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName)) {
      const label = el.labels && el.labels[0] ? clean(el.labels[0].innerText) : "";
      return label || clean(el.getAttribute("placeholder")) || clean(el.getAttribute("title")) || clean(el.getAttribute("name"));
    }
    if (TEXT_NAMED.has(role)) return clean(el.innerText).slice(0, 150) || clean(el.getAttribute("title"));
    return ownText(el).slice(0, 150) || clean(el.getAttribute("title"));
  }
  function visible(el) {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none";
  }
  function attrs(el, role) {
    const out = [];
    const secret = (el.tagName === "INPUT" || el.tagName === "TEXTAREA") && secretField(el);
    if (el.tagName === "A" && el.href) out.push('href="' + el.href.slice(0, 300) + (el.href.length > 300 ? '…" (cut off: click it instead)' : '"'));
    if (el.tagName === "INPUT" && el.type && el.type !== "text") out.push('type="' + el.type + '"');
    if (el.getAttribute("placeholder") && clean(el.getAttribute("placeholder")) !== nameOf(el, role)) out.push('placeholder="' + clean(el.getAttribute("placeholder")).slice(0, 100) + '"');
    if (secret) out.push("(password or code field: its value is never read)");
    else if ((el.tagName === "INPUT" && !["checkbox", "radio", "button", "submit", "reset", "image", "file"].includes(el.type)) || el.tagName === "TEXTAREA") {
      if (el.value) out.push('value="' + String(el.value).slice(0, 200).replace(/\s+/g, " ") + '"');
    } else if (el.tagName === "SELECT") {
      const o = el.options[el.selectedIndex];
      if (o) out.push('value="' + clean(o.text).slice(0, 100) + '"');
    }
    if (role === "checkbox" || role === "radio" || role === "switch" || role === "menuitemcheckbox" || role === "menuitemradio") {
      const checked = el.tagName === "INPUT" ? el.checked : el.getAttribute("aria-checked") === "true";
      out.push(checked ? "checked" : "unchecked");
    }
    if (el.tagName === "OPTION" && el.selected) out.push("selected");
    if (el.hasAttribute("aria-expanded")) out.push("expanded=" + el.getAttribute("aria-expanded"));
    if (el.disabled || el.getAttribute("aria-disabled") === "true") out.push("disabled");
    return out.join(" ");
  }
  /** The tree under root: [{ level, ref, role, name, attrs }], interactive ones only (flat) when asked. */
  function tree(root, filter, maxDepth, limit) {
    const nodes = [];
    const walk = (el, level) => {
      if (nodes.length >= limit || SKIP.has(el.tagName)) return;
      if (el.tagName === "INPUT" && el.type === "hidden") return;
      if (el.id === "__cv-agent") return;
      let role = roleOf(el);
      const interactive = el.matches(INTERACTIVE);
      let include;
      if (filter === "interactive") include = interactive && visible(el);
      else {
        if (!role && (interactive || ownText(el))) role = "generic";
        include = !!role;
      }
      let next = level;
      if (include) {
        role = role || "generic";
        nodes.push({ level: filter === "interactive" ? 0 : level, ref: refOf(el), role, name: nameOf(el, role), attrs: attrs(el, role), interactive });
        next = level + 1;
        if (LEAF.has(role)) return;
      }
      if (filter !== "interactive" && next > maxDepth) return;
      for (const c of el.children) walk(c, next);
      if (el.shadowRoot) for (const c of el.shadowRoot.children) walk(c, next);
    };
    walk(root, 0);
    return nodes;
  }
  function rootFor(ref) {
    if (ref == null) return document.body || document.documentElement;
    const el = (window.__cvRefs || [])[ref - 1];
    return el && el.isConnected ? el : null;
  }
`;

/** read_page: the page (or one element of it) as an accessibility tree, a line per element. */
export const READ_TREE = (opts: { filter: "interactive" | "all"; depth: number; ref: number | null }) => String.raw`(() => {
  ${TREE}
  const o = ${JSON.stringify(opts)};
  const root = rootFor(o.ref);
  if (!root) return { error: 'No element found with reference: "ref_' + o.ref + '". The element may no longer be on the page, or the reference may be from an earlier page or another tab. Read the page again (read_page or find) for current references.' };
  const nodes = drawn(() => tree(root, o.filter, o.depth, 20000));
  const text = nodes.map((n) => "  ".repeat(n.level) + n.role + (n.name ? ' "' + n.name.replace(/"/g, "'") + '"' : "") + " [ref_" + n.ref + "]" + (n.attrs ? " " + n.attrs : "")).join("\n");
  return { title: document.title, url: location.href, viewport: innerWidth + "x" + innerHeight, text };
})()`;

/** find: elements whose role, name or hints share words with the query (no model asked), best first. */
export const FIND = (query: string) => String.raw`(() => {
  ${TREE}
  const STOP = new Set(["the", "a", "an", "of", "for", "to", "in", "on", "with", "and", "or", "that", "this", "is", "it", "its", "containing", "element", "elements", "called", "named", "labelled", "labeled", "says", "text"]);
  const ALSO = { textbox: "field input box text bar", searchbox: "search field input box bar", spinbutton: "number field input box", combobox: "dropdown select menu list", listbox: "list select", link: "link", button: "button btn", checkbox: "checkbox check box tick", radio: "radio option", switch: "switch toggle", img: "image picture icon photo", heading: "heading title header", file: "file upload attach input" };
  const words = ${JSON.stringify(query)}.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1 && !STOP.has(w));
  if (!words.length) return { total: 0, matches: [] };
  const scored = [];
  for (const n of drawn(() => tree(document.body || document.documentElement, "all", 1000, 20000))) {
    const hay = (n.role + " " + (ALSO[n.role] || "") + " " + n.name + " " + n.attrs).toLowerCase();
    const hit = words.filter((w) => hay.includes(w));
    if (!hit.length) continue;
    // Its name or hints matching counts more than its role alone; something to act on first.
    const named = words.filter((w) => (n.name + " " + n.attrs).toLowerCase().includes(w)).length;
    scored.push({ n, hit, score: hit.length * 2 + named + (n.interactive ? 0.5 : 0) });
  }
  scored.sort((a, b) => b.score - a.score);
  const best = scored.length ? scored[0].score : 0;
  // Only those close to the best match (a query of three words isn't met by one of them).
  const kept = scored.filter((s) => s.score >= Math.min(best, Math.max(2, best - 2)));
  return { total: kept.length, matches: kept.slice(0, 20).map((s) => ({ ref: s.n.ref, role: s.n.role, name: s.n.name.slice(0, 100), attrs: s.n.attrs.slice(0, 400), why: "matches " + s.hit.join(", ") })) };
})()`;

/** get_page_text: the page's text, its main or article part first (never a field's value). */
export const PAGE_TEXT = String.raw`(() => {
  ${DRAWN}
  return drawn(() => {
  const clean = (v) => (v || "").replace(/\s+/g, " ").trim();
  const body = document.body || document.documentElement;
  const main = document.querySelector("main, article, [role=main]");
  const src = main && clean(main.innerText).length >= 200 ? main : body;
  return { title: document.title, url: location.href, source: src.tagName.toLowerCase(), fellBack: !!main && src === body, text: (src.innerText || "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim() };
  });
})()`;

/**
 * The element at a point of the page (CSS pixels, as on the last screenshot), with its ref: the
 * nearest one you can act on, or what's there. null when nothing is (off the page, or another
 * site's frame).
 */
export const POINT_TARGET = (x: number, y: number) => String.raw`(() => {
  ${REF_OF}
  const x = ${Math.round(x)}, y = ${Math.round(y)};
  if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) return null;
  const hit = document.elementFromPoint(x, y);
  if (!hit || hit === document.documentElement) return null;
  // The nearest thing you act on, never a whole dialog or row.
  const sel = 'a[href], button, input:not([type=hidden]), textarea, select, summary, label, [role=button], [role=link], [role=tab], [role=menuitem], [role=menuitemcheckbox], [role=menuitemradio], [role=option], [role=checkbox], [role=radio], [role=switch], [role=slider], [role=treeitem], [contenteditable=""], [contenteditable=true]';
  const canvas = hit.closest("canvas");
  const el = canvas || hit.closest(sel) || hit;
  return { ref: refOf(el), canvas: !!canvas };
})()`;

/** Where an element is now (scrolled into view first), in the view's coordinates. */
export const LOCATE = (ref: number) => String.raw`(() => {
  const el = (window.__cvRefs || [])[${ref} - 1];
  if (!el || !el.isConnected) return null;
  el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
  const r = el.getBoundingClientRect();
  const name = (el.getAttribute("aria-label") || el.innerText || el.getAttribute("placeholder") || el.getAttribute("title") || "").replace(/\s+/g, " ").trim().slice(0, 60);
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, left: r.left, top: r.top, width: r.width, height: r.height, name, shown: el.getClientRects().length > 0 && r.width > 0 && r.height > 0 };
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
  ${DRAWN}
  ${SECRET_FIELD}
  function activeTarget() {
    let el = document.activeElement;
    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
    return el;
  }
  function target(ref) {
    return ref === null ? activeTarget() : (window.__cvRefs || [])[ref - 1];
  }
  const describe = (el) => drawn(() => described(el));
  function described(el) {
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
      secret: secretField(el) || (el.tagName === "INPUT" && el.type === "file"),
    };
  }
  function confirmed(ref) {
    const saved = window.__cvTarget;
    const el = target(ref);
    return !!saved && saved.ref === ref && saved.url === location.href && el?.isConnected && saved.el === el
      && saved.description === JSON.stringify(describe(el));
  }
`;

export const PREPARE_TARGET = (ref: number | null) => String.raw`(() => {
  ${TARGET_STATE}
  const ref = ${JSON.stringify(ref)}, el = target(ref);
  if (!el?.isConnected) return null;
  const description = describe(el);
  window.__cvTarget = { ref, el, url: location.href, description: JSON.stringify(description) };
  // The words on the buttons of its form (Enter in a field sends the form: Auto reads these too).
  const clean = (v) => (v || "").replace(/\s+/g, " ").trim();
  const form = el.form || el.closest("form");
  const formWords = form ? [...form.querySelectorAll("button,input[type=submit],input[type=image]")].map((b) => clean(b.innerText || b.value || b.getAttribute("aria-label") || b.alt)).join(" ").slice(0, 300) : "";
  // A frame's address now: its own when it can be read (the same site), else what the page says it loads.
  let frameUrl = "";
  if (el.matches("iframe,frame")) {
    try { frameUrl = el.contentWindow.location.href; } catch {}
    if (!frameUrl) frameUrl = el.src || "";
  }
  return { ...description, formWords, frame: el.matches("iframe,frame"), frameUrl, file: el.matches("input[type=file]"), editable: el.isContentEditable || el.matches("textarea,input:not([type=button],[type=checkbox],[type=radio],[type=reset],[type=submit],[type=file],[type=image],[type=range],[type=color])") };
})()`;

/**
 * What each of these refs stands for now (null in the list: what has the keyboard), for a caller that
 * must say in words what it is about to act on: its name as it shows and as the page labels it, what
 * it is, where it leads, and the words on its form's buttons. null for one that is gone (or, for the
 * keyboard, when nothing but the page has it). Reads only; a password field's value is never read.
 */
export const DESCRIBE = (refs: (number | null)[]) => String.raw`(() => {
  ${TREE}
  ${TARGET_STATE}
  const one = (ref) => {
    const el = target(ref);
    if (!el || !el.isConnected || (ref === null && (el === document.body || el === document.documentElement))) return null;
    const d = describe(el), role = roleOf(el) || el.tagName.toLowerCase();
    // A field is named by its label alone: what it holds changes as it is typed into, and it must still be the same field then.
    const field = el.isContentEditable || el.matches("select,textarea,input:not([type=button],[type=checkbox],[type=radio],[type=reset],[type=submit],[type=file],[type=image],[type=range],[type=color])");
    const by = clean((el.getAttribute("aria-labelledby") || "").split(/\s+/).map((id) => (id && document.getElementById(id)?.innerText) || "").join(" "));
    const label = (field && !["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName) ? clean(el.getAttribute("aria-label")) || by || clean(el.getAttribute("placeholder") || el.getAttribute("data-placeholder") || el.getAttribute("title")) : nameOf(el, role)).slice(0, 160);
    // Anything else: what it shows, and the label the page gave it, both when they differ.
    const name = field ? label : d.name && label && !d.name.includes(label) ? label + " (" + d.name + ")" : d.name || label;
    const form = el.form || el.closest("form");
    const words = form ? [...form.querySelectorAll("button,input[type=submit],input[type=image]")].map((b) => clean(b.innerText || b.value || b.getAttribute("aria-label") || b.alt)).join(" ").slice(0, 300) : "";
    return { name: name.slice(0, 300), role, secret: !!d.secret, goes: d.destination, form: words, frame: el.matches("iframe,frame") };
  };
  return { url: location.href, title: document.title, targets: drawn(() => ${JSON.stringify(refs)}.map(one)) };
})()`;

/**
 * Right before real input at a point: the approved element is still the one there ("ok"), or
 * something covers it ("covered"), or it changed ("changed"). A password or file field: "sensitive".
 */
export const HIT_TEST = (ref: number, x: number, y: number) => String.raw`(() => {
  ${TARGET_STATE}
  const ref = ${ref};
  if (!confirmed(ref)) return "changed";
  const el = target(ref);
  if (secretField(el) || el.type === "file") return "sensitive";
  const hit = document.elementFromPoint(${Math.round(x)}, ${Math.round(y)});
  if (!hit) return "covered";
  const host = el.getRootNode() instanceof ShadowRoot ? el.getRootNode().host : null;
  return hit === el || el.contains(hit) || hit === host || (hit.contains(el) && hit.closest("label") === hit) ? "ok" : "covered";
})()`;

/** Types into the focused field (the approved one), at its cursor: never a password field or a frame. */
export const TYPE_ACTIVE = (text: string) => String.raw`(() => {
  ${TARGET_STATE}
  if (!confirmed(null)) return "changed";
  const field = activeTarget();
  if (!field || field === document.body) return "nothing";
  if (secretField(field) || field.type === "file") return "password";
  if (field.matches("iframe,frame")) return "frame";
  const editable = field.isContentEditable || field.matches("textarea,input:not([type=button],[type=checkbox],[type=radio],[type=reset],[type=submit],[type=file],[type=image],[type=range],[type=color])");
  if (!editable) return "unsupported";
  return document.execCommand("insertText", false, ${JSON.stringify(text)}) ? "ok" : "unsupported";
})()`;

/** What has the keyboard now: a password field, a frame (which can't be looked into), a field. */
export const FOCUS_STATE = String.raw`(() => {
  ${TARGET_STATE}
  const el = activeTarget();
  if (!el || el === document.body) return { secret: false, frame: false };
  return { secret: secretField(el) || el.type === "file", frame: el.matches("iframe,frame") };
})()`;

/** Scrolls what's under a point (the nearest part that scrolls, or the page) by dx, dy CSS pixels. */
export const SCROLL_AT = (x: number | null, y: number | null, dx: number, dy: number) => String.raw`(() => {
  let el = ${x == null ? "null" : `document.elementFromPoint(${Math.round(x)}, ${Math.round(y ?? 0)})`};
  const page = (e) => !e || e === document.body || e === document.documentElement;
  while (!page(el)) {
    const s = getComputedStyle(el);
    if (/(auto|scroll|overlay)/.test(s.overflowY + " " + s.overflowX) && (el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1)) break;
    el = el.parentElement;
  }
  const box = page(el) ? null : el;
  const at = () => (box ? [box.scrollLeft, box.scrollTop] : [scrollX, scrollY]);
  const before = at();
  (box || window).scrollBy({ left: ${dx}, top: ${dy}, behavior: "instant" });
  const after = at();
  return { moved: after[0] !== before[0] || after[1] !== before[1], page: [Math.round(scrollX), Math.round(scrollY)] };
})()`;

/**
 * form_input: sets the approved element's value (a select by its value or text, a box by true or
 * false), as Claude in Chrome's does; never a password, code or file field.
 */
export const FORM_SET = (ref: number, value: string | number | boolean) => String.raw`(() => {
  ${TARGET_STATE}
  const ref = ${ref}, v = ${JSON.stringify(value)};
  if (!confirmed(ref)) return { changed: true };
  const o = target(ref);
  const sensitive = secretField(o) || (o instanceof HTMLInputElement && (o.type === "hidden" || o.type === "file"));
  if (sensitive) return { sensitive: true };
  const events = (e) => { e.dispatchEvent(new Event("input", { bubbles: true, composed: true })); e.dispatchEvent(new Event("change", { bubbles: true })); };
  const setValue = (e, s) => {
    const own = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), "value");
    if (own && own.set) own.set.call(e, s); else e.value = s;
  };
  if (o.matches(":disabled")) return { error: "The element is disabled, so it can't be changed." };
  if (o instanceof HTMLSelectElement) {
    const before = o.value, s = String(v), opts = [...o.options];
    const i = opts.findIndex((x) => x.value === s || x.text === s || x.text.trim() === s.trim());
    if (i < 0) return { error: 'Option "' + s + '" not found. Available options: ' + opts.map((x) => '"' + x.text + '" (value: "' + x.value + '")').join(", ") };
    o.selectedIndex = i;
    o.focus();
    events(o);
    return { output: 'Selected option "' + s + '" in dropdown (previous: "' + before + '")' };
  }
  if (o instanceof HTMLInputElement && (o.type === "checkbox" || o.type === "radio")) {
    if (o.type === "checkbox" && typeof v !== "boolean") return { error: "Checkbox requires a boolean value (true/false)" };
    const want = o.type === "radio" ? true : v;
    const before = o.checked;
    if (o.checked !== want) { o.focus(); o.click(); }
    if (o.checked !== want) return { error: "After the click, the " + o.type + " is still " + (o.checked ? "checked" : "unchecked") + ". The page may have refused the change. Take a screenshot before trying again." };
    return { output: o.type === "radio" ? "Radio button selected (previous: " + (before ? "selected" : "not selected") + ")" : "Checkbox " + (o.checked ? "checked" : "unchecked") + " (previous: " + (before ? "checked" : "unchecked") + ")" };
  }
  if (o instanceof HTMLInputElement && (o.type === "range" || o.type === "number")) {
    const before = o.value, n = Number(v);
    if (isNaN(n) && v !== "") return { error: (o.type === "range" ? "Range" : "Number") + " input requires a numeric value" };
    setValue(o, String(v));
    o.focus();
    events(o);
    return { output: "Set " + (o.type === "range" ? "range" : "number input") + " to " + o.value + " (previous: " + before + ")" };
  }
  if (o instanceof HTMLInputElement || o instanceof HTMLTextAreaElement) {
    const before = o.value;
    setValue(o, String(v));
    o.focus();
    events(o);
    return { output: "Set " + (o instanceof HTMLTextAreaElement ? "textarea" : o.type || "text") + ' value to "' + o.value + '" (previous: "' + before + '")' };
  }
  if (o.isContentEditable) {
    o.focus();
    const range = document.createRange();
    range.selectNodeContents(o);
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    document.execCommand("insertText", false, String(v));
    return { output: 'Set the editable text to "' + String(v).slice(0, 200) + '"' };
  }
  return { error: 'Element type "' + o.tagName + '" is not a supported form input' };
})()`;

/** Whether any password, code or card field on the page holds a value (shown or not, in open shadow roots and readable frames). */
export const SECRET_FILLED = String.raw`(() => {
  ${SECRET_FIELD}
  function filled(root) {
    for (const field of root.querySelectorAll("input,textarea")) if (secretField(field) && field.value) return true;
    for (const host of root.querySelectorAll("*")) if (host.shadowRoot && filled(host.shadowRoot)) return true;
    for (const frame of root.querySelectorAll("iframe,frame")) {
      let doc = null;
      try { doc = frame.contentDocument; } catch {}
      if (doc && filled(doc)) return true;
    }
    return false;
  }
  return filled(document);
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
  ${SECRET_FIELD}
  const origin = location.origin;
  if (window !== top || window.origin !== origin || !/^https?:$/.test(location.protocol)) return false;
  // A normal POST can replace the document before a round trip from the
  // navigation event. Send the next trusted submission to the waiting app
  // immediately, without giving the page an IPC channel.
  const wait = () => {
    if (window.__cvLoginWaiter) return null;
    return new Promise(resolve => { window.__cvLoginWaiter = resolve; });
  };
  if (window.__cvWatching) return wait();
  window.__cvWatching = true;
  window.addEventListener("pagehide", () => {
    window.__cvLoginWaiter?.(null);
    window.__cvLoginWaiter = null;
    window.__cvLogin = null;
  });
  const grab = (doc, from, scriptedButton = false) => {
    if (!doc.defaultView || doc.defaultView.origin !== origin || !from?.isConnected) return;
    const form = from.form || from.closest("form");
    const scope = form || doc;
    const pws = [...scope.querySelectorAll("input[type=password]")].filter((f) => f.value);
    const pw = pws.find((f) => /new-password/i.test(f.autocomplete || "")) || pws.find((f) => /current-password/i.test(f.autocomplete || "")) || (pws.length > 1 ? pws[pws.length - 1] : pws[0]);
    if (!pw || pw.value === window.__cvFilled || pw.value.length > 1000) return;
    if (scriptedButton && (!pw.checkVisibility() || (!form && (pw.form || pws.length !== 1)))) return;
    const fields = [...scope.querySelectorAll("input")].filter((f) => !secretField(f) && /^(text|email|tel)$/.test(f.type) && f.value && f.value !== pw.value);
    const before = fields.filter((f) => f.compareDocumentPosition(pw) & Node.DOCUMENT_POSITION_FOLLOWING);
    const user = fields.find((f) => /username|email/i.test(f.autocomplete || "")) || before.find((f) => f.type === "email") || before[before.length - 1] || fields[0];
    // Each sign-in you send is numbered: only the latest one is ever offered.
    window.__cvLoginSeq = (window.__cvLoginSeq || 0) + 1;
    window.__cvLogin = { origin, username: user ? String(user.value).slice(0, 200) : "", password: pw.value, seq: window.__cvLoginSeq, page: performance.timeOrigin };
    if (window.__cvLoginWaiter) {
      window.__cvLoginWaiter(window.__cvLogin);
      window.__cvLoginWaiter = null;
      window.__cvLogin = null;
      return;
    }
    const seq = window.__cvLoginSeq;
    setTimeout(() => { if (window.__cvLogin?.seq === seq) window.__cvLogin = null; }, 60000);
  };
  const watched = new WeakSet();
  const attach = (doc) => {
    if (!doc || watched.has(doc) || doc.defaultView?.origin !== origin) return;
    watched.add(doc);
    doc.addEventListener("input", (e) => {
      if (!e.isTrusted || e.target.type !== "password") return;
      // A correction after a failed attempt invalidates that submission.
      window.__cvLogin = null;
      window.__cvLoginSeq = (window.__cvLoginSeq || 0) + 1;
    }, true);
    doc.addEventListener("submit", (e) => { if (e.isTrusted) grab(doc, e.target); }, true);
    doc.addEventListener("keydown", (e) => {
      if (e.isTrusted && e.key === "Enter" && e.target instanceof doc.defaultView.HTMLInputElement && e.target.type === "password") grab(doc, e.target);
    }, true);
    doc.addEventListener("click", (e) => {
      if (!e.isTrusted || !e.target?.closest) return;
      const b = e.target.closest("button, input[type=submit], input[type=image], input[type=button], [role=button]");
      if (!b) return;
      if (b.type === "submit" || b.type === "image") return grab(doc, b);
      const label = (b.getAttribute("aria-label") || b.innerText || b.value || "").trim();
      if ((b.type === "button" || b.getAttribute("role") === "button") &&
          /^(?:sign\s*in|log\s*in|continue|next|submit|giriş yap|oturum aç)(?:\s*[→›»])?$/iu.test(label)) grab(doc, b, true);
    }, true);
    // contentDocument is null at an origin boundary. A newly loaded frame has
    // its own document even if the element was already here.
    doc.addEventListener("load", (e) => { if (e.target?.tagName === "IFRAME") attach(e.target.contentDocument); }, true);
    for (const frame of doc.querySelectorAll("iframe")) attach(frame.contentDocument);
  };
  attach(document);
  return wait();
})()`;

/** Whether this page still shows a sign-in form (after a sign-in that failed, it does), and the number of the latest sign-in you sent on it. */
export const HAS_LOGIN_FORM = String.raw`(() => {
  const visible = (f) => { const r = f.getBoundingClientRect(); return r.width && r.height && f.ownerDocument.defaultView.getComputedStyle(f).visibility !== "hidden"; };
  const has = (doc) => [...doc.querySelectorAll("input[type=password],iframe")].some((f) => {
    if (!visible(f)) return false;
    if (f.tagName !== "IFRAME") return true;
    return f.contentDocument && f.contentDocument.defaultView?.origin === location.origin && has(f.contentDocument);
  });
  return { form: has(document), seq: window.__cvLoginSeq || 0, page: performance.timeOrigin };
})()`;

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

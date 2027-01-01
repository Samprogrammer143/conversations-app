// Executed only in the top document's isolated world. The probe returns a
// document-local handle, never the contents of a field. The same checks run
// again at the point of use, including after a username's input handlers run.
export interface LoginForm {
  key: string;
  step: "username" | "password";
}

export function manualLogin(origin: string, choice?: { key: string; username: string; password: string | null }) {
  return String.raw`(() => {
    const origin = ${JSON.stringify(origin)};
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
    if (window !== top || location.origin !== origin || window.origin !== origin ||
        (location.protocol !== "https:" && !(local && location.protocol === "http:"))) return null;

    const visible = f => f.isConnected && f.ownerDocument === document && !f.matches(":disabled") &&
      !f.readOnly && f.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
      f.getBoundingClientRect().width > 0 && f.getBoundingClientRect().height > 0;
    const loginName = f => /^(?:text|email|tel)$/.test(f.type) && visible(f) &&
      !/one-time-code|new-password|current-password|cc-/i.test(f.autocomplete) &&
      !/otp|password|passcode|verification|search/i.test(f.name + " " + f.id);
    const marked = f => /(?:^|\s)(?:username|email)(?:\s|$)/i.test(f.autocomplete) ||
      /^(?:email|username|login|identifier)$/i.test(f.name || f.id);
    // Autocomplete can end in a WebAuthn token, including on identifier-only pages.
    const username = f => /(?:^|\s)username(?:\s|$)/i.test(f.autocomplete);
    const destination = (form, button, allowScript) => {
      try {
        const action = button?.getAttribute("formaction") ?? form.getAttribute("action");
        const method = button?.getAttribute("formmethod") ?? form.getAttribute("method");
        const target = button?.getAttribute("formtarget") ?? form.getAttribute("target") ?? document.querySelector("base[target]")?.target;
        if (target && target.toLowerCase() !== "_self") return false;
        if (new URL(action || location.href, document.baseURI).origin !== origin) return false;
        return (method || "").toLowerCase() === "post" || (allowScript && method === null && action === null);
      } catch { return false; }
    };
    const find = () => {
      const inputs = [...document.querySelectorAll("input")];
      const passwords = inputs.filter(f => f.type === "password" && visible(f));
      if (passwords.length > 1) return null;
      const pw = passwords[0];
      if (pw && (pw.value || /new-password|one-time-code|cc-/i.test(pw.autocomplete) ||
          /new.?pass|confirm|repeat|otp|passcode|pin\b/i.test(pw.name + " " + pw.id))) return null;
      const users = inputs.filter(f => loginName(f) && (pw ?
        f.form === pw.form && (f.compareDocumentPosition(pw) & Node.DOCUMENT_POSITION_FOLLOWING) :
        (f.form ? marked(f) : !f.hasAttribute("form") && username(f))));
      const user = users.find(marked) || (users.length === 1 ? users[0] : null);
      if (!pw && (!user || users.length !== 1 || user.value)) return null;
      const form = (pw || user).form;
      if (!form && pw && pw.autocomplete !== "current-password") return null;
      if (!form && !pw) {
        // Scripted username-first sign-in. Only an explicit username field,
        // with a hidden password companion or its own visible Next button.
        if (inputs.some(f => /new-password/i.test(f.autocomplete))) return null;
        const companion = inputs.some(f => !f.form && f.type === "password" && f.getAttribute("aria-hidden") === "true" && !visible(f));
        const next = [...document.querySelectorAll("button[type=button]")].some(b =>
          !b.form && !b.hasAttribute("form") && !b.hasAttribute("formaction") && visible(b) &&
          /^(?:sign\s*in|log\s*in|next|continue|proceed)$/i.test((b.innerText || b.getAttribute("aria-label") || "").trim()));
        if (!companion && !next) return null;
      }
      if (form) {
        const controls = [...form.elements];
        const buttons = controls.filter(b => /^(submit|image|button)$/.test(b.type));
        const words = buttons.map(b => b.textContent || b.value || b.getAttribute("aria-label")).join(" ");
        if (!pw && !/(sign\s*in|log\s*in|next|continue|proceed)/i.test(words) && !username(user)) return null;
        if (/(sign\s*up|register|create (?:an? )?account|reset password|change password)/i.test(words) ||
            controls.some(f => /new-password/.test(f.autocomplete || ""))) return null;
        // Check every submitter (even one outside the form), including overrides.
        const submits = [...document.querySelectorAll("button,input[type=submit],input[type=image]")].filter(b => b.form === form);
        // An actionless JavaScript form may omit the method. Never put a named password in a GET.
        if (![null, ...submits].every(b => destination(form, b, !pw?.name))) return null;
      }
      return { pw, user, form };
    };
    const fields = find();
    if (!fields) return null;
    const { pw, user, form } = fields;
    const prior = window.__cvManual;
    const same = prior && prior.pw === pw && prior.user === user && prior.form === form && prior.url === location.href;
    if (${!choice}) {
      if (!same) window.__cvManual = { ...fields, key: crypto.randomUUID(), url: location.href };
      return { key: window.__cvManual.key, step: pw ? "password" : "username" };
    }
    if (!same || prior.key !== ${JSON.stringify(choice?.key ?? null)}) return null;
    const choice = ${JSON.stringify(choice ?? null)};
    if (!!pw !== !!choice.password) return null;
    if (user?.value && user.value !== choice.username) return null;
    const set = (el, value) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, value);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    };
    if (user && choice.username && !user.value) set(user, choice.username);
    if (!pw) return "username";
    const again = find();
    if (!again || again.pw !== pw || again.form !== form || again.user !== user || location.href !== prior.url ||
        (user && choice.username && user.value !== choice.username)) return null;
    // The person can leave the form open before submitting. Recheck the
    // destination even if the page changes it long after the initial fill.
    window.addEventListener("submit", e => {
      if (!pw.form || e.target !== pw.form || pw.value !== window.__cvFilled) return;
      if (!destination(pw.form, e.submitter, false)) e.preventDefault();
    }, true);
    window.__cvFilled = choice.password;
    window.__cvFilledEls = window.__cvFilledEls || new WeakSet();
    window.__cvFilledEls.add(pw);
    set(pw, choice.password);
    return "password";
  })()`;
}

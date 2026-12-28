// What may be shown of a server's definition. A key can be anywhere in one: an argument, the
// address, a header. So it's the other way round: only what is plainly not a key is shown, and
// anything else is dots.

export const DOTS = "••••";
const SECRET_NAME = /key|token|secret|pass|pwd|auth|cred|bearer|cookie|session|signature|\bsig\b|\bpat\b/i;

/** Long and mixed, as keys are. */
const looksMade = (s: string) => (s.length >= 16 && /\d/.test(s) && /[a-z]/i.test(s)) || (s.length >= 24 && !/[-_.\s]/.test(s)) || /^(sk|pk|rk|gh[pousr]|github_pat|xox[a-z]|lin|sbp|npm|fig[a-z]|AKIA|AIza|ey[JA-Z])[-_A-Za-z0-9]{8,}/.test(s);

/** `${VAR}` as it is; a default written in it is dots. */
const template = (s: string) => (/^(Bearer\s+|Basic\s+)?\$\{[A-Za-z_]\w*(:-[^}]*)?\}$/.test(s) ? s.replace(/:-[^}]*\}$/, `:-${DOTS}}`) : null);

export function maskUrl(s: string): string {
  const m = /^([a-z][a-z0-9+.-]*):\/\/([^/?#]*)([^?#]*)(\?[^#]*)?(#.*)?$/i.exec(s);
  if (!m) return DOTS;
  const host = m[2].includes("@") ? `${DOTS}@${m[2].slice(m[2].lastIndexOf("@") + 1)}` : m[2];
  const parts = m[3].split("/").map((p) => (looksMade(p) || (p.length > 40 && !p.includes("${")) ? DOTS : p));
  const query = m[4] ? `?${m[4].slice(1).split("&").map((q) => (q.includes("=") ? `${q.slice(0, q.indexOf("="))}=${DOTS}` : DOTS)).join("&")}` : "";
  // (${VAR:-default} anywhere in it, too.)
  return `${m[1]}://${host}${parts.join("/")}${query}${m[5] ? `#${DOTS}` : ""}`.replace(/(\$\{\w+):-[^}]*\}/g, `$1:-${DOTS}}`);
}

const isPath = (s: string) => /^(~|\.{1,2}|[a-z]:)?[\\/]/i.test(s) || s === "~" || s === ".";
const isPackage = (s: string) => /^@[a-z0-9][\w.-]*\/[a-z0-9][\w.-]*(@[\w.^~-]{1,24})?$/i.test(s) || /^[a-z][a-z0-9.]*([-_][a-z0-9.]+)*(\[[a-z,]+\])?((@|==)(latest|next|[\^~]?\d[\w.-]{0,20}))$/i.test(s);

function maskOne(s: string): string {
  const t = template(s);
  if (t) return t;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) return maskUrl(s);
  if (isPath(s)) return s.split(/([\\/])/).map((p) => (looksMade(p) ? DOTS : p)).join("");
  if (isPackage(s) || /^(true|false|\d{1,5})$/.test(s)) return s;
  return DOTS;
}

/** Programs whose first plain argument is what they run, not a value. */
const RUNNERS = /^(npx|npm|pnpm|yarn|bunx?|node|deno|uvx?|pipx?|python3?|py|docker|podman|sh|bash|zsh|pwsh|powershell)$/i;

export function maskArgs(command: string, args: string[]): string[] {
  const runner = RUNNERS.test(command.split(/[\\/]/).pop()!.replace(/\.(exe|cmd|bat)$/i, ""));
  let named = false;
  let first = runner;
  return args.map((a) => {
    const after = named;
    named = false;
    const eq = /^(--?[A-Za-z][\w-]{0,40})=([\s\S]*)$/.exec(a);
    if (eq) return `${eq[1]}=${SECRET_NAME.test(eq[1]) ? (template(eq[2]) ?? DOTS) : maskOne(eq[2])}`;
    if (/^--?[A-Za-z][\w-]{0,40}$/.test(a) && !looksMade(a.replace(/^-+/, "")) && !(a.startsWith("-") && !a.startsWith("--") && a.length > 4)) {
      named = SECRET_NAME.test(a) || (/^-[a-z]$/i.test(a) && !/^-[ymicq]$/i.test(a));
      return a;
    }
    if (after) return template(a) ?? DOTS;
    // The package or script it runs ("mcp-server-git"), and "run", "exec" before it.
    if (first && /^[a-z][a-z0-9.]*([-_][a-z0-9.]+)*$/i.test(a) && !looksMade(a)) {
      first = /^(run|exec|dlx|x|tool|compose|start)$/.test(a);
      return a;
    }
    const shown = maskOne(a);
    if (shown !== DOTS) first = false;
    return shown;
  });
}

/** A value of the environment or a header: only a `${VAR}` is ever shown. */
export const maskValue = (v: string) => template(v) ?? DOTS;

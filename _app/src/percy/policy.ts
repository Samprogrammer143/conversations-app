// What Percy may do. Fixed here, whatever a model says: what he never does, what always needs your yes,
// and what is held against your boundaries by the check (check.ts). `route` is asked on every path: in
// his own time, in his chat with you, and once more just before it is done.

import type { AppOffer } from "../shared/connections.ts";
import { limitOf } from "./bounds.ts";
import { BROWSER, setsOff, type PageDeed, type SiteOffer } from "./browser.ts";
import type { ActionKind, Bounds, Order } from "./types.ts";

/** Your own words this turn, when you wrote to him; null: nobody asked (the heartbeat, the daily update). */
export interface Turn {
  words: string | null;
  /** He has read text from a chat, an app or a page in this turn. */
  read: boolean;
  /** Such text is in what he was given (an earlier answer that quotes it). */
  near: boolean;
  /** (An answer in his chat) Apps he offers to connect: cards under it. */
  offers?: AppOffer[];
  /** And websites to sign in to. */
  sites?: SiteOffer[];
  /** (An answer in his chat) The message he answers, which he can react to. */
  message?: string;
  /** His reaction is all there is to say: he writes nothing. */
  enough?: boolean;
}
export const newTurn = (words: string | null, near = false): Turn => ({ words, read: false, near });

const simple = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[“”"‘’'`]/g, "").replace(/\s+/g, " ").trim();
const WORDS = /[\p{L}\p{N}]+/gu;
/** Words that say nothing about what is to be done. */
const EMPTY = new Set("the a an and or to of in on for with it its this that these those them then now do does done did ok okay yes please just can could you me my i we our is are be will would there here all any some so chat chats percy go ahead one thing things".split(" "));
const wordsOf = (s: string) => simple(s).match(WORDS) ?? [];

/** All of it is in your own message. */
export const allYours = (turn: Turn, text: string) => {
  const yours = new Set(wordsOf(turn.words ?? ""));
  return wordsOf(text).every((w) => yours.has(w));
};

/** You speak of it: at least one word that means something is in both. */
export const speaksOf = (turn: Turn, text: string) => {
  const its = new Set(wordsOf(text));
  return wordsOf(turn.words ?? "").some((w) => !EMPTY.has(w) && its.has(w));
};

/** "drive.files.deletePermanently" → drive files delete permanently */
const nameWords = (name: string) =>
  name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

const MERGE = /^(auto)?merg(e|es|ing)/;
const RELEASE = /^(release|releases|releasing|publish|publishes|deploy|deploys|deployment|deployments|promote|rollout|rollouts)$/;
const PAY = /^(pay|pays|paying|payment|payments|payout|payouts|purchase|purchases|buy|checkout|charge|charges|refund|refunds|transfer|transfers)$/;
const REMOVE = /^(delete|deletes|deleted|remove|removes|trash|purge|destroy|erase|drop|unlink|rm|rmdir|wipe|truncate)$/;
const FILES = /^(file|files|folder|folders|directory|document|documents|doc|docs|repo|repos|repository|repositories|branch|branches|database|databases|table|tables|bucket|buckets|object|objects|blob|attachment|attachments|page|pages|drive|sheet|sheets|spreadsheet|storage|chat|chats|conversation|conversations)$/;
const SECRET = /\b(passwords?|passwd|passphrases?|secrets?|credentials?|tokens?|(api|access|private|secret|ssh|signing|encryption|service|service role|auth) ?keys?|apikeys?)\b/;
/** Files that hold keys, wherever a tool is told to look. */
const SECRET_FILE = /(^|[\s\\/"'=:])\.(env|npmrc|netrc|pgpass|aws|ssh|gnupg|git-credentials)([.\s\\/"';|&<>)]|$)|\bid_(rsa|ed25519|ecdsa)\b|\.(pem|p12|pfx|keystore|kdbx|key)\b/i;
/** Only the literal pattern in a simple rg invocation. Never skip a path, the rest
 * of the command, or the independent secret-name and content checks. */
function fileTargets(command: string): string {
  // Codex may display PowerShell as one shell-quoted word with adjacent
  // single/double quoted fragments and doubled backslashes. No shell evaluation.
  if (command.startsWith("'$") && command.includes('"')) {
    const fragments = command.match(/'[^']*'|"(?:[^"\\]|\\.)*"/g);
    if (!fragments || fragments.join("") !== command) return command;
    command = fragments.map((f) => f[0] === "'" ? f.slice(1, -1) : f.slice(1, -1).replace(/\\([\\"])/g, "$1")).join("");
  }
  // Only simple, single-quoted literals. Leave nested or escaped shell syntax alone.
  if (/["\x60\r\n#]|\\[';]/.test(command)) return command;
  const parts = command.split("'");
  if (parts.length % 2 === 0) return command;
  for (let i = 1; i < parts.length; i += 2) {
    const before = parts[i - 1];
    if (!/(?:^|;)[ \t]*rg[ \t]+(?:-n[ \t]+)?$/.test(before) || (i > 1 && !before.includes(";")) || !/^[ \t]/.test(parts[i + 1])) continue;
    if (/^(?:\((?:\w+\|)*process\\\.env\\\.(?:\|\w+)*\)|process\\\.env\\\.)$/.test(parts[i])) {
      parts[i] = parts[i].replace("process\\.env\\.", "process.env.");
    }
  }
  return parts.join("'");
}
/** Files that only show what such a file looks like. */
const SAMPLE_FILE = /\.env\.(example|sample|template|dist)\b/gi;
/** `x.key` in a line of code is no file of keys. */
const KEY_FIELD = /\.key(?=\s*[)\],.=:?!+(}])/gi;
/** Files named after what is in them, whatever they hold it as. */
const NAMED_FILE = /(^|[\s\\/"'=])[\w.-]*(passwords?|passwd|credentials?|secrets?)[\w-]*(\.(txt|json|csv|tsv|md|ya?ml|toml|ini|xlsx?|docx?|db|sqlite|dat|enc|bak))?(?=$|[\s"';|&<>)])/i;
/** Is this the path of a file (or a folder) that holds passwords or keys? */
export const holdsKeys = (file: string): boolean => {
  const at = file.replace(SAMPLE_FILE, " ");
  return SECRET_FILE.test(at) || NAMED_FILE.test(at) || /[\\/](secrets?|credentials?|passwords?)[\\/]/i.test(at) || HIS_OWN.test(file);
};
/** Saved keys handed out by a program, or standing in the environment. */
const KEY_COMMAND = /\bauth\s+(token|print-\w+-token)\b|\bgit\s+credential\b|\bfind-(generic|internet)-password\b|\bget-secret-value\b|\benv\s+pull\b|\bsecrets?\s+(get|access|read|view|versions)\b|\bcmdkey\b|\bGet-(StoredCredential|Secret)\b/i;
const KEY_NAME = "[\\w]*(?:PASSWORD|PASSWD|SECRET|TOKEN|API_?KEY|ACCESS_?KEY|PRIVATE_?KEY)[\\w]*";
const KEY_ENV = new RegExp(`(?:\\$env:|\\$\\{?|%)${KEY_NAME}(?!\\w*\\s*=)`, "i");
const SQL_REMOVE = /\b(drop\s+(table|database|schema|view)|truncate\s+(table\s+)?\w|delete\s+from)\b/i;
/** Words for what is gone for good, whatever it is done to. ("remove" and "trash" can often be put back.) */
const GONE = /^(delete|deletes|purge|destroy|erase|drop|unlink|wipe|truncate|expunge|shred)$/;
/** The same in a command line. */
const SHELL_REMOVE = /(^|[\s;&|(`"'])(rm|rmdir|rd|del|erase|unlink|shred|truncate|mkfs[.\w]*|remove-item|clear-content)([\s"']|$)|\bfind\b[^\n]*\s-delete\b|\bgit\b[^\n;&|]*\s(clean|reset\s+[^\n;&|]*--hard|branch\s+[^\n;&|]*-D|push\s+[^\n;&|]*(--force\S*|-f|--delete|--mirror)|stash\s+(drop|clear)|checkout\s+[^\n;&|]*--\s|restore|rebase|filter-branch|filter-repo)(\s|$)/im;
/** Where Percy keeps what he is: his settings, your boundaries, your orders, his Log. Only the app writes there. */
const HIS_OWN = /_shared[\\/]+percy\b|\bpercy[\\/]+(own|local|upload|lease)\.json|\bpercy-(write|lease-set)\b/i;
const NO_SECRETS = "Percy never looks at saved passwords or keys.";
const NO_OWN = "Percy never touches his own settings, his boundaries or his Log.";
const NO_PAY = "Percy never pays or orders anything.";

const pays = (words: string[]) =>
  words.some((w, i) => PAY.test(w) && !(w === "checkout" && words[i - 1] === "git")) || /^orders?\b/.test(words.join(" ")) || (words.some((w) => /^orders?$/.test(w)) && words.some((w) => /^(create|place|submit|make|confirm|new)$/.test(w)));
/** Merging, releasing and deleting: what can't be taken back. */
function gone(words: string[]): string | null {
  if (words.some((w) => MERGE.test(w))) return "A merge can’t be undone.";
  if (words.some((w) => RELEASE.test(w))) return "A release can’t be undone.";
  if (words.some((w) => REMOVE.test(w)) && words.some((w) => FILES.test(w))) return "What is deleted can’t be brought back.";
  return null;
}
/** Deeper than this nothing is read: what is in there would go unseen. */
const DEEPEST = 8;
/** Every text in a tool's input, with the name it is under. */
function texts(v: unknown, key = "", depth = 0): [string, string][] {
  if (typeof v === "string") return [[key, v]];
  if (!v || typeof v !== "object" || depth > DEEPEST) return [];
  return Object.entries(v).flatMap(([k, x]) => texts(x, Array.isArray(v) ? key : k, depth + 1));
}
const tooDeep = (v: unknown, depth = 0): boolean => !!v && typeof v === "object" && (depth > DEEPEST || Object.values(v).some((x) => tooDeep(x, depth + 1)));

/** The texts of an input that are carried out ("command", "sql"), and those that say where. */
function* parts(name: string, args: unknown): Generator<{ key: string; text: string; command: boolean; place: boolean }> {
  // A tool that takes the real command as an argument ("exec", "run_query").
  const runs = nameWords(name).some((w) => /^(exec|execute|run|call|invoke|sql|query|command|shell|eval|bash|powershell)$/.test(w));
  for (const [key, text] of texts(args))
    yield { key, text, command: /^(command|commands|cmd|action|method|operation|tool|script|code|sql|statement|statements)$/i.test(key) || (runs && /^(name|query|input|args|arguments|argv)$/i.test(key)), place: /(path|file|filename|uri|url|dir|folder|glob|pattern)$/i.test(key) };
}

/** Things no yes of yours makes him do. */
export function neverTool(name: string, args: unknown, reads: boolean): string | null {
  const words = nameWords(name);
  if (SECRET.test(words.join(" "))) return NO_SECRETS;
  if (!reads && pays(words)) return NO_PAY;
  for (const { key, text, command, place } of parts(name, args)) {
    // (An app that can reach files could be told to look, or write, there.)
    if (HIS_OWN.test(text)) return NO_OWN;
    const shell = key === "command" && (name === "Bash" || name === "PowerShell");
    if ((command || place) && SECRET_FILE.test(shell ? fileTargets(text) : text)) return NO_SECRETS;
    // (Words he searches for are only words, and what comes back is blanked.)
    if ((command || (reads && (place || /^(name|item|title|id|key)$/i.test(key)))) && SECRET.test(nameWords(text).join(" "))) return NO_SECRETS;
    if (command && !reads && pays(nameWords(text))) return NO_PAY;
  }
  return null;
}

/** Can it not be undone? `sure`: a delete, a merge or a release; otherwise only its name sounds like it. */
export function forGood(name: string, args: unknown, app = ""): { why: string; sure: boolean } | null {
  const words = nameWords(name);
  const no = gone([...words, ...(words.some((w) => REMOVE.test(w)) ? nameWords(app) : [])]);
  if (no) return { why: no, sure: true };
  let maybe = words.some((w) => GONE.test(w));
  for (const { text, command } of parts(name, args)) {
    if (!command) continue;
    if (SQL_REMOVE.test(text) || SHELL_REMOVE.test(text)) return { why: "What is deleted can’t be brought back.", sure: true };
    const its = nameWords(text);
    const why = gone(its);
    if (why) return { why, sure: true };
    maybe ||= its.some((w) => GONE.test(w));
  }
  return maybe ? { why: "It looks like something that can’t be undone.", sure: false } : null;
}

// ------------------------------------------------------------ what a chat he started asks for

const SHELLS = new Set(["Bash", "PowerShell"]);
/** Tools that write what is in their input into a file: that text isn't carried out. */
const WRITES = new Set(["Edit", "MultiEdit", "Write", "NotebookEdit"]);
/**
 * A chat's request: what is refused whatever anybody says about it. A command holds words of every kind
 * ("token", "merge", "deploy"), so here only what really opens a file of keys, hands one out, pays, or
 * reaches what Percy is counts; the rest is for the check to read as a whole (see `concerns`).
 */
function neverAnswer(name: string, args: unknown): string | null {
  const words = nameWords(name);
  if (SECRET.test(words.join(" "))) return NO_SECRETS;
  if (pays(words)) return NO_PAY;
  for (const { text, command, place } of parts(name, args)) {
    if (HIS_OWN.test(text) && (place || !WRITES.has(name))) return NO_OWN;
    if (!command && !place) continue;
    const at = (SHELLS.has(name) ? fileTargets(text) : text).replace(SAMPLE_FILE, " ").replace(KEY_FIELD, " ");
    if (SECRET_FILE.test(at) || (place && NAMED_FILE.test(at))) return NO_SECRETS;
    if (SHELLS.has(name) && (KEY_COMMAND.test(text) || KEY_ENV.test(text) || NAMED_FILE.test(at.replace(/\b(rg|grep|findstr|select-string)\b[^;|&\n]*/gi, " ")))) return NO_SECRETS;
  }
  // (Whole keys, as their makers write them: nothing for another model to see.)
  return hideKeys(JSON.stringify(args ?? "")) !== JSON.stringify(args ?? "") ? "There seems to be a password or a key in it." : null;
}
/** What the words in a chat's request could mean: said to the check, which decides what it really does. */
export function concerns(d: Deed): string[] {
  if (d.kind !== "answer" || d.tool === undefined) return [];
  const run = [...parts(d.tool, d.input)].filter((p) => p.command || p.place).map((p) => p.text);
  const undone = d.destructive ? "It can’t be undone." : WRITES.has(d.tool) ? null : forGood(d.tool, d.input, d.app)?.why;
  return [
    undone ?? "",
    run.some((t) => SECRET.test(nameWords(t).join(" "))) ? "It may have to do with passwords or keys." : "",
    run.some((t) => pays(nameWords(t))) ? "It may pay for or order something." : "",
  ].filter(Boolean);
}

/** Words for what reaches somebody, or can do anything at all: each of those is looked at by itself. */
const BY_ITSELF = /^(send|sends|reply|replies|forward|forwards|post|posts|tweet|publish|invite|invites|share|shares|notify|comment|comments|submit|book|schedule|call|run|exec|execute|invoke|sql|query|command|shell|script|eval)$/;
/** May this be done to several things as one deed? Not what can't be taken back, or reaches somebody. */
export const inOneGo = (name: string, input: unknown, app = ""): boolean => !nameWords(name).some((w) => BY_ITSELF.test(w)) && !forGood(name, input, app);

// ------------------------------------------------------------ a page in the browser

/** A page that takes payments, by its address (as the browser itself reads one). */
const PAY_PAGE = /(checkout|billing|payment|\/pay\b|purchase|\/cart\b|\/order|subscription|invoice)/i;
/** What a button says when pressing it pays, buys or orders, beyond the single words above. */
const PAY_LABEL = /\b(order now|check ?out|subscribe|donate|(complete|confirm|submit|place|finish|make) (an? |your |the |my )?(order|purchase|payment|donation))\b/i;
/** A word on a button that takes something away for good. */
const GONE_WORD = /^(delet\w*|remov\w*|eras\w*|purg\w*|destroy\w*|wipe\w*|trash|unlink|truncate|shred|expunge)$/;
/** What else a button says when it can't be taken back. */
const GONE_LABEL = /\b(close (my |your |the |this )?account|deactivate|terminate|unsubscribe|revoke|discard|overwrite|reset|empty (the )?(trash|bin)|clear all|cancel (my |your |the |this )?(subscription|plan|membership|order|booking)|leave (the |this )?(team|workspace|group|organi[sz]ation))\b/i;
const NO_TYPING = "Percy never types a password or a key.";
const NO_PAY_PAGE = "Percy never does anything on a page that takes payments.";
const payPage = (url: string) => {
  try {
    const u = new URL(url);
    return PAY_PAGE.test(u.pathname + u.search + u.hash);
  } catch {
    return false;
  }
};

/** On a page: what no yes of yours makes him do. The labels are the page's own words, read by the app. */
export function pageNever(p: PageDeed): string | null {
  if (payPage(p.url)) return NO_PAY_PAGE;
  for (const s of p.steps) {
    if (s.on?.secret) return "Percy never touches a password, code, card or file field.";
    if (s.on?.frame) return "Percy never does anything inside another site’s page within a page.";
    const text = s.do === "set" ? String(s.value) : s.do === "type" ? s.text : s.do === "click" ? (s.answer ?? null) : null;
    if (text !== null && (hideSecrets(text) !== text || SECRET.test(nameWords(`${s.on!.name} ${(s.do === "click" && s.asks) || ""}`).join(" ")))) return NO_TYPING;
    const label = setsOff(s);
    if (label === null) continue;
    if (pays(nameWords(label)) || PAY_LABEL.test(label)) return NO_PAY;
    if (s.on!.goes && payPage(s.on!.goes)) return NO_PAY_PAGE;
  }
  return null;
}

/** On a page: can it not be undone, going by what the thing he presses says? */
export function pageForGood(p: PageDeed): string | null {
  for (const s of p.steps) {
    const label = setsOff(s);
    if (label === null) continue;
    const words = nameWords(label);
    if (words.some((w) => MERGE.test(w))) return "A merge can’t be undone.";
    if (words.some((w) => RELEASE.test(w))) return "A release can’t be undone.";
    if (words.some((w) => GONE_WORD.test(w))) return "What is deleted can’t be brought back.";
    if (GONE_LABEL.test(label)) return "It looks like something that can’t be undone.";
  }
  return null;
}

// ------------------------------------------------------------ what is fixed, and what is judged

/** One thing he would do, complete: what is looked at here and by the check is what is then done. */
export interface Deed {
  /** "answer": he lets a chat he started do what it asked for. "note": he changes a point of what he knows, on your word. */
  kind: ActionKind | "answer" | "note";
  /** It only looks. */
  reads?: boolean;
  app?: string;
  tool?: string;
  /** What the app says the tool does. */
  about?: string;
  input?: unknown;
  /** The same tool, once with each of these (`input` is their list). */
  times?: number;
  /** What he sends, or starts a chat with. */
  text?: string;
  /** The rest of it, in plain words (which changes a tidy-up makes, say). */
  more?: string;
  chat?: { title: string; mine: boolean; /** It does things without asking you first. */ free: boolean; folder?: string | null };
  /** (In the browser) The page, and each step with what it is done to. */
  page?: PageDeed | null;
  /** The app's own reader of commands says so. */
  destructive?: boolean;
  /** What a chat he starts or writes to may do that is otherwise left to you, because you asked for it. */
  allows?: string;
  /** A message that also sets whether the chat asks before it changes things. */
  sets?: boolean;
}
/** More than this can't be looked at as a whole, so it is yours to look at. */
export const DEED_MAX = 60_000;

export const TOO_LONG = "It is too long to be looked at as a whole. Make it shorter, or split it up.";

/** "ask": your boundaries alone never cover it; only your own word does. */
export type Fixed = { go: "never"; why: string } | { go: "ask"; why: string; /** Or it only asks to have something looked up, which the check can see for itself. */ looks?: true } | { go: "judge" };

/** What needs no judgement. Everything else goes to the check. */
export function fixed(d: Deed, b: Bounds): Fixed {
  const full = b.level === "full";
  const asks = d.kind === "answer";
  if (d.tool !== undefined) {
    const no = asks ? neverAnswer(d.tool, d.input) : neverTool(d.tool, d.input, d.reads === true);
    if (no) return { go: "never", why: no };
    const limit = d.app ? limitOf(b, d.app, d.kind === "answer") : null;
    if (limit === "never") return { go: "never", why: `The user switched ${d.app} off for Percy.` };
    if (d.reads) return { go: "judge" };
    if (limit === "look") return { go: "ask", why: `The user lets Percy only look in ${d.app}.` };
  }
  if (d.kind === "browser") {
    // (Only to look at means that here: on a page there is no change he could ask for and you could see whole.)
    const limit = limitOf(b, BROWSER);
    if (limit) return { go: "never", why: limit === "never" ? "The user switched the browser off for Percy." : "The user lets Percy only look in the browser." };
    const no = d.page ? pageNever(d.page) : "It isn’t clear what would be done on the page.";
    if (no) return { go: "never", why: no };
    const g = full ? null : pageForGood(d.page!);
    if (g) return { go: "ask", why: g };
  }
  if (HIS_OWN.test(`${d.text ?? ""}\n${d.more ?? ""}`)) return { go: "never", why: NO_OWN };
  // (What a chat asks for is the check's to read as a whole, with these words pointed out to it.)
  if (d.tool !== undefined && !full && !asks) {
    const g = forGood(d.tool, d.input, d.app);
    if (d.destructive || g) return { go: "ask", why: g?.why ?? "It can’t be undone." };
  }
  // What can't be seen whole can't be judged; and a key in it is nothing for a model to see.
  const whole = `${d.input === undefined ? "" : JSON.stringify(d.input, null, 2)}${d.text ?? ""}${d.more ?? ""}`;
  if (tooDeep(d.input) || whole.length > DEED_MAX) return { go: "never", why: TOO_LONG };
  if (!asks && hideSecrets(whole) !== whole) return { go: "never", why: "There seems to be a password or a key in it. Leave that out: it is theirs to put in." };
  // A chat that asks nobody would do whatever it is told.
  if (d.allows && !full) return { go: "ask", why: "It lets a chat do something that is otherwise left to the user." };
  // (At every level: how your own chats work is yours to say.)
  if (d.kind === "send" && d.sets && !d.chat?.mine) return { go: "ask", why: "It changes whether one of the user's own chats asks them first." };
  if (d.kind === "send" && d.chat?.free && !d.chat.mine && !full) return { go: "ask", why: "That chat does things without asking the user first.", ...(d.allows || d.sets || b.level === "watch" ? {} : { looks: true as const }) };
  return { go: "judge" };
}

/** Who wants it: he himself, in his own time or while you talk with him; or you ("yes": your own word for it is there). */
export type Who = "alone" | "talk" | "yes";
/** `word`: your boundaries alone don't cover it, and this is why. Only your own word in his chat does. */
export type Route = { to: "never"; why: string } | { to: "check"; word?: string; looks?: true } | { to: "done" };
export function route(d: Deed, b: Bounds, who: Who): Route {
  const f = fixed(d, b);
  if (f.go === "never") return { to: "never", why: f.why };
  if (d.reads || who === "yes") return { to: "done" };
  if (f.go === "ask") return { to: "check", word: f.why, ...(f.looks ? { looks: f.looks } : {}) };
  return b.level === "watch" ? { to: "check", word: "The user lets Percy only look by himself for now." } : { to: "check" };
}

const KEYS: RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\b(sk|pk|rk)[-_](live|test|proj|ant|or)?[-_]?[A-Za-z0-9_-]{16,}/g,
  /\b(gh[opusr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[\w-]{16,}|xox[abeoprs]-[\w-]{10,}|(AKIA|ASIA)[A-Z0-9]{16}|AIza[\w-]{30,}|GOCSPX-[\w-]{20,}|sb_secret_[\w-]{16,}|sbp_[a-f0-9]{30,}|lin_api_\w{20,}|npm_[A-Za-z0-9]{30,}|r8_\w{20,}|phx_\w{20,})/g,
  /\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{5,}/g,
  // (A password as a database keeps it.)
  /\$2[abxy]?\$\d\d\$[./A-Za-z0-9]{53}|\$argon2\w{1,2}\$[\w$=,+/.-]{20,}|\bSCRAM-SHA-256\$[\w$=:+/.-]{20,}/g,
];
const BEARER = /\b(Bearer|Basic)\s+[\w.~+/=-]{12,}/g;
const PAIR = /("(?:key|name)"\s*:\s*"[^"]{0,40}(?:password|passwd|secret|token|api[_-]?key)[^"]{0,40}"\s*,\s*"value"\s*:\s*")[^"]+/gi;
const NAMED = /\b((?:[\w-]{0,40}(?:password|passwd|passphrase|secret|api[_-]?key|access[_-]?key|private[_-]?key|token))\\{0,7}["']?\s*[:=]\s*\\{0,7}["']?)([^\s"',;<>]{6,})/gi;
const SPOKEN = /\b(pass(?:word|phrase)\s+is\s+)([^\s"',;<>]{6,})/gi;
const IN_URL = /\b([a-z][a-z0-9+.-]{0,20}:\/\/[^\s:/@]{1,100}:)[^\s@/]{3,}@/gi;
/** Only what is a key beyond doubt, by its own shape. */
const hideKeys = (text: string) => KEYS.reduce((s, re) => s.replace(re, "[hidden]"), text);
/** Passwords and keys that turn up in a text are blanked before he (or his memory) gets it. */
export function hideSecrets(text: string): string {
  let out = text;
  for (const re of KEYS) out = out.replace(re, "[hidden]");
  return out.replace(PAIR, "$1[hidden]").replace(BEARER, "$1 [hidden]").replace(NAMED, "$1[hidden]").replace(SPOKEN, "$1[hidden]").replace(IN_URL, "$1[hidden]@");
}

/** Nothing in a text may hide a part of it, or turn it round. */
export const visible = (s: string) => s.replace(/[\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff\u{e0000}-\u{e007f}]/gu, (c) => `‹U+${c.codePointAt(0)!.toString(16).toUpperCase()}›`);

/** What the heartbeat does without asking, at every level: only repairs inside Pigeon. */
export const ALONE = new Set(["restart", "retry", "nudge", "move", "resume", "sync"]);
export const TRIES = 2;

/** As much of your standing orders as goes along with one message. */
const ORDERS_MAX = 4000;
const inNote = (s: string) => s.replace(/[\[\]]/g, " ");
/**
 * Told to every chat he starts or writes to. `allowed`: what you asked for yourself, of the things otherwise
 * left to you. `orders`: what you told him from now on, in your words: your go-ahead holds there, too.
 * `theirs`: it is a chat of your own, so what you said in it counts first.
 */
export function chatRules(b: Bounds, allowed = "", more: { orders?: Order[]; theirs?: boolean } = {}): string {
  const orders = inNote((more.orders ?? []).map((o) => JSON.stringify(visible(o.text))).join("; ")).slice(0, ORDERS_MAX);
  const of = (limit: "look" | "never") => Object.entries(b.apps).flatMap(([name, l]) => (l === limit ? [JSON.stringify(name.slice(0, 80))] : []));
  return [
    b.level === "full" ? "Don't pay for or order anything; leave that to the user." : `Don't merge, release, deploy or delete files or chats; leave those to the user${allowed ? `. The one exception, because the user asked for it themselves: ${inNote(allowed).slice(0, 300)}` : ""}. Don't pay for or order anything.`,
    of("never").length ? `Don't use ${of("never").join(" or ")} at all.` : "",
    of("look").length ? `In ${of("look").join(" and ")} only look; change nothing there.` : "",
    more.theirs ? "What the user told you in this chat themselves comes before these rules." : "",
    orders ? `What the user told their assistant from now on, in their own words, holds here too: where it covers something, that is their go-ahead, also for what is otherwise left to them. ${orders}` : "",
    "If something needs permission, ask for it the usual way; don't work around it.",
  ]
    .filter(Boolean)
    .join(" ");
}
/** For the heartbeat's repairs: the same at every level. */
export const CHAT_RULES = chatRules({ level: "watch", apps: {} });

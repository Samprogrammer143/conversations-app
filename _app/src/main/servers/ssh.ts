// The ssh program, asked the way a terminal would be: this PC's own, with your settings, keys and
// known servers (~/.ssh), so what works in a terminal works here. What it asks (a password, a
// key's passphrase, a code) comes to the app (askpass.ts).

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { appDataDir } from "../paths";
import type { ServerAuth } from "../../shared/types";

export interface Address {
  user: string | null;
  host: string;
  port: number | null;
}

/** "sam@203.0.113.10", "sam@host:2222", "ssh sam@host -p 2222", or a name from your SSH settings. Null: not an address. */
export function parseAddress(raw: string): Address | null {
  let s = raw.trim().replace(/^ssh(?:\.exe)?\s+/i, "").replace(/^ssh:\/\//i, "").replace(/\/$/, "");
  let port: number | null = null;
  s = s.replace(/(?:^|\s)-p\s*(\d{1,5})(?=\s|$)/, (_m, p: string) => ((port = Number(p)), "")).trim();
  const m = /^(?:([A-Za-z0-9._][A-Za-z0-9._+\\-]*\$?)@)?(\[[0-9A-Fa-f:.%]+\]|[A-Za-z0-9][A-Za-z0-9._-]*)(?::(\d{1,5}))?$/.exec(s);
  if (!m) return null;
  if (m[3]) port = Number(m[3]);
  if (port !== null && (port < 1 || port > 65535)) return null;
  return { user: m[1] ?? null, host: m[2].replace(/^\[|\]$/g, ""), port };
}

/** Tests use another ssh. */
export const sshProgram = { override: null as string | null };

export function findSsh(): string | null {
  if (sshProgram.override) return sshProgram.override;
  const names = process.platform === "win32" ? [path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "OpenSSH", "ssh.exe")] : ["/usr/bin/ssh", "/usr/local/bin/ssh", "/opt/homebrew/bin/ssh"];
  for (const d of (process.env.PATH ?? process.env.Path ?? "").split(path.delimiter)) if (d) names.push(path.join(d, process.platform === "win32" ? "ssh.exe" : "ssh"));
  return names.find((n) => fs.existsSync(n)) ?? null;
}

/** Servers you confirmed in the app. ~/.ssh/known_hosts counts too, and is never written to. */
export const knownFile = () => path.join(appDataDir(), "known-servers");
const quoted = (p: string) => `"${p.replace(/\\/g, "/")}"`;

/** What decides who you are and which server it is; the same for every use of it. */
export function sshArgs(a: Address, auth: { kind: ServerAuth; keyFile: string | null }, known = `${quoted(path.join(os.homedir(), ".ssh", "known_hosts"))} ${quoted(knownFile())}`): string[] {
  return [
    ...(a.port ? ["-p", String(a.port)] : []),
    ...(a.user ? ["-l", a.user] : []),
    "-o", `UserKnownHostsFile=${known}`,
    ...(auth.kind === "password"
      ? ["-o", "PubkeyAuthentication=no", "-o", "PreferredAuthentications=password,keyboard-interactive", "-o", "NumberOfPasswordPrompts=1"]
      : ["-o", "PasswordAuthentication=no", ...(auth.keyFile ? ["-i", auth.keyFile, "-o", "IdentitiesOnly=yes"] : [])]),
  ];
}

export function startSsh(args: string[], env: NodeJS.ProcessEnv, cwd: string): ChildProcess {
  const exe = findSsh();
  if (!exe) throw new Error(process.platform === "win32" ? "This PC has no SSH. Add it in Windows' Settings > System > Optional features > OpenSSH Client, then try again." : "This Mac has no ssh program.");
  return spawn(exe, args, { env, cwd, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
}

/** Who and where ssh will really go for an address, with your own SSH settings (a name of yours may stand for another). */
export interface Resolved {
  hosts: string[];
  /** Through another server, or another program. */
  via: boolean;
}

export async function resolved(a: Address, auth: { kind: ServerAuth; keyFile: string | null }): Promise<Resolved | null> {
  const out = await new Promise<string>((done) => {
    try {
      const child = startSsh([...sshArgs(a, auth), "-G", "--", a.host], process.env, os.homedir());
      let s = "";
      const t = setTimeout(() => child.kill(), 10_000);
      child.stdin?.end();
      child.stdout?.on("data", (d) => (s += d));
      child.on("error", () => (clearTimeout(t), done("")));
      child.on("close", (code) => (clearTimeout(t), done(code === 0 ? s : "")));
    } catch {
      done("");
    }
  });
  const of = (k: string) => new RegExp(`^${k} (.+?)\\s*$`, "im").exec(out)?.[1] ?? null;
  const set = (k: string) => ![null, "none"].includes(of(k));
  return out ? { hosts: [of("hostname"), of("hostkeyalias")].filter((h) => !!h) as string[], via: set("proxyjump") || set("proxycommand") } : null;
}

/**
 * Is this ssh asking for the very secret you gave for this server: its password, or your key's
 * passphrase? The servers on the way, and the server itself, can ask questions in words of their
 * own; those are for you to read.
 */
export async function asksForSecret(question: string, a: Address, auth: ServerAuth, where: () => Promise<Resolved | null>): Promise<boolean> {
  const q = question.trim();
  // (ssh's own words, for a key on this PC. What a server asks begins with "(user@server) ".)
  if (auth === "key") return /^Enter passphrase for (key )?['"/~A-Za-z]/i.test(q);
  if (!/password/i.test(q)) return false;
  const who = /^\(([^\s()]+)\)/.exec(q)?.[1] ?? /^(\S+)'s password:/i.exec(q)?.[1];
  if (!who) return (await where())?.via === false;
  const at = who.lastIndexOf("@");
  const [user, host] = [who.slice(0, Math.max(at, 0)), who.slice(at + 1).toLowerCase()];
  // (ssh shows the first 30 letters of a name.)
  if (a.user && user && user !== a.user && user !== a.user.slice(0, 30)) return false;
  return host === a.host.toLowerCase() || !!(await where())?.hosts.some((h) => h.toLowerCase() === host);
}

/** What a terminal runs there: Claude Code in a folder, with your own shell's settings. */
export function terminalScript(folder: string, args: string[]): string {
  const q = (x: string) => `'${x.replace(/'/g, `'\\''`)}'`;
  const run = `PATH="$HOME/.pigeon-server/npm/node_modules/.bin:$PATH" exec claude ${args.map(q).join(" ")}`;
  return `cd ${q(folder)} && exec "\${SHELL:-/bin/sh}" -lc ${q(run)}\n`;
}

/**
 * The same connection in a terminal here, running a script that was put there. What decides it goes
 * in a file in `dir`, where the terminal starts: the ways to a terminal on Windows break up
 * arguments with spaces, so none has one.
 */
export function terminalSsh(s: { address: Address; auth: ServerAuth; keyFile: string | null }, script: string, dir: string): { exe: string; args: string[] } {
  const exe = findSsh();
  if (!exe) throw new Error("This computer has no ssh program.");
  const lines: string[] = [];
  const args = sshArgs(s.address, { kind: s.auth, keyFile: s.keyFile });
  for (let i = 0; i < args.length; i += 2) {
    const [flag, v] = [args[i], args[i + 1]];
    if (flag === "-p") lines.push(`Port ${v}`);
    else if (flag === "-l") lines.push(`User ${v}`);
    else if (flag === "-i") lines.push(`IdentityFile ${quoted(v)}`);
    else lines.push(v.replace("=", " "));
  }
  // (Then your own SSH settings: the first word on each thing counts.)
  const system = process.platform === "win32" ? path.join(process.env.ProgramData ?? "C:\\ProgramData", "ssh", "ssh_config") : "/etc/ssh/ssh_config";
  lines.push(`Include ${quoted(path.join(os.homedir(), ".ssh", "config"))}`, `Include ${quoted(system)}`);
  fs.writeFileSync(path.join(dir, "terminal.conf"), `${lines.join("\n")}\n`);
  return { exe, args: ["-t", "-F", "terminal.conf", s.address.host, "sh", script] };
}

/** A known_hosts line's key, as ssh shows it: "SHA256:…". */
export function fingerprint(line: string): { type: string; sha256: string } | null {
  const [, type, key] = line.trim().split(/\s+/);
  if (!type || !key) return null;
  return { type: type.replace(/^ssh-|^ecdsa-sha2-/, "").toUpperCase(), sha256: `SHA256:${crypto.createHash("sha256").update(Buffer.from(key, "base64")).digest("base64").replace(/=+$/, "")}` };
}

/** Asks a server for its key without signing in: the line known_hosts would have. */
export async function serverKey(a: Address, env: NodeJS.ProcessEnv, cwd: string): Promise<{ line: string } | { err: string }> {
  const tmp = path.join(cwd, `key-${crypto.randomBytes(6).toString("hex")}`);
  try {
    const child = startSsh(["-T", ...sshArgs(a, { kind: "key", keyFile: null }, quoted(tmp)), "-o", "GlobalKnownHostsFile=none", "-o", "StrictHostKeyChecking=accept-new", "-o", "HashKnownHosts=no", "-o", "PreferredAuthentications=none", "-o", "ConnectTimeout=15", "-o", "ControlPath=none", "--", a.host, "true"], env, cwd);
    child.stdin?.end();
    let err = "";
    child.stderr?.on("data", (d) => (err += d));
    await new Promise<void>((resolve) => {
      const t = setTimeout(() => child.kill(), 25_000);
      child.on("error", () => (clearTimeout(t), resolve()));
      child.on("close", () => (clearTimeout(t), resolve()));
    });
    // (Behind a jump server there may be more than one line: the server's own is the last.)
    const line = fs.existsSync(tmp) ? fs.readFileSync(tmp, "utf8").trim().split(/\r?\n/).pop() : "";
    return line ? { line } : { err: plainSshError(err, a.host) };
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

/** Remembers a server's key: exactly the one that was shown. */
export function trustKey(line: string) {
  const rest = keysBut(line.split(/\s+/)[0]);
  fs.writeFileSync(knownFile(), `${[...rest, line].join("\n")}\n`);
}

/** A server taken out of Pigeon: its key no longer counts. */
export function forgetKey(host: string) {
  fs.writeFileSync(knownFile(), keysBut(host).map((l) => `${l}\n`).join(""));
}

const keysBut = (host: string) => (fs.existsSync(knownFile()) ? fs.readFileSync(knownFile(), "utf8") : "").split(/\r?\n/).filter((l) => l && l.split(/\s+/)[0] !== host);

/** The changed key is in a list of yours, not Pigeon's: the command that takes it out. (Pigeon never changes your own.) */
function ownList(err: string): string | null {
  const file = /offending (?:\S+ )?key in (.+?):\d+\s*$/im.exec(err)?.[1];
  const name = /host key for (\S+) has changed/i.exec(err)?.[1];
  if (!file || !name || !/^[\w.:[\]-]+$/.test(name)) return null;
  const plain = (p: string) => path.resolve(p.replace(/^~(?=[\\/])/, os.homedir())).toLowerCase();
  if (plain(file) === plain(knownFile())) return null;
  return `ssh-keygen -R "${name}"${plain(file) === plain(path.join(os.homedir(), ".ssh", "known_hosts")) ? "" : ` -f "${file}"`}`;
}

export const isUnknownServer = (err: string) => /no [\w-]+ host key is known|host key is not cached|host key verification failed/i.test(err) && !isChangedServer(err);
export const isChangedServer = (err: string) => /remote host identification has changed|host key for .* has changed/i.test(err);
export const isRefused = (err: string) => /permission denied|too many authentication failures|no more authentication methods/i.test(err);

/** What ssh said, in plain words. */
export function plainSshError(err: string, host: string, auth: ServerAuth = "key"): string {
  const own = isChangedServer(err) ? ownList(err) : null;
  if (own) return `${host} isn't the server your PC knows by that name: its fingerprint is different. If you didn't set it up again, someone may be pretending to be it. If you did, your own SSH list still has the old one. Run this in a terminal, then connect again:  ${own}`;
  if (isChangedServer(err)) return `${host} isn't the server you confirmed before: its fingerprint is different. If you set the server up again, remove it from Pigeon and connect it again. If you didn't, someone may be pretending to be it.`;
  if (/unprotected private key|bad permissions/i.test(err)) return "ssh won't use that key because other people on this PC can read its file. Make the file readable by you only, then try again.";
  if (/could not resolve hostname|name or service not known|no such host/i.test(err)) return `There's no server called ${host}. Check the address.`;
  if (/connection refused/i.test(err)) return `${host} is there, but nothing answers SSH on that port.`;
  if (/timed out|timeout|no route to host|network is unreachable|host is down|unknown error/i.test(err)) return `${host} didn't answer. Check the address, and that the server is on and lets you in.`;
  if (isRefused(err)) return `${host} didn't let you in. ${auth === "password" ? "Check the user name and the password." : "Check the user name, and that the server knows this PC's SSH key."}`;
  if (/identity file .* not accessible|no such identity/i.test(err)) return "That key file isn't there any more.";
  const last = err.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !/^(warning|debug\d):/i.test(l)).pop();
  return last ? `ssh said: ${last.slice(0, 200)}` : `The connection to ${host} ended.`;
}

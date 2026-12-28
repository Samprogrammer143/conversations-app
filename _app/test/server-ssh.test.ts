// Your own server: what you type as its address, the keys you confirmed, and the terminal's settings.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { howLong } from "../src/renderer/lib/format";
import { fingerprint, forgetKey, isChangedServer, isUnknownServer, knownFile, parseAddress, plainSshError, sshArgs, sshProgram, terminalScript, terminalSsh, trustKey } from "../src/main/servers/ssh";

let dir: string;
const before = process.env.CONVERSATIONS_DATA_DIR;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "pigeon ssh "));
  process.env.CONVERSATIONS_DATA_DIR = dir;
  sshProgram.override = "ssh";
});
afterEach(() => {
  sshProgram.override = null;
  if (before === undefined) delete process.env.CONVERSATIONS_DATA_DIR;
  else process.env.CONVERSATIONS_DATA_DIR = before;
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("an address, as you'd type it after ssh", () => {
  it.each([
    ["sam@203.0.113.10", { user: "sam", host: "203.0.113.10", port: null }],
    ["ssh sam@203.0.113.10 -p 2222", { user: "sam", host: "203.0.113.10", port: 2222 }],
    ["ssh -p 2222 sam@box.example.com", { user: "sam", host: "box.example.com", port: 2222 }],
    ["ssh://sam@box.example.com:22/", { user: "sam", host: "box.example.com", port: 22 }],
    ["my-server", { user: null, host: "my-server", port: null }],
    ["root@[2001:db8::1]:22", { user: "root", host: "2001:db8::1", port: 22 }],
  ])("%s", (typed, is) => expect(parseAddress(typed)).toEqual(is));
  it.each(["", "sam@", "-oProxyCommand=calc", "sam@-oProxyCommand=calc", "a b", "box; rm -rf /", "sam@box -p 99999", "box -o ProxyCommand=calc"])("refuses %j", (typed) => expect(parseAddress(typed)).toBeNull());
});

describe("the servers you confirmed", () => {
  const a = "[127.0.0.1]:2222 ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIP6nqFoIzergzfAWw21y3ihw0HOOPa0rhnrrFDrSaGZ7";
  const b = a.replace("[127.0.0.1]:2222", "box");
  it("keeps one key a server, and forgets it with the server", () => {
    trustKey(a);
    trustKey(b);
    trustKey(a);
    expect(fs.readFileSync(knownFile(), "utf8").trim().split("\n").sort()).toEqual([a, b].sort());
    forgetKey("[127.0.0.1]:2222");
    expect(fs.readFileSync(knownFile(), "utf8")).toBe(`${b}\n`);
  });
  it("shows a key as ssh does", () => expect(fingerprint(a)).toEqual({ type: "ED25519", sha256: expect.stringMatching(/^SHA256:[\w+/]{43}$/) }));
  it("never takes a changed server for a new one", () => {
    const changed = "WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!\nHost key verification failed.";
    expect([isChangedServer(changed), isUnknownServer(changed)]).toEqual([true, false]);
    expect(isUnknownServer("No ED25519 host key is known for box and you have requested strict checking.\nHost key verification failed.")).toBe(true);
  });
});

describe("signing in", () => {
  it("a password is never offered to ssh as an argument, and keys aren't tried with one", () => {
    const args = sshArgs({ user: "sam", host: "box", port: null }, { kind: "password", keyFile: null }).join(" ");
    expect(args).toContain("PubkeyAuthentication=no");
  });
  it("says what to check", () => {
    expect(plainSshError("sam@box: Permission denied (password).", "box", "password")).toMatch(/password/);
    expect(plainSshError("sam@box: Permission denied (publickey).", "box")).toMatch(/SSH key/);
  });
});

describe("A new chat on a server, in a terminal here", () => {
  it("no argument has a space, whatever the folders here are called", () => {
    const { args } = terminalSsh({ address: { user: "sam", host: "box", port: 2222 }, auth: "key", keyFile: "C:\\My keys\\id" }, ".pigeon-server/files/open-1.sh", dir);
    expect(args).toEqual(["-t", "-F", "terminal.conf", "box", "sh", ".pigeon-server/files/open-1.sh"]);
    const conf = fs.readFileSync(path.join(dir, "terminal.conf"), "utf8");
    expect(conf).toContain("Port 2222\nUser sam\n");
    expect(conf).toContain('IdentityFile "C:/My keys/id"');
    expect(conf).toMatch(/UserKnownHostsFile ".*known_hosts" ".*known-servers"/);
  });
  it("a folder's name is never run", () => expect(terminalScript("/home/sam/it's $(here)", [])).toContain(`cd '/home/sam/it'\\''s $(here)' &&`));
});

describe("how long the PC was away", () => {
  it.each([
    [61_000, "1 min"],
    [134 * 60_000, "2 h 14 min"],
    [3 * 3_600_000, "3 h"],
    [27 * 3_600_000, "1 day 3 h"],
    [48 * 3_600_000, "2 days"],
  ])("%d", (ms, says) => expect(howLong(ms)).toBe(says));
});

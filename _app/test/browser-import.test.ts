// Passwords from a file another browser or password manager exported (browser/import.ts), and
// saving a file's worth at once (Vault.importMany).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { confirmedLogins, originOf, parseCsv, previewExport, readExport, unchangedExport } from "../src/main/browser/import";
import { Vault, type Protector } from "../src/main/browser/vault";

const protector = (): Protector => ({
  available: () => true,
  encrypt: (plain) => Buffer.from(`sealed:${Buffer.from(plain).toString("hex")}`),
  decrypt: (sealed) => Buffer.from(sealed.toString().slice(7), "hex").toString(),
});

describe("reading an exported password file", () => {
  it("reads quoted fields, doubled quotes, line breaks inside quotes and a byte-order mark", () => {
    expect(parseCsv('\ufeffa,b\r\n"x, ""y""","line1\nline2"\n')).toEqual([
      ["a", "b"],
      ['x, "y"', "line1\nline2"],
    ]);
  });

  it("Chrome and Edge", () => {
    const r = readExport("name,url,username,password,note\nlinear.app,https://linear.app/login,sam@example.com,pw1,\nandroid,android://abc@com.app/,me,pw2,\n");
    expect(r.source).toBe("Chrome or Edge");
    expect(r.logins).toEqual([{ origin: "https://linear.app", username: "sam@example.com", password: "pw1" }]);
    expect(r.unreadable).toBe(1);
  });

  it("Firefox", () => {
    const r = readExport('"url","username","password","httpRealm","formActionOrigin","guid","timeCreated","timeLastUsed","timePasswordChanged"\n"https://github.com","sam","pw","","https://github.com","{1}","1","1","1"\n');
    expect(r.source).toBe("Firefox");
    expect(r.logins).toEqual([{ origin: "https://github.com", username: "sam", password: "pw" }]);
  });

  it("Bitwarden (only sign-ins, the first of several addresses)", () => {
    const r = readExport("folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp\n,,login,GH,,,0,\"https://github.com/login,https://gist.github.com\",sam,pw,\n,,note,Secret note,text,,0,,,,\n");
    expect(r.source).toBe("Bitwarden");
    expect(r.logins).toEqual([{ origin: "https://github.com", username: "sam", password: "pw" }]);
    expect(r.unreadable).toBe(1);
  });

  it("1Password and LastPass", () => {
    expect(readExport("Title,Url,Username,Password,OTPAuth,Favorite,Archived,Tags,Notes\nX,x.example.com,me,pw,,,,,\n")).toMatchObject({ source: "1Password", logins: [{ origin: "https://x.example.com" }] });
    expect(readExport("url,username,password,totp,extra,name,grouping,fav\nhttps://y.example,me,pw,,,Y,,0\nhttp://sn,,,,,Note,,0\n")).toMatchObject({ source: "LastPass", logins: [{ origin: "https://y.example" }], unreadable: 1 });
  });

  it("a file that isn't a password export says so; the same site and username twice keeps the last", () => {
    expect(() => readExport("a,b,c\n1,2,3\n")).toThrow(/doesn't look like/);
    expect(readExport("url,username,password\nhttps://a.example,me,old\nhttps://a.example/x,me,new\n").logins).toEqual([{ origin: "https://a.example", username: "me", password: "new" }]);
  });

  it("only web addresses count as sites", () => {
    expect(originOf("javascript:alert(1)")).toBeNull();
    expect(originOf("file:///c:/x")).toBeNull();
    expect(originOf("http://localhost:3000/a")).toBe("http://localhost:3000");
    expect(originOf("example.com:8443/login")).toBe("https://example.com:8443");
    expect(originOf("localhost:8080")).toBe("https://localhost:8080");
    expect(() => readExport("\u0000u\u0000r\u0000l")).toThrow(/UTF-8/);
  });
});

describe("Google accounts in the built-in browser", () => {
  it("reads Google's account list: signed-in ones, first first", async () => {
    const { parseAccountList } = await import("../src/main/browser/google");
    const text = JSON.stringify(["gaia.l.a.r", [
      ["gaia.l.a", 1, "Sam", "sam@saltandlateen.com", "p", 1, 1, 0, null, 1, "111", null, null, null, 0],
      ["gaia.l.a", 1, "Sam S", "samsozen@gmail.com", "p", 1, 1, 0, null, 1, "222", null, null, null, 0],
      ["gaia.l.a", 1, "Old", "old@example.com", "p", 1, 1, 0, null, 1, "333", null, null, null, 1],
    ]]);
    expect(parseAccountList(text)).toEqual([
      { email: "sam@saltandlateen.com", name: "Sam" },
      { email: "samsozen@gmail.com", name: "Sam S" },
    ]);
    expect(parseAccountList("<html>")).toBeNull();
    expect(parseAccountList("[\"something else\"]")).toBeNull();
  });
});

describe("confirming an exported file", () => {
  const sample = "name,url,username,password\nDemo,https://preview.example/login,fake-user,synthetic-preview-value\n";
  const setup = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vault-preview-"));
    const file = path.join(dir, "example.csv");
    fs.writeFileSync(file, sample);
    return { dir, file, clean: () => fs.rmSync(dir, { recursive: true, force: true }) };
  };

  it("keeps only counts and file metadata, then seals imported fields before disk and sync", async () => {
    const { dir, file, clean } = setup();
    try {
      const order: string[] = [];
      const v = new Vault(dir, protector(), async (challenge) => {
        order.push("hello");
        return Buffer.from(challenge);
      });
      const chosen = previewExport(file, v);
      expect(chosen).toEqual({
        fingerprint: expect.stringMatching(/^[a-f0-9]{64}$/),
        stamp: expect.any(String),
        preview: { source: "Chrome or Edge", total: 1, already: 0, unreadable: 0 },
      });
      expect(fs.readdirSync(dir)).toEqual(["example.csv"]);
      expect(await v.importMany(() => {
        order.push("load");
        return confirmedLogins(file, chosen.fingerprint);
      }, true)).toEqual({ added: 1, skipped: 0 });
      expect(order).toEqual(["hello", "load"]);
      expect(v.lock()).toBe("hello");
      const outgoing = JSON.stringify(v.merge({}, "Fixture PC").changes);
      const files = fs.readdirSync(dir).filter((name) => name !== "example.csv");
      expect(files).toContain("browser-passwords.json");
      const stored = files.map((name) => fs.readFileSync(path.join(dir, name), "utf8"));
      for (const text of [outgoing, ...stored]) {
        for (const field of ["synthetic-preview-value", "fake-user", "preview.example"]) expect(text).not.toContain(field);
      }
      const reopened = new Vault(dir, protector(), async (c) => Buffer.from(c));
      const login = reopened.forOrigin("https://preview.example")[0];
      expect(login.username).toBe("fake-user");
      expect(await reopened.reveal(login.id, "fixture")).toBe("synthetic-preview-value");
    } finally {
      clean();
    }
  });

  it("skips automatic cleanup if the export is edited or removed during import", () => {
    const { dir, file, clean } = setup();
    try {
      const { stamp } = previewExport(file, new Vault(dir, protector()));
      expect(unchangedExport(file, stamp)).toBe(true);
      fs.appendFileSync(file, "\n");
      expect(unchangedExport(file, stamp)).toBe(false);
      fs.unlinkSync(file);
      expect(unchangedExport(file, stamp)).toBe(false);
    } finally {
      clean();
    }
  });

  it("accepts only regular files within the import limit", () => {
    const { dir, file, clean } = setup();
    try {
      const v = new Vault(dir, protector());
      expect(() => previewExport(dir, v)).toThrow(/regular CSV file/);
      fs.truncateSync(file, 20 * 1024 * 1024 + 1);
      expect(() => previewExport(file, v)).toThrow(/too large/);
    } finally {
      clean();
    }
  });

  it("requires a new preview if the selected file changes, even when row counts match", async () => {
    const { dir, file, clean } = setup();
    try {
      const v = new Vault(dir, protector());
      const chosen = previewExport(file, v);
      fs.writeFileSync(file, sample.replace("synthetic-preview-value", "synthetic-changed-value"));
      await expect(v.importMany(() => confirmedLogins(file, chosen.fingerprint), false)).rejects.toThrow(/file changed/);
      expect(fs.readdirSync(dir)).toEqual(["example.csv"]);
    } finally {
      clean();
    }
  });

  it.each(["unavailable", "refused"] as const)("does not reload the CSV or save anything if required Hello is %s", async (answer) => {
    const { dir, file, clean } = setup();
    try {
      const v = new Vault(dir, protector(), async () => answer);
      const chosen = previewExport(file, v);
      let read = false;
      await expect(v.importMany(() => {
        read = true;
        return confirmedLogins(file, chosen.fingerprint);
      }, true)).rejects.toThrow(/Windows Hello/);
      expect(read).toBe(false);
      expect(fs.readdirSync(dir)).toEqual(["example.csv"]);
    } finally {
      clean();
    }
  });

  it("checks Hello on an existing vault before reloading the CSV and keeps any saves made during confirmation", async () => {
    const { dir, file, clean } = setup();
    try {
      const first = new Vault(dir, protector(), async (c) => Buffer.from(c));
      await first.save("https://previous.example", "fixture", "previous-fixture", true);
      const { fingerprint } = previewExport(file, first);
      let reads = 0;
      const load = () => {
        reads++;
        return confirmedLogins(file, fingerprint);
      };
      const cancelled = new Vault(dir, protector(), async () => "refused");
      await expect(cancelled.importMany(load, true)).rejects.toThrow(/Windows Hello/);
      expect(reads).toBe(0);
      expect(first.list().logins).toHaveLength(1);
      const confirming = new Vault(dir, protector(), async (c) => {
        await first.save("https://another.example", "fixture", "another-fixture", true);
        return Buffer.from(c);
      });
      expect(await confirming.importMany(load, true)).toEqual({ added: 1, skipped: 0 });
      expect(reads).toBe(1);
      expect(first.list().logins).toHaveLength(3);
    } finally {
      clean();
    }
  });

  it("respects the selected Windows lock even for a vault originally saved with OS encryption", async () => {
    const { dir, file, clean } = setup();
    try {
      const v = new Vault(dir, protector(), async (c) => Buffer.from(c));
      await v.save("https://previous.example", "fixture", "previous-fixture", false);
      const chosen = previewExport(file, v);
      const load = () => confirmedLogins(file, chosen.fingerprint);
      await expect(v.importMany(load, true)).rejects.toThrow(/Windows Hello/);
      expect(v.list().logins).toHaveLength(1);
      await v.setLock("hello");
      expect(await v.importMany(load, true)).toEqual({ added: 1, skipped: 0 });
      expect(v.list().logins).toHaveLength(2);
    } finally {
      clean();
    }
  });
});

describe("importing them", () => {
  it("saves new ones in one go, skips those already saved, and never asks Windows Hello", async () => {
    let asked = 0;
    const v = new Vault(fs.mkdtempSync(path.join(os.tmpdir(), "vault-import-")), protector(), async (c) => {
      asked++;
      return Buffer.from(c);
    });
    await v.save("https://a.example", "me", "pw-a", false);
    v.setNever("https://b.example", true);
    const entries = [
      { origin: "https://a.example", username: "me", password: "other" },
      { origin: "https://b.example", username: "me", password: "pw-b" },
      { origin: "https://c.example", username: "", password: "pw-c" },
    ];
    expect(v.importPreview(entries)).toEqual({ total: 3, already: 1 });
    expect(await v.importMany(() => entries, false)).toEqual({ added: 2, skipped: 1 });
    expect(v.list().logins.map((l) => l.origin).sort()).toEqual(["https://a.example", "https://b.example", "https://c.example"]);
    const b = v.list().logins.find((l) => l.origin === "https://b.example")!;
    expect(await v.reveal(b.id, "t")).toBe("pw-b");
    const a = v.list().logins.find((l) => l.origin === "https://a.example")!;
    expect(await v.reveal(a.id, "t")).toBe("pw-a");
    expect(asked).toBe(0);
    // A "never save" site you import a password for is saved now.
    expect(v.never("https://b.example")).toBe(false);
  });

  it("export gives a file the importer reads back exactly, odd passwords included", async () => {
    const v = new Vault(fs.mkdtempSync(path.join(os.tmpdir(), "vault-export-")), protector(), async (c) => Buffer.from(c));
    const odd = ['=SUM(1)', '-dash, "quoted"', "line\nbreak"];
    for (const [i, pw] of odd.entries()) await v.save(`https://s${i}.example`, `me${i}`, pw, false);
    const out = await v.exportCsv();
    expect(out.count).toBe(3);
    const back = readExport(out.csv);
    expect(back.source).toBe("Chrome or Edge");
    expect(back.logins.map((l) => l.password).sort()).toEqual([...odd].sort());
  });

  it("export always needs Windows Hello, even when it doesn't lock the passwords", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vault-export-hello-"));
    await new Vault(dir, protector(), async (c) => Buffer.from(c)).save("https://a.example", "me", "pw", false);
    await expect(new Vault(dir, protector(), async () => "unavailable").exportCsv()).rejects.toThrow(/needs Windows Hello/);
    await expect(new Vault(dir, protector(), async () => "refused").exportCsv()).rejects.toThrow(/didn't confirm/);
  });
});

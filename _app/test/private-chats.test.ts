// Private chats never reach a phone, and a chat copied for yourself keeps who said what.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { namesPrivate, withoutPrivate } from "../src/main/remote/private-guard";
import { checkTeamChange, copyTranscript, repoPage } from "../src/main/team";

const SECRET = "aaaaaaaa-0000-4000-8000-00000000000a";
const OPEN = "aaaaaaaa-0000-4000-8000-00000000000b";
const ids = new Set([SECRET]);

describe("a phone and private chats", () => {
  it("refuses a call that names one, however it does", () => {
    expect(namesPrivate([SECRET.toUpperCase()], ids)).toBe(true);
    expect(namesPrivate([OPEN, `look at chat:${SECRET} please`], ids)).toBe(true);
    expect(namesPrivate([`C%3A%5Cprojects%5C${SECRET}.jsonl|0|1`], ids)).toBe(true);
    expect(namesPrivate([null, { a: [{ [SECRET]: 1 }] }], ids)).toBe(true);
    expect(namesPrivate([OPEN, "hello", 5, null], ids)).toBe(false);
    expect(namesPrivate([SECRET], new Set())).toBe(false);
  });

  it("leaves them out of what it is sent", () => {
    expect(withoutPrivate([OPEN, SECRET], ids)).toEqual([OPEN]);
    expect(withoutPrivate({ conversationId: SECRET, busy: true }, ids)).toBeUndefined();
    expect(withoutPrivate({ drafts: { [SECRET]: "salary", [OPEN]: "x" }, rows: [{ id: SECRET, title: "t" }, { id: OPEN }] }, ids)).toEqual({ drafts: { [OPEN]: "x" }, rows: [{ id: OPEN }] });
    expect(withoutPrivate(null, ids)).toBeNull();
  });
});

describe("a copy of someone's chat", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "chat-copy-"));
  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
  it("is a new chat whose lines say which they were", () => {
    const src = path.join(root, `${OPEN}.jsonl`);
    const text = [{ type: "user", uuid: "11111111-0000-4000-8000-000000000000", parentUuid: null, sessionId: OPEN, message: { role: "user", content: "Hi" } }, { type: "queue-operation", sessionId: OPEN }, { type: "custom-title", customTitle: "T", sessionId: OPEN }].map((x) => JSON.stringify(x)).join("\n") + "\n{ half a li";
    fs.writeFileSync(src, text);
    const made = copyTranscript(src, OPEN, path.join(root, "projects"), root);
    const lines = fs.readFileSync(made.file, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(made.id).not.toBe(OPEN);
    expect(lines.map((l) => l.sessionId)).toEqual([made.id, made.id]);
    expect(lines[0]).toMatchObject({ uuid: "11111111-0000-4000-8000-000000000000", forkedFrom: { sessionId: OPEN, messageUuid: "11111111-0000-4000-8000-000000000000" } });
    expect(fs.readFileSync(src, "utf8")).toBe(text);
  });
});

describe("the workspace's people", () => {
  it("takes only changes it knows", () => {
    expect(checkTeamChange({ team: true, me: "x", name: "  ", extra: 1 })).toEqual({ team: true });
    expect(checkTeamChange({ name: "Alex", rename: true })).toEqual({ name: "Alex", rename: true });
    expect(checkTeamChange({ me: "--remote" })).toBeNull();
    expect(checkTeamChange("x")).toBeNull();
  });
  it("finds the repository's page only on GitHub, without a login", () => {
    expect(repoPage("https://user:token@github.com/alex/studio.git")).toBe("https://github.com/alex/studio");
    expect(repoPage("git@github.com:alex/studio.git")).toBe("https://github.com/alex/studio");
    expect(repoPage("https://gitlab.com/alex/studio")).toBeNull();
    expect(repoPage("C:\\repos\\studio")).toBeNull();
    expect(repoPage(null)).toBeNull();
  });
});

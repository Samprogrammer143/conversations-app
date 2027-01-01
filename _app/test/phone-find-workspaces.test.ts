// The phone finds every workspace an account can see, whatever the chat repository is called.
import { afterEach, describe, expect, it, vi } from "vitest";
import { findAllWorkspaces, findWorkspaces } from "../src/phone/github";

const REPOS = [
  { full_name: "some-org/team-conversations", name: "team-conversations", owner: { login: "some-org" } },
  { full_name: "dad/my-chats", name: "my-chats", owner: { login: "dad" } },
  { full_name: "dad/website", name: "website", owner: { login: "dad" } },
];
const LINKED: Record<string, string> = { "some-org/team-conversations": "room-team", "dad/my-chats": "room-own" };

function github(url: string): Response {
  const path = new URL(url).pathname;
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  if (path === "/user") return json({ login: "dad" });
  if (path === "/user/repos") return json(new URL(url).searchParams.get("page") === "1" ? REPOS : []);
  const m = /^\/repos\/([^/]+\/[^/]+)\/contents\/_devices\/(.+)$/.exec(path);
  if (m && LINKED[m[1]]) {
    if (m[2] === "relay.json") return json({ url: "wss://relay.example", room: LINKED[m[1]] });
    if (m[2] === "keys") return json([]);
  }
  return json({ message: "Not Found" }, 404);
}

describe("the phone's search for workspaces", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("finds a chat repository with another name beside one named the usual way", async () => {
    vi.stubGlobal("fetch", async (url: string) => github(String(url)));
    const found = await findWorkspaces("token");
    expect(found.map((w) => w.repo).sort()).toEqual(["dad/my-chats", "some-org/team-conversations"]);
  });

  it("puts the account's own workspace first", async () => {
    const store = new Map<string, string>([["conversations.phone.github", "token"]]);
    vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });
    vi.stubGlobal("fetch", async (url: string) => github(String(url)));
    const found = await findAllWorkspaces();
    expect(found.map((w) => w.repo)).toEqual(["dad/my-chats", "some-org/team-conversations"]);
  });
});

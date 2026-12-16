// Finishing a server's sign-in on the PC from a pasted address: only that sign-in's own way back.
import { describe, expect, it, vi } from "vitest";
import { expectedCallback, isExpectedCallback, openCallback } from "../src/main/chat/finish-signin";

const auth = (back: string) => `https://mcp.linear.app/authorize?client_id=x&redirect_uri=${encodeURIComponent(back)}&state=s`;

describe("a sign-in's way back", () => {
  it("is its local redirect_uri, origin and path", () => {
    expect(expectedCallback(auth("http://localhost:7421/callback"))).toBe("http://localhost:7421/callback");
    expect(expectedCallback(auth("http://127.0.0.1:5555/cb?x=1"))).toBe("http://127.0.0.1:5555/cb");
    expect(expectedCallback(auth("http://[::1]:80/cb"))).toBe("http://[::1]/cb");
  });
  it("none for a remote or https way back, or no redirect_uri", () => {
    expect(expectedCallback(auth("https://example.com/cb"))).toBeNull();
    expect(expectedCallback(auth("https://localhost:7421/cb"))).toBeNull();
    expect(expectedCallback("https://mcp.linear.app/authorize?client_id=x")).toBeNull();
    expect(expectedCallback("not a url")).toBeNull();
  });
  it("only the same address is accepted, whatever its code", () => {
    const want = "http://localhost:7421/callback";
    expect(isExpectedCallback(want, "http://localhost:7421/callback?code=abc&state=s")).toBe(true);
    expect(isExpectedCallback(want, "http://localhost:2375/containers/json")).toBe(false);
    expect(isExpectedCallback(want, "http://localhost:7421/admin")).toBe(false);
    expect(isExpectedCallback(null, "http://localhost:7421/callback?code=abc")).toBe(false);
    expect(isExpectedCallback(want, "garbage")).toBe(false);
  });
});

describe("opening it", () => {
  it("2xx or 3xx is finished; 404 or 500 isn't; nothing listening says so", async () => {
    const answer = (status: number) => vi.fn(async () => new Response(null, { status })) as unknown as typeof fetch;
    expect(await openCallback("http://localhost:1/cb", answer(200))).toEqual({ ok: true });
    expect(await openCallback("http://localhost:1/cb", answer(302))).toEqual({ ok: true });
    expect((await openCallback("http://localhost:1/cb", answer(404))).ok).toBe(false);
    expect((await openCallback("http://localhost:1/cb", answer(500))).ok).toBe(false);
    const down = vi.fn(async () => {
      throw new Error("ECONNREFUSED");
    }) as unknown as typeof fetch;
    expect(await openCallback("http://localhost:1/cb", down)).toMatchObject({ ok: false, err: expect.stringMatching(/Nothing on this PC was waiting/) });
  });
  it("doesn't wait forever", async () => {
    const hang = vi.fn((_u: unknown, init?: RequestInit) => new Promise<Response>((_, no) => init?.signal?.addEventListener("abort", () => no(new Error("timed out"))))) as unknown as typeof fetch;
    expect((await openCallback("http://localhost:1/cb", hang, 50)).ok).toBe(false);
  });
});

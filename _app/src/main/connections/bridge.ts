// An app one of your accounts holds the sign-in of (Gmail in your Claude or ChatGPT account), as an
// MCP server for the other models: the hub answers for it, and carries each call to the account.
// No model runs for it.

import type { AppTool } from "../../percy/apps";

export interface Bridge {
  name: string;
  tools(): Promise<AppTool[]>;
  call(tool: string, args: Record<string, unknown>): Promise<Record<string, unknown>>;
}
type Message = { jsonrpc?: string; id?: number | string | null; method?: string; params?: Record<string, unknown> };
const VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

/** One message's answer; null: it needs none. */
export async function answer(b: Bridge, m: Message): Promise<Record<string, unknown> | null> {
  if (!m || typeof m !== "object" || typeof m.method !== "string") return { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Not a request" } };
  if (m.id === undefined || m.id === null) return null;
  const ok = (result: unknown) => ({ jsonrpc: "2.0", id: m.id, result });
  const no = (code: number, message: string) => ({ jsonrpc: "2.0", id: m.id, error: { code, message } });
  try {
    switch (m.method) {
      case "initialize": {
        const asked = m.params?.protocolVersion;
        return ok({ protocolVersion: typeof asked === "string" && VERSIONS.includes(asked) ? asked : VERSIONS[1], capabilities: { tools: {} }, serverInfo: { name: b.name, version: "1" } });
      }
      case "ping":
        return ok({});
      case "tools/list":
        return ok({ tools: (await b.tools()).map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema, annotations: { readOnlyHint: t.reads, ...(t.reads ? {} : { destructiveHint: true }) } })) });
      case "tools/call": {
        const name = m.params?.name;
        const args = m.params?.arguments;
        // (Only a tool it has: a name can't reach anything else in the account.)
        if (typeof name !== "string" || !(await b.tools()).some((t) => t.name === name)) return no(-32602, "There is no such tool");
        return ok(await b.call(name, args && typeof args === "object" && !Array.isArray(args) ? (args as Record<string, unknown>) : {}));
      }
      default:
        return no(-32601, "Not available");
    }
  } catch (e) {
    return no(-32000, (e as Error).message.slice(0, 500));
  }
}

// A made-up MCP server on stdio, for tests: a search that only reads, and an "add" that changes.
import readline from "node:readline";
if (process.env.FAKE_BROKEN) {
  console.error("no key: sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789");
  process.exit(1);
}
const tools = [
  { name: "search_notes", description: "Search the notes", inputSchema: { type: "object", properties: { words: { type: "string" } }, required: ["words"] }, annotations: { readOnlyHint: true } },
  { name: "add_note", description: "Add a note", inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] } },
];
readline.createInterface({ input: process.stdin }).on("line", (l) => {
  let m;
  try {
    m = JSON.parse(l);
  } catch {
    return;
  }
  const ok = (result) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: m.id, result })}\n`);
  if (m.method === "initialize") ok({ protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "fake", version: "1" } });
  else if (m.method === "tools/list") ok(m.params?.cursor ? { tools: [tools[1]] } : { tools: [tools[0]], nextCursor: "2" });
  else if (m.method === "tools/call" && m.params.name === "crash") process.exit(3);
  else if (m.method === "tools/call" && m.params.name === "nothing_like_it") ok({ isError: true, content: [{ type: "text", text: "words is missing" }] });
  else if (m.method === "tools/call") ok({ content: [{ type: "text", text: `${m.params.name} ${JSON.stringify(m.params.arguments)} pid=${process.pid} key=${process.env.FAKE_KEY ?? ""}` }] });
  else if (m.id !== undefined) ok({});
});

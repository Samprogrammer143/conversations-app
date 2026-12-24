// A pretend Anthropic API for tests: "slow" is answered slowly, "Make the file" with a Bash call
// (and "All finished" once it ran), "Go into <folder>" with a cd, anything else with a word.
import http from "node:http";
const zz = (n) => new Promise((r) => setTimeout(r, n));
const textOf = (c) => (typeof c === "string" ? c : (c ?? []).map((x) => x.text ?? "").join("\n"));
let n = 0;
http
  .createServer(async (q, r) => {
    let b = "";
    for await (const c of q) b += c;
    if (!q.url.startsWith("/v1/messages") || q.url.includes("count")) {
      r.setHeader("content-type", "application/json");
      return r.end('{"input_tokens":5}');
    }
    const j = JSON.parse(b);
    // (What Claude Code adds by itself comes as messages of its own.)
    const lately = j.messages.slice(j.messages.findLastIndex((m) => m.role === "assistant") + 1);
    const ran = lately.some((m) => Array.isArray(m.content) && m.content.some((x) => x.type === "tool_result"));
    const said = lately.map((m) => textOf(m.content)).join("\n").replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "");
    const chat = !!j.tools?.length;
    const into = /Go into (\S+)/.exec(said)?.[1];
    const tool = chat && !ran && (/Make the file/.test(said) || !!into);
    const slow = chat && !ran && /slow/.test(said);
    const words = ran ? ["All ", "finished"] : slow ? [1, 2, 3, 4, 5, 6, 7, 8].map((i) => `slow ${i} `) : tool ? ["I will ", "make ", "it. "] : ["Hello."];
    r.writeHead(200, { "content-type": "text/event-stream" });
    const e = (t, o) => r.write(`event: ${t}\ndata: ${JSON.stringify({ type: t, ...o })}\n\n`);
    e("message_start", { message: { id: `m${Date.now()}${n++}`, type: "message", role: "assistant", model: j.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 5, output_tokens: 1 } } });
    e("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
    for (const w of words) {
      e("content_block_delta", { index: 0, delta: { type: "text_delta", text: w } });
      if (slow || tool) await zz(700);
    }
    e("content_block_stop", { index: 0 });
    if (tool) {
      e("content_block_start", { index: 1, content_block: { type: "tool_use", id: `toolu_${Date.now()}`, name: "Bash", input: {} } });
      e("content_block_delta", { index: 1, delta: { type: "input_json_delta", partial_json: into ? `{"command":"cd ${into} && touch in-here.txt","description":"Go there"}` : `{"command":"touch made-on-server-${n}.txt","description":"Make a file"}` } });
      e("content_block_stop", { index: 1 });
    }
    e("message_delta", { delta: { stop_reason: tool ? "tool_use" : "end_turn", stop_sequence: null }, usage: { output_tokens: 9 } });
    e("message_stop", {});
    r.end();
  })
  .listen(8765, "127.0.0.1");

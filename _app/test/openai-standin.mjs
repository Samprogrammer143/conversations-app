// OpenAI's voice, made up, on this PC: sets a call up, and takes the second connection to it that
// listens and answers. Nothing here costs anything or leaves the PC.
import { createHash, randomUUID } from "node:crypto";
import http from "node:http";

/** Text frames, both ways: all this needs of a WebSocket. */
function frames(socket, onText, onClose) {
  let had = Buffer.alloc(0);
  let text = [];
  socket.on("data", (d) => {
    had = Buffer.concat([had, d]);
    for (;;) {
      if (had.length < 2) return;
      let len = had[1] & 127;
      let at = 2;
      if (len === 126) {
        if (had.length < 4) return;
        len = had.readUInt16BE(2);
        at = 4;
      } else if (len === 127) {
        if (had.length < 10) return;
        len = Number(had.readBigUInt64BE(2));
        at = 10;
      }
      if (had.length < at + 4 + len) return;
      const mask = had.subarray(at, at + 4);
      const body = Buffer.from(had.subarray(at + 4, at + 4 + len).map((b, i) => b ^ mask[i & 3]));
      const [fin, op] = [had[0] & 128, had[0] & 15];
      had = had.subarray(at + 4 + len);
      if (op === 8) return void socket.end(Buffer.from([0x88, 0]));
      if (op > 2) continue;
      text.push(body);
      if (!fin) continue;
      onText(Buffer.concat(text).toString("utf8"));
      text = [];
    }
  });
  socket.on("close", onClose);
  socket.on("error", () => {});
  return (s) => {
    const b = Buffer.from(s);
    const head = b.length < 126 ? Buffer.from([0x81, b.length]) : Buffer.from([0x81, 126, b.length >> 8, b.length & 255]);
    if (!socket.destroyed) socket.write(Buffer.concat([head, b]));
  };
}

/** `answer`: the far side of the sound (its SDP); `on`: what the call's second connection sends. */
export async function standin({ key, answer = async () => "v=0\r\nanswer", on = () => {} }) {
  const it = {
    base: "",
    /** Every request, with what it came with. */
    asked: [],
    /** What the second connection was sent, in order. */
    got: [],
    /** How often it was opened, and by whom it was allowed. */
    lines: 0,
    refuse: null,
    session: "",
    send: (_e) => {},
    drop: () => {},
    close: () => new Promise((r) => (it.drop(), server.closeAllConnections(), server.close(r))),
  };
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => (raw += d));
    req.on("end", async () => {
      const body = raw ? JSON.parse(raw) : null;
      it.asked.push({ url: req.url, auth: req.headers.authorization, body });
      const json = (s, b) => (res.writeHead(s, { "content-type": "application/json" }), res.end(JSON.stringify(b)));
      if (req.headers.authorization !== `Bearer ${key}`) return json(401, { error: { message: `Incorrect API key provided: ${req.headers.authorization?.slice(7)}` } });
      if (it.refuse) return json(it.refuse.status, { error: it.refuse.error });
      if (req.url?.startsWith("/v1/models/")) return json(200, { id: req.url.slice(11) });
      if (req.url !== "/v1/live/sessions") return json(404, {});
      it.session = `live_${randomUUID().slice(0, 8)}`;
      json(201, { session: { id: it.session }, transport: { type: "webrtc", sdp: await answer(body.transport.sdp) } });
    });
  });
  server.on("upgrade", (req, socket) => {
    if (req.headers.authorization !== `Bearer ${key}` || req.url !== `/v1/live/sessions/${it.session}/attach`) return void socket.end("HTTP/1.1 401 Unauthorized\r\n\r\n");
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${createHash("sha1").update(`${req.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64")}\r\n\r\n`);
    it.lines++;
    const send = frames(socket, (t) => {
      const e = JSON.parse(t);
      it.got.push(e);
      on(e, it);
    }, () => {});
    it.send = (e) => send(JSON.stringify({ event_id: randomUUID(), ...e }));
    it.drop = () => socket.destroy();
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  it.base = `http://127.0.0.1:${server.address().port}`;
  return it;
}

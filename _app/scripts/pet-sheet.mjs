// Percy's frames as a picture, to look at while drawing them:
//   node scripts/pet-sheet.mjs <out.png> [scale] [background] [pose,pose...] [coat]
import fs from "node:fs";
import zlib from "node:zlib";
import { pose, POSES, STAGE_W, STAGE_H } from "../src/pet/poses.ts";

const [out, scaleArg = "4", bg = "#5A6270", names, coat, tired] = process.argv.slice(2);
const scale = Number(scaleArg);
const list = names ? names.split(",") : POSES;
const rows = list.map((n) => pose(n, { coat: coat || undefined, tired: tired === "tired", ...(n === "agents" ? { agents: ["claude", "codex", "gemini", "claude", "gemini", "codex", "claude", "claude"] } : {}) }));
const cols = Math.max(...rows.map((r) => r.length));
const W = cols * (STAGE_W + 2) * scale;
const H = rows.length * (STAGE_H + 2) * scale;
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const buf = Buffer.alloc(W * H * 3);
const put = (x, y, c) => {
  for (let j = 0; j < scale; j++) for (let i = 0; i < scale; i++) buf.set(c, ((y * scale + j) * W + x * scale + i) * 3);
};
for (let y = 0; y < H / scale; y++) for (let x = 0; x < W / scale; x++) put(x, y, rgb(y % (STAGE_H + 2) >= STAGE_H ? "#20242C" : bg));
rows.forEach((r, j) => r.forEach((f, i) => f.grid.px.forEach((ink, k) => ink && put(i * (STAGE_W + 2) + (k % STAGE_W), j * (STAGE_H + 2) + Math.floor(k / STAGE_W), rgb(ink)))));

const crc = (b) => zlib.crc32(b) >>> 0;
const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type), data]);
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const sum = Buffer.alloc(4);
  sum.writeUInt32BE(crc(body));
  return Buffer.concat([len, body, sum]);
};
const head = Buffer.alloc(13);
head.writeUInt32BE(W, 0);
head.writeUInt32BE(H, 4);
head.set([8, 2, 0, 0, 0], 8);
const raw = Buffer.alloc(H * (W * 3 + 1));
for (let y = 0; y < H; y++) buf.copy(raw, y * (W * 3 + 1) + 1, y * W * 3, (y + 1) * W * 3);
fs.writeFileSync(out, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]));
console.log(`${out}: ${W} x ${H}`);

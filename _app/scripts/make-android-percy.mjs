// Percy in the air, for the screen a phone rings with (RingActivity.java), one pixel a cell:
//   node scripts/make-android-percy.mjs
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { pose } from "../src/pet/poses.ts";

const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "android/app/src/main/res/drawable-nodpi");
const frames = pose("flutter", {}).map((f) => f.grid);
// All of them in one frame, so that only what moves moves.
const box = [Infinity, Infinity, 0, 0];
for (const g of frames) for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) if (g.get(x, y)) [box[0], box[1], box[2], box[3]] = [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)];
const [w, h] = [box[2] - box[0] + 1, box[3] - box[1] + 1];

const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const all = Buffer.alloc(body.length + 8);
  all.writeUInt32BE(data.length, 0);
  body.copy(all, 4);
  all.writeUInt32BE(zlib.crc32(body), body.length + 4);
  return all;
};
const png = (g) => {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head.set([8, 6, 0, 0, 0], 8);
  const px = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const ink = g.get(box[0] + x, box[1] + y);
      if (ink) px.set([...Buffer.from(ink.slice(1, 7), "hex"), 255], y * (w * 4 + 1) + 1 + x * 4);
    }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", zlib.deflateSync(px)), chunk("IEND", Buffer.alloc(0))]);
};
frames.forEach((g, i) => fs.writeFileSync(path.join(out, `percy_flies_${i + 1}.png`), png(g)));
console.log(`${frames.length} frames, ${w} × ${h}`);

// Percy's frames as SVG, for the Figma page: node scripts/pet-export.mjs <folder>
import fs from "node:fs";
import path from "node:path";
import { markSvg } from "./icon-art.mjs";
import { pose } from "../src/pet/poses.ts";

const out = process.argv[2];
fs.mkdirSync(out, { recursive: true });
const S = 4;
export function svg(grid) {
  const by = new Map();
  const used = new Set();
  for (let y = 0; y < grid.h; y++)
    for (let x = 0; x < grid.w; x++) {
      const ink = grid.get(x, y);
      if (!ink || used.has(y * grid.w + x)) continue;
      let w = 1;
      while (x + w < grid.w && grid.get(x + w, y) === ink && !used.has(y * grid.w + x + w)) w++;
      let h = 1;
      const same = (row) => { for (let i = x; i < x + w; i++) if (grid.get(i, row) !== ink || used.has(row * grid.w + i)) return false; return true; };
      while (y + h < grid.h && same(y + h)) h++;
      for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) used.add(j * grid.w + i);
      by.set(ink, `${by.get(ink) ?? ""}M${x * S} ${y * S}h${w * S}v${h * S}h${-w * S}z`);
    }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${grid.w * S}" height="${grid.h * S}" viewBox="0 0 ${grid.w * S} ${grid.h * S}">${[...by].map(([c, d]) => `<path fill="${c}" d="${d}"/>`).join("")}</svg>`;
}
const many = ["claude", "codex", "gemini", "claude", "gemini", "codex", "claude", "claude"];
const LIST = [
  ["needs-you", { coat: "claude" }, [2, 1, 0]], ["error", { coat: "gemini" }, [0]], ["handoff", { coat: "claude", to: "codex" }, [2, 0, 4]], ["limit", { coat: "claude" }, [0]],
  ["finished", { coat: "codex" }, [1]], ["agents", { agents: many }, [0, 1]], ["typing", { coat: "claude" }, [1, 0]], ["reading", { coat: "gemini" }, [0, 1]],
  ["running", { coat: "codex" }, [0, 1]], ["browsing", { coat: "claude" }, [0, 2]], ["syncing", {}, [0, 1]], ["offline", {}, [0]], ["update", {}, [0]], ["idle", {}, [0]], ["walk", {}, [0, 1, 2]], ["peck", {}, [2, 1]],
  ["preen", {}, [0]], ["look", {}, [0]], ["sleep", {}, [2, 1]], ["held", {}, [0]], ["flutter", {}, [0, 1]],
  ["typing", { coat: "claude", tired: true }, [1], "tired"], ["idle", { coat: "claude" }, [0], "claude"], ["idle", { coat: "codex" }, [0], "codex"], ["idle", { coat: "gemini" }, [0], "gemini"],
];
const names = [];
for (const [name, o, frames, tag] of LIST) for (const [k, i] of frames.entries()) {
  const file = `${tag ? `${name}-${tag}` : name}.${k + 1}`;
  fs.writeFileSync(path.join(out, `${file}.svg`), svg(pose(name, o)[i].grid));
  names.push(file);
}
fs.writeFileSync(path.join(out, "logo.1.svg"), markSvg({ size: 192 }));
names.push("logo.1");
fs.writeFileSync(path.join(out, "names.json"), JSON.stringify(names));
console.log(names.length, names.join(" "));

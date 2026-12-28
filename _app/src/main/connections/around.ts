// What the Connections page looks at outside itself: which programs are on this PC (to suggest the
// apps you have anyway), and an app's own logo.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";

/** The names of the programs in the Start menu (or Applications): names only, and only looked at here. */
export function programs(platform = process.platform, env: NodeJS.ProcessEnv = process.env): string[] {
  const places = platform === "win32" ? [env.APPDATA, env.PROGRAMDATA].flatMap((d) => (d ? [path.join(d, "Microsoft", "Windows", "Start Menu", "Programs")] : [])) : platform === "darwin" ? ["/Applications", path.join(os.homedir(), "Applications")] : [];
  const out = new Set<string>();
  const look = (dir: string, deep: number) => {
    let list: fs.Dirent[] = [];
    try {
      list = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of list) {
      const m = /^(.+)\.(lnk|url|appref-ms|app)$/i.exec(e.name);
      if (m) out.add(m[1]);
      else if (e.isDirectory() && deep) look(path.join(dir, e.name), deep - 1);
    }
  };
  for (const p of places) look(p, 2);
  return [...out];
}

const MAX = 200 * 1024;
const KINDS: [RegExp, string][] = [[/^\x89PNG/, "image/png"], [/^\xff\xd8\xff/, "image/jpeg"], [/^GIF8/, "image/gif"], [/^RIFF[\s\S]{4}WEBP/, "image/webp"], [/^\x00\x00\x01\x00/, "image/x-icon"]];

/** An app's picture, fetched once from the app itself and kept here. Only a real picture is taken (no SVG: it could hold more than one). */
export class Logos {
  private asked = new Map<string, Promise<string | null>>();
  constructor(private dir: () => string, private get: typeof fetch = fetch) {}

  private file = (url: string) => path.join(this.dir(), "app-logos", createHash("sha256").update(url).digest("hex").slice(0, 32));
  /** The one kept here, if there is one. */
  kept(url: string): string | null {
    try {
      return this.dataUrl(fs.readFileSync(this.file(url)));
    } catch {
      return null;
    }
  }
  private dataUrl(b: Buffer): string | null {
    const head = b.subarray(0, 16).toString("latin1");
    const kind = KINDS.find(([r]) => r.test(head))?.[1];
    return kind ? `data:${kind};base64,${b.toString("base64")}` : null;
  }
  of(url: string): Promise<string | null> {
    const had = this.kept(url);
    if (had) return Promise.resolve(had);
    let p = this.asked.get(url);
    if (!p) this.asked.set(url, (p = this.load(url).catch(() => null)));
    return p;
  }
  private async load(url: string): Promise<string | null> {
    if (!/^https:\/\//i.test(url)) return null;
    const r = await this.get(url, { signal: AbortSignal.timeout(8000) });
    if (!r.ok || Number(r.headers.get("content-length") ?? 0) > MAX) {
      void r.body?.cancel().catch(() => {});
      return null;
    }
    const b = Buffer.from(await r.arrayBuffer());
    const data = b.length <= MAX ? this.dataUrl(b) : null;
    if (data) {
      fs.mkdirSync(path.dirname(this.file(url)), { recursive: true });
      fs.writeFileSync(this.file(url), b);
    }
    return data;
  }
}

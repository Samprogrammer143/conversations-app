// Images in the chat: the pictures a turn made or named, under the step or the reply they
// came from, as thumbnails (480 px at most, their shape kept). A click (or Enter) opens the
// whole picture over the window; Esc or a click outside closes it. The same picture shows once
// per turn, however many places it was saved to.

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { InlineImage, ToolCall, TranscriptItem } from "../../shared/types";
import { IconButton } from "../components/controls";
import { Icon } from "../components/Icon";
import { api } from "../lib/api";
import { ByteCache, THUMB_CACHE_BYTES } from "../lib/image-cache";
import { useStore } from "../lib/store";

export interface ShownImage {
  ref: InlineImage;
  /** The thumbnail (a data: URL); empty when none could be made: the file's name shows instead. */
  src: string;
  digest: string;
  /** What it is, for screen readers and the viewer: "Image Codex made: welcome-pigeon.png". */
  label: string;
}

/** Thumbnails already read, while the app runs, up to 64 MB of them (a chat re-drawn doesn't read them again). */
const cache = new ByteCache<{ src: string; digest: string } | null>(THUMB_CACHE_BYTES, (v) => (v ? v.src.length * 2 : 0));

function thumb(conversationId: string, ref: InlineImage) {
  const k = `${conversationId}|${ref.key ?? ""}|${ref.path ?? ""}`;
  let hit = cache.get(k);
  if (!hit) {
    hit = api.list.inlineImage(conversationId, ref.key ? { key: ref.key } : { path: ref.path }).catch(() => null);
    cache.set(k, hit);
    // One that couldn't be read (not there yet, perhaps) is asked for again next time.
    void hit.then((r) => r || cache.delete(k));
  }
  return hit;
}

const fileName = (p: string) => p.split(/[\\/]/).pop() ?? p;
const folderOf = (p: string) => p.slice(0, Math.max(p.lastIndexOf("\\"), p.lastIndexOf("/"))) || p;

/** What an image under a step is, in words. */
function labelFor(c: ToolCall | null, who: string, ref: InlineImage): string {
  const name = ref.path ? `: ${fileName(ref.path)}` : "";
  if (!c) return `Image ${who} named${name}`;
  if (c.agent) return `Image the agent made${name}`;
  if (c.name === "GenerateImage") return `Image ${who} made${name}`;
  if (c.kind === "read") return `Image ${who} looked at${name}`;
  if (c.kind === "mcp") return `Image from ${c.server ?? c.label}${name}`;
  return `Image ${who} saved${name}`;
}

/** Where each image of a turn goes: the reply's (`t<seq>`) or the step's (`c<id>`). */
function turnImages(items: TranscriptItem[], live: boolean, who: string): { owner: string; ref: InlineImage; label: string }[] {
  const out: { owner: string; ref: InlineImage; label: string }[] = [];
  for (const it of items) {
    if (it.kind === "text") for (const ref of it.images ?? []) out.push({ owner: `t${it.seq}`, ref, label: labelFor(null, who, ref) });
    if (it.kind === "tools") for (const c of it.calls) if (!(live && c.pending)) for (const ref of c.images ?? []) out.push({ owner: `c${c.id}`, ref, label: labelFor(c, who, ref) });
  }
  return out;
}

/** A turn's images, read and each shown once, by where they go. `who`: the model's company's name for it ("Codex", "Claude"). */
export function useTurnImages(conversationId: string | null, items: TranscriptItem[], live: boolean, who = "Claude"): Map<string, ShownImage[]> {
  const wanted = useMemo(() => turnImages(items, live, who), [items, live, who]);
  const sig = wanted.map((w) => `${w.owner}|${w.ref.key ?? w.ref.path}|${w.label}`).join("\n");
  const [shown, setShown] = useState<Map<string, ShownImage[]>>(new Map());
  useEffect(() => {
    if (!conversationId || !wanted.length) {
      setShown((m) => (m.size ? new Map() : m));
      return;
    }
    let alive = true;
    void Promise.all(wanted.map((w) => thumb(conversationId, w.ref))).then((read) => {
      if (!alive) return;
      const seen = new Set<string>();
      const next = new Map<string, ShownImage[]>();
      read.forEach((r, i) => {
        if (!r || seen.has(r.digest)) return;
        seen.add(r.digest);
        const list = next.get(wanted[i].owner) ?? [];
        list.push({ ref: wanted[i].ref, src: r.src, digest: r.digest, label: wanted[i].label });
        next.set(wanted[i].owner, list);
      });
      setShown(next);
    });
    return () => {
      alive = false;
    };
    // (sig stands for `wanted`: the same images keep what was read.)
  }, [conversationId, sig]);
  return shown;
}

/** Thumbnails under a step or a reply. */
export function ImageStrip({ images, conversationId }: { images: ShownImage[] | undefined; conversationId: string | null }) {
  const [open, setOpen] = useState<ShownImage | null>(null);
  if (!images?.length) return null;
  return (
    <>
      <div className={`inline-images${images.length > 1 ? " several" : ""}`}>
        {images.map((im) => (
          <button type="button" key={im.digest} className={`inline-image${im.src ? "" : " no-thumb"}`} title={im.ref.path ?? im.label} aria-label={`Open ${im.label}`} onClick={() => setOpen(im)}>
            {im.src ? (
              <img src={im.src} alt={im.label} draggable={false} />
            ) : (
              <span className="inline-image-file">
                <Icon name="image" size={16} />
                <span className="ellipsis">{im.ref.path ? fileName(im.ref.path) : "Image"}</span>
              </span>
            )}
          </button>
        ))}
      </div>
      {open && <ImageViewer image={open} conversationId={conversationId} close={() => setOpen(null)} />}
    </>
  );
}

/** The whole picture over the window, with its name, Show in folder and Copy path. Tab stays inside it. */
export function ImageViewer({ image, conversationId, close }: { image: ShownImage; conversationId: string | null; close: () => void }) {
  const [src, setSrc] = useState(image.src);
  const done = useRef(close);
  done.current = close;
  const dialog = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // The whole picture (a thumbnail is smaller), read only now.
    let alive = true;
    const ref = image.ref.key ? { key: image.ref.key } : image.ref.path ? { path: image.ref.path } : null;
    if (ref && conversationId) void api.list.inlineImage(conversationId, ref, true).then((r) => alive && r?.src && setSrc(r.src), () => {});   // not there (or slow over the phone link): the small one stays
    return () => {
      alive = false;
    };
  }, [image, conversationId]);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        done.current();
        return;
      }
      if (e.key !== "Tab" || !dialog.current) return;
      // Modal: Tab and Shift+Tab go round the viewer's buttons.
      const items = [...dialog.current.querySelectorAll<HTMLElement>("button:not(:disabled)")];
      if (!items.length) return;
      e.preventDefault();
      e.stopPropagation();
      const at = items.indexOf(document.activeElement as HTMLElement);
      const next = at < 0 ? 0 : (at + (e.shiftKey ? items.length - 1 : 1)) % items.length;
      items[next].focus();
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      requestAnimationFrame(() => before?.isConnected && before.focus());
    };
  }, []);
  const p = image.ref.path ?? null;
  const name = p ? fileName(p) : "Image";
  const showFolder = () =>
    p &&
    void api.app.openPath(folderOf(p)).then((err) => {
      if (err) useStore.getState().toast({ text: "The folder couldn't be opened", icon: "alert" });
    });
  const copyPath = () => {
    if (!p) return;
    void api.app.copyText(p);
    useStore.getState().toast({ text: "Copied", icon: "check" });
  };
  return createPortal(
    <div ref={dialog} className="image-viewer" role="dialog" aria-modal="true" aria-label={image.label} onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="image-viewer-bar">
        <Icon name="image" size={14} />
        <span className="ellipsis" title={p ?? undefined}>
          {name}
        </span>
        <span className="spacer" />
        {p && <IconButton icon="folder-open" label="Show in folder" onClick={showFolder} />}
        {p && <IconButton icon="copy" label="Copy path" onClick={copyPath} />}
        <IconButton ref={closeRef} icon="x" label="Close (Esc)" onClick={close} />
      </div>
      {src && <img className="image-viewer-picture" src={src} alt={image.label} onMouseDown={(e) => e.stopPropagation()} />}
    </div>,
    document.body,
  );
}

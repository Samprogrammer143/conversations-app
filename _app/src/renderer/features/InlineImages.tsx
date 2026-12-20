// Images in the chat: the pictures a turn made or named, under the step or the reply they
// came from, as thumbnails (480 px at most, their shape kept). A click opens the whole
// picture over the window; Esc or a click outside closes it. The same picture shows once
// per turn, however many places it was saved to.

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { InlineImage, TranscriptItem } from "../../shared/types";
import { IconButton } from "../components/controls";
import { Icon } from "../components/Icon";
import { api } from "../lib/api";
import { useStore } from "../lib/store";

export interface ShownImage {
  ref: InlineImage;
  src: string;
  digest: string;
}

/** Thumbnails already read, while the app runs (a chat re-drawn doesn't read them again). */
const cache = new Map<string, Promise<{ src: string; digest: string } | null>>();
const CACHE_MAX = 200;

function thumb(conversationId: string, ref: InlineImage) {
  const k = `${conversationId}|${ref.key ?? ""}|${ref.path ?? ""}`;
  let hit = cache.get(k);
  if (!hit) {
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
    hit = api.list.inlineImage(conversationId, ref.key ? { key: ref.key } : { path: ref.path }).catch(() => null);
    cache.set(k, hit);
    // One that couldn't be read (not there yet, perhaps) is asked for again next time.
    void hit.then((r) => r || cache.delete(k));
  }
  return hit;
}

/** Where each image of a turn goes: the reply's (`t<seq>`) or the step's (`c<id>`). */
function turnImages(items: TranscriptItem[], live: boolean): { owner: string; ref: InlineImage }[] {
  const out: { owner: string; ref: InlineImage }[] = [];
  for (const it of items) {
    if (it.kind === "text") for (const ref of it.images ?? []) out.push({ owner: `t${it.seq}`, ref });
    if (it.kind === "tools") for (const c of it.calls) if (!(live && c.pending)) for (const ref of c.images ?? []) out.push({ owner: `c${c.id}`, ref });
  }
  return out;
}

/** A turn's images, read and each shown once, by where they go. */
export function useTurnImages(conversationId: string | null, items: TranscriptItem[], live: boolean): Map<string, ShownImage[]> {
  const wanted = useMemo(() => turnImages(items, live), [items, live]);
  const sig = wanted.map((w) => `${w.owner}|${w.ref.key ?? w.ref.path}`).join("\n");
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
        list.push({ ref: wanted[i].ref, src: r.src, digest: r.digest });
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

const fileName = (p: string) => p.split(/[\\/]/).pop() ?? p;
const folderOf = (p: string) => p.slice(0, Math.max(p.lastIndexOf("\\"), p.lastIndexOf("/"))) || p;

/** Thumbnails under a step or a reply. */
export function ImageStrip({ images, conversationId }: { images: ShownImage[] | undefined; conversationId: string | null }) {
  const [open, setOpen] = useState<ShownImage | null>(null);
  if (!images?.length) return null;
  return (
    <>
      <div className={`inline-images${images.length > 1 ? " several" : ""}`}>
        {images.map((im) => {
          const name = im.ref.path ? fileName(im.ref.path) : "Image";
          return (
            <button type="button" key={im.digest} className="inline-image" title={im.ref.path ?? "Open the image"} aria-label={`Open ${name}`} onClick={() => setOpen(im)}>
              <img src={im.src} alt={name} draggable={false} />
            </button>
          );
        })}
      </div>
      {open && <ImageViewer image={open} conversationId={conversationId} close={() => setOpen(null)} />}
    </>
  );
}

/** The whole picture over the window, with its name, Show in folder and Copy path. */
export function ImageViewer({ image, conversationId, close }: { image: ShownImage; conversationId: string | null; close: () => void }) {
  const [src, setSrc] = useState(image.src);
  const done = useRef(close);
  done.current = close;
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // The whole file (the thumbnail of a big one is smaller).
    let alive = true;
    if (image.ref.path && conversationId) void api.list.inlineImage(conversationId, { path: image.ref.path }, true).then((r) => alive && r && setSrc(r.src));
    return () => {
      alive = false;
    };
  }, [image, conversationId]);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      done.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      requestAnimationFrame(() => before?.isConnected && before.focus());
    };
  }, []);
  const p = image.ref.path ?? null;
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
    <div className="image-viewer" role="dialog" aria-modal="true" aria-label={p ? fileName(p) : "Image"} onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="image-viewer-bar">
        <Icon name="image" size={14} />
        <span className="ellipsis" title={p ?? undefined}>
          {p ? fileName(p) : "Image"}
        </span>
        <span className="spacer" />
        {p && <IconButton icon="folder-open" label="Show in folder" onClick={showFolder} />}
        {p && <IconButton icon="copy" label="Copy path" onClick={copyPath} />}
        <IconButton ref={closeRef} icon="x" label="Close (Esc)" onClick={close} />
      </div>
      <img className="image-viewer-picture" src={src} alt={p ? fileName(p) : "Image"} onMouseDown={(e) => e.stopPropagation()} />
    </div>,
    document.body,
  );
}

// Photos for a message: from the phone's gallery, or taken now. Android's own picker and camera do
// it, so the app needs no permission for either. They are made smaller here, before they go over the
// phone's connection: sharp enough to read a page of text, small enough to arrive.
import { fitImage, type Fit } from "../renderer/lib/images";
import type { Attachment } from "../shared/types";
import { useStore } from "../renderer/lib/store";

/** About 1 MB each (as base64, 1.3), and 2000 pixels at the most. */
const ON_THE_WAY: Fit = { max: 1_000_000, longest: 2000, steps: [[2000, 0.85], [2000, 0.7], [1600, 0.75], [1200, 0.7], [900, 0.6]] };
const TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
const say = (text: string) => useStore.getState().toast({ text, icon: "alert" });

/** Where from: asked with a sheet (PhotoSheet.tsx, once the app is there); null: closed again. */
export type Source = "camera" | "gallery";
type Asked = (answer: Source | null) => void;
let sheet: ((answer: Asked) => void) | null = null;
export const setSheet = (open: typeof sheet) => void (sheet = open);

/** The + of a message box: at most `most` more pictures. None when you change your mind. */
export function pickPhotos(most = 10): Promise<Attachment[]> {
  return new Promise((resolve) => {
    // (Opened in the tap itself: later, Android's window doesn't let a page open the picker.)
    if (sheet) sheet((from) => (from ? void open(from, most).then(resolve) : resolve([])));
    else void open("gallery", most).then(resolve);
  });
}

async function open(from: Source, most: number): Promise<Attachment[]> {
  const files = await choose(from);
  if (files.length > most) say(most === 1 ? "Only one more picture fits" : `Only ${most} pictures fit`);
  const out: Attachment[] = [];
  let lost = 0;
  // (One after another: a few photos of a phone's camera at once are more than its memory likes.)
  for (const f of files.slice(0, most)) {
    // (A moving picture stays as it is, unless it is too big to be sent at all.)
    const read = () => fitImage(f, f.type, f.type === "image/gif" ? undefined : ON_THE_WAY).catch(() => null);
    // (Once more: right after the camera, a phone can be short of memory for a moment.)
    const fit = TYPES.includes(f.type) ? ((await read()) ?? (await new Promise((r) => setTimeout(r, 700)).then(read))) : null;
    if (fit) out.push({ name: f.name || "Photo", mediaType: fit.mediaType as Attachment["mediaType"], data: fit.data });
    else lost++;
  }
  if (lost) say(lost === 1 ? "One picture couldn’t be read" : `${lost} pictures couldn’t be read`);
  return out;
}

function choose(from: Source): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    if (from === "camera") {
      input.accept = "image/*";
      input.setAttribute("capture", "environment");
    } else {
      input.accept = TYPES.join();
      input.multiple = true;
    }
    input.style.display = "none";
    document.body.appendChild(input);
    const done = () => {
      input.remove();
      resolve([...(input.files ?? [])]);
    };
    input.addEventListener("cancel", done);
    input.addEventListener("change", done);
    input.click();
  });
}

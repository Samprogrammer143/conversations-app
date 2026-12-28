// Images a message can carry, as the window hands them over: checked here before anything is done
// with them. The types the API accepts, 5 MB each counted as base64 (the window makes bigger ones
// fit), ten at a time (Percy takes fewer). From the picker, up to 100 MB to make fit.

import type { Attachment } from "../shared/types";

export const IMAGE_TYPES: Record<string, Attachment["mediaType"]> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp" };
export const MAX_IMAGE_BASE64 = 5 * 1024 * 1024;
export const MAX_PICKED_IMAGE_BYTES = 100 * 1024 * 1024;
export const MAX_IMAGES = 10;

/** The attachments from the window, checked; null when any of them is not acceptable. */
export function validAttachments(raw: unknown, most = MAX_IMAGES): Attachment[] | null {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > most) return null;
  const types = new Set(Object.values(IMAGE_TYPES));
  const out: Attachment[] = [];
  for (const a of raw as Record<string, unknown>[]) {
    if (!a || typeof a !== "object" || typeof a.data !== "string" || typeof a.mediaType !== "string" || !types.has(a.mediaType as Attachment["mediaType"])) return null;
    if (a.data.length > MAX_IMAGE_BASE64 || !/^[A-Za-z0-9+/=]+$/.test(a.data)) return null;
    out.push({ name: String(a.name ?? "image").slice(0, 200), mediaType: a.mediaType as Attachment["mediaType"], data: a.data });
  }
  return out;
}

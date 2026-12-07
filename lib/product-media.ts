import type { Photo } from "./model";

export const MAX_VIDEO_BYTES = 50 * 1024 * 1024;

// Saved URLs retain their format even when an older client omits the type.
// Blob URLs need the explicit type while a new file is staged in the editor.
export function isVideoMedia(media: Pick<Photo, "url" | "type">): boolean {
  return media.type === "video" || /\.(?:mp4|webm)(?:[?#]|$)/i.test(media.url);
}

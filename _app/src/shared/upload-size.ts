/** About how many bytes some chats add to GitHub (packed, as git sends them), by what they are made of. */
export interface UploadSize {
  text: number;
  pictures: number;
  /** Their helper logs (subagents' transcripts, saved tool outputs), and the pictures in those. */
  logs: number;
  logPictures: number;
}
/** What the workspace's sync leaves out (Settings > Sync). */
export interface LeaveOut {
  images: boolean;
  logs: boolean;
}

export const noSize = (): UploadSize => ({ text: 0, pictures: 0, logs: 0, logPictures: 0 });
export const addSizes = (list: UploadSize[]) => list.reduce((a, b) => ({ text: a.text + b.text, pictures: a.pictures + b.pictures, logs: a.logs + b.logs, logPictures: a.logPictures + b.logPictures }), noSize());
export const uploadBytes = (s: UploadSize, out: LeaveOut) => s.text + (out.images ? 0 : s.pictures) + (out.logs ? 0 : s.logs + (out.images ? 0 : s.logPictures));

/** A folder, however it's written: the same key for each spelling (as the importer's sameFolder has it). */
export const folderKey = (folder: string) => folder.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();

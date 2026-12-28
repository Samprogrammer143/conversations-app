// What a chat says when it can't carry on on this PC, and what bringing down
// its newest copy answers.

import { PC } from "./words";

export const OPEN_ON_THIS_PC = `It's open in Claude Code on this ${PC}: switch to that window.`;
export const NOT_HERE = `That conversation isn't on this ${PC} yet, and it couldn't be downloaded.`;
export const NO_FOLDER = "This chat couldn't be moved to that folder. It may not have finished uploading from the other PC: try again in a few minutes.";
export const NEEDS_FOLDER = `This chat needs a folder to work in on this ${PC}.`;

/** What a pull of one conversation said. live: the engine left it alone because it is in use on this PC. */
export interface PullOutcome {
  ok: boolean;
  live?: boolean;
  /** The transcript on this PC after the pull. */
  dest?: string | null;
  /** The download changed this PC's copy. */
  wrote?: boolean;
  err?: string | null;
}

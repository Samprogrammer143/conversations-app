// The recovery phrase's words (Figma B15, B16): 256 short, common words that are easy to write
// down and type, none a prefix of another's first four letters. 12 of them carry 96 random bits;
// the key made from them is slowed down with scrypt, so guessing them is out of reach.

import { randomBytes, scrypt as scryptCb } from "node:crypto";

export const WORDS = [
  "acorn", "actor", "adobe", "agent", "album", "alley", "amber", "anchor", "angle", "ankle", "apple", "apron",
  "arena", "arrow", "atlas", "attic", "autumn", "badge", "bagel", "baker", "bamboo", "banjo", "barley", "basil",
  "basket", "beach", "berry", "bicycle", "bison", "blanket", "blossom", "border", "bottle", "branch", "breeze",
  "brick", "bridge", "bucket", "buffalo", "butter", "cabin", "cactus", "camel", "candle", "canoe", "canyon", "carbon",
  "carpet", "castle", "cedar", "cellar", "cereal", "chalk", "cherry", "chimney", "cider", "cinema", "circle", "citrus",
  "clover", "cobalt", "coconut", "comet", "copper", "coral", "cotton", "cougar", "cradle", "crater", "crayon", "cricket",
  "crystal", "cupboard", "curtain", "cushion", "dahlia", "daisy", "dancer", "denim", "desert", "diamond", "dolphin",
  "donkey", "dragon", "drift", "drum", "eagle", "easel", "eclipse", "elbow", "elephant", "ember", "engine", "falcon",
  "feather", "fennel", "ferry", "fiddle", "finch", "flute", "forest", "fossil", "fountain", "fox", "galaxy", "garden",
  "garlic", "geyser", "ginger", "giraffe", "glacier", "goblet", "gondola", "granite", "grape", "gravel", "guitar", "hammer",
  "harbour", "harvest", "hazel", "helmet", "heron", "hickory", "honey", "horizon", "iceberg", "igloo", "island", "ivory",
  "jacket", "jaguar", "jasmine", "jelly", "jigsaw", "jungle", "juniper", "kayak", "kernel", "kettle", "kitten", "koala",
  "ladder", "lagoon", "lantern", "lava", "lemon", "lentil", "lettuce", "lilac", "lobster", "locket", "lotus",
  "magnet", "mango", "maple", "marble", "meadow", "melon", "meteor", "mitten", "monsoon", "morning", "mosaic", "muffin",
  "mustard", "napkin", "nectar", "needle", "nest", "nickel", "noodle", "nutmeg", "oasis", "ocean", "olive", "onion",
  "orbit", "orchard", "otter", "oyster", "paddle", "palace", "panda", "papaya", "parrot", "peanut", "pebble", "pelican",
  "pepper", "piano", "pigeon", "pillow", "pine", "planet", "plum", "pocket", "pony", "poppy", "potato", "pumpkin",
  "puzzle", "quartz", "quiet", "quilt", "rabbit", "radish", "raisin", "raven", "ribbon", "river", "rocket", "saddle",
  "salmon", "sandal", "satin", "scarf", "shadow", "shell", "silver", "sketch", "sparrow", "spider", "spruce", "squash",
  "stable", "summit", "sunset", "swan", "tablet", "teapot", "temple", "thistle", "thunder", "tiger", "timber", "tomato",
  "tulip", "turtle", "umbrella", "valley", "velvet", "violin", "volcano", "wafer", "walnut", "walrus", "wander",
  "willow", "window", "winter", "wizard", "yacht", "yogurt", "zebra", "zipper",
] as const;

/** Twelve random words: 96 bits. */
export function newPhrase(): string[] {
  return [...randomBytes(12)].map((b) => WORDS[b]);
}

/** The words typed or pasted (any spacing, case, commas, numbers), as known words; null when one isn't. */
export function readPhrase(text: string): string[] | null {
  const words = text
    .toLowerCase()
    .replace(/[0-9.,;:()\-_]+/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  if (words.length !== 12) return null;
  return words.every((w) => (WORDS as readonly string[]).includes(w)) ? words : null;
}

/** The key the words make (scrypt, deliberately slow: N = 2^17). */
export function phraseKey(words: string[], salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scryptCb(words.join(" "), salt, 32, { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 }, (err, key) => (err ? reject(err) : resolve(key))),
  );
}

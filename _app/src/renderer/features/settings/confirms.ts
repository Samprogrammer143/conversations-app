import type { Confirm } from "../../components/ConfirmSheet";

/** The confirmations for risky settings (Figma "Browser like Chrome": B2, B3, W1, W3, W4). */
export const CONFIRMS = {
  noRestrictions: {
    title: "Turn off every safeguard?",
    why: "Not recommended. With this on, models never ask you first, on any site, in any mode. Pages can carry instructions written for a model, hidden from you, and a model that reads one could act on them, signed in as you.",
    box: "Nothing asks first: paying, buying, deleting, sending, publishing, or signing in with a saved password.",
    agree: "I understand models can spend my money, delete things and send messages without asking me, and that this is my responsibility.",
    confirm: "Turn on",
    keep: "Keep it off",
    danger: true,
  },
  allowScripts: {
    title: "Let models run scripts?",
    why: "Not recommended. A script can do anything the page can, signed in as you: read what's on it, change it, and send it anywhere. The checks on clicks and typing don't see what a script does.",
    box: "On Auto, scripts run without asking. In Ask first and Accept edits, each one asks first and shows you all its code. Never on sign-in or payment pages.",
    agree: "I understand a script can read anything on a page and send it anywhere, signed in as me.",
    confirm: "Turn on",
    keep: "Keep it off",
    danger: true,
  },
  helloOff: {
    title: "Stop asking before passwords are used?",
    why: "Saved passwords would open without your PIN, fingerprint or face. Anything running as you on this PC, including the commands a model runs, could have them filled in on a site.",
    box: "Models still never see a password: the app fills it in. On disk they stay encrypted either way.",
    agree: "I understand anything running as me on this PC could use my saved passwords without asking me.",
    confirm: "Turn off",
    keep: "Keep asking",
    danger: true,
  },
  keyCopyOff: {
    title: "Copy keys without asking?",
    why: "A key's value could then be copied without your PIN, fingerprint or face. Chats get keys the same way either way.",
    confirm: "Turn off",
    keep: "Keep asking",
  },
} satisfies Record<string, Confirm>;

/** Chats sign in with one saved password without asking. `hello`: these passwords are locked by Windows Hello. */
export const quietSignIn = (name: string, hello: boolean): Confirm => ({
  title: `Let chats sign in to ${name} without asking?`,
  why: "Any chat on this PC can then sign in there as you, also while you’re away. A page written to trick a model could get it to sign in there too, so choose this only for sites you’d trust a chat with. If your chats can also change that site’s own code, code they put there could read the password.",
  box: `Models still never see the password, and it’s filled in only on ${name}.${hello ? " Windows Hello asks you now, and once more at the first sign-in after Pigeon restarts." : ""}`,
  confirm: "Turn on",
  keep: "Keep asking",
});

export const keyToChats = (name: string): Confirm => ({
  title: `Give ${name} to chats?`,
  why: "Claude, Codex and the commands they run can read it, and a page or file written to trick a model could get it sent somewhere. Give chats only the keys they need.",
  confirm: "Give to chats",
  keep: "Cancel",
});

// The Microsoft Store's version, where it does something its own way (its package,
// scripts/dist-store.mjs, declares the rest).

/** What the package's start-up entry starts the app with. */
export const AT_LOGIN = "--at-login";

/**
 * Whether Windows has just started the app at login although you don't want that. The package's
 * entry can only be turned on and off by a program Windows knows as this very app, through a part
 * of Windows neither Electron nor a helper it starts can reach. So the entry is always there, and
 * the app leaves at once, before it opens or syncs anything. (Turned off in Task Manager or
 * Windows' Settings, it isn't started at all.)
 */
export const startedAgainstYourWish = (argv: string[], startAtLogin: boolean) => argv.includes(AT_LOGIN) && !startAtLogin;

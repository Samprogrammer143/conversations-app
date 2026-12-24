import type { SlashCommandInfo } from "../../shared/types";

/** Commands the app has a screen of its own for: Enter on one typed in full always means it. */
const OWN: SlashCommandInfo[] = [
  { name: "mcp", description: "This chat's MCP servers: sign in, reconnect, turn on or off", argumentHint: "", builtin: true },
];
const RUNS_AS_TYPED = new Set(["login", "mcp", "model", "effort", "clear", "reset", "new"]);

/** What fits a "/" and the letters after it: the name itself first, then names that begin with it, then the rest. */
export function matchCommands(list: SlashCommandInfo[], typed: string): SlashCommandInfo[] {
  const q = typed.toLowerCase();
  const all = [...list, ...OWN.filter((o) => !list.some((c) => c.name.toLowerCase() === o.name))];
  const rank = (c: SlashCommandInfo) => ((n) => (n === q ? 0 : n.startsWith(q) ? 1 : 2))(c.name.toLowerCase());
  return all.filter((c) => c.name.toLowerCase().includes(q) || (c.aliases ?? []).some((a) => a.toLowerCase().startsWith(q))).sort((a, b) => rank(a) - rank(b));
}

/** Enter sends it as it is, rather than completing it to what the menu has marked (`moved`: you marked another one yourself). */
export const typedInFull = (typed: string, marked: SlashCommandInfo, moved: boolean) => marked.name === typed || (!moved && RUNS_AS_TYPED.has(typed.toLowerCase()));

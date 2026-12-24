// The "/" menu: what you typed in full is what Enter runs.
import { expect, it } from "vitest";
import { matchCommands, typedInFull } from "../src/renderer/lib/commands";

const c = (name: string, aliases?: string[]) => ({ name, description: "", argumentHint: "", builtin: true, aliases });
const list = [c("mcp__claude_ai_x__analyse"), c("my-context"), c("contexts"), c("context"), c("usage", ["cost"])];

it("the name itself comes first, then names that begin with it", () => expect(matchCommands(list, "context").map((x) => x.name)).toEqual(["context", "contexts", "my-context"]));
it("/mcp is the servers panel, whatever a server's own commands are called", () => {
  const [first] = matchCommands(list, "mcp");
  expect(first.name).toBe("mcp");
  expect(typedInFull("mcp", first, false)).toBe(true);
  expect(typedInFull("model", list[0], false)).toBe(true);
});
it("one you moved to yourself is the one", () => expect(typedInFull("mcp", list[0], true)).toBe(false));
it("other names count", () => expect(matchCommands(list, "cos").map((x) => x.name)).toEqual(["usage"]));

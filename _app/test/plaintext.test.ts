// List previews: markdown taken out, words (and the underscores in them) kept.
import { expect, it } from "vitest";
import { plainText } from "../src/main/index/parse";

it("keeps underscores inside words and code", () => {
  expect(plainText("The API sends a `utc_offset_seconds` for each city")).toBe("The API sends a utc_offset_seconds for each city");
  expect(plainText("snake_case_name, my_file.ts and 1_000")).toBe("snake_case_name, my_file.ts and 1_000");
  // A bare dunder in prose reads as bold, as markdown shows it; in backticks it stays.
  expect(plainText("the __init__ method, `__init__` too")).toBe("the init method, __init__ too");
  expect(plainText("__init__.py, _private and path/_internal/x")).toBe("__init__.py, _private and path/_internal/x");
  expect(plainText("e\u0301_x stays")).toBe("e\u0301_x stays");
});

it("takes emphasis, quotes, rules and lists out", () => {
  expect(plainText("this is _really_ and __very__ **bold** > not quote")).toBe("this is really and very bold > not quote");
  expect(plainText("> > nested quote\n- item\n1. step\n___\nend")).toBe("nested quote item step end");
});

it("stays quick on long runs", () => {
  const t0 = performance.now();
  plainText(`a${"_".repeat(50_000)}b`);
  plainText(" \n".repeat(50_000));
  plainText("_x ".repeat(20_000));
  expect(performance.now() - t0).toBeLessThan(1500);
});

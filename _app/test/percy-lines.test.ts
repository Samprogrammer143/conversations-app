import { expect, it } from "vitest";
import { spoken } from "../src/percy/messages.ts";

const names = { a: "Checkout page" };
const say = (text: string, more: object = { chat: "a" }) => {
  const { title, text: t } = spoken({ id: "1", text, tone: "info", ...more }, names);
  return [title, t];
};
it("a line is split into the chat it is about and what about it", () => {
  expect(say("“Checkout page” stopped at Claude’s limit.")).toEqual(["Checkout page", "Stopped at Claude’s limit."]);
  expect(say("“Checkout page” is done.")).toEqual(["Checkout page", "Done."]);
  expect(say("“Checkout page” isn’t finished: it stopped")).toEqual(["Checkout page", "Isn’t finished: it stopped"]);
  expect(say("“Checkout page” is not done.")).toEqual(["Checkout page", "Is not done."]);
  expect(say("Checkout page: wants a yes.")).toEqual(["Checkout page", "Wants a yes."]);
  expect(say("Checkout pages are slow.")).toEqual(["Checkout page", "Checkout pages are slow."]);
  expect(say("You said you’d ask the host.")).toEqual(["Checkout page", "You said you’d ask the host."]);
  expect(say("“Checkout page”")).toEqual(["Checkout page", "“Checkout page”"]);
  expect(say("Anna answered.", { app: "Gmail" })).toEqual(["Gmail", "Anna answered."]);
  expect(say("The sync has stopped.", {})).toEqual([null, "The sync has stopped."]);
  expect(say("“Gone” is done.", { chat: "gone" })).toEqual([null, "“Gone” is done."]);
});

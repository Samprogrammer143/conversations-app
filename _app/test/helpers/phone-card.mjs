// "Allow this phone?" (renderer/features/PhoneAsk.tsx), answered as you would: its button is
// pressed whenever it shows. `said` keeps what each card said; `answer` is what is pressed next.
export function answerPhones(win, { shot } = {}) {
  const me = { said: [], answer: true, stop: () => clearInterval(t) };
  let busy = false;
  const t = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      const card = win.locator(".phone-ask");
      if (!(await card.count())) return;
      if (shot && !me.said.length) await win.waitForTimeout(500), await win.screenshot({ path: shot });
      const code = await card.locator(".code").getAttribute("aria-label");
      me.said.push(`${await card.innerText()}\n${code}`);
      await card.getByRole("button", { name: me.answer ? "Allow" : "Don’t allow", exact: true }).click();
      await card.waitFor({ state: "detached" });
    } catch {
      // (The window closed, or the card went.)
    } finally {
      busy = false;
    }
  }, 200);
  t.unref?.();
  return me;
}

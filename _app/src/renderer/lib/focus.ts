/** A sheet has closed: the keyboard goes back to where it was, unless another sheet has taken its place (then it stays in that one). */
export function giveBackFocus(before: HTMLElement | null) {
  requestAnimationFrame(() => {
    const open = [...document.querySelectorAll("[aria-modal=true]")].at(-1);
    if (before?.isConnected && (!open || open.contains(before))) before.focus();
  });
}

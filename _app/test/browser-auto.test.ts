// What asks even on Auto (Figma A1 "Still asks on Auto"): the words on what's clicked, the page's
// address, and leaving the site. Everything else goes ahead on a site the model may act on.
import { describe, expect, it } from "vitest";
import { heldOnAuto } from "../src/main/browser/pane";

const page = "https://example.com/products/42";

describe("held on Auto", () => {
  it("lets ordinary clicks go ahead", () => {
    for (const name of ["Show details", "Next page", "Search", "Filters", "Campaigns", ""]) expect(heldOnAuto(name, page, "")).toBeNull();
    expect(heldOnAuto("More", page, "https://example.com/products/43")).toBeNull();
  });

  it("holds paying, deleting, sending, confirming and downloading", () => {
    expect(heldOnAuto("Pay now", page, "")).toMatch(/pays/);
    expect(heldOnAuto("Upgrade to Basic", page, "")).toMatch(/pays/);
    expect(heldOnAuto("Delete campaign", page, "")).toMatch(/deletes/);
    expect(heldOnAuto("Send", page, "")).toMatch(/sends/);
    expect(heldOnAuto("Confirm", page, "")).toMatch(/confirms/);
    expect(heldOnAuto("Download CSV", page, "")).toMatch(/downloads/);
    expect(heldOnAuto("Sign out", page, "")).toMatch(/account/);
  });

  it("holds anything on a payment, account or compose page, and anything that leaves the site", () => {
    expect(heldOnAuto("Continue", "https://shop.example.com/checkout/step-2", "")).toMatch(/payments/);
    expect(heldOnAuto("Save", "https://example.com/settings/profile", "")).toMatch(/account/);
    expect(heldOnAuto("Next", page, "https://other.example.org/")).toMatch(/leaves the site/);
    expect(heldOnAuto("Next", page, "not a url")).toMatch(/leaves the site/);
  });
});

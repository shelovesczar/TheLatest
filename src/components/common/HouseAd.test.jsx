import { describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import AdBreak from "./AdBreak";
import HouseAd from "./HouseAd";
import { HOUSE_ADS } from "./HouseAd.ads";

describe("HouseAd", () => {
  it.each(HOUSE_ADS)("renders $id as a link to $to with inline SVG", (ad) => {
    const { container } = render(
      <MemoryRouter>
        <HouseAd ad={ad} />
      </MemoryRouter>,
    );
    const link = screen.getByRole("link", { name: ad.label });
    expect(link.getAttribute("href")).toBe(ad.to);
    expect(container.querySelector("svg")).not.toBeNull();
  });

  it.each(HOUSE_ADS)("gives $id a phone layout: crop width and a CTA bar", (ad) => {
    expect(ad.mobileWidth).toBeGreaterThan(300);
    expect(ad.mobileWidth).toBeLessThan(970);
    expect(ad.cta).toMatch(/\S/);
    const { container } = render(
      <MemoryRouter>
        <HouseAd ad={ad} />
      </MemoryRouter>,
    );
    const cta = container.querySelector(".house-ad-cta");
    expect(cta.textContent).toContain(ad.cta);
    // The link's aria-label already names the CTA; the bar must not repeat it.
    expect(cta.getAttribute("aria-hidden")).toBe("true");
    const link = container.querySelector(".house-ad");
    expect(link.style.getPropertyValue("--house-ad-mobile-ratio")).toBe(`${ad.mobileWidth} / 90`);
  });

  it("animates the flow and all-angles banners", () => {
    const byId = Object.fromEntries(HOUSE_ADS.map((ad) => [ad.id, ad.svg]));
    expect(byId.flow).toMatch(/@keyframes/);
    expect(byId["all-angles"]).toMatch(/@keyframes/);
    expect(byId["all-in-one-place"]).toBeUndefined();
  });

  it.each(HOUSE_ADS)("pins $id to the slot that names it", (ad) => {
    const { container } = render(
      <MemoryRouter>
        <AdBreak slot="section-break" houseAd={ad.id} />
      </MemoryRouter>,
    );
    expect(container.querySelector(`[data-house-ad="${ad.id}"]`)).not.toBeNull();
  });

  it("does not rotate house ads over time", () => {
    vi.useFakeTimers();
    try {
      const { container } = render(
        <MemoryRouter>
          <AdBreak slot="home-feed-inline" houseAd="heard" />
        </MemoryRouter>,
      );
      act(() => vi.advanceTimersByTime(60000));
      expect(container.querySelector("[data-house-ad]").dataset.houseAd).toBe("heard");
    } finally {
      vi.useRealTimers();
    }
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import SummaryRailAd, { SUMMARY_RAIL_ROTATE_MS } from "./SummaryRailAd";
import { SUMMARY_RAIL_PROMOS } from "./SummaryRailAd.promos";

const renderRail = (props = {}) =>
  render(
    <MemoryRouter>
      <SummaryRailAd {...props} />
    </MemoryRouter>,
  );

const currentPromo = (container) => container.querySelector(".sra").dataset.promo;

const mockReducedMotion = (matches) => {
  window.matchMedia = vi.fn().mockImplementation((query) => ({
    matches: matches && query.includes("reduce"),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
};

describe("SummaryRailAd", () => {
  const originalMatchMedia = window.matchMedia;

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
    vi.useRealTimers();
  });

  it.each(SUMMARY_RAIL_PROMOS.map((promo, index) => [promo, index]))(
    "links the %s promo to its feature page",
    (promo, index) => {
      renderRail({ startIndex: index });
      const link = screen.getByRole("link", { name: new RegExp(promo.cta, "i") });
      expect(link.getAttribute("href")).toBe(promo.to);
    },
  );

  it("only links inside the site (no placeholder advertisers)", () => {
    for (const promo of SUMMARY_RAIL_PROMOS) expect(promo.to).toMatch(/^\/[a-z]/);
  });

  it("switches promos with the dots", () => {
    const { container } = renderRail();
    fireEvent.click(screen.getByRole("button", { name: "Show promotion 3 of 4" }));
    expect(currentPromo(container)).toBe(SUMMARY_RAIL_PROMOS[2].id);
    expect(
      screen.getByRole("button", { name: "Show promotion 3 of 4" }).getAttribute("aria-pressed"),
    ).toBe("true");
  });

  it("rotates on a timer and pauses while hovered", () => {
    mockReducedMotion(false);
    vi.useFakeTimers();
    const { container } = renderRail();
    act(() => vi.advanceTimersByTime(SUMMARY_RAIL_ROTATE_MS));
    expect(currentPromo(container)).toBe(SUMMARY_RAIL_PROMOS[1].id);

    fireEvent.mouseEnter(container.querySelector(".sra"));
    act(() => vi.advanceTimersByTime(SUMMARY_RAIL_ROTATE_MS * 3));
    expect(currentPromo(container)).toBe(SUMMARY_RAIL_PROMOS[1].id);
  });

  it("does not rotate for reduced-motion users", () => {
    mockReducedMotion(true);
    vi.useFakeTimers();
    const { container } = renderRail();
    act(() => vi.advanceTimersByTime(SUMMARY_RAIL_ROTATE_MS * 3));
    expect(currentPromo(container)).toBe(SUMMARY_RAIL_PROMOS[0].id);
  });

  it("wraps any start index into range", () => {
    const { container } = renderRail({ startIndex: 4 * 7 + 2 });
    expect(currentPromo(container)).toBe(SUMMARY_RAIL_PROMOS[2].id);
  });
});

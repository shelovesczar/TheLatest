import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const current = {
  headline: "Current briefing headline",
  summary: "Current briefing text.",
  provider: "Claude",
  timestamp: new Date().toISOString(),
  sources: ["NPR"],
};

vi.mock("../../services/aiService", () => ({
  generateAISummary: vi.fn(),
  getCachedSummary: vi.fn(() => null),
  cacheSummary: vi.fn(),
  getSharedSummary: vi.fn(async () => current),
  persistSharedSummary: vi.fn(),
  getSummaryHistory: vi.fn(async () => [
    current,
    {
      headline: "An earlier headline",
      summary: "What happened an hour ago.",
      timestamp: new Date(Date.now() - 3600 * 1000).toISOString(),
    },
  ]),
}));

vi.mock("../../context/SearchContext", () => ({
  useSearch: () => ({ topic: "", hasActiveTopic: false }),
}));

const ai = await import("../../services/aiService");
const { default: AISummary } = await import("./AISummary");

describe("AISummary earlier briefings", () => {
  beforeEach(() => vi.clearAllMocks());

  it("says the summary updates every hour", async () => {
    render(<AISummary category="tech" categoryTitle="Tech" />, { wrapper: MemoryRouter });
    expect(await screen.findByText("Updates every hour")).toBeTruthy();
  });

  it("loads history only when opened, and hides the briefing already on screen", async () => {
    render(<AISummary category="tech" categoryTitle="Tech" />, { wrapper: MemoryRouter });
    await screen.findByText("Current briefing headline");
    expect(ai.getSummaryHistory).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Earlier briefings" }));
    const earlier = await screen.findByText("An earlier headline");
    expect(ai.getSummaryHistory).toHaveBeenCalledWith({ topic: "", category: "tech" });
    expect(screen.getAllByText("Current briefing headline")).toHaveLength(1);

    fireEvent.click(earlier);
    expect(screen.getByText("What happened an hour ago.")).toBeTruthy();
  });
});

describe("AISummary ad rail", () => {
  const promoCount = () =>
    screen.getAllByRole("button", { name: /^Show promotion/ }).length;

  it("shows all four promos on political pages", async () => {
    render(<AISummary category="politics" categoryTitle="Politics" />, { wrapper: MemoryRouter });
    await screen.findByText("Current briefing headline");
    expect(promoCount()).toBe(4);
  });

  it("leaves out The Compass promo where the Compass is switched off", async () => {
    const { container } = render(<AISummary category="tech" categoryTitle="Tech" />, {
      wrapper: MemoryRouter,
    });
    await screen.findByText("Current briefing headline");
    expect(promoCount()).toBe(3);
    expect(container.querySelector('[data-promo="compass"]')).toBeNull();
  });
});

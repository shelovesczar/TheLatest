import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import TopStoriesFeed from "./TopStoriesFeed";

let runId = 0;
let compassRequests;

// Each test gets its own story URLs so the session score cache in
// compassService never leaks between tests.
function makeStory(slug, source, extra = {}) {
  return {
    title: `${source} headline about ${slug}`,
    description: `Summary from ${source} about ${slug}.`,
    source,
    url: `https://example.com/${runId}/${slug}`,
    publishedAt: new Date(Date.now() - 5 * 60000).toISOString(),
    ...extra,
  };
}

function mockFetch(scoreFor) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url, options = {}) => {
      if (String(url).includes("/compass")) {
        const { items } = JSON.parse(options.body);
        compassRequests.push(items);
        const scores = {};
        for (const item of items) {
          const score = scoreFor(item);
          if (score) scores[item.id] = score;
        }
        return { ok: true, json: async () => ({ scores }) };
      }
      return { ok: true, json: async () => ({ sources: [] }) };
    }),
  );
}

function renderFeed({ topStories = [], storyClusters = [] } = {}) {
  return render(
    <MemoryRouter>
      <TopStoriesFeed loading={false} topStories={topStories} storyClusters={storyClusters} />
    </MemoryRouter>,
  );
}

function buildCompassFixture() {
  const npr = makeStory("budget", "NPR");
  const fox = makeStory("budget", "Fox News");
  const reuters = makeStory("markets", "Reuters");
  return {
    npr,
    fox,
    reuters,
    props: {
      topStories: [reuters],
      storyClusters: [{ id: `cluster-${runId}`, sources: [npr, fox] }],
    },
  };
}

beforeEach(() => {
  runId += 1;
  compassRequests = [];
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("TopStoriesFeed", () => {
  it("shows clusters as Side-by-Side groups with no Compass meter until it is switched on", () => {
    mockFetch(() => null);
    renderFeed(buildCompassFixture().props);

    expect(screen.getByText(/Side-by-Side · 2 sources/)).toBeTruthy();
    expect(
      screen.getByRole("switch", { name: /The Compass/ }).getAttribute("aria-checked"),
    ).toBe("false");
    expect(screen.queryByText(/How we rated this/)).toBeNull();
    expect(compassRequests).toHaveLength(0);
  });

  it("rates stories when switched on and labels how each rating was made", async () => {
    const user = userEvent.setup();
    const { npr, reuters, props } = buildCompassFixture();
    mockFetch((item) => {
      if (item.id === npr.url) {
        return { lean: "lean_left", confidence: "medium", why: "Leads with advocates' view.", flagged: false };
      }
      if (item.id === reuters.url) {
        return { lean: "unknown", confidence: "low", why: "Markets story.", flagged: false };
      }
      return null;
    });
    renderFeed(props);

    await user.click(screen.getByRole("switch", { name: /The Compass/ }));

    expect(await screen.findByText("AI estimate · medium confidence")).toBeTruthy();
    expect(screen.getByText("“Leads with advocates' view.”")).toBeTruthy();
    // Reuters' low-confidence estimate is not shown; our source list is used instead.
    expect(screen.getByText("From our source list · outlet rating")).toBeTruthy();
    expect(compassRequests).toHaveLength(1);
    expect(compassRequests[0].map((item) => item.outletLean).sort()).toEqual([
      "center",
      "lean_left",
      "lean_right",
    ]);
  });

  it("summarizes coverage across the group and flags the missing side", async () => {
    const user = userEvent.setup();
    const fixture = buildCompassFixture();
    mockFetch(() => null);
    renderFeed(fixture.props);

    await user.click(screen.getByRole("switch", { name: /The Compass/ }));

    expect(await screen.findByText("2 outlets: 1 Left · 1 Right")).toBeTruthy();
    expect(screen.getByText("No center outlets in this coverage yet")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Compare coverage" }));
    const comparison = screen.getByRole("list");
    expect(within(comparison).getByText(fixture.fox.title)).toBeTruthy();
  });

  it("filters by lean once the Compass is on, without skewing the coverage summary", async () => {
    const user = userEvent.setup();
    const fixture = buildCompassFixture();
    mockFetch(() => null);
    renderFeed(fixture.props);

    await user.click(screen.getByRole("switch", { name: /The Compass/ }));
    await user.click(await screen.findByRole("button", { name: "Conservative" }));

    expect(screen.queryByText(fixture.reuters.title)).toBeNull();
    expect(screen.queryByText(fixture.npr.title)).toBeNull();
    expect(screen.getByText(fixture.fox.title)).toBeTruthy();
    expect(screen.getByText("2 outlets: 1 Left · 1 Right")).toBeTruthy();
  });

  it("filters to one outlet when its name is clicked", async () => {
    const user = userEvent.setup();
    const fixture = buildCompassFixture();
    mockFetch(() => null);
    renderFeed(fixture.props);

    await user.click(screen.getByRole("button", { name: "Reuters" }));

    expect(screen.getByRole("combobox").value).toBe("Reuters");
    expect(screen.queryByText(/Side-by-Side/)).toBeNull();
    expect(screen.getByText(fixture.reuters.title)).toBeTruthy();
  });

  it("does not retry in a loop when the Compass request fails", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(async (url) =>
      String(url).includes("/compass")
        ? { ok: false, json: async () => ({ error: "boom" }) }
        : { ok: true, json: async () => ({ sources: [] }) },
    );
    vi.stubGlobal("fetch", fetchMock);
    renderFeed(buildCompassFixture().props);

    await user.click(screen.getByRole("switch", { name: /The Compass/ }));

    expect(await screen.findByText(/couldn't analyze some stories/)).toBeTruthy();
    await waitFor(() =>
      expect(screen.queryByText(/The Compass is analyzing this story/)).toBeNull(),
    );
    const compassCalls = fetchMock.mock.calls.filter(([url]) => String(url).includes("/compass"));
    expect(compassCalls).toHaveLength(1);
  });

  it("pages the feed eight items at a time", async () => {
    const user = userEvent.setup();
    mockFetch(() => null);
    const stories = Array.from({ length: 10 }, (_, index) =>
      makeStory(`story-${index}`, "Reuters", {
        publishedAt: new Date(Date.now() - index * 60000).toISOString(),
      }),
    );
    renderFeed({ topStories: stories });

    expect(screen.getAllByRole("article")).toHaveLength(8);
    await user.click(screen.getByRole("button", { name: "Show 2 more stories" }));
    expect(screen.getAllByRole("article")).toHaveLength(10);
    expect(screen.getByText("You’re all caught up.")).toBeTruthy();
  });
});

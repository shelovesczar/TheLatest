// Scheduled every 10 minutes (netlify.toml). Writes Claude's AI briefing for
// menu categories and sub-pages ahead of visitors, so the summary at the top
// of every page is a real, on-topic briefing instead of the placeholder.
//
// Each run picks the sections whose saved summary is missing, a placeholder,
// or older than two hours — placeholders first, then oldest — and writes up
// to SECTION_SUMMARIES_PER_RUN of them in parallel (default 4). At 4 per run,
// six runs an hour cover all 44 sections about every two hours.
// Cost: one Claude call per summary written (~24 an hour at the default).
// Set SECTION_SUMMARIES_PER_RUN=0 to turn this off.

const { jsonHeaders, requireAdminAccess } = require("./adminAccess");
const { listSections } = require("./section-config.cjs");
const { isScheduledInvocation } = require("./warmSections.cjs");

const RUN_BUDGET_MS = 25 * 1000;
const SUMMARY_STALE_MS = 2 * 60 * 60 * 1000;

const summariesPerRun = () => {
  const configured = parseInt(process.env.SECTION_SUMMARIES_PER_RUN || "", 10);
  return Number.isFinite(configured) && configured >= 0 ? configured : 4;
};

async function pickSectionsToSummarize(limit) {
  const { readSectionSummaryStatus } = require("./sharedSummary.cjs");
  const statuses = await Promise.all(
    listSections().map(async (section) => ({
      slug: section.slug,
      status: await readSectionSummaryStatus(section.slug).catch(() => null),
    })),
  );

  return statuses
    .map(({ slug, status }) => {
      const timestamp = Date.parse(status?.timestamp || "");
      const age = Number.isFinite(timestamp) ? Date.now() - timestamp : Infinity;
      const placeholder = !status || status.isFallback;
      return { slug, age, placeholder, due: placeholder || age > SUMMARY_STALE_MS };
    })
    .filter((entry) => entry.due)
    .sort((a, b) => Number(b.placeholder) - Number(a.placeholder) || b.age - a.age)
    .slice(0, limit);
}

async function runWarmSectionSummaries() {
  const limit = summariesPerRun();
  if (limit === 0) return { written: [], disabled: true };
  const deadline = Date.now() + RUN_BUDGET_MS;
  const { writeSummaryAhead } = require("./sharedSummary.cjs");

  const picks = await pickSectionsToSummarize(limit);
  const timeoutMs = Math.max(5000, Math.min(20000, deadline - Date.now() - 1500));
  const written = await Promise.all(
    picks.map((pick) =>
      writeSummaryAhead({ category: pick.slug }, { timeoutMs })
        .then((result) => `${pick.slug}:${result ? "ok" : "skipped"}`)
        .catch((error) => `${pick.slug}:failed(${error.message})`),
    ),
  );
  return { written, timestamp: new Date().toISOString() };
}

exports.runWarmSectionSummaries = runWarmSectionSummaries;

exports.handler = async (event = {}) => {
  if (!isScheduledInvocation(event)) {
    const access = await requireAdminAccess(event);
    if (access.response) return access.response;
  }
  const payload = await runWarmSectionSummaries();
  console.log(`[warmSectionSummaries] ${payload.written?.join(" ") || "nothing due"}`);
  return { statusCode: 200, headers: jsonHeaders(), body: JSON.stringify(payload) };
};

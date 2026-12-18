// Scheduled every 10 minutes (netlify.toml). Keeps every section's saved
// headlines, opinions, videos and podcasts fresh, so no visitor waits on a
// cold fetch. (AI summaries for sections: warmSectionSummaries.cjs.)
//
// Scheduled functions are stopped at 30 seconds, so each run refreshes the
// next few sections in a rotation (cursor saved in Blobs) until its time
// budget is used. With ~6 sections a run, all 44 refresh about once an hour.

const { getJson, setJson, STORE_NAMES } = require("./blobStore");
const { jsonHeaders, requireAdminAccess } = require("./adminAccess");
const { listSections } = require("./section-config.cjs");
const { getSectionFeed, TYPES } = require("./section-feed-core.cjs");

const RUN_BUDGET_MS = 25 * 1000;
const SECTION_BUDGET_MS = 9 * 1000; // don't start a section with less left
const CURSOR_KEY = "warm-sections/cursor";


async function warmNextSections(deadline) {
  const sections = listSections();
  const cursorRecord = await getJson(STORE_NAMES.rateLimits, CURSOR_KEY).catch(() => null);
  let cursor = Number(cursorRecord?.cursor) || 0;
  const warmed = [];

  while (Date.now() + SECTION_BUDGET_MS < deadline && warmed.length < sections.length) {
    const section = sections[cursor % sections.length];
    cursor += 1;
    const remaining = Math.max(3000, deadline - Date.now() - 2000);
    const results = await Promise.all(
      TYPES.map((type) =>
        getSectionFeed(section.slug, type, { forceRefresh: true, deadlineMs: Math.min(8000, remaining) })
          .then((payload) => `${type}=${payload.count}${payload.stale ? "(saved)" : ""}`)
          .catch((error) => `${type}=error:${error.message}`),
      ),
    );
    warmed.push(`${section.slug}[${results.join(",")}]`);
  }

  await setJson(STORE_NAMES.rateLimits, CURSOR_KEY, {
    cursor: cursor % sections.length,
    timestamp: new Date().toISOString(),
  }).catch(() => {});
  return warmed;
}


async function runWarmSections() {
  const sections = await warmNextSections(Date.now() + RUN_BUDGET_MS);
  return { warmed: true, timestamp: new Date().toISOString(), sections };
}

function isScheduledInvocation(event = {}) {
  const headerNames = Object.keys(event.headers || {});
  const name = headerNames.find((key) => key.toLowerCase() === "x-nf-event");
  return name ? String(event.headers[name]).toLowerCase() === "schedule" : false;
}

exports.runWarmSections = runWarmSections;
exports.isScheduledInvocation = isScheduledInvocation;

exports.handler = async (event = {}) => {
  if (!isScheduledInvocation(event)) {
    const access = await requireAdminAccess(event);
    if (access.response) return access.response;
  }
  const payload = await runWarmSections();
  console.log(`[warmSections] ${payload.sections.join(" ")}`);
  return { statusCode: 200, headers: jsonHeaders(), body: JSON.stringify(payload) };
};

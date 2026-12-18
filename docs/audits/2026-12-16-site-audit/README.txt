SITE AUDIT AND SOURCE CURATION, 12/16/2026 - 12/17/2026

Evidence for section G of PROJECT_WORK_SUMMARY.txt: the audit of our site against Jeff Hall's "THE LATEST website: fix list for interns" (Dec 16, 2026), and the curated sources built to fix it. Section G lists every file here with its date and time (Pacific, UTC-08:00).

scripts/    one-off scripts used for the audit, the feed checks and the merge
curation/   one source list per menu, as researched and checked on 12/16-12/17
results/    production audit output (pass 1, pass 2 log) and the 12/17 local check of all 44 pages

The scripts were run from a temporary session folder, so the paths written inside them point there. To re-run one, change those paths. For example:
  node scripts/section-smoke.cjs <repo>/netlify/functions congress,golf news,videos
  node scripts/prod-audit.mjs <repo> out.json 2 1
The live source list the site uses is netlify/functions/section-sources.json; the files in curation/ are the inputs it was built from.

# Testing Rewind

**Without being at the place** — open the app, scroll to *Not at the place? Test mode*, pick a spot
(e.g. Pike Place Market), then either *Use newest archive photo as view* or *Use my photo*. GPS is
spoofed to that spot and the chosen picture stands in for the camera; everything else (timeline,
swipe, radius, vintage) works as in the field.

**Automated** — `node test/run.mjs` (needs `npm i -D playwright && npx playwright install chromium`).
It serves the repo locally, replaces `data/seattle.json` with `test/fixtures/seattle-sample.json`
and every Commons image with a labelled placeholder, and drives both modes. Screenshots land in
`test/last-*.png`.

# Amanda feedback patch — v0.2.1

## Changes

- `lib/ioda-core.js`: retain null samples (including all-null signals), distinguish zero from missing; plot gaps, report missing sample counts, and do not use null to establish recovery. Numeric zeros remain valid for drop detection. Cross-country checks run only for Active Probing candidates; unrelated BGP/Google events do not enter the count. A widespread probing-only candidate is flagged for review; independent signals are preserved. New minima are not excluded solely because many countries dropped together.
- `index.html`: signal color families now follow IODA's published convention (green BGP, blue probing, orange telescope, purple Google; exact shades are illustrative); table uses 100% reference, observed minimum and end percentage. Missing end observations display as unavailable. Chart shows the actual normalization window and missing-data behavior. Saved analyses show a version warning.
- `lib/ioda-core.js` / `prompts/`: readable summary dates and deterministic local times using IANA zone.tab for single-zone countries; UTC stays canonical, local time omitted for multi-zone countries/ASNs/regions. AI instructions forbid invented conversions, treating missing as zero, or treating coincident drops as proof of a glitch.
- `tests/amanda-feedback.test.cjs`: ten offline regression tests, using synthetic IODA-format samples and a mocked API. Run `npm test` (Node 18+).

## Run locally

From the extracted project directory:

```bash
npm test
npm run serve
```

Open http://localhost:8000. Run a live query for Turkmenistan spanning November 18, 2026. Compare the result with the official IODA dashboard. `npm run validate` requires network access and overwrites the stored reference case results and validation report; keep the original snapshots under version control.

## Remaining validation / decisions

- Live IODA API could not be reached from the patch environment. The actual Turkmenistan and ASN 37518 cases, all five historical references, and browser rendering need live confirmation. The offline tests and JS syntax checks passed; the previous 18/18 report is historical and must not be claimed as a result for this patch. The old Guam `minNotNear` check was designed around automatically suppressing an observed minimum; review that expectation with Amanda before changing it. The patch intentionally keeps minima unless independent evidence establishes a measurement fault.
- The Studio retains its existing detector baseline (median of seven days before the selected window, falling back to window median; Google uses per-sample forecast when available). This is now explicitly documented, but it is not claimed to match the official IODA dashboard. Verify Telescope raw/normalized values against the official chart for the identical window; determine whether an alternative normalization should be added. The current chart caps display at 125%, with a warning if clipped. Exact official hex values have not been verified.
- A missing BGP/Google sample is a data-quality issue, not proof of an IODA-side fault; the UI reports missing observations separately from numeric drop candidates. A possible probing artifact requires independent review; the 20-country heuristic is inherited, not validated as a universal threshold.
- The timezone map intentionally omits multi-zone countries and ASN/region queries. Add a user-controlled timezone selection if needed. Update bundled timezone mappings as IANA changes.
- Saved examples preserve historical results and are explicitly marked; regenerate them after live validation. The older validation report and README case study are historical descriptions, not current claims.
- Deferred: duplicate/overlap notes by distinct ASN, official logo asset/approval, country-picker redesign, and journalist usability evaluation.

Official IODA color references: https://ioda.inetintel.cc.gatech.edu/reports/technical-multi-stakeholder-report-on-internet-shutdowns-the-case-of-iran-amid-autumn-2022-protests/ ; dashboard normalization context: https://ioda.inetintel.cc.gatech.edu/reports/ioda-markup/


## v0.2.2 consolidated follow-up
- Embedded supplied logo, clarified reference/forecast labels, added readable dates to candidate and signal tables.
- Separate peak-scaled display mode from historical-normal detector; removed fixed 125% clipping. No change to detection thresholds or measured minima.
- Deduplicate related ASN summaries by code and flag multi-ASN windows in table, brief, packet and CSV. These are candidate overlaps, not confirmed duplicates.
- Remove speculative causal interpretations and add prompt/audit safeguards.
- 14 offline tests pass. Browser navigation was blocked by the execution environment, so rendering and new live API behavior require local verification. Earlier user-provided Turkmenistan run validates v0.2.1, not v0.2.2.

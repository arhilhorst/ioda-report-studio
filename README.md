# IODA Report Studio — Fall 2026 final release (v0.3.0)

Georgia Tech VIP IODA · Subteam 2 · AI-assisted documentation and public reporting

A static, evidence-first research prototype that converts IODA measurements into candidate outage timelines, a deterministic newsroom brief, audience-specific AI prompts, an evidence packet, a claim-audit prompt and an outage documentation CSV. It is not an official IODA publication or an automated source of confirmed causes or user-impact estimates.

## Run locally

Requirements: Node.js 18+ for CLI/tests; Python 3 for serving the browser UI. No npm dependencies are needed.

```sh
npm test
python -m http.server 8000
```

Open http://localhost:8000. On Windows use `py -m http.server 8000` if `python` is unavailable. For live analysis, enter a country name or code, region code, or ASN (with optional AS prefix), select a recent or custom UTC window, and click Analyse window. Saved cases work without the IODA API when served locally. The Markdown renderer uses optional CDN scripts; if unavailable, the draft is displayed as escaped plain text. AI calls are optional and depend on host capabilities; on a regular browser, copy the prompt into an AI tool and paste the draft back for audit.

## Demonstrate the project

1. Select TM (Turkmenistan), 17 Nov 2026 00:00 UTC to 25 Nov 2026 00:00 UTC.
2. Pick the multi-signal event on 18 Nov at 12:50 UTC. The user's v0.2.1 live run returned Active Probing 22% and Google 38% of reference, with observed recovery above thresholds by 14:00 UTC (17:50–19:00 local time). Other BGP-only candidates were classified as needs confirmation rather than glitches. This is prior-version evidence, not a new v0.3.0 live test.
3. Toggle selected-window peak versus historical normal. Observe Google daily cycles and Telescope without clipping; changing the graph does not change detection or brief values.
4. Read the signal evidence table, switch events, and inspect the generated brief, evidence packet, audience prompt, audit and CSV. Save outputs for the presentation.
5. If the live API is unavailable, select a saved historical case. Its original detector output is explicitly marked historical; do not use it as proof of current results.

## How it works

```mermaid
flowchart TD
 A[Entity and UTC dates] --> B[IODA API v2: raw signals, events, summaries]
 B --> C[Preserve numeric values and missing samples]
 C --> D[Historical baseline and drop detection]
 C --> V[Selected-window peak chart / historical normal chart]
 D --> E[Candidate grouping and probing-only coincidence check]
 B --> E
 E --> F[Structured evidence packet and source URLs]
 F --> G[Deterministic brief and documentation CSV]
 F --> H[Audience-specific LLM prompt]
 H --> I[AI draft]
 G --> J[Claim audit and human review]
 I --> J
```

- **BGP:** routing visibility; routing can remain normal when users experience disruption. **Active Probing:** reachability of measured address blocks. **Telescope:** unsolicited background traffic, often noisy. **Google:** observed Google Search usage; it can vary with daily cycles or service-specific blocking. None is a count of people offline.
- Detection compares observations with a 7-day median before the selected window (window median fallback if fewer than 12 previous observed samples). For Google, a time-specific IODA SARIMA forecast and threshold are used if available; otherwise the median method is used. Missing forecast observations are not treated as zero. The actual reference is shown in evidence.
- Median detection threshold combines a relative drop (BGP 3%, Active Probing 10%, Telescope 40%, Google fallback 30%) with robust deviations below median (4 scaled MAD for BGP/probing/Google fallback; 3 for Telescope). Google forecast detection requires both below the forecast threshold and at least 30% below forecast. Minimum segment duration 20 minutes or one sample step, whichever is greater. Up to two observed non-drop samples may be tolerated between drops; missing observations do not prove recovery. Candidate segments within 30 minutes are grouped. These are Studio research heuristics, not universal IODA rules.
- Multiple qualifying signals including BGP or Active Probing receive the multi-signal outage-candidate label; other cases need confirmation. Only Active Probing candidates undergo cross-country matching, for up to six highest-ranked eligible candidates. Twenty or more other-country alerts within ±20 minutes flag possible measurement issues, not proof. BGP/Google numeric zero is a valid measurement; null means missing. Related ASN and regional summaries are bounded (up to eight each); concurrent distinct ASN alerts are potential overlaps, not confirmed duplicate incidents. Widespread BGP changes may also reflect geolocation updates; corroboration is needed.
- Chart modes are intentionally separate. The selected-window peak display divides each raw observed value by the maximum of that signal in the selected interval; all-zero series have no meaningful positive reference. Historical-normal mode uses detection ratios and an expanding axis. The peak view is not claimed to be an exact replica of official IODA normalization. Evidence-table percentages always refer to the detector's reference, not peak scaling or people affected.
- Source IDs: S1 raw signals; S2 outage events; S3 dashboard; S4 probing comparison if available; S5 ASN summaries; S6 region summaries; S7 severity summary. E1+ are claims and URLs supplied by a user; they require independent verification. A failed alert endpoint returns unknown, not no alerts. UTC is canonical; local time is calculated for mapped single-time-zone countries, omitted where ambiguous.

## Validation and reproducibility

```sh
npm test
npm run validate
npm run validate -- AF-2025-09-29
npm run report -- --type country --code TM --from 2026-11-17T00:00Z --until 2026-11-25T00:00Z
```

`npm test` runs 18 offline regression tests, including synthetic/mocked API behavior and compatibility of all five historical result snapshots. See `data/validation/final-offline-tests.txt`. The CLI validation requires live IODA access; it writes `data/validation/current-validation-report.md` and `data/validation/current-cases/`, leaving prior cases intact unless `--update-cases` is explicitly passed. One legacy Guam exclusion test is reported as not applicable under the new evidence-preserving policy; other expectations remain unchanged. A nonzero exit indicates failed checks (or an API error). The earlier validation reports are historical only.

Final-version live API and browser navigation were blocked in the review environment. Recheck the Turkmenistan window on localhost, both chart modes, notes, and source links before merging. See `docs/FINAL-HANDOFF.md` for the complete validation record, feedback mapping, and Spring 2027 research plan.

## Repository layout

| Path | Role |
|---|---|
| index.html | Browser UI, embedded IODA logo, charts, tables, exports |
| lib/ioda-core.js | Shared API client, detector, chart data, evidence and report generators |
| prompts/ | Writer, claim auditor, audience profiles |
| cli/report.mjs | CLI export of result, packet, report, prompt and CSV |
| cli/validate.mjs | Live historical case validation |
| tests/ | Offline regression tests |
| data/cases/ | Five historical raw-data/result snapshots |
| data/reference_cases.json | Historical reference claims and validation checks |
| data/validation/ | Historical reports, final offline test record, future live results |
| docs/ | Final handoff, previous presentation decks and historical README/changelog |

Project website: https://arhilhorst.github.io/ioda-report-studio/  
Repository: https://github.com/arhilhorst/ioda-report-studio  
IODA dashboard: https://ioda.inetintel.cc.gatech.edu/  
IODA signal and UI background: https://ioda-dev.inetintel.cc.gatech.edu/reports/ioda-integrates-google-usage-data-and-adds-enhancements-to-the-user-interface/  
IODA time slicer: https://ioda.inetintel.cc.gatech.edu/reports/time_slicer/

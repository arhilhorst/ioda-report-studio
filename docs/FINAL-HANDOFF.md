# Fall 2026 final handoff · Report Studio v0.3.0

## Research goal and methods
Journalists need to convert network connectivity measurements into clear reports without confusing signal percentages with affected people, attributing causes without evidence, or treating missing measurements as outages. Our approach uses a deterministic evidence pipeline before any language model. The model receives measured facts, citations, explicit unknowns and audience instructions; a separate audit prompt and human reviewer check claims. The system diagram, API endpoints, algorithms and reproduction commands are in the root README. Earlier presentations and historical reference reports remain in this repository.

## Amanda feedback resolution
| Feedback | Implementation / evidence |
|---|---|
| Consistent signal colors | Green routing, blue probing, orange Telescope, purple Google; families match supplied official dashboard screenshots. Exact hex values not independently verified. |
| Telescope graph | Added selected-window peak scaling and unclipped historical-normal mode; retains raw measurements and explains denominator, noise, and missing values. Official exact formula and identical-window chart comparison remain research validation tasks. |
| Normalization horizon | Explicit seven-day pre-window baseline or selected-window fallback, plus Google forecast; chart caption identifies display scale. |
| BGP interpretation | Uses Amanda's requested statement about users losing connectivity even when BGP remains normal. |
| Null vs zero | Missing values remain gaps, numeric zeros remain measurements. No automatic glitch verdict solely from missingness or a global BGP/Google drop. |
| Same drop elsewhere | Only Active Probing is compared across countries; excludes the queried country, filters by datasource, and labels skipped/unavailable checks. |
| Global network drops and geolocation | BGP-only candidates remain unconfirmed; wording explains shared network events or geolocation changes as possibilities, not causes. |
| Signal table | Percent reference/minimum/end; no raw /24 counts in normal-level column; expected Google traffic described. |
| Readable dates/local time | Human-readable summary and evidence table, UTC plus local time for mapped single-zone countries. Multi-zone or ambiguous network/region omitted. |
| Overlapping ASNs | Same ASN entries deduplicated; distinct related ASN alerts flagged as potential overlaps, not merged or claimed to share a cause. |
| Logo | Supplied IODA logo embedded in header; confirm permission/branding approval before publication. |
| Journalist notes / inputs | Plain-language signal definitions, recent date shortcuts, country-name resolution, audience profiles, evidence-first prompts. Existing advanced inputs retained for researchers. |
| Source verification | Exact raw request URL, distinct evidence links when fetched, unknown alert status if failed, external claims require URL and human verification. Notes cleared on event change to prevent misattribution. |

## Validation evidence
- 18/18 automated offline tests passed for v0.3.0. Test record in `data/validation/final-offline-tests.txt`. Includes null vs zero, forecast behavior, missing recovery, 59-country mock events, Active Probing-only filtering, local time, peak chart, overlaps, country-name lookup, failed alert requests, sources, and all five stored historical results rendering through the core exporters. These are not 18 live historical checks.
- Earlier user-provided live v0.2.1 Turkmenistan output (Nov 30, 2026) for 17–25 Nov: four candidates; C1/C2/C4 needs confirmation; C3 multi-signal disruption on 18 Nov 12:50–14:00 UTC, probing 22%, Google 38%. Three missing BGP and 110 missing Telescope samples were reported separately from zeros. The user observed the color families and noisy Telescope plot. This supports the earlier detector change, not independent live validation of v0.3.0.
- Prior saved reference cases: Afghanistan, Iran, Haiti, Guam, Ireland control. Preserve as historical data. Rerun `npm run validate` on a network with IODA access. The old Guam test required suppressing a low reading from coincident probing drops; this conflicts with retaining measured data and is marked not applicable, not silently counted as pass.
- New release review: Node syntax checked, offline tests passed. Actual final-version web navigation and live API could not be verified from the execution environment. No claim of successful live final validation or journalist user study.

## Demo checklist (before final submission)
1. Run `npm test`; launch local server, hard refresh. Verify logo and both chart modes.
2. Run the Turkmenistan dates above. Confirm C3 timing and percentages, BGP-only candidates not labeled glitches, no cross-country count for BGP, and missing sample notes.
3. Compare official dashboard with exactly the same UTC window. Record both normalization methods, differences and any unavailable data. Keep chart scaling separate from report values.
4. Open another candidate/country after adding an outside note. Verify the note is not attached to the new event. Export Markdown, evidence packet and CSV. Copy newsroom or public audience prompt into an available AI model and audit its output. Check the original URLs manually.
5. Save screenshots and exported examples in the team workspace. If live service fails, use a historical case and disclose the snapshot version. Do not fabricate results.

## Five journalist interview questions (proposed)
1. What information do you need first when you learn about a possible internet disruption?
2. Which terms or numbers are confusing (normal level, BGP, reachability, outage score, etc.)?
3. Which evidence or source links would you need before publishing, and what evidence would you not trust?
4. Would you prefer a short initial brief, an explainer, or a detailed timeline? What would you remove?
5. How do you currently corroborate cause, geographic scope, user impact and recovery? Would the Studio reduce the work or introduce errors?

## Limitations and Spring 2027 problem statement
The research prototype cannot infer cause, intent, user counts or restoration of service solely from signal measurements. Historical baselines, daily cycles, low Telescope traffic, missing data, sampling resolution, bounded queries and geolocation updates can affect detections. The cross-country threshold is a heuristic, and concurrent ASN alerts are not proof of a common incident. Exact official normalization, branding approval, live validation of the final version, and journalist/model comparison remain unverified. No new AI model performance results or journalist interviews have been claimed.

Spring 2027 should evaluate whether the evidence-first workflow improves reporting accuracy and comprehension without increasing verification burden. Compare the same UTC windows and raw measurements with the official chart; inspect the official normalization implementation with the IODA team. Expand reference cases including known shared-network failures, geolocation changes and missing data controls. Evaluate detection precision/recall with labeled events. Compare at least two language models against the same frozen evidence packets using a claim-level rubric (unsupported claims, correct citations, timing, uncertainty and readability). Interview journalists using the five questions above and revise interface priorities. Add optional user-selected timezone for multi-zone countries; investigate accessible and simpler workflows. Obtain GitHub collaborator access, PACE access if needed for experiments, and approval from IODA before publication. Record each experiment with input window, source, model/version, prompt, output, rubric and reviewer.

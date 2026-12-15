# Phase 13: Research lab

Each study so far (P7-13, P8-22, P9-04..06) was a separate script with its findings written in planning files. Several say "re-run monthly", but nothing re-runs them. This phase makes research a repeatable, scheduled part of the app, with one honest page that lists what works on NEPSE and what doesn't.

**Needs:** Phase 10 (adjusted prices). Without them, new studies repeat the raw-price error.
**Effort:** about 8 days, then about 1 day per new study. **Milestone:** M13, "findings that stay true".

## 13.0 One harness, one registry
- [ ] **P13-01** `ai_engine/research/` package: a `Study` interface (`hypothesis`, `run(data) → monthly results`) and shared helpers:
  - monthly t-stat;
  - all shares vs the liquid half;
  - held-out last N months;
  - the dated cost model from P10-02;
  - a minimum n.

  Move `broker_research.py` and `manipulation_research.py` onto it with no change in results (a test compares the outputs).
- [ ] **P13-02** Table `research_runs (study_key, run_at, data_through, verdict: shown|not_shown|withdrawn, t_monthly, months_positive, n, payload)`. Verdicts follow the project rule: positive after costs, t ≥ 2 on monthly results, holding in the liquid half and the held-out months.
- [ ] **P13-03** Monthly schedule (1st, 22:00 NPT) re-runs every registered study in batches, within Horizon's memory limit. A verdict that **flips** notifies you, and any UI text that depends on the study shows "under review".
- [ ] **P13-04** `/research` page, "What works on NEPSE": one card per study with its hypothesis, verdict, t, months positive, n, the last run and a history sparkline. Written for a beginner: "This has worked in 14 of 20 months" rather than "t 2.3".

## 13.1 New studies (each one gated, and shown only if it passes)
- [ ] **P13-05** Book-closure and dividend cycle (from P11-15): the run-up before book closure and the move after, by sector and by dividend size.
- [ ] **P13-06** Seasonality: the month of the fiscal year (B.S.), the weeks around Dashain and Tihar, the weeks around the Nepal Rastra Bank monetary policy and quarterly report deadlines. Monthly verdicts only, because seasonal effects are easy to fool yourself with.
- [ ] **P13-07** Fundamentals, now that prices are adjusted: sector-relative P/E, EPS growth from quarterly reports (merolagani), dividend yield and price-to-book. Tested as filters on the existing quant ranking, not as new trading signals.
- [ ] **P13-08** Sector rotation: does last month's strongest sector keep leading? Tested on NEPSE's sub-indices, after costs.
- [ ] **P13-09** IPO listing behaviour: returns from the first trading day to 20 and 60 sessions, and how the first-day limit-up streak ends. This answers "should I sell my allotment early?" with numbers.
- [ ] **P13-10** Re-run of P9-05 (early entry on accumulation) each month as raw trades grow. If it passes, P9-15/P9-16 unblock.

## 13.2 Model hygiene
- [ ] **P13-11** Every score shown in the UI names the study and run it came from (a "why do we trust this?" link), so a withdrawn finding can't keep feeding a number.
- [ ] **P13-12** Live-vs-backtest drift for all paper accounts, not just setup odds (extends `stats/odds-drift`).

## Exit gate
- [ ] The two existing research scripts run in the harness with the same numbers as their saved reports.
- [ ] The monthly run completes unattended once, and `/research` shows every study with its verdict.
- [ ] At least three new studies have a written verdict, whether pass or fail.

## Risks
| Risk | Mitigation |
|---|---|
| Testing many ideas finds chance patterns | Monthly t, held-out months, liquid half; list every study, including failures |
| Monthly runs exhaust RAM (the host is usually near 16 GB) | Batches, one study at a time, CPU only, run at night |

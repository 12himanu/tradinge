# Phase 9: Broker intelligence

Pump-and-dump watch, early entry and quick exit from broker flows, and trading before announcements.

The user asked on 2026-12-01 for three things built on the Phase 8 floorsheet:
- analysis of pump-and-dump schemes from broker activity;
- early entry and quick exit;
- a check for insider trading.

**The user's decisions:**
- Keep raw trades for a year, and re-fetch the last 120 sessions.
- Buy signals must first be proven after costs, month by month, and then paper-traded. Warnings and exit alerts are defensive, so they need no gate.

**Honesty rules:**
- **A broker is not a person.** A broker trades for many clients. Nothing is called "insider trading" or "manipulation" as a fact.
- **Wording:** the app says "pump-like pattern" and "unusual buying before an announcement", always with the evidence and the caveat.
- **Where a case looks serious,** the text says how to report it to SEBON.

## 9.0 Data
- [x] **P9-01** `ImportFloorsheet::RAW_DAYS` 30 → 365 (2026-12-01). That is about 750k raw rows a month.
- [x] **P9-02** `market:floorsheet --backfill=120 --refetch-raw` re-imports sessions whose raw trades were pruned.
  - **Why it is safe:** the import is idempotent. Raw rows use insert-or-ignore, and the flows are replaced by the same totals.
  - **Run:** started 2026-12-01 07:30 UTC, detached. Log: `storage/logs/floorsheet-refetch.log`.
  - **Effect on the evening import:** it holds the `market:floorsheet` lock, so the evening import steps aside. The next evening's 5-session catch-up fills the gap.
  - **Indexes:** `(stock_id, session)` already exists, so no migration was needed.

## 9.1 Research first
**Script:** `ai-engine/scripts/manipulation_research.py`, the same shape as `broker_research.py`.

**Rules for every study:**
- verdicts are computed per calendar month;
- shares are split into all and the liquid half;
- costs are included wherever a trade is implied.

**Tasks:**
- [x] **P9-03** Pump lifecycle labels: accumulation, markup, distribution, collapse. Red flags come from raw trades:
  - same-broker crossing
  - circular pairs
  - buyer HHI
  - a markup with no news
  - thin turnover
- [x] **P9-04** Pump base rates over years of bars:
  - how often a collapse follows
  - the path afterwards
  - entering on day 1, 3 or 5 of a markup, after costs
- [x] **P9-05** Early entry and quick exit on broker accumulation.
  - **Gate:** positive after costs, t ≥ 2 on monthly results, holding in the liquid half and in the held-out later months.
- [x] **P9-06** Before-the-news event study:
  - abnormal return, abnormal volume and acc5 in sessions −10…−1;
  - compared against matched windows with no news.
- [x] **P9-07** Results recorded here and in `docs/planning/p9-research-2026-12-01.txt`.

### Results, 2026-12-01
**How to re-run:**
- Export the data with `\copy`: bars (ordinary shares, full history), the NEPSE index, flows, linked news and raw trades.
- Run `ai-engine/.venv/Scripts/python.exe -X utf8 scripts/manipulation_research.py --bars … --index … --flows … --news … --trades …`. It takes about 40 s.

**P9-04, pumps (bars since 2012, 1,043 markup events):**
- **Collapse rate:** within 20 sessions, 25% of markups fell to a close at least 20% under the run's high. On any day the rate is 13%, so a pump roughly doubles crash risk.
- **Riding the run:**
  - Buying on day 1 and holding 10 sessions lost 2.2% a month on average (t −3.0; 48 of 121 months positive).
  - Holding 5 sessions lost on every entry day.
  - This confirms 7.7 (limit-up chasing loses). The rule is: don't chase.
- **The first collapse test was wrong:** it compared against the run's final high, including highs set after the fall, and gave 48%. It was replaced by a running peak.

**P9-05, early entry and quick exit:** not shown, so no signal is built (9.4 stays unbuilt).
- **Trades:** 1,504, averaging −0.68% net, with a 34% win rate.
- **By month:** −0.75% a month (t −2.5; 1 of 7 months positive), and the liquid half is no better.
- **Held-out months (Oct–Nov):** +0.13%, which is not enough.
- **Exits:** "leaders sell" 683, stop 266, target 198, time 357.
- **Why the P8-22 edge did not carry over:** it was relative and gross, while costs are about 1.2% a round trip and the market was falling.
- Re-run monthly.

**P9-06, before the news (125 linked headlines, Aug–Nov 2026):**
- **Price:** no sign of buying ahead of news. The pre-10 abnormal return was −0.59% against +0.23% in matched control windows (Welch t −1.1).
- **Brokers:** acc5 the day before news sat at the share's own median (percentile 49; 20% in the top fifth, exactly chance).
- **Volume:** higher before dividend and AGM news (1.7–1.8×), which fits the announcement cycle (notices and book closure).
- **Caveat:** a small sample; re-run as news accrues.

**P9-03, red flags (17 sessions of raw trades so far):** the market's normal range, which sets the flag thresholds.
- crossing: median 1.3%, p99 40%
- circular pair: median 0.4%, p99 13%
- buyer HHI: median 0.14, p99 0.77

Whether extreme values precede falls needs at least 4 months. Re-run after the refetch (P9-02).

**P9-03 re-run, 2026-12-02 (after the refetch: 120 sessions, 32,779 share-sessions).** Full output: `docs/planning/p9-research-2026-12-02.txt`.
- **Normal range, now on 7× the data:**
  - crossing: median 1.4%, p90 8.4%, p99 45%
  - circular pair: median 0.4%, p90 2.8%, p99 13%
  - buyer HHI: median 0.13, p90 0.36, p99 0.81

  These are close to the 17-session numbers, so the flag thresholds stand.
- **Do extreme values come before falls?** Shares in the top tenth are compared with the rest over the next 10 sessions (gross, per month):
  - **circular pairs: yes.** The top tenth trails by 0.91% a month, t −3.26; it was worse in 6 of 7 months, and the gap grew to −2.3% in November. This is a warning, not a buy signal, so the defensive flag is supported.
  - crossing: no (−0.07%, t −0.37).
  - buyer HHI: no (+0.17%, t 0.70).
- **Caveat:** 7 months in one falling market. Re-run monthly, and treat crossing and HHI as context, not warnings, until they show something.
- **Other studies, same day:** unchanged in substance.
  - P9-05 early entry: still not shown (t −2.42, 1 of 7 months positive).
  - P9-04 pumps: collapse rate 25% vs 13%.
  - P9-06 before the news: no excess broker buying (percentile 49).

## 9.2 Nightly broker signals
- [x] **P9-08** `Services/Terminal/BrokerSignals` writes `broker_signals`. It comes with a pure stage classifier and the `market:broker-signals` command, which runs after the floorsheet import.
- [x] **P9-09** The app's stages and flags are cross-checked against the script on 3 sessions.
  - **2026-11-30:** both find 0 markups.
  - **As of 2026-09-30 and 08-31:** the app's `PumpStage` finds share 206's markup on 09-18 and share 321's on 08-26, exactly as the script does.
  - **First live run (2026-11-30):** 63 shares in quiet accumulation, 0 in a pump stage and 4 with raw-trade flags.
- [x] **P9-10** Warning and exit alerts for open trades and watchlist shares (no gate):
  - leaders selling
  - distribution
  - collapse

## 9.3 Terminal
- [x] **P9-11** `PUMP` "Pump & dump watch".
- [x] **P9-12** BRKR "Manipulation check" block.
- [x] **P9-13** `PRE` "Before the news".
- [x] **P9-14** A "Warnings" menu group, a "Warnings" view and a guide section.

**Built 2026-12-01:**
- **Pure rules:** `Domain/Terminal/PumpStage`, with 6 unit tests.
- **Nightly job:** `Services/Terminal/BrokerSignals` writes `broker_signals`.
  - It reuses `BrokerFlows::topFifth` for acc5.
  - Flags need the market's top 1% over 5 sessions and at least 20 trades.
  - It records whether any news came out during the run and whether the share is thin (under NPR 5M).
- **Schedule:** `market:broker-signals` is called by `market:floorsheet` after the evening import, with a 21:10 NPT safety net.
- **Before the news:** `Services/Terminal/PreNews`.
- **Endpoints:** `GET terminal/pump[?symbol]` and `GET terminal/pre-news[?symbol]`.
- **Alerts:** `EvaluateAlerts::pumpWarnings` notifies holders (open long trades) and watchers, once per stage per markup episode.
- **Frontend:** `pump-panels.tsx` (PUMP, PRE, and the PumpCheck block in BRKR), a "Warnings" menu group and view, and a guide step.
- **Tests:** backend 597 passed; frontend 52 in `terminal/`, including `pump-panels.test.tsx`.

## 9.4 Only if P9-05 passes the gate
*Not built: P9-05 did not pass on 2026-12-01. The monthly re-run decides later.*
- [ ] **P9-15** The early-entry setup goes on the stock page and in PULSE.
- [ ] **P9-16** A `brokers` paper-trading account.

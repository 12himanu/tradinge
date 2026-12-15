# Phase 7 — Expert Advisor

| | |
|---|---|
| **Goal** | Make the decision and the report read like advice from an experienced NEPSE trader: buy the right stocks at the right moment, say clearly what to do, and stay out of bad trades |
| **Prerequisites** | Phase 4A (decision policy, risk plans), Phase 6.1 (outcome evaluation, to prove each change) |
| **Effort** | 7.1 done 2026-11-23; 7.2 to 7.4 about 4–6 days |
| **Milestone** | **M7 · Trades like a pro** |

## Outcome

The daily scan only covers ordinary shares with current prices. A BUY is given only when the
trend, the timing and the risk all line up. Every decision tells you in plain words what to do,
at what price, with how many shares, how much money is at risk, and what would change the view.
Each new rule is checked against what the market actually did afterwards.

> **Status 2026-11-23:** 7.1 built and green (engine 257 tests, backend 450 tests, frontend 54;
> ruff, mypy, PHPStan, tsc clean). Live scan on 2026-11-23: 274 shares, 2 BUY, 120 WAIT, 152 AVOID.
>
> **Why 7.1 came first.** Testing the live system showed four things an experienced trader would
> never do:
>
> 1. **Bought stretched stocks.** ILBS on 2026-09-18: RSI 87 (counted as *bullish*), price 3.3 ATR
>    above its 21-day average. The engine said BUY at 1,065. Price fell to 1,004.90 the next
>    session and to about 890 within three weeks.
> 2. **Set stops inside normal daily noise.** That same BUY had its stop 0.5 ATR away, so one
>    ordinary day was enough to hit it.
> 3. **Explained the rule, not the market.** "Setup score 32 is at or below 40" tells a trader
>    nothing they can act on.
> 4. **Scanned junk.** 196 debentures, mutual funds and promoter shares were stored as stocks, and
>    stocks with bars from 2016 to 2025 were scanned as if they were current.

## Tasks

### 7.1 Expert rules and plain-language advice (done 2026-11-23)
- [x] **P7-01** Only ordinary shares are imported, synced and scanned (`InstrumentClassifier`, `Stock::ordinaryShares()`, new `promoter_share` type). Checked against the live merolagani list of 586 securities: 289 shares, 297 others, no false positives.
- [x] **P7-02** Minimum stop distance per style (`min_stop_atr` in `styles.yaml`; swing 1.0 ATR). A tighter stop is widened, and the R:R is re-priced honestly.
- [x] **P7-03** Rule 10, *don't chase*: no BUY when RSI ≥ 80 or the close is ≥ 3 ATR above EMA 21. Instead it says WAIT and names the pullback price (the first support at least 1 ATR below the close).
- [x] **P7-04** Rule 11, *don't fight the trend*: no new long while the close is below EMA 200 and EMA 50 is below EMA 200.
- [x] **P7-05** Trader-language rationale for every rule, with concrete breakout and breakdown prices for "no edge".
- [x] **P7-06** A "How to trade it" report section: shares, NPR value, NPR at risk, when to take partial profit, moving the stop to break-even, walk-away price, and the NEPSE T+2 / no-shorting notes.
- [x] **P7-07** The scheduled scan, `market:scan` and the hotlist skip non-shares and stocks whose last bar is more than 30 days behind the market (illiquid shares that went a week or two without a trade stay in).
- [x] **P7-08a** Scans send `narrative: false`. The local LLM took about 3 minutes per stock, and the grounding guardrail rejected its draft every time (it invented prices), so it always fell back to the template. A full market scan went from about 17 hours to about 1 minute. Single-chart analyses still ask for the narrative.
- [x] **P7-08b** "Good chart, poor price" names the price at which the trade becomes worth taking.

### 7.2 Market context (built 2026-11-29)
- [ ] **P7-16** The analyst LLM (qwen3:4b) fails grounding on every scan it was tried on. Before relying on it for single-chart reports, measure its pass rate on 20 analyses, then fix the prompt (give it the allowed numbers verbatim) or try a larger model.
- [ ] **P7-08** NEPSE index regime: sync the index daily and pass its trend (above or below EMA 50/200, and breadth) to the engine. In a falling market, rule 6 needs a higher score or a smaller position size. *(Index sync done 2026-11-25, see P7-45. The swing policy is still open: P7-13c found no index rule that helps it.)*
- [x] **P7-45** Quick-trend market filter (built 2026-11-25, from P7-13c).
  - **Sync:** the NEPSE index syncs with the shares (`Stock::syncedFromMerolagani()`); bars only, no company snapshot. It had been stale since 2026-10-27, because P7-01 limited the sync to ordinary shares.
  - **Engine:** `quick_trend.market_filter()`. If the index is up over 120 sessions, the signal is "strong" at full size. If down, it is "weak" at 0.5x size. With no index bar within 7 days, it is "unknown" at full size. The signal itself is never vetoed.
    - Returned as `market_filter` by `/v1/pulse` and `/v1/stock-profile`.
    - `/v1/quick-trend/summary` splits trades into `by_market` (strong / weak / unknown).
  - **Laravel:** `NepseIndex` sends the closes with the pulse, the stock profile (cache key `v4`, which includes the index's last bar) and each re-test summary.
  - **Frontend:** the quick-trend cap becomes 0.25% in a weak market (`quickTrendCap`), on both the pulse and the stock page's ticket and calculator. The setup check shows the re-test's "By market" line.
  - **First live run (2026-11-25):** NEPSE −3.38% over 120 sessions → weak; 3 new signals at half size.
    - The weekly re-test over the last 12 months: index up 147 trades +0.25R, index down 68 trades −0.07R.
    - This overlaps the research period, so it is a consistency check, not new evidence.
- [x] **P7-09** Relative strength against the index (stock return vs NEPSE over 20 and 60 sessions), shown as a factor: experts buy the leaders, not the laggards. *Built as `relative_strength` at weight 0 (shown, not scored): the refit found it adds nothing (coefficient +0.005).*
- [x] **P7-10** Sector strength: rank sectors by median 20-session return, and flag "strong stock in a weak sector".
- [x] **P7-11** Liquidity gate. *Built first as a fixed NPR 2M floor; the backtest showed it blocked the best trades (+0.68R), so rule 12 is now size-aware: an order may be at most 10% of the median 20-session turnover (`max_participation_pct`). Above that the plan is sized down; WAIT only when one board lot is too big.*

### 7.3 Proving it (next)
- [x] **P7-12** Policy backtest, built in the engine so it replays the real decision code (`ai_engine/backtest/`, `python -m ai_engine.cli backtest`). Each day it sees only the bars up to that close. It fills at the next open, uses a daily-close stop sold at the next open, a limit-sell first target and a 20-session time exit, and models T+2 settlement, 0.4% commission each side and 7.5% capital-gains tax. It holds one position per stock, compares the baseline (pre-Phase 7) rules with the expert rules, and follows each vetoed BUY as a counterfactual. To rerun:

  ```bash
  # export every ordinary share's daily bars
  docker compose exec -T postgres psql -U stock_ai -d stock_ai -c "\copy (select s.symbol, to_char(p.bar_time,'YYYY-MM-DD') as date, p.open, p.high, p.low, p.close, p.volume from price_bars p join stocks s on s.id=p.stock_id where s.instrument_type='equity' and p.timeframe='1D' order by 1,2) to stdout with csv header" > bars.csv
  cd ai-engine && .venv/Scripts/python.exe -m ai_engine.cli backtest --bars ../bars.csv --from 2021-01-01 --out report.md --trades trades.csv
  ```
- [x] **P7-13** Keep a rule only if it improves the expectancy (average R per trade) on out-of-sample years. Results of the first full run (2026-11-23, 281 shares, signals from 2021-01-01, all costs included):

  | | Trades | Win % | Avg R | Total R | Profit factor | Max DD (R) |
  |---|---:|---:|---:|---:|---:|---:|
  | baseline (before Phase 7) | 4,541 | 42% | −0.15 | −679 | 0.86 | 1,412 |
  | expert (now) | 1,484 | 42% | +0.12 | +171 | 1.16 | 219 |
  | BUYs blocked by rule 10 | 335 | 42% | +0.04 | +13 | 1.05 | |
  | BUYs blocked by rule 11 | 44 | 36% | +0.01 | +0 | 1.01 | |

  Average R by year, expert vs baseline: 2021 +0.42 / +0.22 · 2022 −0.34 / −0.40 · 2023 −0.34 / −0.79 · 2024 +0.21 / +0.01 · 2025 −0.34 / −0.43 · 2026 −0.69 / −0.78. For comparison, buying any share on any day and holding 20 sessions made +0.30% after costs.

  **Verdict.**
  - The expert rules beat the old rules in **every** year and cut the worst drawdown from 1,412R to 219R. All Phase 7.1 changes are kept.
  - Rule 10 helps a little: the trades it blocked earned +0.04R against +0.12R for the trades it let through. Rule 11 has too few cases (44) to judge, so it stays on the evidence of the ILBS-type losses.
  - Most of the improvement does not come from the vetoes (379 blocked trades). It comes from the wider stop floor and the plans that it makes unviable. Not yet isolated; see P7-13b.
  - **The edge is not robust.** Only 2021 and 2024 were profitable. Only 22 of 62 months were positive, and without the best three months the total is −105R. The system makes money in broad rallies and bleeds in the rest.
  - A simple market filter does not fix this. With an equal-weight index above its 50-day average, the expert rules made +0.12R; below it they made +0.10R. Breadth above or below 50% gave no better split.
  - Pullback setups made +0.15R (1,284 trades); "market" (breakout-style) entries made −0.09R (200 trades).
- [x] **P7-13b** Ablation runs: the stop floor alone, rule 10 alone, and no "market" entries. Decide on dropping "market" BUYs. Also tests the score ≥ 80 lever from P7-13c with the same replay.
  - Built 2026-11-26: `backtest --ablations` adds the `floor_only` and `rule10_only` rule sets. It also runs three entry filters on the expert run: `no_market`, `score80` and `score80_no_market`. Each filter keeps its own one-position-per-stock book, so a skipped signal leaves the stock free for the next one. The report gains an "Ablations" table, with average R by year and the counts of positive years and months. A run takes about 1 h 50 min on 15 workers.
  - **Results (2026-11-26, 281 shares, signals from 2021-01-01, all costs):**

    | | Trades | Avg R | Total R | Max DD (R) | 2021 | 2022 | 2023 | 2024 | 2025 | 2026 |
    |---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
    | baseline | 4,541 | −0.15 | −673 | 1,412 | +0.22 | −0.40 | −0.79 | +0.01 | −0.43 | −0.77 |
    | + stop floor only | 1,733 | +0.08 | +130 | 286 | +0.40 | −0.32 | −0.11 | +0.13 | −0.32 | −0.75 |
    | + rule 10 only | 4,110 | −0.13 | −533 | 1,235 | +0.22 | −0.47 | −0.81 | +0.03 | −0.41 | −0.63 |
    | expert (all) | 1,484 | +0.12 | +175 | 219 | +0.42 | −0.34 | −0.34 | +0.21 | −0.34 | −0.65 |
    | expert, no "market" | 1,381 | +0.10 | +144 | 225 | +0.43 | −0.41 | −0.34 | +0.19 | −0.42 | −0.65 |
    | expert, score ≥ 80 | 969 | +0.18 | +179 | 154 | +0.46 | −0.27 | −0.17 | +0.20 | −0.09 | −0.83 |
    | expert, score ≥ 80, no "market" | 892 | +0.19 | +167 | 156 | +0.52 | +0.16 | −0.16 | +0.15 | −0.14 | −0.81 |

  - **Stop floor:** most of the expert gain (−0.15R → +0.08R, drawdown 1,412R → 286R). Per month +0.32R, t 1.3. Kept.
  - **Rule 10:** small but the most consistent change (alone +0.02R, per month t 1.85; on top of the floor +0.04R). The trades it blocks earn +0.04R against +0.12R for those it lets through. Kept.
  - **"Market" BUYs: keep them.** On their own they lose (−0.09R; −0.15R in 2024–26). But dropping them lowers the total from +175R to +144R, because the stocks they free up are taken by later pullback signals that do worse. Per month t 1.0.
  - **Score ≥ 80:** about the same total R (+179R against +175R) from 35% fewer trades, with the worst drawdown down 30% (154R against 219R). Inside the expert trades, ≥ 80 made +0.21R and < 80 made +0.01R; on 2024–26, +0.10R against −0.12R. It is not consistent month by month: per-month t 0.9 inside the trades, 0.2 for the separate book. Scores of 85+ do no better than 80+, and 90+ loses (12 trades). Read: a sizing tier (full size at ≥ 80, half below), not a veto. Built as P7-46.
  - **Exit gate still open:** no variant makes 2025 or 2026 positive. Stops are hit in the losing years whatever the rules.
- [x] **P7-46** Half size for swing BUYs scoring under 80 (built 2026-11-26, from P7-13b).
  - Engine: `risk.full_size_min_score: 80` and `reduced_size_factor: 0.5` in `config/styles.yaml`. `RiskInputs.setup_score` halves the risk budget, and each `TradePlan` gains `size_factor` and `size_note`.
  - Prices, gates, viability and the BUY/WAIT decision are unchanged. A plan that buys a board lot at full size still buys at least one lot at half size, so the backtest's trades are unchanged too.
  - Wording: the rule 6 rationale and the report's "How to trade it" and plan lines add the note.
  - Frontend: the stock page's swing ticket and the calculator's swing preset size at your risk % × `size_factor`, and the report's plan card shows the note. Readings made before this change carry no factor and stay full size until the next scan.
- [x] **P7-47** Score the scanner's BUYs on the Performance page (built 2026-11-26). Until now only Analyze runs became predictions, so the app's daily picks had no live record.
  - Migration `2026_11_26_100000`: `predictions.source` (`analysis` | `scan`) and `market_scan_id`. `analysis_id` becomes nullable, except for `analysis` predictions. A partial unique index allows one scan pick per user, stock and session.
  - `TrackScanBuy`, called by `ScanStock` after every reading, files each BUY on an ordinary share as one trade-setup prediction per user. It uses the ticket plan: the first plan that is viable, triggered and sized. Horizon comes from `TradingStyle::horizonBars()` (swing 20). Rules match the P7-12 backtest: never twice for a session, and never while an earlier pick on the stock is still running at that session's close. A later scan that drops the BUY never withdraws a pick.
  - `php artisan market:track-scan-buys` back-fills past BUYs, oldest first, counting only readings filed within 30 days of their last bar. First run: 16 BUYs read and 8 filed; 6 kept after the 2 debenture picks were removed. The other 8 BUYs repeated a pick that was still running.
  - The evening `EvaluatePredictionsJob` scores scan picks unchanged.
  - Performance gains a `source` filter and a "by source" grouping, which is now the default. Calibration leaves scan picks out: they are BUYs only, a sample the score curve was not built on.
- [x] **P7-13c** Find what separates the losing years (2022, 2023, 2025, 2026) from 2021 and 2024 before adding rules. Candidates: the real NEPSE index trend over 100 to 200 sessions, turnover trend, and the rate of stopped-out trades in the last 20 sessions as a "the market is not paying" switch. *(Research done 2026-11-25; no rule changed yet.)*

  **Method.**
  - Inputs: the real NEPSE index, already stored as the `NEPSE` index row (merolagani, 2000-01 to 2026-10-27); the 1,484 expert BUYs and the 939 quick-trend trades from the backtests above.
  - 12 regime tests, each with a natural cut-off fixed in advance (0, 1 or 50%), not fitted to results.
  - Every value is known at the signal day's close. Recent stop-outs count only trades that closed before the signal.
  - Checked per trade and again per calendar month, because a month's trades share one regime and pooling them overstates the evidence.

  **Findings.**
  - **The market itself.** Since 2011, every "up" regime has a better next 20 sessions than its "down" twin. For NEPSE above its 200-day: index +1.7% against +0.8%, equal-weight shares +2.6% against +1.7%. The down regimes are still positive, so a go-to-cash switch would give up return, not avoid losses.
  - **No regime filter rescues the swing policy.**
    - Its 2025 and 2026 losses happened while NEPSE was *above* its 100- and 200-day averages. 2025 with NEPSE above its 100-day: −0.82R.
    - Trades taken with NEPSE below those averages did better: +0.47R and +0.59R, but on only 199 and 108 trades.
    - With any filter applied, only 2 of 6 years stay positive.
    - The "own stop-outs over 50% in the last 30 days" switch looked best per trade (+0.18R kept against −0.27R skipped) but vanished per month (t −0.2): a few clustered months made it.
    - The losing years are years when stops get hit (2025: 57% stopped out, 17% reached target; 2026: 65% and 12%), whatever the index does.
  - **Setup score is the swing lever that holds up.** BUYs scoring 80 or more:
    - +0.21R on 797 trades (all BUYs: +0.12R on 1,484);
    - about the same total (+165R against +171R) with the worst drawdown halved (116R against 219R);
    - 2025 nearly flat (−0.04R against −0.34R); 2026 still −0.62R;
    - per month t 1.4, so suggestive, not proven. The 80 cut-off was picked after seeing the buckets.
  - **Quick trend: NEPSE up over 120 sessions is the one market filter worth adding.**
    - Kept trades +0.34R (667), skipped −0.19R (212). With it ON, 5 of 6 years are positive.
    - On 2024–26, data not used to design the setup: kept 508 trades at +0.31R; the 145 skipped trades lost −0.32R each (−46R).
    - Per month t 1.5: suggestive, not proven.
    - The 60-session version looked as good per trade but showed no difference per month (t 0.0).
  - **Data gap.** The NEPSE index has not updated since 2026-10-27, because the nightly sync covers ordinary shares only. Any index rule needs that fixed first (P7-08).

  Scripts and output: `research.py`, `robust.py` and `swing.py` in the session scratchpad. Rerun them with the engine venv's Python `-X utf8` on fresh `bars.csv` and `nepse.csv` exports.

### 7.5 Quick trend and "What's working" (built 2026-11-23)
- [x] **P7-20** Research: five short-trend entries were tested over 281 shares, 2021–2026, all with small stops and fast exits (EMA 9 reclaim, 10-day breakout on volume, pullback resume, tight-base breakout, EMA 9/21 cross). **None paid after costs on its own** (−0.02R to −0.24R a trade): with a stop about 4–5% away, the 0.8% round trip plus tax eats about a quarter of R. Two filters were tested on top:
  - **"Trade the setup that has been working lately" did not help.** A setup's average R over the previous 14, 30 or 60 days did not predict its next trades.
  - **Requiring the bigger timeframes to rise did help, in every setup.** The key condition is the close above where it was 60 sessions ago; 20 sessions adds a little; a 5-session check adds nothing.
- [x] **P7-21** The setup kept (`ai_engine/analysis/quick_trend.py`):
  - EMA 9 crosses above EMA 21; the close is above where it was 20 and 60 sessions ago; volume is at least 1.2x average; turnover is at least NPR 2M a day.
  - The stop goes under the signal day's low (at least 1 ATR), and a signal whose stop would be more than 8% away is skipped.
  - Exit: limit sell at 3R; stop moves to the entry at +1R; time exit at 15 sessions.
  - `python -m ai_engine.cli backtest-quick --bars bars.csv`: **939 trades, 41% winners, +0.23R a trade, profit factor 1.35, positive in 5 of 6 years** (2023 −0.43R). On 2024–2026, data not used to choose the rule: **+0.16R**. Winners average +2.1R and losers −1.1R. Only 25 of 68 months were profitable, and the worst run of losses summed to 88R, so the page sizes at most 0.5% risk per trade.
- [x] **P7-22** `POST /v1/pulse` (engine) → `market_pulses` (built by `BuildMarketPulseJob` after each nightly sync, or by `php artisan market:pulse`) → `GET /api/v1/market-pulse` → the **What's working** page (`/pulse`), which shows:
  - for Today, This week and This month: breadth, sectors, the strongest and weakest liquid shares, and the quick-trend trades finished in that window;
  - shares rising on every timeframe;
  - new signals with share counts sized from the user's settings, running trades with what to do at the next open, and recently finished trades.
  - First live build (2026-11-23): 273 shares, 1 new signal (RAWA), 1 running trade (NRN); over the last ~6 months, 116 finished trades averaging +0.15R.
- [x] **P7-23** Automatic re-tests, scheduled in `routes/console.php`. Times are Asia/Kathmandu.

  | When | What | Job |
  |---|---|---|
  | Daily, Mon–Fri, chained after the 17:00 sync, plus a 20:00 safety net | Market pulse | `BuildMarketPulseJob` |
  | Weekly, Friday 21:00 | Quick-trend re-test over the trailing 12 months | `ReviewQuickTrendJob(weekly)` |
  | Monthly, the 1st at 21:30 | Quick-trend re-test over the trailing 3 years, by year | `ReviewQuickTrendJob(monthly)` |

  How it works:
  - Re-tests go to the engine in batches of 25 shares (`POST /v1/quick-trend/trades`); one summary call follows (`/v1/quick-trend/summary`). Results are kept as dated history in `quick_trend_reviews`.
  - The pause rule (`QuickTrendHealth`, fixed before any live result was seen): if the latest weekly re-test averaged below 0R over at least 30 trades, new signals are shown as **watch-only** until a later weekly re-test is positive. Running trades and exits are never paused.
  - To run one by hand: `php artisan market:review-quick-trend --period=weekly|monthly`.

  First runs (2026-11-23):
  - Weekly: 216 trades, 33% winners, +0.14R, total +30.8R → **still paying**.
  - Monthly: 675 trades, 39% winners, +0.18R. By year, 2024 +0.20R, 2025 +0.16R, 2026 +0.14R.
  - Both match the offline `backtest-quick` on the same dates (217 trades, +0.135R).

### 7.6 Stock page as a trader's ticket (built 2026-11-23)
- [x] **P7-24** A scanner row opens the full stock page (`/stocks/{symbol}`) instead of a drawer. Filters are kept for the browser session, so "back" returns to the same list.
- [x] **P7-25** Engine `POST /v1/stock-profile` → `GET /api/v1/stocks/{id}/profile`. It is cached until a new bar arrives or a new monthly re-test is filed. It returns:
  - performance over 1 day, 1 week, 1, 3 and 6 months, and 1 year;
  - the 52-week range;
  - trend (EMA 21/50/200, RSI);
  - volatility (ATR, daily move, worst fall in a year);
  - liquidity (turnover, volume today against average, days without a trade);
  - the quick-trend ticket with its rule checklist (all met ⇔ signal, tested);
  - the stock's own quick-trend history and the last 120 sessions for the chart.
- [x] **P7-26** "Chance of a winning trade, by our rules" is measured, never a forecast:
  - **Quick trend:** the stock's own finished trades blended with the market-wide record (latest monthly re-test, or else the 2021–26 backtest) counted as 20 trades. Shown with an 80% range and the sample. Three lucky trades read about 49%, not 100%.
  - **Swing plan:** the market-wide record of the policy's BUYs (42% won, +0.12R, 1,484 trades). Labelled as a market-wide figure, not one for this stock.
- [x] **P7-27** The page leads with two tickets, each with buy, stop loss and sell prices and a share count sized at no more than 0.5% risk, in board lots. Below them:
  - a candle chart with the 21- and 50-day averages and the trade's levels;
  - panels for performance, 52-week range, trend, volatility, liquidity and key levels;
  - tabs for the engine's full reading, the quick-trend history and the price table.
  - The quick-trend ticket turns watch-only when the weekly re-test pauses the setup.

### 7.7 Opportunity or trap, and pro tools (built 2026-11-23)
- [x] **P7-28** `ai_engine/analysis/trade_read.py` defines 13 named patterns, each an exact rule on daily bars.
  - **Textbook opportunities:** early trend turn, pullback in an uptrend, breakout with volume, market leader.
  - **Textbook traps:** breakout without buyers, rejected at the high, stretched, near the daily limit, falling knife, bounce inside a downtrend, heavy selling near the top, long-run downtrend, thin trading.
- [x] **P7-29** Each pattern is judged by what it **did on NEPSE**, not by its name.
  - **Method:** `measure` over 267 shares from 2020-07 to 2026-11 (430k stock-days). Buy at the next open, sell at the close 10 sessions later, net of 0.4% commission each way and 7.5% tax, no stop.
  - **Baseline (any day):** 41.4% of buys made money, average −0.23%. Buying at random loses to fees.
  - **Real traps (headwinds):**
    - near the daily limit: median −3.1%, worst 1 in 10 −15.2%;
    - falling knife: average −0.60%;
    - bounce inside a downtrend: median −2.3%;
    - long-run downtrend: average −0.63%.
  - **Tailwinds:**
    - leader: +1.13%, 48% higher;
    - breakout with volume: +0.60%;
    - early turn: +0.36%.
  - **Textbook traps that kept rising on NEPSE:** breakout without buyers (+2.7%), stretched (+1.6%, with bigger swings), heavy selling near the top (+0.9%) and rejected at the high (+0.55%). The page says so, as a "NEPSE lesson".
  - **No edge:** pullback in an uptrend (−0.19%).
  - **Thin trading** is always a headwind: its record assumes fills at the close.
  - The figures are stored as constants with the script (`$S/measure_read.py`). Neighbouring days overlap, so the counts overstate independence. This is stated on the page.
- [x] **P7-30** Verdicts:
  - **opportunity:** tailwinds only;
  - **mixed:** tailwinds and headwinds;
  - **trap:** an acute headwind (limit day, falling knife, dead-cat bounce);
  - **caution:** only a background headwind (long-run downtrend);
  - **avoid:** thin;
  - **neutral:** nothing.
  - A limit day is read on its own, without also counting as stretched or a breakout.
  - On 2026-11-23: 39 opportunity, 115 caution, 20 trap, 47 avoid, 44 neutral and 2 mixed (RAWA among them).
- [x] **P7-31** Stock page now has:
  - a market backdrop: day, week and month medians and breadth, the stock's sector against the market, and the regime in plain words;
  - an "Opportunity or trap?" panel: each pattern's why, what to do, its NEPSE record against any day, and the risk note;
  - a position calculator with NEPSE costs: shares in lots, break-even sell, net loss at the stop, net profit at the target, net reward-to-risk and a warning under 1.5x;
  - one-click journal entry with the calculator's numbers;
  - a verdict chip in the header.
- [x] **P7-32** The pulse page shows the verdict chip on signals and running trades.
  - The backend fills it in from the stock's full-history profile, because the pulse's 200 bars are too short for the 200-day trend. This also warms that page's cache.
  - Fix: swing-plan sizing was wrongly capped at the quick-trend 0.5%; it now uses the user's risk setting.

### 7.8 Investor styles and the Simons-style quant model (built 2026-11-24)
- [x] **P7-33** Fix: book value was lost. The daily snapshot replaced the whole merolagani block, and the page that carries book value was read only for stocks with no sector, so 1 of 282 shares had it.
  - Page figures are now kept from the previous snapshot, and the page is re-read once a month per stock (`page_fetched_at`).
- [x] **P7-34** Engine `POST /v1/strategies` (`analysis/quant.py`, `analysis/styles.py`): one request with every ordinary share's whole history as columns, plus fundamentals.
- [x] **P7-35** Quant model, in the Renaissance method (the real Medallion signals are secret):
  - ten published signals: short-term reversal, 3- and 6-month momentum, nearness to the 52-week high, distance above the 200-day, sector momentum, low volatility, no lottery spike, volume surge, size and liquidity;
  - each ranked across shares trading at least NPR 2M a day, judged by daily rank IC against the next 10 sessions;
  - weights from the trailing two years of realised ICs only (walk-forward), off when t < 1;
  - top 20 held, rebalanced every 10 sessions at the next open, 0.4% each way and 7.5% tax on each winning sale.
  - Result, 2017-06 to 2026-11: the combined signal is real (IC 0.068, t 4.8; top tenth +0.77% vs bottom tenth -0.35% per 10 sessions). Before costs 10.5% a year against 6.9% for holding every share; after costs 2.3%.
  - Robustness grid (5/10/20 sessions x 10/20/40 shares): before costs every cell beats the market; after costs none does. Shorter holds have the stronger signal and the worse net result.
  - Lesson shown on the page: use the ranking as a filter for your own setups and hold for weeks, not as a trading system.
- [x] **P7-36** Investor-style screens, rule by rule, with "can't check" lists and NEPSE notes:
  - Buffett: ROE 15%+, profitable, P/E 20 or less, cash dividend, NPR 10bn+, calmer than half the market;
  - Graham: P/E 15 or less, P/B 1.5 or less, P/E x P/B 22.5 or less, below the Graham number, dividend, NPR 5bn+;
  - Templeton: 40%+ below the 52-week high, within 20% of the low, profitable, cheap against its sector on P/E and P/B;
  - Simons: top 10% of the quant ranking and liquid;
  - Momentum (O'Neil / Minervini): stacked averages, rising 200-day, within 25% of the high, 30%+ above the low, top-30% 6-month strength, profitable.
  - Each style's price side shows its record from the quant factor deciles. Balance-sheet rules cannot be back-tested: only today's snapshot exists.
- [x] **P7-37** Backend `strategy_reports`, `BuildStrategyReport` (chained after the sync, scheduled 20:30 weekdays as a safety net), `php artisan market:strategies`, `GET /api/v1/strategies`.
- [x] **P7-38** Pages `/investors` (tabs per investor, fit lists with rule chips, searchable every-share table) and `/quant` (verdict, variants, equity curve, deciles, year table, robustness grid, ten signals, today's top 20, method and caveats).

### 7.9 Alpha portfolio: ten shares for about three months, reviewed weekly (built 2026-11-24)
User asked for a portfolio the system picks: 10 different shares held about 3 months, swapped by weekly performance, with the incoming and outgoing shares listed.

Rules (`ai_engine/analysis/alpha.py`). The research replay over 2017–2026 chose them: 3 term lengths × 3 decay levels × stops on/off × 3 swap caps.
- Ranking: the 7.8 quant model, refitted on 20-session forward returns (the 10-session model did worse at a 3-month hold).
- Entry: top 10% of the ranking, at most 3 per sector, skip a share that closed limit-up (≥ 9%) at the review, best score first.
- Weekly exits, in order:
  - stop 15% below entry;
  - trailing stop 20% below the high since entry;
  - no longer liquid (out of the ranked universe for 10 sessions);
  - rank decay (bottom 30%) after 4 weeks;
  - term over (13 weeks) and no longer top 20%. If it is still top 20%, it is renewed for another term.
- At most 3 swaps a week once the portfolio is full. Stops and liquidity exits are never deferred.
- Result after costs, 2017-06 to 2026-11: 10.8% a year vs 7.4% for the equal-weight market (before costs 15.7%), worst fall −39%, 294 trades, 46% winners, average hold 12 weeks.
  - 9 of the 9 cells with a 13-week term beat the market after costs; 26-week and 8-week terms are mixed.
  - The edge sits in the bull years (2021 +73% vs +63%, 2024 +98% vs +52%); 2025–26 trailed.

- [x] **P7-39** Engine `POST /v1/alpha-portfolio`. Same column payload as strategies, plus the current holdings.
  - One pure `decide()` drives both the live review and the walk-forward replay, so the backtest tests exactly the rules the live portfolio follows.
  - Returns: entries with reasons, exits with reasons and net return, the kept holdings with stop and trail levels, a watchlist, the week's return against the market, and the backtest with a term × stop robustness grid.
- [x] **P7-40** Backend `alpha_positions` (every position, open and closed, with entry and exit reasons) and `alpha_reviews` (one per week: NAV, market NAV, payload). The engine stays stateless: Laravel owns the holdings.
- [x] **P7-41** `RunAlphaReview`, idempotent per `as_of`, `php artisan market:alpha {--force}`, `RunAlphaReviewJob` Fridays 20:45 Asia/Kathmandu (after the week's last session and the strategies build). Share-column building is extracted into `MarketHistoryColumns`, which strategies uses too.
- [x] **P7-42** `GET /api/v1/alpha-portfolio`: the latest review, open positions, the in/out log by week and the NAV series.
- [x] **P7-43** Page `/alpha`: this week's incoming and outgoing shares, the 10 holdings (term progress, stop, trail, rank), the watchlist, the in/out history, the record since start, the backtest and caveats.
- [ ] **P7-44** After 13 live weeks: compare the live record with the replay over the same weeks.

### 7.10 Sidebar and report cards (built 2026-11-27)

User asked for a sidebar showing every feature, and reports with charts for the hotlist ("what was given and what happened today"), the alpha portfolio (each addition and how each stock did) and "What's working".

- [x] **P7-48** Sidebar navigation: `components/app-shell.tsx` replaces the top bar with a grouped, collapsible left sidebar (Today, Portfolios & models, Reports, My work, System); a drawer on small screens. The collapsed state is kept in localStorage.
- [x] **P7-49** Hotlist report `GET /api/v1/reports/hotlist?on=&per_group=` → `/reports/hotlist`. It picks the hotlist exactly as that day's `market-scan/hotlist` did and grades each pick on the next session (close, day range, vs the market median, right or wrong for its group) and to date, and walks BUY/HOLD plans to the stop or target (a session that touches both counts as the stop). It also charts per-session group averages against the market.
- [x] **P7-50** Alpha report `GET /api/v1/reports/alpha` → `/reports/alpha`. Each position's daily path from entry, each week's additions as a batch, a sector breakdown, and an equal-weight daily NAV (empty slot = cash, before costs) against every ordinary share at equal weight.
- [x] **P7-51** What's-working report `GET /api/v1/reports/pulse?on=` → `/reports/pulse`. Quick-trend signals are bought at the next open and walked to stop, target or 15 sessions. Aligned shares, top gainers and top losers are graded on the next session and to date. It also shows sector leaders on day/week/month against the next session's sector medians, plus per-day persistence and breadth charts.
- [x] **P7-52** Layout pass (2026-11-28, after the user said the layout "does not look good"). Charts measure their container (ResizeObserver) and draw 1 SVG unit = 1px, so text and bars no longer scale up with the page. Grids use `grid-cols-1` / `min-w-0`, so a wide child (a tab bar, an SVG) can't stretch the page on a phone. Numbers never wrap in tables. The alpha report is split into tabs (Overview, Every pick, Weekly reviews, Paper trading), and the duplicate batch chart became chips. The sidebar footer was redone.
- [x] **P7-53** Alpha position detail `GET /api/v1/reports/alpha/positions/{id}` → `/reports/alpha/positions/[id]`: candles from 45 days before entry with entry, stop and exit lines; factor contributions; every weekly verdict while held; exit rules; and what the share did after it was sold.
- [x] **P7-54** Alpha weekly review detail: `GET /api/v1/alpha-portfolio?as_of=` returns any past review as it stood then (record, NAV chain and log cut at that date) → `/reports/alpha/reviews/[date]` reuses the Alpha portfolio view.
- [x] **P7-55** Paper trading `GET /api/v1/reports/alpha/paper?capital=` → `/paper-trading` and a tab in the alpha report. An NPR account follows every review: sells first, then whole-share buys sized to equal slots, the exchange fee schedule (tiered commission, SEBON, DP), and capital gains tax by holding period from the schedule. Output: a daily equity curve against the same capital in every share, holdings, closed trades, and the order ledger. Capital defaults to the user's `account_size` setting.
- Shared `Application/Services/Reports/ForwardPrices` (bars after a date, market median by day, plan walk). A market day synced for under half the usual number of shares is flagged `partial`, so the evening sync in progress is never read as the market's move. Default sessions skip to the newest day whose next session is complete. Tests: `tests/Feature/Market/ReportsTest.php`.

### 7.11 Paper trading desk (built 2026-11-28)
Every model is run as its own NPR paper account under the same rules, so you can see what works before risking money.
- [x] **P7-56** `Application/Services/Paper/PaperBroker`: one simulator, lifted out of the alpha-only paper account. `SignalSource` gives the rebalance dates and decides the orders against what the account actually holds.
  - Order: sells first, then whole-share buys in equal slots of equity, using the exchange fee schedule and capital gains tax by holding period.
  - Fills: `next_open` (default; the open of the session after the decision) or `signal_close`. A share with no bar at the fill session is skipped. A rebalance with no fill session yet is reported as `pending`.
  - Curve: the account against the equal-weight market and the NEPSE index.
- [x] **P7-57** Sources:
  - `AlphaSource`: the weekly reviews.
  - `QuantSource`: top 20, rebalanced every 10 sessions as its backtest does; names still in the top list are kept.
  - `StyleSource` × 5: starts on the first report, then the week's last report. Buys at a score of 80% or more and sells below 70% or when a share leaves the list, with at most 15 names and spare slots kept in cash.
  - `StrategySnapshots` reads only the picks and fits from `strategy_reports` (jsonb), not whole payloads.
- [x] **P7-58** `PaperAnalytics`:
  - Risk: volatility, Sharpe and Sortino, max, current and longest drawdown, Calmar.
  - Against the market: beta, alpha, correlation, tracking error, information ratio, edge t-stat.
  - Trades: hit rate, average win and loss, profit factor, expectancy, days held.
  - Activity: exposure, turnover, fee and tax drag.
  - Breakdowns: drawdown series, a histogram of daily returns, monthly returns, and contribution by stock and by sector.
  - Annualised ratios are hidden under 20 sessions. Readiness is `too_early` below 60 sessions or 20 closed trades, `early` below 120 sessions, then `meaningful`.
- [x] **P7-59** `PaperDesk` and the API:
  - `GET /api/v1/paper/accounts?capital=&fill=` returns the leaderboard, a comparison rebased to 100, the correlation matrix of daily returns, and the consensus holdings.
  - `GET /api/v1/paper/accounts/{key}` returns one full account. The quant account also carries the engine backtest, labelled as simulated.
  - Results are cached until prices, reports or reviews change.
  - This replaces `GET /reports/alpha/paper`. Tests: `tests/Feature/Market/PaperDeskTest.php`.
- [x] **P7-60** Frontend `features/paper`:
  - `/paper-trading` is the desk: what's working, a sortable leaderboard, growth of 100, risk against return, a correlation heatmap and the consensus holdings.
  - `/paper-trading/[account]` is the full report: the rules, pending orders, stat groups for result, risk, edge and trading, equity against the market and NEPSE, the under-water chart, a histogram, day-by-day bars, contribution, sectors, holdings with reasons, closed trades and the ledger, plus the quant backtest.
  - Each account has a fixed colour from the validated categorical palette.
  - Capital and fill mode are shared through local storage. The alpha report's Paper tab, `/quant` and every investor style link to their accounts.
- [x] **P7-62** Per-share paper report `GET /api/v1/paper/stocks/{symbol}` → `/paper-trading/stocks/[symbol]` (`PaperStockReport`). Every symbol in the paper pages links there.
  - **Paper record:** every account's status with this share, its cost, P&L and effect on the account, and why the model bought it or never did. All paper orders in the share, including waiting ones.
  - **Trade analytics:** for each trade, its move against the market and its best and worst points while held (MFE/MAE).
  - **Charts:**
    - candles with the paper cost, the alpha stop, the trailing stop and the 52-week high, labelled with the paper orders
    - relative strength since the first paper buy
    - the quant percentile and each style's score over time
  - **Technicals:** the 21/50/200-day averages, RSI, ATR, 52-week range, returns, volume and turnover.
  - **Risk:** volatility, beta and correlation, 1-day 95% VaR on the paper position, 1-year drawdown, days to exit and no-trade days.
  - **Prospects:** what the share did over the next week, month and quarter in its own history: how often it rose, the 10th to 90th percentile range, and bear, base and bull prices. The scanner's outlook and the quick-trend probability sit alongside.
  - **Reasons:** each style's rule checks and the quant model's main factors, plus the scanner's read (plan and key levels).
  - **Sizing tool:** shares at a set risk, with NEPSE costs, a 25% position cap and lots of 10.
  - **Evidence:** "What's working" and "What's not working" are measured facts, each with its source, plus an evidence-balance badge.
- [ ] **P7-61** Later: let the user set the style thresholds and slippage on the page, and add a decision log of what was acted on for real against the paper record.

### 7.4 Holding advice (next)
- [ ] **P7-14** For an open position: trim at T1, trail the stop under each new higher low, and exit warnings on a bearish structure break with high volume.
- [x] **P7-15** Portfolio heat: total open risk across journal positions, with a warning above 6% of the account.

## Exit gate
- [ ] The backtest shows BUY signals with a positive average R after costs on at least two out-of-sample years. *(2026-11-23: met on the letter, with 2021 and 2024 positive, but not in spirit: 4 of 6 years lose. Left open until P7-13c.)*
- [ ] Five live reports reviewed by the user and judged "advice I would act on".

## Risks
- **Over-fitting rules to a few memorable trades.** Mitigation: P7-12/13. No rule is kept on anecdotes; the ILBS case motivated rule 10 but does not prove it.
- **Fewer BUY signals.** Expected and intended. Sitting out is a position.

### 7.12 Accuracy: honest backtest, measured odds (built 2026-11-29)

- [x] Backtest slippage per side = 0.1% + 0.5% × √(order value ÷ median turnover); `trades.csv` now carries factor values, turnover, participation, RS and sector band.
- [x] Size-aware liquidity rule (P7-11 above).
- [x] **P6-13** `scripts/refit_weights.py`: walk-forward logistic refit. Result on 5,125 setups (2021–26): refitting the existing factors is *worse* than the hand-set weights out of sample in every test year, so the weights stay. Only thinness (turnover, coefficient +0.60) adds signal, and only from 2024; not added to the score.
- [x] Measured odds: `python -m ai_engine.cli odds --trades trades.csv` → `config/setup_odds.json` (score band × turnover band × entry type, Wilson 80%, n ≥ 30 else parent). Every daily swing long plan carries `measured_odds`; rule 6 quotes it; the swing ticket shows it. The table is part of the config hash.
- [x] **P6-12** Your live record per score band (`live_record_<band>`, n ≥ 30) goes to the engine and is shown next to the odds.
- [x] Performance page "Live picks vs the backtest" (`GET stats/odds-drift`): each resolved scanner BUY against the odds it was shown; a bucket is judged after 10 picks, "worse" when the 80% ranges don't overlap.

Backtest with slippage (expert): 1,484 trades, +0.07R, PF 1.09; 2021 +0.38R, 2024 +0.17R, 2025 −0.40R, 2026 −0.74R. By turnover: <2M +0.73R (n 83), 2–5M +0.66R, 5–20M +0.07R, 20M+ −0.18R. The thin-share edge survives slippage.

# Phase 10: Data you can trust

Fix the data before adding anything new: the correct tax, bonus- and right-adjusted prices, a holiday calendar, and merged or renamed shares.

**Why this phase comes first.** Every study in Phases 7–9 read **raw** prices. NEPSE cuts a share's price on book closure for every bonus or right issue (a 25% bonus turns Rs 390 into Rs 312). The raw series shows that cut as a 20% "crash" that never happened. This has three effects:
- long-run returns, beta and correlation read low (the Phase 8 stats panels already warn about this);
- the stop and "falling knife" rules can fire on a book-closure day;
- the pump study's "collapse" counts and the quant ranking's momentum may include fake drops.

The app also charges the **old** capital gains tax. Since 22 September 2026 (Nepal Gazette) resident individuals pay **5%** on shares held 365 days or less and **3.75%** on shares held longer. The seeder still has 7.5% and 5%. Lower tax changes the after-cost verdicts in 7.3, 7.8, 7.9 and 7.11, and some of them were close.

**Effort:** about 6–8 days. **Milestone:** M10, numbers that match the exchange.

## 10.0 Fees and tax, by date
- [x] **P10-01** Make the fee schedule **effective-dated**: a list of `{from, to, schedule}` per exchange instead of one schedule. `FeeScheduleResolver` takes a trade date. A sale uses the CGT rate in force on the **sale** date.
  - Migration: move `exchanges.fee_schedule` into a new `fee_schedules` table (`exchange_id, effective_from, effective_to, schedule jsonb, source_url, verified_at`).
  - Seed three rows: the 2024 commission slabs with CGT 7.5/5, the budget rates (10/7.5, if they were ever in force; check the dates), and CGT 5/3.75 from 2026-09-22.
  - **Check by hand before seeding:** the Gazette long-term rate (3.75% in most reports, 3.5% in one Cabinet report) and whether the 2–10M commission slab (0.31%) is current. Most 2024 sources list four slabs, not five.
- [x] **P10-02** The engine's cost model (backtest, quick trend, quant, alpha replay) takes the schedule list too, so a 2019 trade pays 2019 tax. Bump the config hash so `setup_odds.json` is marked stale.
**Done 2026-12-15 (P10-01, P10-02):**
- **Rates:** you confirmed 5% (held 365 days or less) and 3.75% (longer) from 2026-09-22.
- **Budget rates:** 10% and 7.5% are dated from 2026-05-30, the day after the budget speech. That date is assumed: please confirm it.
- **Older years:** 7.5% and 5% are kept for all earlier history, as before. They are not verified for years before FY 2082/83.
- **Backend:** table `fee_schedules` (migration `2026_12_15_100000`, applied to the live database).
  - `Exchange::feeScheduleOn($date)` falls back to the old column for exchanges with no rows.
  - `FeeScheduleResolver::resolve(..., $on)` takes the trade date.
  - The paper desk charges each sale the rate in force on its own date. The long-term rate now needs **more than** 365 days held; before, exactly 365 counted.
  - `ExchangeSeeder::nepseFeePeriods()` writes the same rows on a fresh database.
- **Engine:** `config/gains_tax.yaml` plus `Costs.tax_pct(sold_on, held_days)`.
  - Every sale in the backtest, quick trend, trade read, quant and alpha books is taxed by its date. Holding days are passed where they are known; elsewhere the short-term rate is used, because those books hold for weeks.
  - The config hash changed, so `setup_odds.json` is now stale until P10-04 rebuilds it.
- **Frontend:** the position calculator uses 5%.
- **Texts:** these now describe the dated tax. Texts that report *measured* results still say 7.5%, because that is what they were measured with; P10-04 updates them.
- **Tests:** engine `test_gains_tax.py` (12 cases); backend seeder test and a paper-desk test for a sale taxed at 5%.
- **Seen in passing:** `TrackScanBuyTest` fails because it depends on today's date. It fails without these changes too.

- [ ] **P10-03** Settings page: show the schedule in force, its source and the `verified` flag. Add a banner that says "Fees not verified since …" when `verified_at` is older than 6 months.
- [ ] **P10-04** Re-run everything that reports after-cost results and record old vs new in this file: the policy backtest (7.3), `odds` (7.12), the quant cost study (7.8 said every holding period lost to equal-weight after costs), the alpha replay (7.9), and the paper desk (7.11) from 2026-09-22 onwards.

## 10.1 Corporate actions and adjusted prices
- [ ] **P10-05** **Source spike (half a day).** Find a free source of the full history of bonus, right, cash-dividend and book-closure dates per company. Candidates:
  - merolagani's company page dividend tab (`CompanySnapshot` already parses that page);
  - sharesansar's event pages ("adjusted price of …");
  - NEPSE's own price-adjustment notices.

  Write down coverage (years), gaps and terms of use. Pick one primary source and one cross-check.
- [ ] **P10-06** Table `corporate_actions`: `stock_id, type (bonus|right|cash_dividend|split|merger), fiscal_year, pct, right_price, book_close_date, ex_date, adjusted_price (as published), source, source_url`. Unique on `(stock_id, type, book_close_date)`.
- [ ] **P10-07** `market:corporate-actions` command with a backfill and a weekly refresh. Same pattern as `market:news`: idempotent, logged, and a Redis lock.
- [ ] **P10-08** Adjustment factors (pure, unit-tested):
  - bonus: `1 / (1 + b)`;
  - right: `(P + r·S) / (P·(1 + r))` where P is the last price before book closure and S the subscription price;
  - cash dividend: optional total-return factor `(P − D) / P`, kept in a separate series.

  Test them against at least five published NEPSE adjusted prices (the sharesansar calculator gives the expected values).
- [ ] **P10-09** Store both series. Keep `price_bars` raw, which is what the exchange printed and what the journal and floorsheet use. Add `price_bars.adj_factor` (the cumulative factor) or a materialised view `adjusted_bars`. Never overwrite raw prices.
- [ ] **P10-10** Gap detector: flag every one-day drop larger than the price band (10%) and match it to an action. An unmatched gap goes to a "needs a look" list. This list is also the cross-check of the source.
- [ ] **P10-11** Switch the consumers over, one at a time:
  - **Use adjusted prices for:** indicators, EMA200, stats (COMP/CORR/BETA), the quant model, the alpha replay, quick-trend research, the pump study and backtests.
  - **Keep raw prices for:** trade plans shown to the user (entry, stop and targets must be real prices), the journal, the floorsheet and limit-up detection.
  - Bump the cache keys (`stock-profile:v5`, MarketMonitor v4).
- [ ] **P10-12** Re-run the studies and record the changes: P7-13b, P8-22 acc5, P9-04 pumps, 7.7 trade-read patterns. A finding that only existed because of fake drops must be withdrawn in the UI text.

## 10.2 Calendar and symbols
- [ ] **P10-13** NEPSE holiday calendar. Fill `exchanges.holidays`, which exists but is empty, from NEPSE notices for the past years and the coming year. The trading calendar then drives prediction expiry, "sessions held" for CGT, the 13-week alpha term and the "partial day" check. Add a command that warns when the next 30 days contain no known holiday list.
- [ ] **P10-14** Symbol history for mergers, acquisitions and renames (common among banks and microfinance companies): table `symbol_aliases (old_symbol, new_stock_id, effective_date, swap_ratio)`. Join old history onto the surviving company with the swap ratio, so a merged bank does not start its chart from zero.
- [ ] **P10-15** Bikram Sambat (B.S.) dates: a pure converter (table-based, unit-tested for 2070–2090 B.S.) and a setting "Show dates as A.D. / B.S. / both". Notices, AGMs and fiscal years are written in B.S.

## 10.3 Data health page
- [ ] **P10-16** `/data-health` and a terminal `DATA` panel, one row per source:
  - last successful run;
  - rows imported;
  - stale shares (no bar for 5 sessions while the market traded);
  - partial days;
  - incomplete floorsheet days;
  - unmatched gaps;
  - fee schedule age.
- [ ] **P10-17** Scraper contract tests: save one HTML/JSON response per source as a fixture and parse it in CI. When a live parse returns 0 rows on a trading day, raise an in-app notification instead of failing silently.

## Exit gate
- [ ] Five shares with bonus and right issues: adjusted closes match the published NEPSE adjusted prices within Rs 0.5.
- [ ] No unexplained one-day drop over 10% remains in the last 3 years of ordinary shares, or each one is listed with a reason.
- [ ] Paper desk and backtest costs for a 2026-10 sale use CGT 5%/3.75%. A test pins the rate by date.
- [ ] Old and new results for P10-04 and P10-12 are written down, and the UI text is updated where a finding changed.

## Risks
| Risk | Mitigation |
|---|---|
| No free source has the full action history | Cross-check two sources; the gap detector finds what both miss |
| The adjustment changes results the user relies on | Show old and new side by side for one release; write down every change |
| Tax rates change again | The schedule is dated data, not code; banner when unverified |

# Phase 8 — Terminal: Bloomberg-style tools and analytics

| | |
|---|---|
| **Goal** | One dense, keyboard-driven workspace where every NEPSE share, sector and the index can be monitored, compared, screened and risk-checked, the way a Bloomberg terminal is used |
| **Prerequisites** | Phase 7 (scanner, stock profile, market context, quant, alpha, paper desk), Phase 6 (stats, journal analytics) |
| **Effort** | 8.0–8.4 about 10–12 days; 8.5 and 8.6 about 3–4 days each after their spikes |
| **Milestone** | **M8 · Terminal** |

## Outcome

`/terminal` opens a dark, multi-panel workspace with its own layout (no sidebar). A command bar
takes Bloomberg-style mnemonics (`NABIL GP`, `MOST`, `CORR`, `EQS`, `PORT`) and opens the matching
function in a panel. Panels share a linked security context, so picking a share in one updates the
others in the same colour group. The analytics cover the market monitor, compare and statistics,
the screener and peer valuation, and portfolio risk with watchlists and alerts. Two new free data
sources follow: the floorsheet (broker flows) and news headlines.

Decided with the user on 2026-11-30: all four analytics modules; **full terminal mode** as a separate
`/terminal` workspace; build on the data already synced first, then floorsheet and news. Corporate
actions are out of scope.

## Rules carried over

- **End-of-day data only.** There are no ticks. Every panel says "as of <date>" and never "live".
  Days the evening sync has only partly filled are skipped (`marketDays()` flags `partial`).
- **No paid APIs or services.** Alerts are in-app (plus the optional browser Notification API), not email or SMS.
- **LLMs produce no numbers.**
- **Every statistic shows its sample size.** Statistics are hidden below a minimum, 20 sessions as on the paper desk.
- **Ordinary shares only** in market-wide views (`Stock::ordinaryShares()`), plus the NEPSE index where named.

## Architecture

- **Cheap market-wide aggregates** (movers, breadth, heatmap, screener filters) are built in Laravel
  with SQL over `price_bars` and the `stocks.metadata` fundamentals. They are cached per last bar
  date with versioned keys such as `terminal:monitor:v1:{as_of}`, the same way as `BuildStockProfile`.
- **Heavy statistics** (correlation, beta, volatility, VaR, seasonality, valuation z-scores) go in new pure engine
  modules, `ai_engine/analysis/stats.py` and `portfolio_risk.py`. They are exposed as
  `POST /v1/stats/*` and called and cached by Laravel. The engine stays stateless. Reuse
  `MarketHistoryColumns`, `OrdinaryShareBars`, `NepseIndex`, `MarketContextBuilder` and the
  `market_context.py` helpers. Use numpy only, because the engine venv has no scipy.
- **API:** `GET /api/v1/terminal/*`. Controllers go in `Presentation`, services in
  `Application/Services/Terminal/`. Regenerate `contracts/openapi.json` and `schema.d.ts` after each API change.
- **Frontend:** `src/app/(app)/terminal/` gets its own layout (dark, mono `tabular-nums`) and the code goes in
  `src/features/terminal/`. Price charts reuse `InteractivePriceChart` (lightweight-charts v5,
  dynamic import), and small charts reuse `features/reports/charts.tsx` (`useWidth`). Add a "Terminal" entry
  to `NAV_GROUPS` in `app-shell.tsx`.

## Tasks

### 8.0 Terminal shell (built 2026-11-30)
- [x] **P8-01** `/terminal` layout: four preset grids (1 panel, 2 side by side, 1 large + 2, 2 × 2) plus a maximize button per panel. *Drag-resizable splits were swapped for presets plus maximize, which covers the same need with far less code.* The layout and each panel's function, symbol and link are saved per user in `users.settings.terminal` through PATCH /me/settings, validated in `UpdateSettingsRequest` (`TERMINAL_LAYOUTS`, `TERMINAL_LINKS`, at most 4 panels). The page skips the sidebar (`AppShell` returns bare children on `/terminal`) but still requires sign-in.
- [x] **P8-02** Linked security context: each panel has a link colour (amber, blue, green, none). Setting a share in one panel updates every panel in the same group.
- [x] **P8-03** Command bar (Ctrl+K or `/`). It takes `<SYMBOL> <FUNCTION>` mnemonics through a registry in `features/terminal/functions.ts` that maps each mnemonic to its panel component, and has fuzzy symbol search over `stocks`. The functions are:
  - `GP` chart
  - `DES` description
  - `RV` peers
  - `HRA` returns
  - `BETA`
  - `MOST` movers
  - `IMAP` heatmap
  - `BRDTH` breadth
  - `COMP` compare
  - `CORR` correlation
  - `EQS` screener
  - `PORT` portfolio
  - `ALRT` alerts
  - `WL` watchlist
  - `PULSE`, `ALPHA`, `QUANT` and `SCAN`, which reuse the existing pages' data
- [x] **P8-04** `DES` and `GP` panels.
  - **`DES`:** new `GET /api/v1/terminal/stocks/{id}/description` (`Terminal\StockDescription`). It returns the last stored bar with the change, the 52-week range from our own bars, and the merolagani fundamentals with their read date. Fundamentals older than 100 days are flagged stale.
  - **`GP`:** 500 daily bars with EMA 21/50 computed in the browser, seeded like TA-Lib (`features/terminal/ema.ts`). Drawn by `InteractivePriceChart`, which gained a `theme` prop so the terminal's chart is always dark.
  - **Other functions:** `PULSE`, `SCAN`, `ALPHA`, `QUANT` and `TKT` link to their pages. Functions due in later steps show which step builds them. `HELP` lists everything.
- **Gate:** type `NABIL GP` and the chart opens, and linked panels follow the symbol. Vitest covers the command parser and the registry. *Automated part met 2026-11-30:*
  - backend `TerminalTest` (7 tests), full frontend suite 125 tests, PHPStan, Pint, eslint and tsc all clean
  - `/terminal` serves 200 and `DES` was checked on real NABIL data
  - **Still open:** your check in a browser.

### 8.1 Market monitor (built 2026-11-30)
- **Data:** one reading, `GET /api/v1/terminal/monitor` (`Terminal\MarketMonitor`), serves all four panels. It is one SQL pass over the last 260 bars of every current ordinary share (about 1 s, 135 KB on 277 shares), cached per session, shares-on-session count and index date.
  - **Session:** dated to the last *complete* session. A day with under half the usual number of shares, while the sync is still running, is skipped and named in `skipped_partial`.
  - **Suspect moves:** a one-day move of 50% or more (a bonus or rights adjustment, or a bad print) is flagged `suspect` and kept out of movers, breadth and sectors.
  - **Clicks:** clicking a share in `MOST` or `IMAP` loads it into the panel's link group. In an unlinked panel it loads into the first panel that reads one share.
- [x] **P8-05** `MOST`: top 25 gainers, losers, turnover and volume surge (volume ÷ 20-session median), filterable by sector. Turnover is close × volume and labelled "≈", because merolagani bars carry no traded amount.
- [x] **P8-06** `IMAP`: sector → stock treemap sized by market cap (or turnover) and coloured by 1D, 1W or 1M return. Hand-rolled squarified SVG (`features/terminal/treemap.ts`), because the frontend has no chart library. Colour saturates at ±5/10/20/30% for 1D/1W/1M/3M.
- [x] **P8-07** `BRDTH`: advancers and decliners, % above the 50- and 200-day averages, new 52-week highs and lows, and the 120-session A/D line drawn above the NEPSE index. *Simple averages instead of EMAs: they can be computed in the same SQL pass, and the panel labels them as averages. Highs and lows count only shares with a full year of bars.*
- [x] **P8-08** `SECT` sector rotation: cap-weighted sector returns over 1D, 1W, 1M and 3M, and strength against NEPSE (sector return minus index return, in points). Weights are today's merolagani market caps; a share without one gets the sector's median cap. *Built as cap-weighted member returns, not a stored sector index series. That is enough for the ranking, and a series can follow with `COMP` in 8.2.*
- **Gate:** one day's numbers spot-checked against merolagani. Backend feature tests pass. *Automated part met 2026-11-30:*
  - backend `MarketMonitorTest` (4 tests: partial-day skip, breadth without the suspect print, cap weighting, 404); full backend suite 540 passed
  - frontend 132 tests pass, covering treemap geometry, the heat scale, MOST lists and pickSymbol
  - first live reading, 2026-11-27: NEPSE −0.33% at 2,628.17; 57 up, 202 down; 39.5% of shares above their 50-day average, 23.6% above their 200-day; 4 new highs and 23 new lows
  - **Still open:** your spot-check against merolagani and a look in the browser.

### 8.2 Compare and statistics (built 2026-11-30)
- **Data path:** engine `POST /v1/stats` (`analysis/stats.py`, contracts `stats_request` / `stats_result`) ← Laravel `Terminal\TerminalStats` ← `GET /api/v1/terminal/stats?symbols=…|sector=…&window=60|120|250`.
  - Laravel sends each share's whole daily close history, and NEPSE is always added as the benchmark. Up to 11 shares; a sector means its 11 largest by market cap.
  - Cached until any series gains a bar. About 2 s cold for 12 series.
- **Price caveat:** the stored share prices are **not adjusted for bonus shares, rights or dividends**. Long-run share returns and drawdowns therefore read lower than holders actually had (NABIL 5Y −42.7%), while the index is unaffected. Every stats panel says so. An adjusted series would need a corporate-actions source, which is out of scope for this phase.
- [x] **P8-09** Engine `stats.py`: pure functions covering:
  - aligned returns
  - whole-window and rolling correlation
  - beta against NEPSE
  - annualised volatility and max drawdown
  - returns table (1D … 5Y and calendar years)
  - monthly seasonality with n per month

  Coverage of at least 90% (the gate). *Built with these conventions:*
  - period returns are calendar based, as a terminal's returns table is
  - volatility is annualised by the series' own sessions per year (NEPSE trades about 227, not 252)
  - beta and correlation use the last 250 common returns, with a 60-session rolling beta
  - dispersion statistics are withheld under 20 returns, and a month's seasonality under 3 complete months

  16 tests; `stats.py` is at 95% coverage.
- [x] **P8-10** `COMP` (`NABIL COMP NICA SCB`): up to 6 shares plus NEPSE, rebased to 100 over the last 250 common sessions, with a table of 1M, 3M and 1Y return, volatility, beta and worst fall. *Sector lines wait for a stored sector series (see P8-08).*
- [x] **P8-11** `CORR` (`CORR NABIL NICA`, `CORR HYDRO`, or `NABIL CORR` for NABIL's sector), over 60, 120 or 250 sessions, drawn with the reports `Heatmap`. A sector word must match a single sector name: "BANKS" matches two, so it is read as a symbol. *Watchlists come with 8.4.*
- [x] **P8-12** `HRA`: returns table against NEPSE (1D … 5Y, YTD), calendar years with the gap to the index, monthly seasonality, volatility and worst fall with dates. `BETA`: beta, correlation and sample, a plain-language reading, and a rolling-beta chart. *The scatter plot was left out: the rolling beta and the correlation say the same thing more plainly.*
- **Gate:** engine tests pass against hand-computed fixtures. `COMP` matches the stored closes. *Automated part met 2026-11-30:*
  - engine 414 tests at 92.6% coverage; ruff and mypy clean
  - backend 545 tests (`TerminalStatsTest` 5); PHPStan clean
  - frontend 136 tests; tsc and eslint clean
  - live, 2026-11-27: NABIL beta 0.66 (correlation 0.67), NICA 1.37, UPPER 1.36 (0.79); NEPSE volatility 22.3% a year
  - **Still open:** your look in the browser.

### 8.3 Screener and valuation (built 2026-11-30)
- **Data:** `GET /api/v1/terminal/screen` (`Terminal\ScreenUniverse`, 277 rows, about 2 s cold, then cached per session, scan date and quant date). Each row is the monitor's reading plus:
  - merolagani fundamentals, with the last cash dividend as a yield on today's price
  - Wilder RSI 14 from the last 150 closes, seeded like TA-Lib
  - % from the 50/200-day averages and position in the 52-week range
  - the latest scanner decision, score and bias, and the quant percentile
- **Left out:** the trade_read verdict. It lives only in per-share engine profiles, and filling it for every share would take about 280 engine calls each session.
- [x] **P8-13** `EQS` filter builder with sortable columns and CSV export. *Filtering runs in the browser, not on the server: with about 280 rows it is instant as you type, and it is a pure, tested function (`features/terminal/screen.ts`). The server assembles the rows and validates saved screens.*
  - Four presets: cheap and paying, leaders, scanner BUYs, and oversold in an uptrend. A share with no value for a filtered field never matches it.
  - On 2026-11-27 the presets gave 3, 11, 2 and 2 shares. It filters on:
  - **Fundamentals:** P/E, PBV, EPS, dividend %, market cap, sector.
  - **Technicals:** return windows, RSI, distance to EMA, turnover, position in the 52-week range.
  - **Existing signals:** scanner decision, quant percentile, trade_read verdict.
- [x] **P8-14** Saved screens (`saved_screens`, per user), runnable from the command bar (`EQS <name>`). Built as:
  - routes `GET/POST /terminal/screens` and `DELETE /terminal/screens/{id}`
  - names compare without case, and saving under an existing name replaces that screen
  - each filter is checked against its field's kind (`SaveScreenRequest`)
- [x] **P8-15** `RV`: peer table within the sector with z-scores of P/E, P/BV, cash yield and 3M return. It flags stale fundamentals by their snapshot date.
  - Each metric shows the sector median with its n.
  - z-scores are shown only with at least 5 peers.
  - A loss-making share is left out of the P/E figures, where it would read as "cheapest". 53 shares were loss-making on 2026-11-27.
  - A one-line reading names where the share is cheaper or dearer, with the caution that cheap is not a buy.
- **Gate:** a screen's results equal a hand-written SQL query on the test DB. PHPStan L8 is clean. *Met in adapted form 2026-11-30, because filtering moved to the browser:*
  - backend `ScreenTest` (8 tests: the joined row, Wilder RSI on the textbook example, saved-screen CRUD and isolation, validation); full suite 553 passed; PHPStan clean
  - frontend 142 tests, covering matching, sorting with missing values last, CSV quoting and peer statistics
  - preset counts cross-checked against a hand filter in tinker on real data

### 8.4 Portfolio, watchlists and alerts (built 2026-11-30)
- **Tables:** migration `2026_11_30_110000` adds `watchlists`, `watchlist_items`, `alerts` and `alert_notifications`. A notification's `dedupe_key` is unique per user.
- **Routes:** `TerminalBookController`, under `/api/v1/terminal/{watchlists,portfolio,alerts}`. Another user's id answers 404.
- [x] **P8-16** Watchlists (`watchlists`, `watchlist_items`). The `WL` panel shows one end-of-day quote row per share: last, change, 1M, volume ×, RSI and scanner decision. The quotes come from the screener rows already loaded.
  - `WL <name>` opens a list by name. A list holds at most 60 shares.
- [x] **P8-17** `PORT` takes the open journal trades as holdings, or a paper account, and shows:
  - value and P&L
  - sector weights and concentration
  - beta
  - historical 1-day 95% VaR and CVaR
  - correlation of the holdings
  - drawdown

  The figures come from engine `portfolio_risk.py`. Fees come from `FeeScheduleResolver`. *Built as:*
  - **Engine:** `POST /v1/portfolio-risk`, 7 tests, 100% coverage. A historical simulation replays today's weights over the last 250 common sessions. VaR and CVaR are withheld under 60 returns.
  - **Laravel:** `Terminal\TerminalPortfolio` merges positions per share and side, prices them at the last close, and adds the cost of selling now (capital gains tax excluded), sector weights and the P7-15 portfolio heat.
  - **Paper accounts:** not wired. PORT reads the journal only.
  - **Live, 2026-11-27:** one position, UPPER: 308 shares at 230, last 191, −16.96% (NPR −12,012). 1-day 95% VaR NPR 1,094 (1.86%), CVaR NPR 1,812, beta 1.36, heat 18.5% (over the 6% limit).
- [x] **P8-18** Alerts (`alerts` table) on:
  - a price crossing a level
  - a % move
  - a volume surge
  - a scanner BUY
  - a change of trade_read verdict
  - a journal trade's stop or target being hit

  `EvaluateAlertsJob` is chained after the evening sync batch, like `BuildMarketPulseJob`. Results appear as in-app notifications (a bell and the `ALRT` panel) and optionally as browser notifications. *Built as:*
  - **Kinds:** `price_above` and `price_below` (closing crosses, one-shot), `move_pct`, `volume_surge` and `scanner_buy` (these repeat on every session that meets them). Open journal trades' stops and targets are checked on the session's high and low with no alert needed; the entry day itself doesn't count.
  - **Timing:** the job runs in the **scan** batch's `finally`, not after the sync, so scanner-BUY alerts see the session's decisions. A 21:00 Kathmandu safety net runs it again; that run is idempotent.
  - **Command:** `php artisan terminal:alerts`. The header bell polls every 5 minutes; desktop notifications are opt-in.
  - **Not built:** a trade_read verdict-change alert, for the same reason as in 8.3.
  - **First live run:** it notified the real UPPER stop touch (low 190.10 against a 200 stop).
- **Gate:** alert job tests pass with fixed bars. VaR is tested against a known return series. *Met 2026-11-30:*
  - backend `TerminalBookTest` (7 tests: watchlists, alert validation, every alert kind once per session, stop/target, read state, the merged book); full suite 560 passed; PHPStan clean
  - engine VaR and CVaR checked against a recomputed replay; engine 421 tests at 92.7% coverage
  - frontend 144 tests
  - **Still open:** your look in the browser.

### 8.5 Floorsheet and broker analytics (new data, starts with a spike)
- [x] **P8-19** Spike: confirm a free floorsheet source (merolagani or sharesansar), its rate limits and its row volume per day. Write the findings here before building. *Done 2026-11-30, with about a dozen polite requests using the app's User-Agent.*

  | | merolagani `Floorsheet.aspx` | sharesansar `/floorsheet` |
  |---|---|---|
  | **Format** | ASP.NET WebForms HTML; pages are postbacks that carry `__VIEWSTATE` | DataTables JSON (`GET ?company=…&start=&length=`) |
  | **History** | **Yes.** Date filter `MM/DD/YYYY`; checked 2026-11-20, 2025-11-27 and 2021-11-25 | **No.** Latest session only (the date field is disabled in the page) |
  | **Scope per request** | Whole market, 500 trades a page | One company per request (an empty company returns 0 rows), up to 500 a page |
  | **Size** | 40k–86k trades a day = 80–173 pages, about 640 KB of HTML each (about 55–110 MB a day) | ~280 requests a day, small JSON |
  | **Columns** | transaction no., symbol, buyer broker, seller broker, quantity, rate, amount | the same plus date; the symbol is wrapped in a link |
  | **robots.txt** | none (404) | `Disallow:` (empty, allows all) |
  | **Accuracy check** | 2026-11-27 total 13,198,757 shares / NPR 4.82B | NABIL 2026-11-27: 300 trades, 47,616 shares, **exactly our stored volume**; 51 buying and 45 selling brokers |

  **Conclusion:**
  - **Daily:** merolagani's whole-market pages are the only source with history. A daily run is about 86 page requests, roughly 4–5 minutes at the 2 s courtesy spacing.
  - **Backfill:** about 4–5 minutes per session, so 120 sessions take about 8–10 hours and a year about 20 hours.
  - **Fallback:** sharesansar, for the latest day only.
  - **Storage:** about 14k broker × share × day aggregate rows per session, so 120 sessions is about 1.7M rows. 30 days of raw trades is about 1.3M rows.
  - **Risk:** merolagani publishes no robots.txt and no API terms. Keep the spacing, a clear User-Agent, and a stop on any 4xx/5xx streak.
- [x] **P8-20** Built 2026-11-30, with **120 sessions of backfill** (the user's choice). The original plan:
  - `FloorsheetProvider` in `Infrastructure/MarketData`, run as a job after the sync.   - Aggregates stored in `broker_flows(stock_id, broker_no, date, buy_qty, sell_qty, buy_amt, sell_amt, trades)`.
  - Raw rows kept for 30 days only.

  *Built as:*
  - **Parser and client:** `FloorsheetPage` parses the page and `MerolaganiFloorsheetClient` walks the ASP.NET postbacks. Each postback carries the page's form state and the session cookie; requests are 2 s apart (`MEROLAGANI_FLOORSHEET_SPACING_MS`).
  - **Importer:** `Terminal\ImportFloorsheet` streams pages into the tables below.
    - `floorsheet_trades`: raw, 30 days.
    - `broker_flows`: per share, broker and session, kept.
    - `brokers`: names taken from the page.
    - `floorsheet_days`: merolagani's stated totals beside what was imported.
  - **Day status:** a day is `complete` within 0.1% of the stated rows and quantity, otherwise `partial`, and a re-run replaces it.
  - **Command, not a job:** `php artisan market:floorsheet [--date=YYYY-MM-DD | --backfill=N]`. A busy day is about 10 minutes, longer than a Horizon worker may hold a job before Redis's 960 s retry.
  - **Schedule:** 18:00 Asia/Kathmandu, Monday to Friday. Each run takes the latest session, then any of the last 5 not yet complete.
  - **Safety:** a Redis lock keeps it to one scraper at a time (the evening run steps aside during a backfill), and it stops at the first failure.
  - **First real day, 2026-11-27:**
    - 42,802 of 42,821 trades imported in 255 s, giving 11,462 flow rows across 345 shares and 90 brokers.
    - 19 trades (0.04%) never appeared in the pages, but every ordinary share's flows matched its stored volume exactly (NABIL 47,616, UPPER 52,509).
  - **Resilience, added 2026-11-30:**
    - *What happened:* at day 24 the backfill stopped on a connection timeout ("Failed to connect … after 10001 ms"). It came during the 17:00 price sync (277 bars, 17:00:13–17:10:04), so two scrapers were hitting merolagani at once. Likely merolagani briefly dropped our connections, though an outage can't be ruled out.
    - *Retry:* `MerolaganiFloorsheetClient` waits 2 min (`RETRY_AFTER_MS`) and tries once more on a connection failure or a 5xx. A 4xx is never retried.
    - *Yield:* `ImportFloorsheet` waits before each request while a `merolagani-sync` batch is running (`MarketDataStatus::syncRunning`), checking every 30 s for at most 45 min.
    - *Tests:* `FloorsheetTest` 13.
    - *Restart:* the backfill was restarted on this code at day 25.
  - **Completeness rule, revised 2026-11-30:** the day's ordinary shares are checked against their stored bars (`ImportFloorsheet::verify`, `--verify`).
    - *Why:* every day is 5–33 trades short of merolagani's count, and some days miss a 97k-unit block. All the missing trades are debentures (NIBD84, NBLD87) or promoter shares (SGICP, JBLBP), which the floorsheet pages drop.
    - *Evidence:* on all 10 days checked, every ordinary share's flows equal its stored volume exactly. The old quantity rule had marked 8 of them partial for nothing; with the new rule all 10 are complete.
    - *Columns:* `volume_checked` and `volume_mismatches` on `floorsheet_days`.
  - **Backfill progress:** the first 7 days took 340–480 s each (busy days run to 76k trades), so 119 days is about **13 hours**, not 9. Two of the first seven ended `partial` (29 of 52,751 trades short, over the 0.1% quantity tolerance); re-running the backfill command retries them.
  - **Backfill:** started 2026-11-30 with `docker compose exec -d backend sh -c "php artisan market:floorsheet --backfill=120 >> storage/logs/floorsheet-backfill.log 2>&1"`. About 9 hours; re-run the same command to resume.
- [x] **P8-21** `BRKR` panel: top buyers and sellers per share over 1D, 1W and 1M, a net accumulation chart, broker concentration, and the market-wide top brokers. *Built:*
  - **Endpoint:** `GET /api/v1/terminal/brokers?symbol=&window=1|5|20` (`Terminal\BrokerFlows`, cached per newest session).
  - **Per share:**
    - net buyers and sellers with their average buy and sell prices
    - the top-5 share of buying and of selling
    - a running net line for the window's top buyers over the last 60 sessions
  - **Market-wide:** brokers ranked by share of turnover.
  - **Labelling:** every view says "context only" and how many sessions are imported.
  - **Tests:** `FloorsheetTest` 6 (on the real page's markup) and `BrokerFlowsTest` 4; full suite 569 passed; PHPStan clean.
- [x] **P8-22** *(Run 2026-12-01 on the full 121-day backfill.)* Research before it becomes a signal: does broker accumulation predict 10-session returns? Use the 7.7 method, re-tested per calendar month. Until that is shown, label it "context only".
  - **Script:** `ai-engine/scripts/broker_research.py` (7 tests). It reads two exports and prints a verdict; nothing in the app reads it.
  - **Three measures per share and session:**
    - `conc5`: the top-5 buyers' share of the day's buying
    - `acc5`: the net buying of the 5-session window's top-5 net buyers, as a share of the window's volume
    - `persist`: on how many of the 5 sessions the top net buyer bought
  - **Test:** each session, shares are split into quintiles by the measure and compared on the 10-session forward return (costs excluded, so a positive spread is an upper bound). The top-minus-bottom spread is averaged per calendar month.
  - **Guards, added after a dry run on 5 sessions printed t 4.8 from 2 months:**
    - no verdict with fewer than 4 months
    - an edge must hold for all shares **and** within each session's more liquid half (by 20-session median turnover). Concentration is partly thinness, and thin shares outperform on NEPSE (7.12).
  - **Run** after the backfill ends:
    1. `docker compose exec backend php artisan market:floorsheet --verify`
    2. export flows for ordinary shares and bars from 2026-05-01, using `\copy` to `/tmp` in the postgres container
    3. `docker compose cp` both files out
    4. `ai-engine/.venv/Scripts/python.exe -X utf8 scripts/broker_research.py --flows flows.csv --bars bars.csv`
  - **Dry run, 5 sessions, 2026-05-25 → 06-02:** no verdict, as designed. It is recorded only to show that the pipeline runs end to end.
  - **Result, 2026-12-01:** 121 days imported (101 complete; the 20 partial days miss 0.10–0.36% of rows, all non-equity, and every ordinary share matches its volume, so all are usable). 29,144 share-sessions, 107 sessions, 2026-05-25 → 11-13, 7 months. Full output: `docs/planning/p8-22-broker-research-2026-12-01.txt`.

    | measure | all shares (mean monthly spread, t, months +) | liquid half | verdict |
    |---|---|---|---|
    | `conc5` | +0.52%, t 0.84, 4/7 | +0.83%, t 1.91, 6/7 | no edge shown |
    | `acc5` | +1.46%, t 2.34, 6/7 | +2.45%, t 4.40, 6/7 | **edge** |
    | `persist` | +0.42%, t 1.64, 5/7 | +0.46%, t 1.58, 5/7 | no edge shown |

    - `acc5` quintiles rise monotonically in the liquid half (Q1 −2.08% → Q5 −0.10% over 10 sessions, against a −1.34% baseline), so the effect is not thinness.
    - **Limits:**
      - one falling-market regime, 7 months
      - May holds only 3 sessions; without it the all-shares t is about 2.1
      - July was negative
      - costs are excluded; a NEPSE round trip is about 1%
      - top-minus-bottom is not tradeable long-only; long-only, Q5's gain over the baseline is about +1.2% gross in the liquid half
    - **Decision:**
      - BRKR keeps `conc5` and `persist` as context only.
      - `acc5` is labelled a tested edge in one 7-month sample, gross of costs, and is not a buy signal.
      - Re-run the script monthly as data accrues. Promote `acc5` into scoring only if it holds through a different regime.
  - **Shown in BRKR (2026-12-01):** the share view gains an "Accumulation" block.
    - **What it shows:** the share's acc5 over the last 5 imported sessions, its rank and fifth, and the study's five quintile returns with the share's fifth highlighted. It also carries the caveat that this is gross of costs, from one falling market, and not a buy signal.
    - **How it ranks:** like the study. A share at or above the median 20-session turnover is ranked within the liquid half and compared with the liquid-half figures; any other share is ranked among all shares that traded. Under 50 peers, no fifth is given.
    - **Code:** `BrokerFlows::accumulation()`, with one SQL pass cached per latest session (~0.5 s cold). The study's numbers are in `BrokerFlows::ACCUMULATION_RESEARCH`, so update that constant when the study is re-run.
    - **Cross-check:** on 2026-11-30 it matches the script's `features()` exactly (NABIL 51.8%, UPPER 19.0%).
    - **Tests:** 4 backend tests and 2 vitest tests. Nothing else reads it: no score, decision or alert.

### 8.6 News (built 2026-11-30)

- **Source spike:**
  - **sharesansar** `/category/latest` shows only the newest 10 items; its paging is client-side.
  - **merolagani's English handler** returns paged JSON: `webrequesthandler.ashx?type=get_news&newsID=0&newsCategoryID=0&symbol=…&page=…&pageSize=20&languageType=EN`.
    - It gives id, title, a short overview and a Nepal-time timestamp.
    - It tags company news itself (`symbol=NABIL`).
    - Market items carry company links with `data-symbol='…'`.
- [x] **P8-23** `NewsProvider` scrapes headline lists (title, url, source, published_at) into `news_items`, tagged by symbol or company-name match in `news_item_stock`. Runs every evening, with a manual refresh. *Built as:*
  - **Code:** `MerolaganiClient::news()`, `Terminal\ImportNews`, `php artisan market:news [--pages=N]`.
  - **Schedule:** every two hours, 08:00–21:00 Asia/Kathmandu, every day. A run stops at the first page with nothing new.
  - **Manual refresh:** `POST /terminal/news/refresh`, throttled to 6 a minute.
  - **Stored:** headline, a teaser of up to 240 characters, the link and the time. Article text is not stored.
  - **Company tagging:** from merolagani's own `data-symbol` links.
    - The first pattern, matching the link text, failed because the popover markup holds `>` characters. It was caught on the real feed and fixed.
    - `<SYMBOL> CN` also pulls that company's own feed, at most every 6 hours, so company news is complete without polling about 280 feeds.
  - **Backfill:** 30 pages = 600 headlines (2026-08-04 → 2026-11-30); 157 are linked to shares.
- [x] **P8-24** `N` panel for the market and `<SYMBOL> CN` for a company. Headlines link out, and article text is not copied. *Built:*
  - grouped by Nepal-time day, with topic filter chips and a "Check now" button
  - clickable symbols that load the share into linked panels
  - a `stale` notice when merolagani does not answer and stored headlines are shown
  - no function code collides with a stored NEPSE symbol (checked)
- [x] **P8-25** *(Replaced by keyword rules.)* Optional local-LLM tag (results, dividend, AGM, regulatory), text only. Off by default because the model is slow.
  - *Built instead:* keyword rules on the headline (`ImportNews::TAGS`). On the 600-headline backfill: dividend 70, results 53, regulator 36, AGM 32, issue 22, merger 2.
  - *Why:* the local model took minutes per item and failed grounding in 7.1. The panel says the topic tags are keyword rules and can miss.
  - *Tests:* backend `NewsTest` 5; full suite 575 passed; frontend 146.

## Exit gate
- [ ] The user runs a full morning routine from `/terminal` (`MOST` → `IMAP` → a share's `GP`/`DES`/`RV` → `PORT` → `ALRT`) without opening another page.
- [ ] Monitor and stats numbers match merolagani and the stored bars on three spot-checked days.

## Risks
- **Scrapers break** (8.5, 8.6). Mitigation: provider interface, typed `*Unavailable` exceptions, and a stale-data banner. The terminal keeps working without them.
- **Heavy payloads on a 16 GB machine.** Mitigation: send 25-stock batches or columns to the engine, cache per as-of date, and never load the whole market's raw bars in the browser.
- **Statistics read as predictions.** Mitigation: show the sample size and as-of date everywhere, and label anything unproven as "context only".

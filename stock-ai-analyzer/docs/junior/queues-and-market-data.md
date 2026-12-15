# Queues and market-data operations

All commands below are run from the project root (the folder containing `docker-compose.yml`) in
PowerShell.

## What each queue handles

| Queue | Horizon supervisor | Processes | Work |
|---|---|---:|---|
| `ai` | `supervisor-ai` | 1 | User-requested chart analyses; serialized because one local GPU/model should handle one analysis at a time |
| `market-sync` | `supervisor-market-sync` | 1 | Merolagani batch coordinator and one network sync job per symbol; a single process keeps provider requests serial |
| `market-scan` | `supervisor-market-scan` | 1 | Everything that reads stored bars through the engine: the scan, the pulse, the strategy report, the alpha review and the quick-trend re-tests. Job timeout 900 seconds |
| `market-data` | `supervisor-market-data` | 1 | Compatibility queue for jobs queued before the queue split; remove this supervisor only after the queue is empty |
| `evaluation` | `supervisor-evaluation` | 1 | Re-evaluate open predictions after bars arrive |
| `default` | `supervisor-default` | 2 locally | General work, including the stuck-analysis watchdog |

The sync and scan queues have independent workers, but each still runs one job at a time. This
protects Merolagani from parallel requests and avoids multiplying load on the engine. Market-scan
workers have 256 MB of memory, which is why jobs that send years of history to the engine either
send columns (strategies, alpha) or batches of 25 stocks (quick-trend re-tests).

Because `market-scan` is one process, the evening's work runs one job after another: the scan's
per-stock jobs, then pulse and strategies, which were queued behind them. A slow scan delays the
other pages; it never runs them on stale bars.

## Job inventory

| Job | Queue | What it does |
|---|---|---|
| `AnalyzeChartJob` | `ai` | Runs a user-requested chart analysis through the engine, reports progress, and stores the result. Transient engine failures are retried. |
| `SyncMerolaganiPricesJob` | `market-sync` | Coordinator used by the schedule and dashboard. Selects symbols, spaces provider requests, creates a batch, then chains evaluation, scan, pulse and strategies after completion. |
| `SyncMerolaganiStockJob` | `market-sync` | Fetches one symbol's daily OHLCV and reference snapshot (fundamentals). First import fetches available history; routine sync re-asks for the recent window. |
| `ScanMarketJob` | `market-scan` | Selects active NEPSE ordinary shares with at least 60 daily bars and a bar within 30 days of the newest, and registers one scan job per stock. |
| `ScanStockJob` | `market-scan` | Sends up to 2,000 daily bars for one stock to the engine (no narrative) and saves its `market_scans` row. Retries transient engine failures. |
| `BuildMarketPulseJob` | `market-scan` | Builds the day's What's working page (`market_pulses`) and its quick-trend signals; fills each signal's opportunity-or-trap verdict from the stock's full-history profile. |
| `BuildStrategyReportJob` | `market-scan` | Builds the quant model and investor-style screens (`strategy_reports`) from bars and fundamentals in one engine call. |
| `RunAlphaReviewJob` | `market-scan` | Friday review of the alpha portfolio: decides exits and entries, writes `alpha_reviews` and `alpha_positions`. Idempotent per data date. |
| `ReviewQuickTrendJob` | `market-scan` | Weekly (12 months) or monthly (3 years) re-test of the quick-trend setup (`quick_trend_reviews`). A losing weekly re-test turns new signals watch-only. |
| `EvaluatePredictionsJob` | `evaluation` | Re-checks open user predictions against bars after their analysis date and records resolved outcomes. |
| `StuckAnalysisWatchdog` | `default` | Runs every five minutes and moves analyses left `running` by a dead worker into a terminal failure state. |

### Job flow

```text
Dashboard button / 17:00 schedule / market:sync-merolagani --queue
  -> SyncMerolaganiPricesJob (registers a sync batch)
  -> SyncMerolaganiStockJob per symbol on market-sync
  -> when the batch finishes:
       EvaluatePredictionsJob            (evaluation)
       ScanMarketJob -> ScanStockJob xN  (market-scan)
       BuildMarketPulseJob               (market-scan)
       BuildStrategyReportJob            (market-scan)

Friday 20:45   RunAlphaReviewJob                   (market-scan)
Friday 21:00   ReviewQuickTrendJob(weekly)         (market-scan)
1st, 21:30     ReviewQuickTrendJob(monthly)        (market-scan)
Mon–Fri 20:00 / 20:30   pulse / strategies safety nets, in case the chain never fired
```

The sync coordinator spaces symbols out (default: two seconds) and allows individual failures, so
one unavailable symbol does not cancel the rest. The pulse and strategy builds rebuild the same day
in place, so a safety-net run after a successful chain is harmless.

The `market-data` supervisor exists to finish old queued work from before the queue split. It is not
the destination for new jobs. Check its queue depth in Horizon before removing that compatibility
supervisor in a later deployment.

## Dashboard controls: what each button does

On **Dashboard → Market data**:

- **Sync prices now**: starts the Merolagani daily-price sync. It refuses to start another sync while
  the latest sync batch is still running. Once the sync batch finishes, the app evaluates open
  predictions, starts a market scan, and rebuilds the pulse and strategy pages. It does not import
  the symbol list and does not run the alpha review.
- **Re-scan only**: scans already stored bars without contacting Merolagani. It is disabled while
  sync or scan work is running. It does not rebuild the pulse or strategies.
- **Progress display**: the counters and progress bars come from Laravel's `job_batches` table.
  Closing the browser does not cancel the work. Failed symbols are shown separately from completed
  work.
- **Coverage**: stocks with bars, total daily bars, newest stored bar date, count of successful scan
  rows, and latest scan date. A rescan changes scan freshness, not the underlying market-data date.

The scanner, pulse, investor, quant and alpha pages are read views; they never trigger work. Use the
commands below to refresh one by hand.

## Market data workflows

### Initial setup or symbol-list refresh

```powershell
docker compose exec backend php artisan market:import-merolagani-symbols --dry-run
docker compose exec backend php artisan market:import-merolagani-symbols
```

This adds ordinary shares from Merolagani's list. It does not remove/deactivate existing symbols or
overwrite existing names and types. Run the normal sync afterward to fetch their bars.

### Normal scheduled sync

The `scheduler` container runs `SyncMerolaganiPricesJob` at 17:00 Asia/Kathmandu, after the NEPSE
close. A first sync for a symbol fetches its available history; later syncs request a recent window
and can correct recently restated bars. This is daily data, not a live feed.

### Manual full-market sync

Prefer the queue so the terminal can close, the progress can be watched, and the scan, pulse and
strategies follow automatically:

```powershell
docker compose exec backend php artisan market:sync-merolagani --queue
```

For a single stock or a small foreground check (bars only, nothing chained):

```powershell
docker compose exec backend php artisan market:sync-merolagani PCBL
docker compose exec backend php artisan market:sync-merolagani PCBL NABIL
```

The first request for a stock fetches its history automatically. `--backfill` explicitly asks for
the whole available history again:

```powershell
docker compose exec backend php artisan market:sync-merolagani --backfill --queue
```

Use backfill sparingly; it creates a much longer provider request queue. `--spacing=5` can increase
the gap between symbols on a queued sync if the provider is returning errors.

### Rebuild a page from stored bars

```powershell
docker compose exec backend php artisan market:scan --queue             # Scanner (all stocks, through Horizon)
docker compose exec backend php artisan market:scan PCBL                # Scanner, one stock, foreground
docker compose exec backend php artisan market:pulse                    # What's working
docker compose exec backend php artisan market:strategies               # Investor styles + Quant model
docker compose exec backend php artisan market:alpha                    # Alpha portfolio (keeps a review already filed)
docker compose exec backend php artisan market:review-quick-trend --period=weekly    # or --period=monthly
```

The foreground scan prints a ranked summary. To change the scan's trading-style profile, use
`--style=intraday`, `swing`, `positional`, or `investing`. The other commands run in the terminal,
not through Horizon, and print what they built.

`market:alpha --force` undoes the review already filed for the latest data (its entries and exits)
and runs it again. Only use it to correct a review that ran on bad or incomplete bars, and check
`/alpha` afterwards.

### Fill Merolagani gaps

Sharesansar can fill some securities with no Merolagani bars and can supply turnover:

```powershell
docker compose exec backend php artisan market:sync-sharesansar --missing --backfill
```

Do not mix Sharesansar's unadjusted bars into a symbol already holding Merolagani's adjusted bars.
The command refuses that by default; `--force` bypasses the safeguard and can make indicators
meaningless. For other feeds or corrected histories, use the Market data CSV import and follow
[the CSV format guide](../csv-format.md).

## What to do after a queue is run

1. Open <http://localhost:8000/horizon> and verify the corresponding batch is progressing.
2. On Dashboard, wait for the progress indicator to finish; check the failed count as well as the
   percentage.
3. Confirm **Latest bar** advanced to the expected trading date after a sync. For a holiday or
   provider delay, an unchanged date can be correct.
4. Confirm **Stocks scanned** and **Last scan** changed after scan completion. Open `/scanner` and
   check for unreadable rows or error messages.
5. Open `/pulse` and `/investors`: their date should match the latest bar once the `market-scan`
   queue has drained.
6. On Fridays, open `/alpha` after the review and check that the week's entries and exits are listed
   with reasons.
7. If sync reports failures, review the logs and retry only after the provider or network problem is
   resolved. Re-syncing is idempotent and safe.

Useful checks:

```powershell
docker compose exec backend php artisan horizon:status
docker compose exec backend php artisan queue:failed
docker compose exec backend php artisan schedule:list
docker compose logs --since 30m horizon
docker compose logs --since 30m backend
curl http://localhost:8000/api/v1/market-data/status
```

`queue:failed` lists jobs that exhausted their retries; Horizon also shows failed jobs and batch
progress. Do not assume a 100% bar means zero errors—the failed count is separate. After fixing the
cause, either retry failed jobs in Horizon or, for market data, safely re-run the idempotent sync or
scan:

```powershell
docker compose exec backend php artisan queue:retry all
```

Use `queue:retry all` only after reviewing the failure list; it retries unrelated failed jobs too.
For long-running batches, allow them to finish instead of repeatedly pressing the buttons.

## Troubleshooting

| Symptom | Check / action |
|---|---|
| A batch is queued but not moving | `docker compose ps`; `horizon:status`; inspect Horizon logs and the Horizon dashboard |
| Bars are stale after sync | Check failed jobs and `merolagani.sync.unavailable`; verify network access/provider response; retry after the provider recovers |
| Scan waits while sync is active | Expected: the automatic scan begins only after the sync batch completes |
| Sync proceeds while a scan runs | Expected: `market-sync` and `market-scan` have distinct workers |
| Pulse or strategies are a day behind | They queue behind the scan on `market-scan`; wait for it to drain, or check that queue's failed jobs and run `market:pulse` / `market:strategies` |
| Alpha page did not change on Friday | Check `schedule:list` and the scheduler log; the review keeps a review already filed for the same data, so re-running without new bars changes nothing |
| Quick-trend signals are watch-only | The weekly re-test averaged below 0 R over at least 30 trades. Intended; signals come back after a positive re-test |
| A stock does not appear in the scan | It must be an active NEPSE ordinary share with at least 60 daily bars and a bar within 30 days of the newest. Debentures, bonds, mutual funds and promoter shares are excluded |
| A scan row has an error | Check `scan.engine_unavailable` and the engine logs; retry after the engine is healthy |
| A job fails right after a PHP change | Horizon runs old code until restarted: `docker compose restart horizon` |
| A job fails with a memory error | Market-scan workers have 256 MB; see the note under "What each queue handles" |
| Old work is visible under `market-data` | The compatibility supervisor drains jobs queued before the split; do not delete the queue |
| Progress stops and workers are down | Restart Horizon only after checking in-flight work: `docker compose restart horizon` |

See [the scanner guide](../scanner.md) for what scores and historical rates mean. Historical
direction rates are not setup-specific profit probabilities or guarantees.

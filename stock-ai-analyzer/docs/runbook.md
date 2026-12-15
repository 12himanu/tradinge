# Runbook

Commands run from the repository root (`E:\trading\stock-ai-analyzer`, the folder containing
`docker-compose.yml`) in PowerShell unless noted.

For an onboarding walkthrough covering the buttons, queue flows, and what to verify after a run,
see the [junior operator guide](junior/README.md).

## Start and stop

```powershell
docker compose up -d            # start everything (add --build after Dockerfile changes)
docker compose ps               # status and health
docker compose stop             # stop, keeping data
docker compose down             # remove containers, keep the database and Redis volumes
docker compose down -v          # also delete the database, Redis data and frontend caches
```

| URL | What |
|-----|------|
| http://localhost:3000 | App |
| http://localhost:3000/pulse | What's working: market pulse and quick-trend signals |
| http://localhost:3000/scanner | Latest scan of every ordinary share; a row opens `/stocks/{symbol}` |
| http://localhost:3000/investors | Which stocks fit each investor style (Buffett, Templeton and others) |
| http://localhost:3000/quant | Simons-style quant model and how it does on NEPSE |
| http://localhost:3000/alpha | Alpha portfolio: ten shares, reviewed weekly |
| http://localhost:3000/forecast | Next day and next week for one stock ([forecast.md](forecast.md)) |
| http://localhost:8000/api/v1/health | Health of the database, Redis, the engine and Ollama |
| http://localhost:8000/docs/api | API documentation (Scramble) |
| http://localhost:8000/horizon | Queue dashboard |
| http://localhost:8100/health | Engine health (`/livez` for liveness only) |

## After changing code or configuration

The dev containers bind-mount the source, but not every process picks up a change by itself.

| You changed | Do this |
|---|---|
| `backend/.env` | `docker compose restart backend horizon scheduler` — the API runs with `--no-reload` |
| PHP code that a queued job runs | `docker compose restart horizon` — workers keep the old code in memory |
| A schedule in `backend/routes/console.php` | `docker compose restart scheduler` |
| A new artisan command | Add it to `withCommands([...])` in `backend/bootstrap/app.php`; commands under `app/Presentation/Console` are not auto-discovered |
| Python code or `ai-engine/config/*.yaml` | `docker compose restart ai-engine` |
| `MODEL_PROFILE` or other root `.env` values for the engine | `docker compose up -d ai-engine` |
| `frontend/package.json` | `docker compose exec frontend npm install`, then `docker compose restart frontend` (the container keeps its own Linux `node_modules`) |
| A new Next.js route folder, or a fix that does not appear | `docker compose restart frontend` (Turbopack sometimes serves a stale chunk) |
| The stock page profile's shape or wording | Bump the cache key version in `BuildStockProfile` (`stock-profile:v3:`), or old cached profiles are served for a day |

`.env` (root) holds shared values: ports, database credentials, the engine secret, the owner account.
`backend/.env` holds Laravel settings. `py infra/scripts/init_env.py` creates both and never
overwrites existing values.

## Database

```powershell
docker compose exec backend php artisan migrate                 # apply new migrations
docker compose exec backend php artisan migrate:status          # what has and has not run
docker compose exec backend php artisan migrate:fresh --seed    # reset: drops every table, then seeds
docker compose exec backend php artisan db:seed                 # re-run seeders (idempotent)
docker compose exec postgres psql -U stock_ai stock_ai          # SQL shell
```

The owner account comes from `OWNER_EMAIL` and `OWNER_PASSWORD` (at least 12 characters). Changing
them and re-running `db:seed` updates the account.

Tests use the separate `stock_ai_testing` database. The test suite refuses to start against any
other database.

Tables written by the evening jobs, useful when checking a run by hand:

| Table | Written by | One row per |
|---|---|---|
| `price_bars` | merolagani / sharesansar sync, CSV import | stock, timeframe, bar |
| `market_scans` | `ScanStockJob` | stock (latest scan) |
| `market_pulses` | `BuildMarketPulseJob` | trading day (rebuilt in place) |
| `strategy_reports` | `BuildStrategyReportJob` | trading day (rebuilt in place) |
| `quick_trend_reviews` | `ReviewQuickTrendJob` | weekly or monthly re-test |
| `alpha_reviews`, `alpha_positions` | `RunAlphaReviewJob` | weekly review (NAV chain); position held |

## Backups

The Windows task **Stock AI Analyzer backup** runs `infra/scripts/backup.ps1` every day at 22:30. If the PC was off, it runs at the next start.

**What a backup holds:** one encrypted `.7z` in `C:\Backups\stock-ai-analyzer` containing
- a `pg_dump` of the whole database (about 120 MB on 2026-12-15),
- the `storage/` folder,
- the row counts at dump time.

**Which copies are kept:** the newest 7 daily copies, plus one copy for each of the 4 weeks before them. The log is `C:\Backups\stock-ai-analyzer\backup.log`.

**The key:** `C:\Users\<you>\.stock-ai-backup-key`, readable only by your Windows account.
- **Keep a copy of the key off this PC** (in a password manager or on paper). Without it, no backup can be opened.
- C: and E: are on the same physical disk, so a disk failure loses both. Copy an archive to a USB drive or cloud storage now and then.
- **Docker must be running at 22:30.** If it isn't, the run fails and says so in the log.

```powershell
# back up now
powershell -ExecutionPolicy Bypass -File infra/scripts/backup.ps1
# prove the newest backup restores (scratch database restore_check; live data untouched)
powershell -ExecutionPolicy Bypass -File infra/scripts/restore.ps1
# disaster recovery: replace the live database and storage/ with a backup
docker compose stop backend horizon scheduler frontend
powershell -ExecutionPolicy Bypass -File infra/scripts/restore.ps1 -Mode Live -Archive <file.7z> -Force
docker compose up -d
```

**Restore check (2026-12-15):** passed. All 41 tables restored. 40 had identical row counts. `floorsheet_trades` was short by the rows an import wrote after the dump. Run the check once a month and after any change to `backup.ps1`.

## Schedule

The `scheduler` container runs these (all times Asia/Kathmandu). NEPSE trades Monday to Friday.

| When | What | Notes |
|---|---|---|
| Every 5 minutes | `StuckAnalysisWatchdog` | Fails analyses left `running` by a dead worker |
| Mon–Fri 16:00 | `EvaluatePredictionsJob` | Safety net; the sync below re-scores predictions anyway |
| Daily 17:00 | `SyncMerolaganiPricesJob` | Then, when the batch finishes: evaluate predictions, scan, pulse, strategies |
| Mon–Fri 20:00 | `BuildMarketPulseJob` | Safety net for an evening whose sync chain never fired |
| Mon–Fri 20:30 | `BuildStrategyReportJob` | Safety net, as above |
| Fri 20:45 | `RunAlphaReviewJob` | Weekly alpha portfolio review; idempotent per data date |
| Fri 21:00 | `ReviewQuickTrendJob(weekly)` | Re-tests the quick-trend setup over the trailing 12 months |
| 1st of month 21:30 | `ReviewQuickTrendJob(monthly)` | Trailing 3 years, by year |

```powershell
docker compose exec backend php artisan schedule:list           # what is scheduled and when it runs next
```

## Market data

NEPSE daily bars import themselves at 17:00 Kathmandu from merolagani — full details in
[market-data.md](market-data.md) and a step-by-step walkthrough in
[getting-started.md](getting-started.md#5-market-data-the-scraper). The short version:

```powershell
docker compose exec backend php artisan market:import-merolagani-symbols  # once: create every listed ordinary share
docker compose exec backend php artisan market:sync-merolagani PCBL       # sync one symbol now
docker compose exec backend php artisan market:sync-merolagani            # sync every active stock now (foreground)
docker compose exec backend php artisan market:sync-merolagani --queue    # same, through Horizon (then scan, pulse, strategies)
```

The first run for a symbol takes its whole history (PCBL: ~3,500 bars, about 8 seconds). Later runs
take the last ten days. Everything is idempotent, so re-running is always safe. Only the queued run
(`--queue`, the dashboard button or the schedule) chains the scan, pulse and strategies afterwards;
a foreground sync imports bars only.

The sync also brings in the NEPSE index (the `NEPSE` row, type `index`); bars only, no company
snapshot. To catch it up by hand: `market:sync-merolagani NEPSE`.

Sharesansar fills what merolagani does not chart and carries turnover:

```powershell
docker compose exec backend php artisan market:sync-sharesansar --missing --backfill
```

It refuses to write over a symbol that already holds merolagani's adjusted bars; `--force` overrides
that and mixes price scales. For anything neither source covers — another exchange, a corrected
history, intraday bars — import OHLCV CSV files on the **Market data** page. Accepted formats:
[csv-format.md](csv-format.md).

## Analysis jobs by hand

Everything below reads stored bars only, so run a sync first if the data is old. Each one is safe to
repeat.

```powershell
docker compose exec backend php artisan market:scan                     # every active ordinary share, foreground
docker compose exec backend php artisan market:scan PCBL                # one symbol
docker compose exec backend php artisan market:scan --queue             # through Horizon; --style=intraday|swing|positional|investing
docker compose exec backend php artisan market:pulse                    # rebuild today's "What's working" page
docker compose exec backend php artisan market:strategies               # quant model + investor-style screens (~10 s in the engine)
docker compose exec backend php artisan market:review-quick-trend --period=weekly   # or monthly
docker compose exec backend php artisan market:alpha                    # alpha review; keeps a review already filed for this data
docker compose exec backend php artisan market:alpha --force            # undo that review and file it again
```

What each one is for: [scanner.md](scanner.md), and the Phase 7 notes in
[planning/phase-7-expert-advisor.md](planning/phase-7-expert-advisor.md).

- A scheduled or full scan skips stocks whose last bar is more than 30 days behind the newest bar
  (suspended or delisted). Naming a symbol scans it regardless.
- The scan sends `narrative: false`, so no LLM runs during a scan; a stock takes seconds, not minutes.
- If the weekly quick-trend re-test averages below 0 R over at least 30 trades, new quick-trend
  signals turn **watch-only** (`meta.health` on `/api/v1/market-pulse`). They switch back on when a
  later re-test is positive. This is intended behaviour, not a fault.
- New quick-trend signals take **half size** (0.25% risk instead of 0.5%) while NEPSE is down over
  120 sessions. The pulse and the stock page say so (`market_filter` in the pulse payload), and each
  re-test splits its trades by index up and index down (`by_market`). If the index has no bar
  within 7 days of the market, the filter reads "not checked" and keeps full size: sync `NEPSE`.
- `market:alpha --force` undoes the latest review's swaps before re-running it. Use it only to
  correct a review run on bad data.

## Research backtests (engine CLI)

These run on the host against a bars export and are for research, not daily operation.

```powershell
docker compose exec postgres psql -U stock_ai stock_ai -c "\copy (select s.symbol, b.bar_time::date as date, b.open, b.high, b.low, b.close, b.volume from price_bars b join stocks s on s.id = b.stock_id where b.timeframe = '1D' order by 1, 2) to '/tmp/bars.csv' with csv header"
docker compose cp postgres:/tmp/bars.csv bars.csv   # not `> bars.csv`: PowerShell 5.1 would re-encode it
cd ai-engine
.venv\Scripts\python.exe -m ai_engine.cli backtest --bars ..\bars.csv --from 2021-01-01        # decision policy, ~1.5 h on 14 workers
.venv\Scripts\python.exe -m ai_engine.cli backtest-quick --bars ..\bars.csv --from 2021-01-01  # quick-trend setup
.venv\Scripts\python.exe -m ai_engine.cli analyze --csv path\to\PCBL.csv --symbol PCBL         # one stock, deterministic
```

Reports are written to `backtest-report.md` / `quick-trend-report.md` with trade CSVs beside them
(change with `--out` and `--trades`).

## Models (Ollama)

Ollama runs natively on Windows. The containers reach it at `host.docker.internal:11434`.

```powershell
ollama list                                   # installed models and their digests
ollama pull qwen2.5vl:3b                      # vision model, gpu_4gb profile
ollama pull qwen3:4b                          # text model, gpu_4gb profile
py infra/scripts/benchmark_ollama.py          # measure; writes infra/benchmark-report.md
py infra/scripts/benchmark_ollama.py --pin    # also pin the measured digests in ai-engine/config/models.yaml
```

The benchmark uses the three newest chart screenshots under `storage/charts`, so upload a few real
charts first, or pass `--charts a.png b.png c.png`. The active profile is `MODEL_PROFILE` in `.env`.
After changing it, run `docker compose up -d ai-engine`. Models are used for chart analyses only
(symbol check and narrative); scans, pulse, strategies and the alpha portfolio never call them.

## Logs

```powershell
docker compose logs -f backend horizon        # Laravel (JSON lines, with request ids)
docker compose logs -f ai-engine              # engine (structlog JSON)
docker compose logs -f scheduler              # which scheduled tasks fired
docker compose logs -f frontend
docker compose exec backend php artisan pail  # live Laravel log tail
```

Useful log events: `merolagani.sync.queued` / `.finished` / `.batch_failed`, `scan.queued` /
`scan.finished` / `scan.no_stocks`.

## Checks and generated code

```powershell
powershell -ExecutionPolicy Bypass -File infra/scripts/check.ps1     # everything; -Only backend|engine|frontend
cd frontend; npm run gen:api                                          # OpenAPI → contracts/openapi.json → src/lib/api/schema.d.ts (needs PHP on the host)
cd ai-engine; .venv\Scripts\uv.exe run python scripts/export_schemas.py   # Pydantic → ai-engine/contracts/*.schema.json
```

Without PHP on the host, generate the API types through the containers:

```powershell
docker compose exec backend php artisan scramble:export --path=/var/www/contracts/openapi.json
docker compose exec frontend npx openapi-typescript ../contracts/openapi.json -o src/lib/api/schema.d.ts
```

Host-side gotchas: `uv` is not on PATH (use `ai-engine\.venv\Scripts\uv.exe`); host Python defaults
to cp1252, so set `PYTHONUTF8=1` for scripts that read the repo; in Git Bash prefix
`MSYS_NO_PATHCONV=1` on `docker compose exec` commands with absolute container paths. Do not run
Pint over `backend/bootstrap/cache` — if it happens, `docker compose exec backend php artisan
package:discover` restores `packages.php`.

## Troubleshooting

| Symptom | Fix |
|---------|-----|
| Health shows "Ollama isn't running" | Start Ollama from the Start menu; check that `curl http://localhost:11434/api/tags` answers |
| Reports warn the screenshot "was not checked against the symbol" | The vision model is missing: `ollama pull qwen2.5vl:3b`. Or turn the check off with `SYMBOL_CHECK_ENABLED=false` |
| An analysis fails with `SYMBOL_MISMATCH` | The chart's title names another company. Relink it to the right symbol on the error, or confirm it if the model misread |
| Health shows Redis or the database down | `docker compose ps`; `docker compose restart redis postgres` |
| Login returns 419 | Clear the site's cookies for localhost and reload |
| Uploads fail with "failed to upload" for large files | Screenshots over 10 MB are rejected; PHP's own limit is 12 MB (`infra/docker/php/php.ini`) |
| Frontend shows module-not-found errors after a dependency change | `docker compose exec frontend npm install`, then `docker compose restart frontend` |
| A PHP fix works in tests but not in a queued job | Horizon still runs the old code: `docker compose restart horizon` |
| `Command "market:..." is not defined` | The command is missing from `withCommands` in `backend/bootstrap/app.php` |
| What's working / Investor styles / Quant / Alpha show nothing or yesterday's date | Check Horizon's `market-scan` queue for failures, then run `market:pulse`, `market:strategies` or `market:alpha` by hand. They need a finished sync first |
| A command says "No current ordinary shares with enough bars" | No synced bars yet: `market:sync-merolagani --queue` and wait for it to finish |
| Quick-trend signals say "watch-only" | The weekly re-test lost money; see "Analysis jobs by hand" above. Signals return after a positive re-test |
| The stock page shows old wording after a change | Bump the profile cache version in `BuildStockProfile`, or `docker compose exec backend php artisan cache:clear` |
| Quick-trend page says "Market not checked" | The NEPSE index is stale: `market:sync-merolagani NEPSE`, then `market:pulse` |
| A stock is missing from the scanner | It must be an active ordinary share with at least 60 daily bars and a bar within 30 days of the newest |
| Engine job fails with memory errors in Horizon | Workers have 256 MB; jobs that send history to the engine must batch (the quick-trend review sends 25 stocks per call) |


claude --resume 16736f25-b6ea-4ede-ab2c-578f4c1e6331

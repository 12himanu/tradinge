# Junior operator and developer guide

This is the practical guide for starting, operating, and troubleshooting the project. Run the
PowerShell commands from the project root (`E:\trading\stock-ai-analyzer`, the folder containing
`docker-compose.yml`).

## What runs

| Service | Purpose | Local address |
|---|---|---|
| `frontend` | Next.js website and API proxy | <http://localhost:3000> |
| `backend` | Laravel API, authentication, and database access | <http://localhost:8000> |
| `postgres` | Persistent application data | Port 5442 on the host |
| `redis` | Queues and cache | Port 6390 on the host |
| `horizon` | Runs queued backend jobs | <http://localhost:8000/horizon> |
| `scheduler` | Starts scheduled tasks: the 17:00 sync, evening safety nets, Friday reviews | No web page |
| `ai-engine` | Stateless Python analysis service (scans, pulse, strategies, alpha, stock profiles, chart analyses) | <http://localhost:8100> |
| Ollama | Optional local language/vision models for chart analyses; runs on Windows, not Docker | <http://localhost:11434> |

Laravel owns the database. The Python engine does not store application data: Laravel sends it the
bars it needs, and saves what comes back. Redis holds queued work; Horizon workers read it and
update PostgreSQL through Laravel.

## What the pages are for

| Page | What it shows | Refreshed by |
|---|---|---|
| Dashboard | Market-data coverage, sync and scan progress, the buttons below | Live |
| Analyze | Upload a chart screenshot for a full analysis | User request (`ai` queue) |
| What's working (`/pulse`) | Which setups have been paying lately, and today's quick-trend signals | After each sync; 20:00 safety net |
| Scanner | Every ordinary share's latest reading; a row opens the stock page | After each sync |
| Stock page (`/stocks/{symbol}`) | Buy, stop and sell levels, "opportunity or trap", system record, position calculator | On open, cached per last bar |
| Investor styles (`/investors`) | Which stocks fit Buffett, Templeton and other styles | After each sync; 20:30 safety net |
| Quant model (`/quant`) | The Simons-style model's ranking and how it has done on NEPSE after costs | Same as above |
| Alpha portfolio (`/alpha`) | Ten shares held about three months; what joined and left this week, and why | Friday 20:45 |
| Forecast | Next day and next week for one stock | On request |
| History, Journal, Performance | Past analyses, your trades, and how the system's calls turned out | On request; predictions scored after each sync |
| Market data | CSV import and per-stock bar coverage | On request |

Every number on these pages comes from stored daily bars. None of them is a live price.

## First-time setup

Prerequisites: Docker Desktop with WSL2, Python 3.12 (`py`), and (for AI chart descriptions)
Ollama for Windows. A GPU is optional for the application but useful for local models.

```powershell
py infra/scripts/init_env.py
docker compose up -d --build
docker compose exec backend php artisan migrate --seed
docker compose exec backend php artisan market:import-merolagani-symbols
docker compose exec backend php artisan market:sync-merolagani --queue
Get-Content .env | Select-String "OWNER_"
```

The first sync downloads every stock's whole history, so give it time (watch it on the Dashboard or
in Horizon). When it finishes, the scan, pulse and strategies build themselves. The alpha portfolio
and the quick-trend re-tests wait for their Friday schedule; run them now if you want them sooner:

```powershell
docker compose exec backend php artisan market:alpha
docker compose exec backend php artisan market:review-quick-trend --period=weekly
docker compose exec backend php artisan market:review-quick-trend --period=monthly
```

Sign in at <http://localhost:3000> with the owner credentials from `.env`. Pull the local models if
you want image-symbol checks and LLM-written narrative on chart analyses:

```powershell
ollama pull qwen2.5vl:3b
ollama pull qwen3:4b
```

Check that services are up:

```powershell
docker compose ps
curl http://localhost:8000/api/v1/health
curl http://localhost:8100/livez
```

The engine's `/livez` checks whether its process is alive. `/health` also reports readiness and
Ollama/model status. If Ollama is unavailable, everything except chart-analysis narrative and the
screenshot symbol check keeps working.

## Normal start, stop, and safe reset

```powershell
docker compose up -d       # start or resume
docker compose ps          # inspect service state
docker compose stop        # stop containers, preserve data
docker compose down        # remove containers, preserve named data volumes
```

Do **not** use `docker compose down -v` unless you deliberately want to delete the database, Redis
queue data, and frontend caches. Do not restart Redis while jobs are in flight unless you understand
the effect on queued work.

## After you change something

| You changed | Restart |
|---|---|
| `backend/.env` | `docker compose restart backend horizon scheduler` |
| PHP code run by a job | `docker compose restart horizon` (workers keep old code in memory) |
| `backend/routes/console.php` (schedule) | `docker compose restart scheduler` |
| Python code or engine YAML config | `docker compose restart ai-engine` |
| Frontend dependencies | `docker compose exec frontend npm install`, then `docker compose restart frontend` |
| A Dockerfile or dependency lock | `docker compose up -d --build <service>` |

A new artisan command also has to be added to `withCommands([...])` in `backend/bootstrap/app.php`,
or Laravel will say it is not defined. The full list is in the [runbook](../runbook.md#after-changing-code-or-configuration).

## Daily operator workflow

1. Keep Docker services running. Nothing needs pressing on a normal day.
2. At 17:00 Asia/Kathmandu the scheduler syncs NEPSE bars. When the sync batch finishes, it scores
   open predictions, scans every stock, and rebuilds What's working and the strategy pages.
3. The next morning, check the Dashboard's **Market data** card: **Latest bar** should be the last
   trading day, and the failed count should be 0 or explained.
4. On Fridays, check `/alpha` after 20:45 for the week's swaps, and `/pulse` after 21:00 for the
   quick-trend health (live or watch-only).
5. Use **Sync prices now** only for initial loading, a catch-up after downtime, or a requested
   refresh. Use **Re-scan only** if bars are current but you want new scan results.

The full schedule is in the [runbook](../runbook.md#schedule).

Merolagani supplies **daily bars**, not live intraday ticks. A scan during market hours can only read
the latest bar available in the database; it cannot track a live session. The scanner distinguishes
the latest bar date from the time its scan was saved.

## Reading the results honestly

- Probabilities and win rates are measured on past NEPSE bars, after NEPSE costs where stated. They
  are records, not promises.
- "Trap" and "opportunity" come from how each pattern actually did on NEPSE over the next ten
  sessions, not from its textbook name.
- The quant model beats the market before costs but not after; its page says to use the ranking as
  a filter. The alpha portfolio's replay is ahead of the market after costs, but most of its edge
  came from two years (2021 and 2024).
- Quick-trend signals turn **watch-only** on their own when the weekly re-test loses money. That is
  the system protecting you, not a fault.
- While the NEPSE index is down over 120 sessions, new quick-trend signals are shown at **half
  size**. Trades taken in such markets lost money on average from 2021 to 2026. The evidence is
  suggestive rather than proven, so the setup still signals, and the weekly re-test keeps
  measuring both sides ("By market" in the setup check).

## More detail

- [Queues, jobs, dashboard buttons, and recovery](queues-and-market-data.md)
- [AI engine, endpoints, models, and health checks](ai-engine.md)
- [Project runbook](../runbook.md)
- [How the application works](../how-it-works.md)
- [Market data sources and limits](../market-data.md)
- [Scanner interpretation](../scanner.md)
- [Phase 7: expert advisor, pulse, strategies, alpha](../planning/phase-7-expert-advisor.md)

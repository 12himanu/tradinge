# AI engine and model operations

## Responsibilities and request path

The Python service in `ai-engine/` is a stateless FastAPI service on port 8100. Laravel owns the
database, queues the work, assembles each request (including the bars), and saves the returned
result. The engine never reads PostgreSQL or Redis.

```text
Laravel job -> HMAC-signed HTTP request -> ai-engine -> structured response -> Laravel -> PostgreSQL
```

The backend signs each request with the shared `ENGINE_HMAC_SECRET`. Do not copy secrets into code,
logs, or documentation.

## Endpoints

| Endpoint | Called by | What it does |
|---|---|---|
| `GET /livez`, `GET /health` | You, Laravel health | Process alive; readiness plus Ollama/model status |
| `GET /v1/models` | Laravel | Models the active profile expects |
| `POST /v1/analyze` | `AnalyzeChartJob`, `ScanStockJob` | Full deterministic analysis, streamed as NDJSON. Chart analyses may add vision and narrative; scans send `narrative: false` |
| `POST /v1/pulse` | `BuildMarketPulseJob` | What's working: recent setup results and today's quick-trend signals |
| `POST /v1/strategies` | `BuildStrategyReportJob` | Quant model backtest and investor-style screens. Takes the whole market's history in one call (~15 MB, ~10 s) because the model ranks stocks against each other |
| `POST /v1/alpha-portfolio` | `RunAlphaReviewJob` | The weekly alpha decision (what leaves, what joins) and its replay |
| `POST /v1/quick-trend/trades` | `ReviewQuickTrendJob` | Replays the quick-trend setup for a batch of 25 stocks |
| `POST /v1/quick-trend/summary` | `ReviewQuickTrendJob` | Summarises all batches' trades into one weekly or monthly verdict |
| `POST /v1/stock-profile` | Stock page (`BuildStockProfile`) | Plan, probability, opportunity-or-trap reading for one stock |

Request and response shapes live in `ai-engine/contracts/*.schema.json`, generated from the Pydantic
models in `ai_engine/schemas/`. Regenerate them after changing a schema (see checks below).

For a scan with at least 60 daily bars, the engine uses the deterministic OHLCV pipeline:
indicators, market structure, patterns, scoring, risk context, and a decision. A scanner run does not
create a user analysis or trading prediction, and it never calls Ollama, so one stock takes seconds.
The LLM analyst only runs on user chart analyses (`ENGINE_ANALYST_ENABLED`, on by default), and can
take minutes there. Ollama never produces numbers: every figure in a report comes from the
deterministic pipeline.

Scan and chart-analysis jobs allow up to 900 seconds; Horizon's timeout must stay below Redis's
960-second retry-after value so a long job is not delivered twice.

## Start and verify the service

```powershell
docker compose up -d ai-engine
docker compose ps ai-engine
curl http://localhost:8100/livez
curl http://localhost:8100/health
docker compose logs --since 15m ai-engine
```

The container runs Uvicorn with reload enabled in development. Source is bind-mounted from
`ai-engine/`; the virtual environment is inside the container at `/opt/venv`. Restart after changing
Python code, `ai-engine/config/*.yaml`, or the engine's environment:

```powershell
docker compose restart ai-engine
```

Rebuild if the Dockerfile or dependency lock changed:

```powershell
docker compose up -d --build ai-engine
```

## Configuration files

| File | Controls |
|---|---|
| `config/scoring.yaml` | Factor weights and decision thresholds |
| `config/patterns.yaml` | Chart and candlestick pattern settings |
| `config/styles.yaml` | Per-style settings (intraday, swing, positional, investing), including `min_stop_atr` |
| `config/models.yaml` | Model profiles and pinned model digests |

A change to these changes what every page says. Re-run the engine tests and, for scoring or policy
changes, the backtest below before trusting it.

## Ollama on Windows

Ollama must run natively on Windows to use the local GPU. Containers reach it through
`host.docker.internal:11434`. Check its API and installed models:

```powershell
curl http://localhost:11434/api/tags
ollama list
ollama pull qwen2.5vl:3b
ollama pull qwen3:4b
```

The active model profile is `MODEL_PROFILE` in the root `.env`. After changing it:

```powershell
docker compose up -d ai-engine
curl http://localhost:8100/health
```

A live engine process does not guarantee Ollama is ready. If Ollama is down, scans, pulse,
strategies, alpha and stock profiles are unaffected; chart analyses fall back to template prose and
cannot check the screenshot's ticker.

## Research backtests

The engine CLI replays the rules over a whole-market bars CSV (`symbol,date,open,high,low,close,volume`).
The [runbook](../runbook.md#research-backtests-engine-cli) shows how to export one from PostgreSQL.

```powershell
cd ai-engine
.venv\Scripts\python.exe -m ai_engine.cli backtest --bars ..\bars.csv --from 2021-01-01
.venv\Scripts\python.exe -m ai_engine.cli backtest-quick --bars ..\bars.csv
.venv\Scripts\python.exe -m ai_engine.cli analyze --csv path\to\PCBL.csv --symbol PCBL
```

The policy backtest takes about 1.5 hours on 14 workers (`--workers`). These are research tools; the
live re-tests the app relies on are the scheduled quick-trend reviews.

## Common failures

| Symptom | What to inspect |
|---|---|
| `ENGINE_UNAVAILABLE` in a scan | `docker compose ps ai-engine`, `/livez`, then `docker compose logs ai-engine` |
| Engine is live but health warns about Ollama | Start Ollama; test `/api/tags`; check `OLLAMA_HOST` / `ENGINE_OLLAMA_HOST` |
| Missing model | `ollama list`; pull the model required by the active profile; check `/health` |
| HMAC/signature error | Backend and engine must share `ENGINE_HMAC_SECRET`; restart backend, Horizon, and engine after env edits |
| 422 from an engine endpoint | The request no longer matches the schema: check the engine log, then regenerate contracts if a schema changed |
| Strategies or alpha job runs out of memory | Horizon workers have 256 MB. Check the payload size in the logs; batch by stock where the endpoint allows it |
| A Python change has no effect | `docker compose restart ai-engine` (and `horizon`, if the PHP side changed too) |
| Chart analysis stays queued | Check `supervisor-ai` in Horizon; it is separate from the market queues |

## Engine development checks

`uv` is not on the host PATH; use the copy in the engine's virtual environment. Run from `ai-engine/`:

```powershell
.venv\Scripts\uv.exe run pytest
.venv\Scripts\uv.exe run ruff check .
.venv\Scripts\uv.exe run mypy
.venv\Scripts\uv.exe run python scripts/export_schemas.py --check
```

Host Python defaults to the cp1252 encoding: set `$env:PYTHONUTF8 = '1'` before running scripts
that read repository files. Coverage on `analysis/` and `agents/` must stay at or above 90%
(`fail_under = 90`).

Project-wide checks run from the repository root:

```powershell
powershell -ExecutionPolicy Bypass -File infra/scripts/check.ps1 -Only engine
```

For pipeline design, evidence rules, and model boundaries, see
[the AI workflow](../04-ai-agent-workflow.md) and [the engine README](../../ai-engine/README.md).

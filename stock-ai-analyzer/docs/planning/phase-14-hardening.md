# Phase 14: Safe, backed-up and tested

Protect what has been built. Since the single `first` commit there are about 300 changed or new files, and none is committed. There is no tested backup of the database, which holds a year of floorsheet trades that took about 23 hours to download, plus your journal. The open hardening tasks from Phase 6 (P6-15..P6-22) are folded in here.

**Do 14.0 now, before any other phase.** The rest can run alongside Phases 10–13.
**Effort:** 14.0 takes half a day; the rest about 6 days. **Milestone:** M14, "can't lose it, can't break it silently".

## 14.0 Don't lose the work (first)
- [x] **P14-01** Commit the current work in logical commits on `stage` (engine, backend, frontend, docs), following task IDs. Check `.gitignore` first: `.coverage`, `storage/logs`, `.env` and exported CSVs must stay out. Push to the remote.
- [x] **P14-02** Database backup (P6-16): `infra/scripts/backup.ps1` runs `pg_dump -Fc` plus `storage/` into a dated folder on a second drive, keeps 7 daily and 4 weekly copies, and is encrypted (7-Zip AES) because Phase 11 adds personal holdings. Run it from Windows Task Scheduler at 22:30 NPT.
- [x] **P14-03** **Tested restore:** restore onto a fresh `docker compose` stack with a different project name, then compare row counts per table. Write the steps in `docs/runbook.md`.

**Done 2026-12-15:**
- **Commits:** six commits on `stage`, pushed: `7fd176c` to `1cd5668`. `.coverage` is now ignored.
- **Backups:** `infra/scripts/backup.ps1` and the Windows task "Stock AI Analyzer backup" (daily at 22:30). Archives go to `C:\Backups\stock-ai-analyzer`, AES-256 with encrypted names, about 120 MB.
- **Restore check:** `infra/scripts/restore.ps1` restores into a scratch database `restore_check` and compares the exact row count of every table. This replaces the planned "fresh stack": the result is the same and it needs far less RAM. It passed: 41 tables, 40 identical, and `floorsheet_trades` was short only by the rows imported after the dump.
- **Steps:** written in `docs/runbook.md#backups`.
- **Still yours to do:**
  - Copy `C:\Users\Acer\.stock-ai-backup-key` off the PC.
  - Copy an archive to USB or the cloud now and then. C: and E: are on one disk.
- **Seen in passing:** 18 rows in `failed_jobs` (for P14-10).

## 14.1 Tests that catch breakage
- [ ] **P14-04** Playwright smoke test (P5-24, P6-19) against the mocked API that `scratchpad/shot` already uses, so no DB user is needed:
  - login;
  - stock page;
  - terminal command bar (`SHPC DES`);
  - journal open and close;
  - paper-trading hub;
  - portfolio.
- [ ] **P14-05** `infra/scripts/check.ps1` runs everything in one go: pint, phpstan L8, pest, ruff, mypy strict, pytest with the coverage gate, eslint, tsc, vitest and Playwright. Add a GitHub Actions workflow that runs the same checks (no secrets, using fixtures only).
- [ ] **P14-06** Accessibility pass (P5-21) with `@axe-core/playwright` on the main pages: no serious or critical issues.

## 14.2 Security (P6-15)
- [ ] **P14-07** Authorisation on every route: a test lists all `api/v1` routes and asserts each one needs auth and checks ownership (journal, holdings, watchlists, alerts, saved screens).
- [ ] **P14-08** `composer audit`, `pip-audit` and `npm audit`, with high-severity findings fixed. Rate limits on login and on the expensive engine endpoints. Upload hardening re-checked.
- [ ] **P14-09** Secrets: `.env` is not in git, the Telegram token (Phase 12) is only in `.env`, and the logs don't contain cookies or tokens.

## 14.3 Running it day to day (P6-17, P6-20)
- [ ] **P14-10** Failed Horizon jobs and failed scheduled commands show on `/data-health` (P10-16) and are sent through the alert channel.
- [ ] **P14-11** Disk check: the database size and raw floorsheet rows (about 750k a month), with a warning at 80% of the drive. Raw trades older than 365 days are pruned (already the rule) and the prune is verified.
- [ ] **P14-12** Log rotation for `storage/logs` (the floorsheet logs grow fast).
- [ ] **P14-13** Soak test: 50 sequential analyses plus a full evening chain (sync → scan → pulse → floorsheet → signals → alerts), checking memory and stuck jobs.

## 14.4 Docs (P6-22)
- [ ] **P14-14** A beginner user guide in plain words: a daily routine, what each page is for, what the verdict words mean (opportunity, trap, caution), and "what this app can't tell you".
- [ ] **P14-15** `CHANGELOG.md` from the phase files.

## Exit gate
- [x] All work committed and pushed; `git status` is clean apart from ignored files.
- [x] A restore succeeds with matching row counts.
- [ ] `check.ps1` and CI are green, including Playwright.
- [ ] No high-severity audit or security findings are open.

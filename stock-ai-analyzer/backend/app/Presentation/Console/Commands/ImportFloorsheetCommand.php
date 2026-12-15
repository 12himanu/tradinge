<?php

declare(strict_types=1);

namespace App\Presentation\Console\Commands;

use App\Application\Services\NepseIndex;
use App\Application\Services\Terminal\ImportFloorsheet;
use App\Infrastructure\MarketData\Merolagani\MerolaganiUnavailable;
use Carbon\CarbonImmutable;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Symfony\Component\Console\Attribute\AsCommand;

/**
 * Imports merolagani's floorsheet (P8-20).
 *
 * - no option: the latest session, then any of the last CATCH_UP sessions not yet complete
 * - `--date=2026-11-20`: that one session
 * - `--backfill=120`: the last 120 market sessions, oldest first, skipping complete ones
 * - `--backfill=120 --refetch-raw`: re-import sessions whose raw trades were pruned (P9-02). The
 *   import is idempotent: raw trades go in with insert-or-ignore and the day's flows are replaced
 *   by the same totals.
 *
 * A command, not a queued job: a busy day is up to 175 pages at the courtesy spacing (about ten
 * minutes), longer than a Horizon worker may hold a job. Run the backfill in the background with
 * `docker compose exec -d backend php artisan market:floorsheet --backfill=120`. It stops at the
 * first failure, so a blocked or broken site is not hammered; re-running resumes where it stopped.
 */
#[AsCommand(name: 'market:floorsheet', description: 'Import merolagani floorsheets into broker flows.')]
final class ImportFloorsheetCommand extends Command
{
    private const int CATCH_UP = 5;

    /** Long enough for a 120-session backfill (about ten hours); released as soon as a run ends. */
    private const int LOCK_SECONDS = 14 * 3600;

    /** @var string */
    protected $signature = 'market:floorsheet {--date= : One session, YYYY-MM-DD} {--backfill= : The last N market sessions} {--verify : Re-judge stored days against the stored bars, without fetching} {--refetch-raw : With --backfill, re-import sessions whose raw trades are missing}';

    /** @var string */
    protected $description = 'Import merolagani floorsheets into broker flows.';

    public function handle(ImportFloorsheet $import, NepseIndex $index): int
    {
        // Database only, so it needs no lock and can run beside a backfill.
        if ($this->option('verify') === true) {
            return $this->verifyAll($import);
        }

        // One scraper at a time, whatever started it: the evening run must not double the load
        // while a backfill is going. The second run steps aside; the next evening's catch-up
        // picks up whatever it would have fetched.
        $lock = Cache::lock('market:floorsheet', self::LOCK_SECONDS);
        if (! $lock->get()) {
            $this->warn('Another floorsheet import is running; skipping this one.');

            return self::SUCCESS;
        }

        try {
            return $this->dispatch($import, $index);
        } finally {
            $lock->release();
        }
    }

    private function dispatch(ImportFloorsheet $import, NepseIndex $index): int
    {
        $date = $this->option('date');
        $backfill = $this->option('backfill');

        if (is_string($date) && $date !== '') {
            return $this->import($import, [CarbonImmutable::parse($date, 'UTC')]);
        }

        if (is_string($backfill) && $backfill !== '') {
            $count = max(1, (int) $backfill);

            return $this->import($import, $this->option('refetch-raw') === true ? $this->withoutRaw($index, $count) : $this->missing($index, $count));
        }

        // The latest session first: it is what the evening wants. Then fill recent gaps, then
        // refresh the pump watch on what was imported (P9-08).
        $status = $this->import($import, [null]);
        if ($status === self::SUCCESS) {
            $status = $this->import($import, $this->missing($index, self::CATCH_UP));
            $this->call('market:broker-signals');
        }

        return $status;
    }

    /**
     * @param  list<CarbonImmutable|null>  $dates
     */
    private function import(ImportFloorsheet $import, array $dates): int
    {
        foreach ($dates as $n => $date) {
            $label = $date?->toDateString() ?? 'latest';
            $started = microtime(true);
            try {
                $result = $import($date);
            } catch (MerolaganiUnavailable $e) {
                $this->error("{$label}: {$e->getMessage()} Stopping; re-run to resume.");

                return self::FAILURE;
            }
            $this->line(sprintf(
                '[%d/%d] %s: %s, %d of %d trades, %d flow rows (%.0f s)',
                $n + 1, count($dates), $result['session'] ?? $label, $result['status'],
                $result['imported'], $result['records'], $result['flows'], microtime(true) - $started,
            ));
        }

        return self::SUCCESS;
    }

    private function verifyAll(ImportFloorsheet $import): int
    {
        $sessions = DB::table('floorsheet_days')->where('status', '<>', 'empty')->orderBy('session')->pluck('session')
            ->map(static fn (mixed $d): string => substr((string) $d, 0, 10));
        $partial = 0;
        foreach ($sessions as $session) {
            $result = $import->verify($session);
            if ($result['status'] !== 'complete') {
                $partial++;
                $this->line("{$session}: {$result['status']} ({$result['mismatches']} of {$result['checked']} shares off their volume)");
            }
        }
        $this->info(sprintf('%d day(s) verified, %d complete, %d partial.', $sessions->count(), $sessions->count() - $partial, $partial));

        return self::SUCCESS;
    }

    /**
     * Imported sessions among the last `$count` whose raw trades are missing or short, oldest
     * first: the days pruned under the old 30-day window.
     *
     * @return list<CarbonImmutable>
     */
    private function withoutRaw(NepseIndex $index, int $count): array
    {
        $sessions = array_map(static fn (array $c): string => $c['date'], $index->closes($count));
        if ($sessions === []) {
            $this->warn('No NEPSE index bars stored, so the market calendar is unknown. Use --date.');

            return [];
        }
        $raw = DB::table('floorsheet_trades')->whereIn('session', $sessions)->groupBy('session')
            ->selectRaw('session::text as session, count(*) as n')->pluck('n', 'session')->all();
        $days = DB::table('floorsheet_days')->whereIn('session', $sessions)->whereIn('status', ['complete', 'partial'])
            ->get(['session', 'imported']);

        $out = [];
        foreach ($days as $day) {
            $session = substr((string) $day->session, 0, 10);
            if ((int) ($raw[$session] ?? 0) < (int) $day->imported * (1 - ImportFloorsheet::TOLERANCE)) {
                $out[] = $session;
            }
        }
        sort($out);

        return array_map(static fn (string $d): CarbonImmutable => CarbonImmutable::parse($d, 'UTC'), $out);
    }

    /**
     * Market sessions among the last `$count` that are not yet complete, oldest first. Sessions
     * come from the NEPSE index's bars, the market's own calendar.
     *
     * @return list<CarbonImmutable>
     */
    private function missing(NepseIndex $index, int $count): array
    {
        $sessions = array_map(static fn (array $c): string => $c['date'], $index->closes($count));
        if ($sessions === []) {
            $this->warn('No NEPSE index bars stored, so the market calendar is unknown. Use --date.');

            return [];
        }
        $done = DB::table('floorsheet_days')->whereIn('session', $sessions)->whereIn('status', ['complete', 'empty'])->pluck('session')
            ->map(static fn (mixed $d): string => substr((string) $d, 0, 10))->all();

        return array_values(array_map(
            static fn (string $d): CarbonImmutable => CarbonImmutable::parse($d, 'UTC'),
            array_diff($sessions, $done),
        ));
    }
}

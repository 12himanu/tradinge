<?php

declare(strict_types=1);

namespace App\Application\Services\Terminal;

use App\Application\Services\MarketDataStatus;
use App\Domain\Market\Models\Stock;
use App\Infrastructure\MarketData\Merolagani\FloorsheetPage;
use App\Infrastructure\MarketData\Merolagani\MerolaganiFloorsheetClient;
use App\Infrastructure\MarketData\Merolagani\MerolaganiUnavailable;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Sleep;

/**
 * Imports one session's floorsheet (P8-20): raw trades for a year (P9-01), and per-broker, per-share
 * daily flows for good.
 *
 * Pages are streamed: each one is written and folded into the running aggregates as it arrives,
 * so a 86k-trade day never sits in memory. A day is marked `complete` only when the imported row
 * count and share quantity match merolagani's own stated totals; otherwise it is `partial` and a
 * re-run replaces it. Shares merolagani lists that are not in `stocks` (debentures, funds) are kept
 * in the raw trades and counted as unmatched, but have no flows.
 */
final readonly class ImportFloorsheet
{
    /**
     * Raw trades are kept this many days behind the newest session. A year (P9-01, was 30): the
     * pump-and-dump checks (same-broker crossing, circular pairs) need trade-level history.
     * About 750k rows a month.
     */
    public const int RAW_DAYS = 365;

    /** Share of merolagani's stated rows a day may fall short by and still be complete. */
    public const float TOLERANCE = 0.001;

    /** How often to look again while the price sync runs, and the longest the import waits for it. */
    public const int SYNC_POLL_SECONDS = 30;

    public const int SYNC_WAIT_MAX_SECONDS = 45 * 60;

    public function __construct(
        private MerolaganiFloorsheetClient $client,
        private MarketDataStatus $status,
    ) {}

    /**
     * @return array{session: string|null, status: string, records: int, imported: int, flows: int}
     *
     * @throws MerolaganiUnavailable
     */
    public function __invoke(?CarbonImmutable $date = null): array
    {
        /** @var array<string, int> $ids */
        $ids = Stock::query()->pluck('id', 'symbol')->all();
        /** @var array<int, array<int, array{buy_quantity: float, sell_quantity: float, buy_amount: float, sell_amount: float, buy_trades: int, sell_trades: int}>> $flows */
        $flows = [];
        /** @var array<int, string> $brokers */
        $brokers = [];
        $imported = 0;
        $quantity = 0.0;
        $unmatched = 0.0;
        $session = null;

        $first = $this->client->walk($date, function (FloorsheetPage $page) use ($ids, &$flows, &$brokers, &$imported, &$quantity, &$unmatched, &$session): void {
            $session ??= $page->session?->toDateString();
            $raw = [];
            foreach ($page->rows as $row) {
                $stockId = $ids[$row['symbol']] ?? null;
                $raw[] = [
                    'contract_no' => $row['contract_no'],
                    'session' => $session,
                    'stock_id' => $stockId,
                    'symbol' => substr($row['symbol'], 0, 24),
                    'buyer' => $row['buyer'],
                    'seller' => $row['seller'],
                    'quantity' => $row['quantity'],
                    'rate' => $row['rate'],
                    'amount' => $row['amount'],
                ];
                $imported++;
                $quantity += $row['quantity'];
                if ($stockId === null) {
                    $unmatched += $row['quantity'];

                    continue;
                }
                foreach (['buy' => $row['buyer'], 'sell' => $row['seller']] as $side => $broker) {
                    if (! isset($flows[$stockId][$broker])) {
                        $flows[$stockId][$broker] = ['buy_quantity' => 0.0, 'sell_quantity' => 0.0, 'buy_amount' => 0.0, 'sell_amount' => 0.0, 'buy_trades' => 0, 'sell_trades' => 0];
                    }
                    $flows[$stockId][$broker]["{$side}_quantity"] += $row['quantity'];
                    $flows[$stockId][$broker]["{$side}_amount"] += $row['amount'];
                    $flows[$stockId][$broker]["{$side}_trades"]++;
                }
            }
            $brokers = $page->brokers + $brokers;
            // A contract seen on an earlier, interrupted run is already stored.
            DB::table('floorsheet_trades')->insertOrIgnore($raw);
        }, fn () => $this->yieldToPriceSync());

        if ($first === null || $session === null) {
            if ($date !== null) {
                $this->recordDay($date->toDateString(), 'empty', 0, 0, null, 0.0, null, 0.0);
            }

            return ['session' => $date?->toDateString(), 'status' => 'empty', 'records' => 0, 'imported' => 0, 'flows' => 0];
        }

        $rows = [];
        foreach ($flows as $stockId => $byBroker) {
            foreach ($byBroker as $broker => $flow) {
                $rows[] = [
                    'stock_id' => $stockId,
                    'session' => $session,
                    'broker_no' => $broker,
                    'buy_quantity' => round($flow['buy_quantity'], 2),
                    'sell_quantity' => round($flow['sell_quantity'], 2),
                    'buy_amount' => round($flow['buy_amount'], 2),
                    'sell_amount' => round($flow['sell_amount'], 2),
                    'buy_trades' => $flow['buy_trades'],
                    'sell_trades' => $flow['sell_trades'],
                ];
            }
        }

        DB::transaction(function () use ($session, $rows, $brokers, $first, $imported, $quantity, $unmatched): void {
            DB::table('broker_flows')->where('session', $session)->delete();
            foreach (array_chunk($rows, 1000) as $chunk) {
                DB::table('broker_flows')->insert($chunk);
            }
            $now = now();
            DB::table('brokers')->upsert(
                array_map(static fn (int $no, string $name): array => ['broker_no' => $no, 'name' => mb_substr($name, 0, 160), 'created_at' => $now, 'updated_at' => $now], array_keys($brokers), $brokers),
                ['broker_no'],
                ['name', 'updated_at'],
            );
            $this->recordDay($session, 'partial', $first->records, $imported, $first->totalQuantity, $quantity, $first->totalAmount, $unmatched);
        });

        $status = $this->verify($session)['status'];
        $this->pruneRaw($session);

        return ['session' => $session, 'status' => $status, 'records' => $first->records, 'imported' => $imported, 'flows' => count($rows)];
    }

    /**
     * Waits while the evening price sync is running: it calls the same site, and on 2026-11-30 the
     * two together were followed by merolagani dropping connections for half a minute. Capped, so a
     * sync batch that never finishes cannot hold the import forever.
     */
    private function yieldToPriceSync(): void
    {
        $waited = 0;
        while ($waited < self::SYNC_WAIT_MAX_SECONDS && $this->status->syncRunning()) {
            if ($waited === 0) {
                Log::info('floorsheet.waiting_for_price_sync');
            }
            Sleep::for(self::SYNC_POLL_SECONDS)->seconds();
            $waited += self::SYNC_POLL_SECONDS;
        }
    }

    /**
     * Judges a stored day, from the database alone.
     *
     * Complete means two things:
     *  - at most TOLERANCE of merolagani's stated rows are missing, and
     *  - every share with a stored daily bar that session has flows adding up to that bar's volume.
     *
     * The second test is the one that matters, and it covers ordinary shares only. Every backfilled
     * day is a few trades short (5–33 of 45k–76k) and on some days the missing trades hold a
     * 97k-unit block. All of them were debentures (NIBD84, NBLD87) or promoter shares (SGICP,
     * JBLBP); every ordinary share's flows matched its volume exactly. Judging by total quantity, or
     * by every instrument with a bar, had marked such days partial for nothing.
     * With no bars yet for the session (the price sync has not run), only the row test applies.
     *
     * @return array{status: string, checked: int, mismatches: int}
     */
    public function verify(string $session): array
    {
        $day = DB::table('floorsheet_days')->where('session', $session)->first(['records', 'imported', 'status']);
        if ($day === null || $day->status === 'empty') {
            return ['status' => $day === null ? 'missing' : 'empty', 'checked' => 0, 'mismatches' => 0];
        }

        $check = DB::selectOne(<<<'SQL'
            with bars as (
                select p.stock_id, p.volume::float8 as volume
                from price_bars p
                join stocks s on s.id = p.stock_id
                where p.timeframe = '1D' and s.instrument_type = 'equity'
                  and p.volume > 0
                  and p.bar_time >= (?::date)::timestamp at time zone 'UTC'
                  and p.bar_time < ((?::date + 1)::timestamp at time zone 'UTC')
            ), flows as (
                select stock_id, sum(buy_quantity)::float8 as quantity
                from broker_flows where session = ? group by stock_id
            )
            select count(*) as checked,
                   count(*) filter (where abs(bars.volume - coalesce(flows.quantity, 0)) > 0.5) as mismatches
            from bars left join flows using (stock_id)
            SQL, [$session, $session, $session]);

        $checked = (int) ($check->checked ?? 0);
        $mismatches = (int) ($check->mismatches ?? 0);
        $missingRows = (int) $day->records - (int) $day->imported;
        $rowsOk = $missingRows >= 0 && $missingRows <= (int) $day->records * self::TOLERANCE;
        $status = $rowsOk && $mismatches === 0 ? 'complete' : 'partial';

        DB::table('floorsheet_days')->where('session', $session)->update([
            'status' => $status,
            'volume_checked' => $checked,
            'volume_mismatches' => $mismatches,
            'updated_at' => now(),
        ]);

        return ['status' => $status, 'checked' => $checked, 'mismatches' => $mismatches];
    }

    private function recordDay(string $session, string $status, int $records, int $imported, ?float $statedQty, float $importedQty, ?float $statedAmount, float $unmatched): void
    {
        $now = now();
        DB::table('floorsheet_days')->upsert([[
            'session' => $session,
            'status' => $status,
            'records' => $records,
            'imported' => $imported,
            'stated_quantity' => $statedQty,
            'imported_quantity' => round($importedQty, 2),
            'stated_amount' => $statedAmount,
            'unmatched_quantity' => round($unmatched, 2),
            'fetched_at' => $now,
            'created_at' => $now,
            'updated_at' => $now,
        ]], ['session'], ['status', 'records', 'imported', 'stated_quantity', 'imported_quantity', 'stated_amount', 'unmatched_quantity', 'fetched_at', 'updated_at']);
    }

    private function pruneRaw(string $session): void
    {
        $newest = DB::table('floorsheet_days')->max('session');
        $cutoff = CarbonImmutable::parse(is_string($newest) && $newest > $session ? $newest : $session)->subDays(self::RAW_DAYS)->toDateString();
        DB::table('floorsheet_trades')->where('session', '<', $cutoff)->delete();
    }
}

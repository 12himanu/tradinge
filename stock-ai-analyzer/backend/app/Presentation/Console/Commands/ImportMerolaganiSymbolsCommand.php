<?php

declare(strict_types=1);

namespace App\Presentation\Console\Commands;

use App\Domain\Market\Enums\InstrumentType;
use App\Domain\Market\Models\Exchange;
use App\Domain\Market\Models\Stock;
use App\Domain\Market\Services\InstrumentClassifier;
use App\Infrastructure\MarketData\Merolagani\MerolaganiClient;
use App\Infrastructure\MarketData\Merolagani\MerolaganiUnavailable;
use Illuminate\Console\Command;
use Symfony\Component\Console\Attribute\AsCommand;

/**
 * Fills `stocks` from merolagani's symbol list, so any listed company can be analysed without
 * hand-editing database/seeders/data/nepse_stocks.csv (which ships a 22-row starter list).
 *
 * Only ordinary shares are imported. Merolagani's list also carries debentures, bonds, mutual funds
 * and promoter shares, all typed "Stock"; InstrumentClassifier picks those out by name and symbol
 * and they are skipped.
 *
 * Existing rows keep their name and sector: the seeder and the daily sync own those. The one thing
 * an import does change is an existing row still typed `equity` that the list shows to be something
 * else (left over from before this filter existed): it is retyped, which takes it out of the daily
 * sync and the scanner. Nothing is deleted — its bars and predictions stay.
 */
#[AsCommand(name: 'market:import-merolagani-symbols', description: 'Create stocks for every ordinary share merolagani lists.')]
final class ImportMerolaganiSymbolsCommand extends Command
{
    /** @var string */
    protected $signature = 'market:import-merolagani-symbols {--dry-run : List what would change without writing}';

    /** @var string */
    protected $description = 'Create stocks for every ordinary share merolagani lists.';

    public function handle(MerolaganiClient $client): int
    {
        $exchange = Exchange::query()->where('code', 'NEPSE')->first();

        if ($exchange === null) {
            $this->error('No NEPSE exchange. Run `php artisan db:seed --class=ExchangeSeeder` first.');

            return self::FAILURE;
        }

        try {
            $listed = $client->listedSymbols();
        } catch (MerolaganiUnavailable $e) {
            $this->error($e->getMessage());

            return self::FAILURE;
        }

        /** @var array<string, InstrumentType> $types */
        $types = [];
        foreach ($listed as $entry) {
            $types[mb_strtoupper($entry['symbol'])] = InstrumentClassifier::classify($entry['symbol'], $entry['name']);
        }

        $shares = array_values(array_filter(
            $listed,
            static fn (array $entry): bool => $types[mb_strtoupper($entry['symbol'])] === InstrumentType::Equity,
        ));

        /** @var array<string, Stock> $known */
        $known = Stock::query()
            ->where('exchange_id', $exchange->id)
            ->get()
            ->keyBy('symbol')
            ->all();

        $new = array_values(array_filter(
            $shares,
            static fn (array $entry): bool => ! isset($known[mb_strtoupper($entry['symbol'])]),
        ));

        // Existing rows typed equity that the vendor list says are debentures, funds and the like.
        $retype = [];
        foreach ($known as $symbol => $stock) {
            $type = $types[$symbol] ?? null;
            if ($type !== null && $type !== InstrumentType::Equity && $stock->instrument_type === InstrumentType::Equity) {
                $retype[$symbol] = $type;
            }
        }

        $this->line(sprintf(
            '%d securities listed: %d ordinary shares, %d others skipped (debentures, bonds, funds, promoter shares). %d shares new.',
            count($listed),
            count($shares),
            count($listed) - count($shares),
            count($new),
        ));

        if ($this->option('dry-run')) {
            if ($new !== []) {
                $this->table(['Symbol', 'Name'], array_map(static fn (array $e): array => [$e['symbol'], $e['name']], $new));
            }
            if ($retype !== []) {
                $this->line('Existing rows that would be retyped and dropped from the sync:');
                $this->table(['Symbol', 'Type'], array_map(
                    static fn (string $symbol, InstrumentType $type): array => [$symbol, $type->value],
                    array_keys($retype),
                    $retype,
                ));
            }

            return self::SUCCESS;
        }

        foreach ($new as $entry) {
            Stock::query()->create([
                'exchange_id' => $exchange->id,
                'symbol' => $entry['symbol'],
                'name' => $entry['name'],
                'sector' => null,
                'instrument_type' => InstrumentType::Equity,
                'is_active' => true,
                'metadata' => [],
            ]);
        }

        foreach ($retype as $symbol => $type) {
            $known[$symbol]->instrument_type = $type;
            $known[$symbol]->save();
        }

        if ($new !== []) {
            $this->info(sprintf('Created %d stocks. Sectors are filled in by the next merolagani sync.', count($new)));
        }
        if ($retype !== []) {
            $this->info(sprintf('Retyped %d existing non-share rows; they are no longer synced or scanned.', count($retype)));
        }

        return self::SUCCESS;
    }
}

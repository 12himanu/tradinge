<?php

declare(strict_types=1);

namespace App\Infrastructure\MarketData\Merolagani;

use Carbon\CarbonImmutable;
use DOMDocument;
use DOMElement;
use DOMNode;
use DOMXPath;

/**
 * One rendered page of merolagani's `Floorsheet.aspx` (P8-20): up to 500 trades of one session,
 * the session date, the paging counters, the day's stated totals, and the ASP.NET hidden fields
 * the next postback must send back.
 *
 * Parsed as a document, not with regexes: each trade row holds anchors whose `title` carries the
 * company and broker names, and the hidden state fields are tens of kilobytes long.
 */
final readonly class FloorsheetPage
{
    /**
     * @param  array<string, string>  $hidden  ASP.NET form state, name => value
     * @param  list<array{contract_no: string, symbol: string, buyer: int, seller: int, quantity: float, rate: float, amount: float}>  $rows
     * @param  array<int, string>  $brokers  broker no. => name, as seen on this page
     */
    private function __construct(
        public ?CarbonImmutable $session,
        public int $records,
        public int $pages,
        public int $firstRecord,
        public ?float $totalQuantity,
        public ?float $totalAmount,
        public array $hidden,
        public array $rows,
        public array $brokers,
    ) {}

    public function currentPage(): int
    {
        return $this->firstRecord <= 0 ? 1 : intdiv($this->firstRecord - 1, 500) + 1;
    }

    /**
     * @throws MerolaganiUnavailable when the page is not a floorsheet at all
     */
    public static function parse(string $html): self
    {
        $document = new DOMDocument;
        $previous = libxml_use_internal_errors(true);
        $document->loadHTML('<?xml encoding="utf-8"?>'.$html, LIBXML_NONET | LIBXML_COMPACT);
        libxml_clear_errors();
        libxml_use_internal_errors($previous);
        $xpath = new DOMXPath($document);

        $text = static function (string $id) use ($xpath): ?string {
            $node = self::first($xpath, "//*[@id='{$id}']");

            return $node === null ? null : trim($node->textContent);
        };

        $marketDate = $text('ctl00_ContentPlaceHolder1_marketDate');
        $pager = $text('ctl00_ContentPlaceHolder1_PagerControl1_litRecords');
        if ($marketDate === null && $pager === null) {
            throw MerolaganiUnavailable::malformed('floorsheet', 'no market date or pager on the page');
        }

        $session = null;
        if ($marketDate !== null && preg_match('#(\d{4})/(\d{2})/(\d{2})#', $marketDate, $m) === 1) {
            $session = CarbonImmutable::create((int) $m[1], (int) $m[2], (int) $m[3], 0, 0, 0, 'UTC');
        }

        $records = 0;
        $pages = 0;
        $first = 0;
        if ($pager !== null && preg_match('/Showing\s+([\d,]+)\s*-\s*[\d,]+\s+of\s+([\d,]+)\s+records.*?Total pages:\s*([\d,]+)/i', $pager, $m) === 1) {
            $first = self::int($m[1]);
            $records = self::int($m[2]);
            $pages = self::int($m[3]);
        }

        $hidden = [];
        foreach ($xpath->query("//input[@type='hidden'][@name]") ?: [] as $input) {
            if ($input instanceof DOMElement) {
                $hidden[$input->getAttribute('name')] = $input->getAttribute('value');
            }
        }

        $rows = [];
        $brokers = [];
        $table = self::first($xpath, "//*[@id='ctl00_ContentPlaceHolder1_divData']//table");
        if ($table !== null) {
            foreach (self::elements($xpath, './/tr[td]', $table) as $tr) {
                $cells = self::elements($xpath, './td', $tr);
                if (count($cells) < 8) {
                    continue;
                }
                $cell = static fn (int $i): string => trim($cells[$i]->textContent);
                $buyer = self::int($cell(3));
                $seller = self::int($cell(4));
                foreach ([3 => $buyer, 4 => $seller] as $i => $no) {
                    $anchor = self::first($xpath, './/a', $cells[$i]);
                    if ($anchor !== null && $anchor->getAttribute('title') !== '' && $no > 0) {
                        $brokers[$no] = trim($anchor->getAttribute('title'));
                    }
                }
                $rows[] = [
                    'contract_no' => $cell(1),
                    'symbol' => strtoupper($cell(2)),
                    'buyer' => $buyer,
                    'seller' => $seller,
                    'quantity' => self::number($cell(5)),
                    'rate' => self::number($cell(6)),
                    'amount' => self::number($cell(7)),
                ];
            }
        }

        return new self(
            session: $session,
            records: $records,
            pages: $pages,
            firstRecord: $first,
            totalQuantity: ($q = $text('ctl00_ContentPlaceHolder1_totalQty')) === null ? null : self::number($q),
            totalAmount: ($a = $text('ctl00_ContentPlaceHolder1_totalAmount')) === null ? null : self::number($a),
            hidden: $hidden,
            rows: $rows,
            brokers: $brokers,
        );
    }

    /**
     * The elements an XPath expression matches; an invalid expression matches nothing.
     *
     * @return list<DOMElement>
     */
    private static function elements(DOMXPath $xpath, string $expression, ?DOMNode $context = null): array
    {
        $out = [];
        $nodes = $xpath->query($expression, $context);
        if ($nodes !== false) {
            foreach ($nodes as $node) {
                if ($node instanceof DOMElement) {
                    $out[] = $node;
                }
            }
        }

        return $out;
    }

    private static function first(DOMXPath $xpath, string $expression, ?DOMNode $context = null): ?DOMElement
    {
        return self::elements($xpath, $expression, $context)[0] ?? null;
    }

    private static function int(string $value): int
    {
        return (int) str_replace(',', '', $value);
    }

    private static function number(string $value): float
    {
        return (float) str_replace(',', '', $value);
    }
}

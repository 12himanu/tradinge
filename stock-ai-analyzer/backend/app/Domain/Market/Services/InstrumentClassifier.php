<?php

declare(strict_types=1);

namespace App\Domain\Market\Services;

use App\Domain\Market\Enums\InstrumentType;

/**
 * Tells an ordinary share apart from everything else NEPSE lists under the same symbol space.
 *
 * Neither vendor says what a security is: merolagani's symbol list types every entry "Stock", and
 * sharesansar keys history by a company id. What they do give is a name, a symbol and — once a
 * company page has been read — a sector, and NEPSE's conventions in those are regular enough:
 *
 *  - debentures and bonds carry a maturity year in the symbol (NABILD87, NICAD8283, ADBLB87) and
 *    "Debenture" / "Bond" / "Rinpatra", a coupon ("7%") or a Bikram Sambat year (2085/86) in the name;
 *  - mutual funds are "… Fund", "… Scheme", "… Yojana", "… Kosh", or an index-style name
 *    (NMB 50, Himalayan 80-20, NIC Asia Select-30);
 *  - promoter shares are named "… Promoter Share" and sit in the "Promoter Share" sector.
 *
 * Anything that matches none of those is an ordinary share. The sector, when known, is the most
 * reliable signal and is checked first.
 */
final class InstrumentClassifier
{
    /** Merolagani sector labels → type. Matched case-insensitively as substrings. */
    private const array SECTOR_HINTS = [
        'mutual fund' => InstrumentType::MutualFund,
        'debenture' => InstrumentType::Debenture,
        'bond' => InstrumentType::Debenture,
        'promoter' => InstrumentType::PromoterShare,
        'promotor' => InstrumentType::PromoterShare,
    ];

    /** Name patterns → type. Ordered: the first match wins, so promoter shares come before funds. */
    private const array NAME_PATTERNS = [
        '/\bpromot[eo]r\b/i' => InstrumentType::PromoterShare,
        // A coupon ("7%") or a Bikram Sambat maturity year ("2085/86", "-2079") only appears on debt.
        '/\bdebentures?\b|\bbonds?\b|\brinpatra\b|\bbachat\s*patra\b|\d\s*%|\b20[6-9]\d\b/i' => InstrumentType::Debenture,
        '/\bmutual\b|\bfunds?\b|\bscheme\b|\byojana\b|\bkosh\b|\bselect[\s-]*30\b|\b80[\s-]*20\b|^nmb\s*50\b/i' => InstrumentType::MutualFund,
    ];

    /** Symbol patterns → type: a debenture/bond symbol ends in D or B plus its maturity year. */
    private const array SYMBOL_PATTERNS = [
        '/^[A-Z]{2,}[DB]\d{2,4}$/' => InstrumentType::Debenture,
        // Share symbols are plain letters; "/", "%" or a space only turn up on bonds (9%CSB2082).
        '#[/%\s]#' => InstrumentType::Debenture,
    ];

    public static function classify(string $symbol, string $name, ?string $sector = null): InstrumentType
    {
        $sector = mb_strtolower(trim((string) $sector));
        if ($sector !== '') {
            foreach (self::SECTOR_HINTS as $needle => $type) {
                if (str_contains($sector, $needle)) {
                    return $type;
                }
            }
        }

        foreach (self::NAME_PATTERNS as $pattern => $type) {
            if (preg_match($pattern, $name) === 1) {
                return $type;
            }
        }

        $symbol = mb_strtoupper(trim($symbol));
        foreach (self::SYMBOL_PATTERNS as $pattern => $type) {
            if (preg_match($pattern, $symbol) === 1) {
                return $type;
            }
        }

        return InstrumentType::Equity;
    }

    public static function isStock(string $symbol, string $name, ?string $sector = null): bool
    {
        return self::classify($symbol, $name, $sector) === InstrumentType::Equity;
    }
}

<?php

declare(strict_types=1);

use App\Domain\Market\Enums\InstrumentType;
use App\Domain\Market\Services\InstrumentClassifier;

it('classifies NEPSE securities by name, symbol and sector', function (string $symbol, string $name, ?string $sector, InstrumentType $expected) {
    expect(InstrumentClassifier::classify($symbol, $name, $sector))->toBe($expected);
})->with([
    'bank share' => ['NABIL', 'Nabil Bank Limited', null, InstrumentType::Equity],
    'hydropower' => ['HURJA', 'Himalaya Urja Bikas Company Limited', 'Hydro Power', InstrumentType::Equity],
    'microfinance' => ['SKBBL', 'Sana Kisan Bikas Laghubitta Bittiya Sanstha Limited', null, InstrumentType::Equity],
    'debenture by name' => ['NICAD8283', 'NIC Asia Debenture 2082/83', null, InstrumentType::Debenture],
    'bond by name' => ['ADBLB87', 'Agricultural Bond (9 Year)', null, InstrumentType::Debenture],
    'debenture by symbol only' => ['NABILD87', 'NABILD87', null, InstrumentType::Debenture],
    'coupon and year only' => ['NIFRAUR85/86', 'Nifra Urja 7% -2085/86', null, InstrumentType::Debenture],
    'bank bond named by year' => ['EBLB2079', 'Everest Bank Limited--2079', null, InstrumentType::Debenture],
    'savings bond' => ['9%CSB2082', 'Nepal Rastra Bank Nagarik Bachatpatra 2082 Ka', null, InstrumentType::Debenture],
    'debenture by sector' => ['XYZ', 'XYZ', 'Corporate Debenture', InstrumentType::Debenture],
    'mutual fund' => ['NIBSF2', 'NIBL Samriddhi Fund 2', null, InstrumentType::MutualFund],
    'scheme' => ['SIGS2', 'Siddhartha Investment Growth Scheme 2', null, InstrumentType::MutualFund],
    'kosh' => ['LUK', 'Laxmi Unnati Kosh', null, InstrumentType::MutualFund],
    'yojana' => ['KDBY', 'Kumari Dhanabriddhi Yojana', null, InstrumentType::MutualFund],
    '80-20' => ['H8020', 'Himalayan 80-20', null, InstrumentType::MutualFund],
    'select-30' => ['NICSF', 'NIC Asia Select-30', null, InstrumentType::MutualFund],
    'nmb 50' => ['NMB50', 'NMB 50', null, InstrumentType::MutualFund],
    'fund by sector' => ['NICSF', 'NICSF', 'Mutual Fund', InstrumentType::MutualFund],
    'promoter share' => ['NABILP', 'Nabil Bank Limited Promoter Share', null, InstrumentType::PromoterShare],
    'promoter by sector' => ['HBLPO', 'Himalayan Bank', 'Promotor Share', InstrumentType::PromoterShare],
]);

it('says whether a security is an ordinary share', function () {
    expect(InstrumentClassifier::isStock('NABIL', 'Nabil Bank Limited'))->toBeTrue()
        ->and(InstrumentClassifier::isStock('NIBSF2', 'NIBL Samriddhi Fund 2'))->toBeFalse();
});

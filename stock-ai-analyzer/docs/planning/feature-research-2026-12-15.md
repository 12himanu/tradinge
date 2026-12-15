# Feature research, 2026-12-15

This note explains why Phases 10–14 were chosen. It compares the app with the main NEPSE tools and checks NEPSE rules that the app depends on.

## What the app already has (Phases 1–9)
- chart analysis with a rule-based decision;
- a scanner, hotlist, pulse (quick trend), stock page, investor styles, quant and alpha portfolios;
- a paper-trading desk and measured odds;
- a Bloomberg-style terminal: monitor, stats, screener, watchlists, alerts, VaR;
- a floorsheet with a 365-day raw history, broker flows, pump watch and news.

This is already deeper than most NEPSE sites in research honesty: monthly t, after costs, and "patterns, not proof".

## What other NEPSE tools offer that the app lacks
| Feature | Seen at | Gap in the app | Phase |
|---|---|---|---|
| Bonus/right **adjusted** prices and calculators | sharesansar, ShareHub, nepsetrading | All analysis reads raw prices | 10 |
| Holdings and portfolio with WACC, after-tax P&L | Meroshare, most portfolio apps | Only open journal trades | 11 |
| IPO/FPO, right, auction, AGM and book-closure calendar | sharesansar events | None | 11 |
| Mutual fund NAV vs price | sharesansar, Himalayan Capital reports | None | 11 |
| Broker scorecards, holdings and "smart flow" | ShareHub (Rs 800/yr), nepsetrading | Mostly covered by BRKR, PUMP and acc5, with stricter honesty | done (P8/P9) |
| Phone alerts | Most mobile apps | In-app notifications only | 12 |

## Rule checks (affect existing numbers)
- **Capital gains tax.** Since 22 Sept 2026 (Gazette), resident individuals pay 5% (held ≤ 365 days) and 3.75% (> 365 days). The app still uses 7.5% and 5%. One Cabinet report said 3.5%, so verify against the Gazette before seeding. The May 2026 budget had raised the rates to 10% and 7.5%, and that was reversed. → P10-01.
- **Broker commission.** The 2024 slabs are 0.36% (≤ 50k), 0.33% (≤ 5 lakh), 0.27% (≤ 1 crore) and 0.24% (above). The seeder has an extra 0.31% slab for 5–20 lakh, so check it. The SEBON fee is 0.015%, unchanged. A proposed 1% transaction fee in mid-2026 was reportedly dropped. → P10-01.
- **Price adjustment.** For a bonus, the adjusted price is P ÷ (1 + bonus%). For a right issue, it is (P + right% × subscription price) ÷ (1 + right%). Sources disagree on the exact adjustment day, so use the NEPSE notice per company. → P10-08.
- **Trading week.** Monday to Friday since April 2026 (already corrected). The holiday list is empty. → P10-13.

## Considered and not chosen now
- **An LLM chat assistant ("ask the app").** qwen3:4b failed grounding on every scan (P7-16). Revisit after P7-16 is measured, as a read-only tool caller that never writes numbers itself.
- **Phase 4B vision.** It still needs your 50 labelled screenshots. Price data now comes from sync, so chart reading matters less.
- **Multi-user, billing, commercial launch.** These need a legal review first (PRD risk register).
- **Intraday or live data.** There is no free, permitted live feed. The floorsheet arrives after the close.

## Sources
- [ShareHub: how to read the floorsheet](https://sharehubnepal.com/blogs/how-to-read-nepse-floorsheet-and-broker-analysis)
- [nepsetrading: broker features](https://nepsetrading.com/features/smart-broker-scorecard)
- [Sharesansar: bonus and right adjustment](https://www.sharesansar.com/newsdetail/know-about-bonus-right-share-calculation-after-adjustment)
- [ShareHub: bonus and right price adjustment](https://sharehubnepal.com/blogs/bonus-and-right-share-price-adjustment-nepse)
- [Sharesansar: CGT reduced, Gazette 2026-09-22](https://www.sharesansar.com/newsdetail/capital-gains-tax-rates-reduced-decision-published-in-gazette-2026-09-22)
- [Sharesansar: Cabinet 3.5% / 5%](https://www.sharesansar.com/newsdetail/cabinet-approves-new-35-and-5-advance-tax-rates-on-securities-gains-2026-09-16)
- [ShareHub: CGT 2026](https://sharehubnepal.com/blogs/capital-gains-tax-on-shares-in-nepal-2026)
- [ShareHub: broker commission](https://sharehubnepal.com/blogs/stock-broker-charges-and-commission-in-nepal)
- [Sharesansar: no new 1% fee](https://www.sharesansar.com/newsdetail/no-new-1-fee-on-regular-stock-trading-mp-hari-dhakal-2026-06-29)
- [Sharesansar: upcoming issues](https://www.sharesansar.com/upcoming-issue)
- [Sharesansar: mutual funds vs NAV](https://www.sharesansar.com/index.php/newsdetail/see-which-mutual-funds-are-trading-lower-and-higher-than-their-nav)

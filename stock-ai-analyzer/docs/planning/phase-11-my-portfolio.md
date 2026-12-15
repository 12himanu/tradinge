# Phase 11: My real portfolio and the investor calendar

The app knows the market well but not **what you actually own**. `PORT` reads only open journal trades. Most NEPSE investors also hold long-term shares, IPO allotments, bonus shares and rights. This phase adds a real holdings book with after-tax profit, and a calendar of the events that matter to holders.

**Needs:** Phase 10 (corporate actions add bonus shares to your lots automatically; dated tax).
**Effort:** about 8–10 days. **Milestone:** M11, "my whole portfolio in one place".

## 11.0 Holdings book
- [ ] **P11-01** **Import spike.** Find out what Meroshare lets you export: the "My Shares" holding list, transaction history, and the WACC report used for CGT. Save one anonymised sample of each as a test fixture.
- [ ] **P11-02** Tables:
  - `holdings_lots (user_id, stock_id, qty, cost_per_share, acquired_on, source: ipo|secondary|bonus|right|merger|manual, journal_entry_id null)`
  - `holding_events (sell, dividend, bonus_credit, right_subscribed, …)`

  A lot is never edited; a sale is an event, which keeps an audit trail.
- [ ] **P11-03** Import Meroshare CSV/PDF exports, plus a manual-add form. Duplicate detection on `(stock, qty, date, source)`.
- [ ] **P11-04** Cost basis by **WACC** (weighted average cost), the method Meroshare and CGT use. Also offer FIFO for your own view. Bonus shares come in at Rs 100 face value (check the current CDSC rule) or at zero, per the rule you choose.
- [ ] **P11-05** Corporate actions credit lots automatically: after a book closure, the bonus shares are added and a right entitlement is created as a "decision needed" item.
- [ ] **P11-06** Journal link: a closed journal trade writes buy and sell events into the book. One source of truth, and no double counting with `PORT`.

## 11.1 Profit, tax and income
- [ ] **P11-07** Portfolio page `/portfolio` and terminal `PORT`:
  - market value, cost, unrealised and realised P&L **before and after** commission, SEBON fee, DP charge and CGT;
  - dividend income;
  - total return vs the NEPSE index over the same days.
- [ ] **P11-08** Tax helper:
  - for each lot, the days left until the long-term rate applies and the tax saved by waiting (for example "sell after 2027-03-02: tax falls from 5% to 3.75%, saves Rs 412");
  - a yearly realised-gains summary per fiscal year (B.S.) for your records.
- [ ] **P11-09** Exposure: weight by share and by sector, the five biggest positions, and how many days it would take to exit each position at 10% of its median turnover (reuses rule 12's liquidity math).
- [ ] **P11-10** Feed the whole book, not just journal trades, into the existing VaR/CVaR (`/v1/portfolio-risk`) and into alerts (pump warnings, stops, leaders selling) through `EvaluateAlerts`.

## 11.2 Investor calendar
- [ ] **P11-11** `events` table and importer for IPO/FPO opening and closing, right-share periods, auctions, AGMs, book closures, dividend approvals and quarterly report dates. Source: sharesansar's events pages and the merolagani announcements already used for news.
- [ ] **P11-12** `/calendar` page and terminal `EVTS`. Your holdings and watchlist come first. Filters by event type. Dates shown in A.D. and B.S.
- [ ] **P11-13** Reminders through the Phase 12 notification channel:
  - an IPO opens (and the day before it closes);
  - a book closure for a share you own is in 3 days;
  - a right-share period for your entitlement closes in 3 days.
- [ ] **P11-14** Right-share helper: the theoretical ex-right price, the cash needed, and what happens if you don't subscribe (dilution in rupees). Facts and arithmetic only, never a "subscribe" or "don't subscribe" call.
- [ ] **P11-15** Book-closure study (research, gated like Phase 9): the average adjusted move in the 20 sessions before and after book closure, per calendar month, after costs. The calendar shows it only as context, labelled with n and t.

## 11.3 Mutual funds
- [ ] **P11-16** Closed-end mutual funds: weekly NAV import (merchant bank notices or the sharesansar NAV table), stored in `fund_navs`.
- [ ] **P11-17** `FUND` panel: price vs NAV, discount or premium, its own 1-year range, maturity date and dividend history. NEPSE closed-end funds have often traded 20–25% below NAV. As maturity nears, the discount must close, so show the days to maturity next to the discount.

## Exit gate
- [ ] Your real Meroshare holdings import with the correct quantities, and the WACC matches Meroshare's to the rupee for 3 shares.
- [ ] A bonus issue on a held share adds the right number of shares within 1 day of the action being imported.
- [ ] After-tax realised P&L for 3 closed trades matches a hand calculation.
- [ ] The calendar shows every IPO and book closure listed on sharesansar for the next 2 weeks.

## Risks
| Risk | Mitigation |
|---|---|
| Meroshare export format changes or isn't available | Manual entry form; a fixture test per format |
| Personal financial data in the database | Covered by the P14 backups being encrypted, and by the P14 security review |
| Tax rules for bonus cost basis are unclear | A setting with the rule shown; flagged "check with your broker or tax adviser" |

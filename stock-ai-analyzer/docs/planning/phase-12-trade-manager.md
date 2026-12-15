# Phase 12: Trade manager and daily routine

Turn the app's many signals into one routine: a morning briefing, alerts that reach your phone, help managing a trade **after** you buy, and a review of your own decisions.

**Why:** the app can now tell you what to look at on about 25 pages. A trader needs one short list each morning, a push when a stop is hit, and a plan for open trades. P7-14 (manage an open position) and P7-61 (decision log) are still open from Phase 7. You also hold a real UPPER trade that went below its stop, and the only warning was an in-app notification.

**Needs:** nothing hard. It is better after Phase 11 (the whole book).
**Effort:** about 7–9 days. **Milestone:** M12, "the app runs my routine".

## 12.0 Alerts that reach you
- [ ] **P12-01** Telegram bot channel (free, works on any phone). It is a Laravel notification channel with a `/start` link code that ties a chat to your user. Settings: which alert types, quiet hours, and a daily digest instead of instant messages.
- [ ] **P12-02** Browser web push (PWA service worker plus VAPID keys, no paid service) as a second channel. Mark the app installable on a phone.
- [ ] **P12-03** Rate limit and dedupe, reusing `dedupe_key`: at most N messages a day, and the rest roll into the evening digest.

## 12.1 Morning briefing
- [ ] **P12-04** `GET /api/v1/briefing` plus a `/briefing` page and terminal `BRIEF`, built only from existing services:
  1. **Market:** NEPSE vs its 120-session trend, breadth, quick-trend health (paused or not).
  2. **Your positions:** stop hit or near, T1 hit, pump or leaders-selling warnings, events in the next 3 days.
  3. **New ideas:** today's BUYs (scanner, quick trend, alpha changes) that pass your filters, at most 5, each with its measured odds.
  4. **Do not touch:** limit-up chasers, pump stages and falling knives among your watchlist.
- [ ] **P12-05** Send the briefing at 10:30 NPT (before the 11:00 open) on trading days, through P12-01.

## 12.2 Managing an open trade (P7-14)
- [ ] **P12-06** **Research first** (backtest harness, monthly verdicts, after costs). Compare exit rules on the swing and quick-trend books:
  - fixed T1/T2;
  - trim half at T1 and move the stop to entry;
  - trail under each new higher low;
  - ATR chandelier exits;
  - a time stop.

  Build only the rule that wins in both halves. The quick trend already uses "stop to entry at +1R", so this is the baseline.
- [ ] **P12-07** `TradeManager` (pure, engine side): for each open trade and today's bar it returns hold, trim, raise the stop to X, or exit, with the reason. It runs nightly after the sync. The stop only ever moves up.
- [ ] **P12-08** Journal UI: a "What to do now" line on each open trade and a stop history. The suggestion is never applied without your click.

## 12.3 Sizing and risk limits
- [ ] **P12-09** Portfolio heat: total open risk (the sum of entry − stop × qty) as % of capital, with a limit you set (for example 6%). A new plan that would break it shows a smaller size or "wait for a slot".
- [ ] **P12-10** Sector cap and correlation check: a warning when a new buy would put more than X% in one sector or add a share with correlation above 0.8 to one you hold (reuses `/v1/stats`).

## 12.4 Decision log and review (P7-61)
- [ ] **P12-11** Pre-trade checklist on the stock page "Plan a trade" flow: market OK? volume OK? stop placed? size within heat? news or book closure in the next 5 days? It is saved with the journal entry, along with the signal source (scanner, quick trend, alpha, own idea).
- [ ] **P12-12** Mistake tags on close: early exit, moved stop, chased, oversized, ignored warning.
- [ ] **P12-13** Weekly review report (Friday evening, plus `/reports/review`):
  - your R by signal source;
  - followed the plan vs broke it;
  - your trades vs the paper account that took the same signals.

  The honest question it answers: "Do I do better or worse than the system I follow?"

## Exit gate
- [ ] A stop hit on a real open trade reaches Telegram within 15 minutes of the evening sync.
- [ ] The briefing arrives before 11:00 NPT for 5 trading days in a row.
- [ ] P12-06 has a written verdict, and only a gated exit rule is shown as advice.
- [ ] The weekly review matches the journal by hand for one week.

## Risks
| Risk | Mitigation |
|---|---|
| Alert fatigue | Digest by default, caps, quiet hours, per-type switches |
| Bot token leak | Stored in `.env`, never in the DB or logs; covered by the P14 security review |
| Advice reads as an order | Every action says "suggested", shows its reason, and needs a click |

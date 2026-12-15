"""The decision policy (docs/04-ai-agent-workflow.md §6).

Twelve rules, evaluated top down; the first match wins. Rules 10 to 12 are the vetoes an
experienced trader applies before any buy, however good the score: do not buy a share too thin to
get out of, do not chase a stretched move, and do not buy into a falling 200-day trend. The LLM
never produces these fields — it only explains them — so this table is the single place where the
app says buy, wait, hold, sell or avoid.
"""

from __future__ import annotations

from dataclasses import dataclass

from ai_engine.pipeline.config import ScoringConfig
from ai_engine.schemas.analysis import DataTier, Decision, MarketContextView, TradePlan


@dataclass(frozen=True, slots=True)
class PolicyInputs:
    """The facts the rules are allowed to look at."""

    tier: DataTier
    symbol_resolved: bool
    holding: bool
    setup_score: int | None
    plans: list[TradePlan]
    structure_event: str | None = None
    position_stop: float | None = None
    scenario_invalidation: float | None = None
    last_close: float | None = None
    trailing_stop: float | None = None
    # Market read used by the expert vetoes and to phrase the advice. All optional.
    rsi: float | None = None
    ema_21: float | None = None
    ema_50: float | None = None
    ema_200: float | None = None
    atr: float | None = None
    support: tuple[float, float] | None = None
    resistance: tuple[float, float] | None = None
    # The first support at least one ATR below the close: where a stretched stock is bought.
    pullback_support: tuple[float, float] | None = None
    # Liquidity, relative strength and sector (P7-09..P7-11). Rule 12 reads the liquidity; the
    # rest only adds context to the advice.
    market: MarketContextView | None = None

    @property
    def extension_atr(self) -> float | None:
        """How many ATR the close sits above EMA 21."""
        if self.last_close is None or self.ema_21 is None or not self.atr:
            return None
        return (self.last_close - self.ema_21) / self.atr

    @property
    def downtrend(self) -> bool:
        return (
            self.last_close is not None
            and self.ema_50 is not None
            and self.ema_200 is not None
            and self.last_close < self.ema_200
            and self.ema_50 < self.ema_200
        )

    @property
    def trend_phrase(self) -> str:
        close, fast, slow = self.last_close, self.ema_50, self.ema_200
        if close is None or fast is None or slow is None:
            return "the trend cannot be read on this much history"
        if close > fast > slow:
            return "the trend is up (price above the 50- and 200-day averages)"
        if close < fast < slow:
            return "the trend is down (price below the 50- and 200-day averages)"
        if close > slow:
            return "the long-term trend is up but the short term has lost momentum"
        return "price is below its 200-day average, so the long-term trend is still down"

    @property
    def viable_plans(self) -> list[TradePlan]:
        return [plan for plan in self.plans if plan.viable]


def decide(inputs: PolicyInputs, config: ScoringConfig) -> Decision:
    """Apply the rule table. Every branch is covered by a test in `tests/test_decision_policy.py`."""
    thresholds = config.decision

    # 1 — nothing numeric can be trusted
    if not inputs.symbol_resolved or inputs.tier == "C":
        reason = (
            "the symbol could not be resolved"
            if not inputs.symbol_resolved
            else "only the screenshot could be read (Tier C)"
        )
        return Decision(
            action="hold" if inputs.holding else "wait",
            rule_id=1,
            conditions=["Confirm the symbol and timeframe, or upload price data, then re-run"],
            limited=True,
            rationale=f"No numeric plan is possible because {reason}.",
        )

    if inputs.holding:
        # 2 — the position's own exit has already triggered
        breached = _breached(inputs)
        if breached is not None:
            level, what = breached
            return Decision(
                action="sell",
                rule_id=2,
                conditions=[f"Close is below the {what} at {level:.2f}"],
                invalidation=level,
                rationale=f"The {what} at {level:.2f} has been breached on a closing basis.",
            )

        # 3 — structure turned against the position and the score confirms it
        if (
            inputs.structure_event == "choch_bearish"
            and inputs.setup_score is not None
            and inputs.setup_score <= thresholds.sell_score_at_or_below
        ):
            return Decision(
                action="sell",
                rule_id=3,
                conditions=[
                    "Bearish change of character with a setup score at or below "
                    f"{thresholds.sell_score_at_or_below}"
                ],
                rationale=(
                    "Structure changed character to the downside and the weight of evidence no longer "
                    "supports the position."
                ),
            )

        # 4 — otherwise keep holding, on a trailing stop
        conditions = ["Exit on a close below the trailing stop"]
        if inputs.trailing_stop is not None:
            conditions = [f"Exit on a close below {inputs.trailing_stop:.2f} (trailing stop)"]
        return Decision(
            action="hold",
            rule_id=4,
            conditions=conditions,
            invalidation=inputs.trailing_stop,
            rationale="The reasons for holding are intact; risk is managed by the trailing stop.",
        )

    score = inputs.setup_score

    # 5 — weight of evidence is against the trade
    if score is not None and score <= thresholds.avoid_at_or_below:
        conditions = []
        if inputs.downtrend and inputs.ema_200 is not None:
            conditions.append(
                f"Reconsider only after a daily close back above the 200-day average ({inputs.ema_200:.2f})"
            )
        elif inputs.resistance is not None:
            conditions.append(
                f"Reconsider only after a daily close above resistance at {inputs.resistance[1]:.2f}"
            )
        conditions.append(f"Or once the setup score recovers above {thresholds.avoid_at_or_below}")
        return Decision(
            action="avoid",
            rule_id=5,
            conditions=conditions,
            rationale=(
                f"Stay out. The evidence leans against a long (score {score}/100) and {inputs.trend_phrase}. "
                "Capital is better used in a stock that is already going your way."
            ),
        )

    if score is not None and score >= thresholds.buy_at_or_above:
        veto = _expert_veto(inputs, config)
        if veto is not None:
            return veto

    if score is not None and score >= thresholds.buy_at_or_above:
        viable = inputs.viable_plans
        # 6 — the setup is good and the trigger has already fired
        triggered = next((plan for plan in viable if plan.trigger_met), None)
        if triggered is not None:
            return Decision(
                action="buy",
                rule_id=6,
                conditions=[f"Risk is defined by the stop at {triggered.stop_price:.2f}"],
                invalidation=triggered.stop_price,
                rationale=(
                    f"Buy. {_capital(inputs.trend_phrase)}, the score is {score}/100 and the "
                    f"{triggered.entry_type} entry has triggered. Risk {triggered.risk_pct:.1f}% to make "
                    f"{triggered.reward_pct:.1f}% at the first target (net {triggered.rr_net:.1f} : 1 after "
                    f"costs). The trade is wrong on a daily close below {triggered.stop_price:.2f}."
                    + (f" {triggered.size_note}." if triggered.size_note else "")
                    + (f" {triggered.measured_odds.text}" if triggered.measured_odds else "")
                    + _market_caution(inputs.market)
                ),
            )
        # 7 — good setup, waiting for the trigger
        if viable:
            plan = viable[0]
            trigger = _trigger_text(plan)
            return Decision(
                action="wait",
                rule_id=7,
                conditions=[trigger],
                invalidation=plan.stop_price,
                rationale=(
                    f"Get ready, do not buy yet. The setup is good (score {score}/100) and "
                    f"{inputs.trend_phrase}, but the {plan.entry_type} entry has not triggered. "
                    f"Set an alert: {trigger[0].lower()}{trigger[1:]}."
                ),
            )
        # 8 — good chart, poor price
        conditions = _viability_conditions(inputs.plans)
        return Decision(
            action="wait",
            rule_id=8,
            conditions=conditions,
            rationale=(
                f"Good chart, poor price. The score is {score}/100 and {inputs.trend_phrase}, but buying "
                "here puts the stop too far away for the reward on offer. " + _better_entry(inputs.plans)
            ),
        )

    # 9 — no edge either way
    conditions = []
    if inputs.resistance is not None:
        conditions.append(
            f"Turns bullish on a daily close above {inputs.resistance[1]:.2f} with rising volume"
        )
    if inputs.support is not None:
        conditions.append(f"Turns bearish on a daily close below {inputs.support[0]:.2f}")
    if not conditions:
        conditions.append(
            f"A setup score of {thresholds.buy_at_or_above} or more with a viable plan would change this"
        )
    return Decision(
        action="wait",
        rule_id=9,
        conditions=conditions,
        rationale=(
            f"No edge. The score is {score}/100, so neither side is in control, and {inputs.trend_phrase}. "
            "Sitting out is a position: wait for price to break out of its range."
            if score is not None
            else "The setup score could not be computed."
        ),
    )


def _better_entry(plans: list[TradePlan]) -> str:
    """Name the closest price at which a plan would pay enough for its risk."""
    prices = [(plan.viable_at_price, plan.entry_type) for plan in plans if plan.viable_at_price is not None]
    if not prices:
        return "Let price come to you."
    price, entry_type = max(prices)
    return f"Let price come to you: the {entry_type} setup pays enough for its risk from about {price:.2f}."


def _band(zone: tuple[float, float]) -> str:
    low, high = zone
    return f"{low:.2f}" if abs(high - low) < 0.005 else f"{low:.2f} to {high:.2f}"


def _capital(text: str) -> str:
    return text[:1].upper() + text[1:]


def _market_caution(market: MarketContextView | None) -> str:
    """One sentence on a weak backdrop. Context only: it never changes the action."""
    if market is None:
        return ""
    rs = market.rs_60_pct
    if market.sector_band == "lagging" and rs is not None and rs > 2:
        return (
            f" It is beating NEPSE by {rs:.1f} points over 60 sessions while its sector is among the "
            "weakest, so there is no tailwind from its peers."
        )
    if rs is not None and rs < -2:
        return (
            f" Note that it trails NEPSE by {abs(rs):.1f} points over 60 sessions: laggards tend to "
            "keep lagging."
        )
    return ""


def _liquidity_veto(inputs: PolicyInputs, config: ScoringConfig) -> Decision | None:
    """Rule 12: a share that trades too little to get out of cleanly is not a buy at any score."""
    thresholds = config.decision
    market = inputs.market
    if not thresholds.liquidity_gate or market is None or market.liquid is not False:
        return None
    turnover = market.turnover_median or 0.0
    pct = thresholds.max_participation_pct
    return Decision(
        action="wait",
        rule_id=12,
        conditions=[
            f"Daily turnover high enough that one board lot is under {pct:.0f}% of a typical day "
            f"(now {turnover:,.0f} a day over {market.turnover_sessions} sessions)"
        ],
        rationale=(
            f"Too thin to get in and out: the median day trades only {turnover:,.0f} over the last "
            f"{market.turnover_sessions} sessions, so even one board lot is more than {pct:.0f}% of a "
            "typical day. In a share this quiet a stop can gap through and a sell order moves the price "
            "against you, so the plan's risk is not the real risk."
        ),
    )


def _expert_veto(inputs: PolicyInputs, config: ScoringConfig) -> Decision | None:
    """Rules 10 to 12: a high score is not a buy if the share is too thin, the move is stretched or
    the trend is falling."""
    liquidity = _liquidity_veto(inputs, config)
    if liquidity is not None:
        return liquidity

    thresholds = config.decision
    pullback = next(
        (plan for plan in inputs.viable_plans if plan.entry_type == "pullback" and not plan.trigger_met), None
    )

    extension = inputs.extension_atr
    overbought = inputs.rsi is not None and inputs.rsi >= thresholds.overbought_rsi
    stretched = extension is not None and extension >= thresholds.max_extension_atr
    if overbought or stretched:
        why: list[str] = []
        if overbought and inputs.rsi is not None:
            why.append(f"RSI is {inputs.rsi:.0f}")
        if stretched and extension is not None and inputs.ema_21 is not None:
            why.append(f"price is {extension:.1f} × ATR above its 21-day average ({inputs.ema_21:.2f})")
        if pullback is not None:
            zone = f"{pullback.entry_price:.2f} (stop {pullback.stop_price:.2f})"
        elif inputs.pullback_support is not None:
            zone = f"support at {_band(inputs.pullback_support)}"
        elif inputs.ema_21 is not None:
            zone = f"the 21-day average near {inputs.ema_21:.2f}"
        else:
            zone = "support"
        return Decision(
            action="wait",
            rule_id=10,
            conditions=[
                f"Buy the pullback toward {zone}, not the spike",
                "Or a tight sideways pause of a few days that holds above support",
            ],
            invalidation=pullback.stop_price if pullback is not None else None,
            rationale=(
                f"Strong stock, bad moment to buy: {' and '.join(why)}. Chasing an overextended move "
                "means a wide stop and a high chance of a sharp pullback right after you buy."
            ),
        )

    if thresholds.block_buy_in_downtrend and inputs.downtrend and inputs.ema_200 is not None:
        return Decision(
            action="wait",
            rule_id=11,
            conditions=[f"A daily close back above the 200-day average at {inputs.ema_200:.2f}"],
            rationale=(
                "Short-term signals look good, but price is below a falling 200-day average. Bounces in a "
                "downtrend fail more often than not, so wait for the trend to turn before buying."
            ),
        )
    return None


def _breached(inputs: PolicyInputs) -> tuple[float, str] | None:
    if inputs.last_close is None:
        return None
    if inputs.position_stop is not None and inputs.last_close < inputs.position_stop:
        return inputs.position_stop, "position stop"
    if inputs.scenario_invalidation is not None and inputs.last_close < inputs.scenario_invalidation:
        return inputs.scenario_invalidation, "scenario invalidation"
    return None


def _trigger_text(plan: TradePlan) -> str:
    if plan.trigger_price is None:
        return "Wait for the entry conditions in the plan"
    if plan.trigger_type == "close_above":
        return f"Daily close above {plan.trigger_price:.2f}"
    if plan.trigger_type == "close_below":
        return f"Daily close below {plan.trigger_price:.2f}"
    return f"Price trading into {plan.trigger_price:.2f}"


def _viability_conditions(plans: list[TradePlan]) -> list[str]:
    conditions: list[str] = []
    for plan in plans:
        if plan.viable_at_price is not None:
            conditions.append(
                f"A pullback to {plan.viable_at_price:.2f} would make the {plan.entry_type} plan viable"
            )
        else:
            conditions.extend(plan.reasons)
    return conditions or ["No plan clears the minimum risk-reward at any entry near current price"]

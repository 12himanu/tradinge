"""The scheduled quick-trend re-test (P7-23): batches of trades, then one summary."""

from __future__ import annotations

from dataclasses import asdict

from fastapi import APIRouter, Depends

from ai_engine.api.security import verify_signature
from ai_engine.backtest import quick
from ai_engine.schemas.review import (
    ReviewSummary,
    ReviewSummaryRequest,
    ReviewTrade,
    ReviewTradesRequest,
    ReviewTradesResult,
)

router = APIRouter(prefix="/v1/quick-trend", tags=["quick-trend"], dependencies=[Depends(verify_signature)])


@router.post("/trades", response_model=ReviewTradesResult)
def trades(payload: ReviewTradesRequest) -> ReviewTradesResult:
    market = {stock.symbol: sorted(stock.bars, key=lambda bar: bar.date) for stock in payload.stocks}
    rows = quick.run(market, start=payload.start)
    return ReviewTradesResult(trades=[ReviewTrade.model_validate(_row(row)) for row in rows])


@router.post("/summary", response_model=ReviewSummary)
def summary(payload: ReviewSummaryRequest) -> ReviewSummary:
    rows = [quick.row_from(trade) for trade in payload.trades]
    closes = sorted(payload.index, key=lambda row: row.date)
    index = ([row.date for row in closes], [row.close for row in closes]) if closes else None
    return quick.summarise(rows, start=payload.start, end=payload.end, index=index)


def _row(row: quick.QuickTradeRow) -> dict[str, object]:
    # The backtest row carries two bookkeeping fields the contract does not.
    return {key: value for key, value in asdict(row).items() if key not in ("rule_set", "vetoed")}

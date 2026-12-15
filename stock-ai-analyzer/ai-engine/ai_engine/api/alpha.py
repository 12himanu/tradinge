"""`POST /v1/alpha-portfolio`: the weekly review of the ten-share alpha portfolio (Phase 7.9).

Laravel sends every ordinary share's whole history (the same columns as `/v1/strategies`) and the
holdings it keeps. The engine says what leaves, what joins and why, and replays the same rules over
the history. CPU only, a few tens of seconds with the backtest, so it runs in the thread pool.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends

from ai_engine.analysis.alpha import review
from ai_engine.api.security import verify_signature
from ai_engine.schemas.alpha import AlphaRequest, AlphaResult

router = APIRouter(prefix="/v1", tags=["alpha"], dependencies=[Depends(verify_signature)])


@router.post("/alpha-portfolio", response_model=AlphaResult)
def alpha_portfolio(payload: AlphaRequest) -> AlphaResult:
    return review(payload)

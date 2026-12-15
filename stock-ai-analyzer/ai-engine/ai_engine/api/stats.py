"""`POST /v1/stats` — compare and statistics for the terminal (Phase 8.2)."""

from __future__ import annotations

from fastapi import APIRouter, Depends

from ai_engine.analysis.portfolio_risk import build_risk
from ai_engine.analysis.stats import build_stats
from ai_engine.api.security import verify_signature
from ai_engine.schemas.portfolio import PortfolioRequest, PortfolioRisk
from ai_engine.schemas.stats import StatsRequest, StatsResult

router = APIRouter(prefix="/v1", tags=["stats"], dependencies=[Depends(verify_signature)])


@router.post("/stats", response_model=StatsResult)
def stats(payload: StatsRequest) -> StatsResult:
    return build_stats(payload)


@router.post("/portfolio-risk", response_model=PortfolioRisk)
def portfolio_risk(payload: PortfolioRequest) -> PortfolioRisk:
    return build_risk(payload)

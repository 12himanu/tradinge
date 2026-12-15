"""`POST /v1/strategies`: the Simons-style quant model and the investor-style screens (Phase 7.8).

Laravel sends every ordinary share's whole daily history (as columns) with its latest fundamentals
once a day. CPU only, about ten seconds for the full market with the robustness grid, so it runs in
FastAPI's thread pool.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends

from ai_engine.analysis.quant import build_strategies
from ai_engine.api.security import verify_signature
from ai_engine.schemas.quant import QuantRequest, StrategiesResult

router = APIRouter(prefix="/v1", tags=["strategies"], dependencies=[Depends(verify_signature)])


@router.post("/strategies", response_model=StrategiesResult)
def strategies(payload: QuantRequest) -> StrategiesResult:
    return build_strategies(payload)

"""`POST /v1/stock-profile` — one stock as a professional trader reads it (Phase 7.6)."""

from __future__ import annotations

from fastapi import APIRouter, Depends

from ai_engine.analysis.profile import build_profile
from ai_engine.api.security import verify_signature
from ai_engine.schemas.profile import ProfileRequest, StockProfile

router = APIRouter(prefix="/v1", tags=["profile"], dependencies=[Depends(verify_signature)])


@router.post("/stock-profile", response_model=StockProfile)
def stock_profile(payload: ProfileRequest) -> StockProfile:
    return build_profile(payload)

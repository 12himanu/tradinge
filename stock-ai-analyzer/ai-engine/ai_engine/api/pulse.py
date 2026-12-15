"""`POST /v1/pulse` — what is working today, this week and this month (Phase 7.5).

Laravel sends every ordinary share's recent daily bars once a day, after the sync; the engine
answers with the whole pulse in one JSON response. Synchronous and CPU-only (no model is called):
about a second for the full market, so it runs in FastAPI's thread pool rather than holding a slot.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends

from ai_engine.analysis.pulse import build_pulse
from ai_engine.api.security import verify_signature
from ai_engine.schemas.pulse import PulseRequest, PulseResult

router = APIRouter(prefix="/v1", tags=["pulse"], dependencies=[Depends(verify_signature)])


@router.post("/pulse", response_model=PulseResult)
def pulse(payload: PulseRequest) -> PulseResult:
    return build_pulse(payload)

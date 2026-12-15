from __future__ import annotations

from datetime import datetime

import numpy as np
import pytest

from scripts import manipulation_research as mr


def series(closes: list[float], volumes: list[float] | None = None) -> mr.Series:
    c = np.array(closes, dtype=float)
    v = np.array(volumes if volumes is not None else [1000.0] * len(closes), dtype=float)
    sessions = [f"2026-{1 + i // 28:02d}-{1 + i % 28:02d}" for i in range(len(closes))]
    return mr.Series(sessions, c.copy(), c * 1.01, c * 0.99, c, v)


def test_net_return_charges_both_legs_and_taxes_only_gains() -> None:
    flat = mr.net_return(100.0, 100.0)
    # 0.1% spread each side and 0.4% commission each side: about -1.0%.
    assert flat == pytest.approx(-0.01, abs=0.0005)
    gain = mr.net_return(100.0, 110.0)
    gross = 110 * 0.999 - 100 * 1.001 - 100 * 1.001 * 0.004 - 110 * 0.999 * 0.004
    assert gain == pytest.approx(gross * (1 - 0.075) / (100 * 1.001))


def test_markup_needs_heavy_volume_and_a_run() -> None:
    quiet = [100.0] * 80
    run = [100 * 1.03**k for k in range(1, 11)]
    heavy = [1000.0] * 80 + [5000.0] * 10
    assert mr.markup_at(series(quiet + run, heavy), 89)
    # Same run on ordinary volume is not a pump-like markup.
    assert not mr.markup_at(series(quiet + run), 89)
    # A jump past the daily band is a corporate action, never a markup.
    jump = quiet + [130.0] * 10
    assert not mr.markup_at(series(jump, heavy), 89)


def test_day_zero_uses_the_close_cutoff() -> None:
    s = series([100.0] * 5)
    assert mr.day_zero(s, datetime(2026, 1, 2, 11, 0)) == 1
    # Published after the 15:00 close: the next session is the first that can react.
    assert mr.day_zero(s, datetime(2026, 1, 2, 16, 0)) == 2
    assert mr.day_zero(s, datetime(2026, 3, 1, 9, 0)) is None


def test_leaders_are_the_window_net_buyers() -> None:
    window = [{1: (100.0, 0.0), 2: (0.0, 100.0)}, {1: (50.0, 0.0), 3: (10.0, 0.0), 2: (0.0, 60.0)}]
    assert mr.leaders_of(window) == [1, 3]
    assert mr.leaders_net({1: (0.0, 40.0), 3: (5.0, 0.0)}, [1, 3]) == -35.0

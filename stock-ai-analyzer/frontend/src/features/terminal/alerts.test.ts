import { describe, expect, it } from "vitest";

import { ALERT_KINDS, describeAlert, freshNotices } from "./alerts";

describe("alerts", () => {
  it("describes every kind in words", () => {
    expect(describeAlert({ symbol: "NABIL", kind: "price_above", threshold: 600 })).toBe(
      "NABIL closes up through 600.00",
    );
    expect(describeAlert({ symbol: "UPPER", kind: "move_pct", threshold: 5 })).toBe(
      "UPPER moves 5% or more in a session",
    );
    expect(describeAlert({ symbol: "NICA", kind: "scanner_buy", threshold: null })).toBe(
      "The scanner says BUY for NICA",
    );
    // Only the scanner alert takes no number, as backend AlertKind::needsThreshold says.
    expect(ALERT_KINDS.filter((k) => k.unit === null).map((k) => k.kind)).toEqual(["scanner_buy"]);
  });

  it("announces only unread notices newer than the last one shown", () => {
    const notices = [
      { id: 9, read: false },
      { id: 7, read: true },
      { id: 5, read: false },
    ];
    expect(freshNotices(notices, 5).map((n) => n.id)).toEqual([9]);
    expect(freshNotices(notices, 9)).toEqual([]);
  });
});

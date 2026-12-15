import { describe, expect, it } from "vitest";

import { parseCommand } from "./command";
import { FUNCTIONS, MENU_GROUPS, functionHref, findFunction, suggestFunctions } from "./functions";
import {
  DEFAULT_STATE,
  applyCommand,
  applyView,
  chooseShare,
  currentSymbol,
  pickSymbol,
  sanitizeState,
  setSymbol,
  toggleFollow,
  type TerminalState,
} from "./layout";

describe("parseCommand", () => {
  it.each([
    ["NABIL GP", { symbol: "NABIL", fn: "GP", args: null }],
    ["nabil gp <go>", { symbol: "NABIL", fn: "GP", args: null }],
    ["GP", { symbol: null, fn: "GP", args: null }],
    ["  most  go ", { symbol: null, fn: "MOST", args: null }],
    ["NABIL", { symbol: "NABIL", fn: null, args: null }],
    ["NABIL COMP NICA SCB", { symbol: "NABIL", fn: "COMP", args: "NICA SCB" }],
  ])("reads %j", (input, expected) => {
    expect(parseCommand(input)).toEqual(expected);
  });

  it.each(["", "   ", "<GO>", "NABIL NICA", "TWO WORDS GP", "BAD/SYM GP"])(
    "rejects %j",
    (input) => {
      expect(parseCommand(input)).toBeNull();
    },
  );
});

describe("function registry", () => {
  it("has unique upper-case codes the backend accepts", () => {
    const codes = FUNCTIONS.map((fn) => fn.code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const code of codes) expect(code).toMatch(/^[A-Z]{1,8}$/);
  });

  it("suggests by code prefix first, then by title", () => {
    expect(suggestFunctions("g")[0]?.code).toBe("GP");
    expect(suggestFunctions("heat").map((fn) => fn.code)).toContain("IMAP");
    expect(suggestFunctions("")).toEqual([]);
  });

  it("lists every function exactly once in the panel menu", () => {
    const listed = MENU_GROUPS.flatMap((group) => group.codes);
    expect(new Set(listed).size).toBe(listed.length);
    expect([...listed].sort()).toEqual(FUNCTIONS.map((fn) => fn.code).sort());
  });

  it("fills the symbol into a page link and refuses one without it", () => {
    const tkt = findFunction("TKT")!;
    expect(functionHref(tkt, "NABIL")).toBe("/stocks/NABIL");
    expect(functionHref(tkt, null)).toBeNull();
    expect(functionHref(findFunction("PULSE")!, null)).toBe("/pulse");
  });
});

describe("terminal state", () => {
  const state: TerminalState = {
    layout: "quad",
    panels: [
      { fn: "GP", symbol: "NABIL", link: "amber" },
      { fn: "DES", symbol: "NABIL", link: "amber" },
      { fn: "MOST", symbol: "NABIL", link: "amber" },
      { fn: "DES", symbol: "SCB", link: "none" },
    ],
  };

  it("moves every following panel to a new share, never a pinned one", () => {
    const next = chooseShare(state, "hdl");
    expect(next.panels.map((p) => p.symbol)).toEqual(["HDL", "HDL", "HDL", "SCB"]);
    expect(currentSymbol(next)).toBe("HDL");
    expect(setSymbol(state, 0, "HDL")).toEqual(next);
  });

  it("changes only a pinned panel when the share is typed into it", () => {
    const next = setSymbol(state, 3, "HDL");
    expect(next.panels.map((p) => p.symbol)).toEqual(["NABIL", "NABIL", "NABIL", "HDL"]);
  });

  it("sends a share clicked in any panel to every following panel", () => {
    const next = pickSymbol(state, 3, "NICA");
    expect(next.panels.map((p) => p.symbol)).toEqual(["NICA", "NICA", "NICA", "SCB"]);
  });

  it("applies a command's function to the focused panel only", () => {
    const next = applyCommand(state, 1, { symbol: "HDL", fn: "GP", args: null });
    expect(next.panels[1]).toMatchObject({ fn: "GP", symbol: "HDL" });
    expect(next.panels[0]).toMatchObject({ fn: "GP", symbol: "HDL" });
    expect(next.panels[2].fn).toBe("MOST");
  });

  it("pins a panel, and an unpinned panel jumps to the chosen share", () => {
    expect(toggleFollow(state, 0).panels[0]).toMatchObject({ link: "none", symbol: "NABIL" });
    expect(toggleFollow(state, 3).panels[3]).toMatchObject({ link: "amber", symbol: "NABIL" });
  });

  it("repairs old colour groups so following panels share one symbol", () => {
    // The bug a user hit: panel 1 on blue SHPC, DES on amber MANDU; typing SHPC left DES on MANDU.
    const clean = sanitizeState({
      layout: "quad",
      panels: [
        { fn: "ALRT", symbol: "SHPC", link: "blue", args: null },
        { fn: "DES", symbol: "MANDU", link: "amber", args: null },
        { fn: "HELP", symbol: null, link: "none", args: null },
        { fn: "MOST", symbol: "MMKJL", link: "green", args: null },
      ],
    });
    expect(clean.panels.map((p) => [p.link, p.symbol])).toEqual([
      ["amber", "SHPC"],
      ["amber", "SHPC"],
      ["none", null],
      ["amber", "SHPC"],
    ]);
    expect(chooseShare(clean, "NABIL").panels[1].symbol).toBe("NABIL");
  });

  it("switches to a ready-made view on the chosen share", () => {
    const next = applyView(state, "share");
    expect(next.layout).toBe("quad");
    expect(next.panels.map((p) => p.fn)).toEqual(["GP", "DES", "BRKR", "CN"]);
    expect(next.panels.every((p) => p.symbol === "NABIL" && p.link === "amber")).toBe(true);
  });

  it("falls back to the default on malformed settings and keeps four panels", () => {
    expect(sanitizeState(null)).toBe(DEFAULT_STATE);
    expect(sanitizeState({ layout: "grid9", panels: [] })).toBe(DEFAULT_STATE);

    const clean = sanitizeState({
      layout: "split",
      panels: [
        { fn: "gp", symbol: "nabil", link: "red" },
        { fn: "NOPE", symbol: null, link: "none" },
      ],
    });
    expect(clean.layout).toBe("split");
    expect(clean.panels).toHaveLength(4);
    // An unknown link value now means "follow".
    expect(clean.panels[0]).toEqual({ fn: "GP", symbol: "NABIL", link: "amber", args: null });
  });
});

describe("ema", () => {
  it("seeds with the simple average, then smooths", async () => {
    const { ema } = await import("./ema");
    const out = ema([1, 2, 3, 4, 5], 3);
    expect(out.slice(0, 2)).toEqual([null, null]);
    expect(out[2]).toBe(2);
    expect(out[3]).toBe(3);
    expect(out[4]).toBe(4);
    expect(ema([1, 2], 3)).toEqual([null, null]);
  });
});

describe("squarify", () => {
  it("fills the bounds exactly, biggest first, without overlap", async () => {
    const { squarify } = await import("./treemap");
    const items = [6, 6, 4, 3, 2, 2, 1];
    const placed = squarify(items, (v) => v, { x: 0, y: 0, w: 600, h: 400 });

    expect(placed.map((p) => p.item)).toEqual([6, 6, 4, 3, 2, 2, 1]);
    const area = placed.reduce((sum, p) => sum + p.w * p.h, 0);
    expect(area).toBeCloseTo(600 * 400, 6);
    // Each box's area is its share of the total.
    for (const p of placed) expect((p.w * p.h) / (600 * 400)).toBeCloseTo(p.item / 24, 6);
    for (const p of placed) {
      expect(p.x).toBeGreaterThanOrEqual(-1e-9);
      expect(p.y).toBeGreaterThanOrEqual(-1e-9);
      expect(p.x + p.w).toBeLessThanOrEqual(600 + 1e-9);
      expect(p.y + p.h).toBeLessThanOrEqual(400 + 1e-9);
    }
  });

  it("drops empty items and empty bounds", async () => {
    const { squarify } = await import("./treemap");
    expect(squarify([0, -1], (v) => v, { x: 0, y: 0, w: 10, h: 10 })).toEqual([]);
    expect(squarify([1], (v) => v, { x: 0, y: 0, w: 0, h: 10 })).toEqual([]);
  });
});

describe("heat", () => {
  it("is grey at zero and saturates at the span", async () => {
    const { heat } = await import("./format");
    expect(heat(0, 5)).toBe("rgb(63 63 70)");
    expect(heat(5, 5)).toBe(heat(50, 5));
    expect(heat(-5, 5)).toBe("rgb(225 29 72)");
    expect(heat(null, 5)).toBe("rgb(39 39 42)");
  });
});

describe("news commands", () => {
  it("reads N and SYMBOL CN", () => {
    expect(parseCommand("N")).toEqual({ symbol: null, fn: "N", args: null });
    expect(parseCommand("nabil cn")).toEqual({ symbol: "NABIL", fn: "CN", args: null });
  });

  it("groups headlines by their Nepal-time day", async () => {
    const { dayOf } = await import("./news-panel");
    // 20:00 UTC on the 29th is 01:45 on the 30th in Kathmandu.
    expect(dayOf("2026-11-29T20:00:00Z")).toBe("2026-11-30");
  });
});

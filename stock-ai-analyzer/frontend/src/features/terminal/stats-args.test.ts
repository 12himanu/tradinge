import { describe, expect, it } from "vitest";

import { argSymbols, corrQuery } from "./stats-panels";

const SECTORS = ["Commercial Banks", "Development Banks", "Hydro Power", "Life Insurance"];

describe("argSymbols", () => {
  it("reads words and commas as symbols and drops junk", () => {
    expect(argSymbols("nica, scb  upper")).toEqual(["NICA", "SCB", "UPPER"]);
    expect(argSymbols("bad/sym ok")).toEqual(["OK"]);
    expect(argSymbols(null)).toEqual([]);
  });
});

describe("corrQuery", () => {
  it("matches a sector exactly, or by a word only one sector contains", () => {
    expect(corrQuery(null, "COMMERCIAL BANKS", SECTORS, null)).toEqual({
      sector: "Commercial Banks",
    });
    expect(corrQuery(null, "HYDRO", SECTORS, null)).toEqual({ sector: "Hydro Power" });
  });

  it("reads an ambiguous word as a symbol list, with the panel's share first", () => {
    // "BANKS" is in two sector names, so it is not a sector.
    expect(corrQuery("NABIL", "NICA BANKS", SECTORS, "Commercial Banks")).toEqual({
      symbols: ["NABIL", "NICA", "BANKS"],
    });
  });

  it("falls back to the panel share's sector, or asks for input", () => {
    expect(corrQuery("NABIL", null, SECTORS, "Commercial Banks")).toEqual({
      sector: "Commercial Banks",
    });
    expect(corrQuery(null, "", SECTORS, null)).toBeNull();
  });
});

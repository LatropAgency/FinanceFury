/**
 * Phase-5 sector tests — pure parser only (no network, no Dexie), mirroring
 * dividends.test.ts conventions. Column layout verified live against
 * /iss/securities/TATN/indices.json (indices.columns=SECID,SHORTNAME).
 */
import { describe, expect, it } from "vitest";
import { parseSectorIndex } from "../sectors";

// Live shape: TATN belongs to MOEXOG ("Индекс нефти и газа") among other indices.
const TATN_BODY = {
  indices: {
    columns: ["SECID", "SHORTNAME"],
    data: [
      ["MOEXIDMX", "Индекс МосБиржи"],
      ["MOEXOG", "Индекс нефти и газа"],
      ["TATN", "Татнефть"],
    ],
  },
};

describe("parseSectorIndex", () => {
  it("returns the first known sector index code", () => {
    expect(parseSectorIndex(TATN_BODY)).toBe("MOEXOG");
  });

  it("locates SECID by column name, not position", () => {
    const body = {
      indices: {
        columns: ["SHORTNAME", "SECID"],
        data: [["Индекс нефти и газа", "MOEXOG"]],
      },
    };
    expect(parseSectorIndex(body)).toBe("MOEXOG");
  });

  it("returns null when the security has no sector-index membership", () => {
    const body = {
      indices: {
        columns: ["SECID", "SHORTNAME"],
        data: [["MOEXIDMX", "Индекс МосБиржи"], ["TATN", "Татнефть"]],
      },
    };
    expect(parseSectorIndex(body)).toBeNull();
  });

  it("ignores non-sector MOEX indices", () => {
    const body = {
      indices: {
        columns: ["SECID", "SHORTNAME"],
        data: [["MOEXIDMX", "Индекс МосБиржи"]],
      },
    };
    expect(parseSectorIndex(body)).toBeNull();
  });

  it("never throws on malformed payloads", () => {
    expect(parseSectorIndex(null)).toBeNull();
    expect(parseSectorIndex({})).toBeNull();
    expect(parseSectorIndex({ indices: { columns: "SECID", data: "nope" } })).toBeNull();
    expect(parseSectorIndex({ indices: { columns: ["SECID"], data: [] } })).toBeNull();
    expect(parseSectorIndex({ indices: { columns: ["SECID"], data: [null, ["MOEXFN"]] } })).toBe(
      "MOEXFN",
    );
  });

  it("normalizes case and whitespace", () => {
    const body = {
      indices: { columns: ["SECID"], data: [[" moexfn "]] },
    };
    expect(parseSectorIndex(body)).toBe("MOEXFN");
  });
});
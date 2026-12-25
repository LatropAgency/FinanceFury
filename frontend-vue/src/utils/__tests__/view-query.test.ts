import { describe, it, expect } from "vitest";
import { mergeQuery, qStr } from "../view-query";

describe("qStr", () => {
  it("returns the string value", () => {
    expect(qStr({ tab: "report" }, "tab")).toBe("report");
  });

  it("resolves repeated params to the first value", () => {
    expect(qStr({ tab: ["overview", "report"] }, "tab")).toBe("overview");
  });

  it("returns null for missing or empty-array params", () => {
    expect(qStr({}, "tab")).toBeNull();
    expect(qStr({ tab: [] }, "tab")).toBeNull();
  });
});

describe("mergeQuery", () => {
  it("sets and overwrites keys, keeps unrelated ones", () => {
    expect(mergeQuery({ keep: "1" }, { tab: "report" })).toEqual({
      keep: "1",
      tab: "report",
    });
    expect(mergeQuery({ tab: "report" }, { tab: "dividends" })).toEqual({
      tab: "dividends",
    });
  });

  it("deletes keys patched with null", () => {
    expect(mergeQuery({ tab: "report", sort: "cost" }, { tab: null })).toEqual({
      sort: "cost",
    });
  });
});
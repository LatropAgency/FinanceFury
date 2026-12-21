/** Phase-5 avatar tests — pure tone/initials helpers. */
import { describe, expect, it } from "vitest";
import { AVATAR_TONES, avatarInitials, avatarTone } from "../avatar";

describe("avatarTone", () => {
  it("is stable and within the palette range", () => {
    for (const ticker of ["SBER", "GAZP", "BTC", "TCS0524966WS1", "SBER"]) {
      const tone = avatarTone(ticker);
      expect(tone).toBe(avatarTone(ticker));
      expect(tone).toBeGreaterThanOrEqual(0);
      expect(tone).toBeLessThan(AVATAR_TONES.length);
    }
  });

  it("spreads tickers across the palette", () => {
    const tones = new Set(["SBER", "GAZP", "BTC", "LKOH", "ROSN", "TATN"].map(avatarTone));
    expect(tones.size).toBeGreaterThan(1);
  });
});

describe("avatarInitials", () => {
  it("uppercases and trims the first two characters", () => {
    expect(avatarInitials("sber")).toBe("SB");
    expect(avatarInitials(" sberbank ")).toBe("SB");
    expect(avatarInitials("btc")).toBe("BT");
  });

  it("handles empty input", () => {
    expect(avatarInitials("")).toBe("");
  });
});

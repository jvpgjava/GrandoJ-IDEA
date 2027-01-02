import { describe, expect, it } from "vitest";
import { islandsDarkHighlight, islandsLightHighlight } from "./islandsHighlight";

describe("OpenIDEA Islands syntax highlights", () => {
  it("defines Islands Dark and Light palettes matching OpenIDEA tokens", () => {
    expect(islandsDarkHighlight.specs.length).toBeGreaterThanOrEqual(15);
    expect(islandsLightHighlight.specs.length).toBeGreaterThanOrEqual(15);

    const darkColors = new Set(islandsDarkHighlight.specs.map((s) => s.color).filter(Boolean));
    const lightColors = new Set(islandsLightHighlight.specs.map((s) => s.color).filter(Boolean));

    expect(darkColors.has("#cf8e6d")).toBe(true); // Islands Dark keyword
    expect(darkColors.has("#6aab73")).toBe(true); // Islands Dark string
    expect(darkColors.has("#56a8f5")).toBe(true); // Islands Dark function
    expect(lightColors.has("#0033b3")).toBe(true); // Islands Light keyword
    expect(lightColors.has("#067d17")).toBe(true); // Islands Light string
  });
});

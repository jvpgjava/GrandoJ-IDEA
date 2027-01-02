import { describe, expect, it } from "vitest";
import { getHighlightStyle, isDarkTheme, THEME_HIGHLIGHTS } from "./islandsHighlight";

describe("OpenIDEA Islands syntax highlights", () => {
  it("defines Islands Dark, Light, High Contrast, and Solarized palettes", () => {
    for (const theme of [
      "grandoj_dark",
      "grandoj_light",
      "grandoj_hc",
      "solarized_dark",
      "solarized_light",
    ] as const) {
      expect(THEME_HIGHLIGHTS[theme].specs.length).toBeGreaterThanOrEqual(15);
      expect(getHighlightStyle(theme)).toBe(THEME_HIGHLIGHTS[theme]);
    }

    const darkColors = new Set(THEME_HIGHLIGHTS.grandoj_dark.specs.map((s) => s.color).filter(Boolean));
    const hcColors = new Set(THEME_HIGHLIGHTS.grandoj_hc.specs.map((s) => s.color).filter(Boolean));
    const solDarkColors = new Set(THEME_HIGHLIGHTS.solarized_dark.specs.map((s) => s.color).filter(Boolean));

    expect(darkColors.has("#cf8e6d")).toBe(true);
    expect(hcColors.has("#e8a885")).toBe(true);
    expect(solDarkColors.has("#859900")).toBe(true);
    expect(isDarkTheme("grandoj_dark")).toBe(true);
    expect(isDarkTheme("grandoj_hc")).toBe(true);
    expect(isDarkTheme("solarized_light")).toBe(false);
  });
});

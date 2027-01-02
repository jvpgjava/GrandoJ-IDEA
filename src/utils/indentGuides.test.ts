import { describe, expect, it } from "vitest";
import { buildIndentGuideBackground, countIndentLevels } from "./indentGuides";

describe("indentGuides", () => {
  it("counts indentation levels for spaces and tabs", () => {
    expect(countIndentLevels("fn main() {", 4)).toBe(0);
    expect(countIndentLevels("    let x = 1;", 4)).toBe(1);
    expect(countIndentLevels("        let y = 2;", 4)).toBe(2);
    expect(countIndentLevels("\t\tlet z = 3;", 4)).toBe(2);
  });

  it("builds multi-strip background CSS only when indented", () => {
    expect(buildIndentGuideBackground(0, 4)).toBeNull();
    const css = buildIndentGuideBackground(2, 4);
    expect(css).toContain("calc(8px + 0ch) 0");
    expect(css).toContain("calc(8px + 4ch) 0");
    expect(css).toContain("1px 100%");
  });
});

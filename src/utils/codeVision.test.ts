import { describe, expect, it } from "vitest";
import { buildCodeVisionItems, extractLineIndent, formatUsageCountLabel } from "./codeVision";

describe("Code Vision helpers", () => {
  it("formats singular and plural usage counts and computes indentation", () => {
    expect(formatUsageCountLabel(0)).toBe("0 usos");
    expect(formatUsageCountLabel(1)).toBe("1 uso");
    expect(formatUsageCountLabel(4)).toBe("4 usos");
    expect(extractLineIndent("    pub fn take() {}")).toBe(4);
  });

  it("builds Code Vision items excluding headings and declaration self-hit", async () => {
    const content = "# Title\npub struct IdeSettings {\n    pub font_size: u16,\n}\npub fn save_json() {}";
    const items = await buildCodeVisionItems(
      content,
      [
        { name: "Title", kind: "heading", line: 1 },
        { name: "IdeSettings", kind: "struct", line: 2 },
        { name: "save_json", kind: "fn", line: 5 },
      ],
      async (symbol) =>
        symbol === "IdeSettings"
          ? [
              { path: "a.rs", line: 2, col: 12, preview: "pub struct IdeSettings" },
              { path: "b.rs", line: 10, col: 5, preview: "let x: IdeSettings;" },
              { path: "c.rs", line: 4, col: 9, preview: "IdeSettings::default()" },
            ]
          : [{ path: "a.rs", line: 5, col: 8, preview: "pub fn save_json() {}" }],
    );

    expect(items).toEqual([
      { symbol: "IdeSettings", kind: "struct", line: 2, indentSpaces: 0, usagesCount: 2 },
      { symbol: "save_json", kind: "fn", line: 5, indentSpaces: 0, usagesCount: 0 },
    ]);
  });
});

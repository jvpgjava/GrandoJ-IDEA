import { describe, expect, it } from "vitest";
import { findStickySymbolForLine } from "./stickyScroll";

describe("stickyScroll", () => {
  const symbols = [
    { name: "IdeSettings", kind: "struct", line: 4 },
    { name: "default", kind: "fn", line: 18 },
    { name: "save", kind: "fn", line: 42 },
  ];

  it("returns null at line 1 and resolves closest enclosing symbol above topLine", () => {
    expect(findStickySymbolForLine(symbols, 1)).toBeNull();
    expect(findStickySymbolForLine(symbols, 4)).toBeNull();
    expect(findStickySymbolForLine(symbols, 10)?.name).toBe("IdeSettings");
    expect(findStickySymbolForLine(symbols, 25)?.name).toBe("default");
    expect(findStickySymbolForLine(symbols, 55)?.name).toBe("save");
  });
});

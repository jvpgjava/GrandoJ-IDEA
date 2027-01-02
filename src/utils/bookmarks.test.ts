import { describe, expect, it } from "vitest";
import { toggleBookmarkEntry } from "./bookmarks";

describe("bookmarks", () => {
  it("toggles bookmark entries on and off sorted by path and line", () => {
    const r1 = toggleBookmarkEntry([], "src/b.ts", 12, "  const b = 2;  ", 100);
    expect(r1.added).toBe(true);
    expect(r1.next).toHaveLength(1);
    expect(r1.next[0].preview).toBe("const b = 2;");

    const r2 = toggleBookmarkEntry(r1.next, "src/a.ts", 4, "fn main() {}", 200);
    expect(r2.added).toBe(true);
    expect(r2.next.map((b) => `${b.path}:${b.line}`)).toEqual(["src/a.ts:4", "src/b.ts:12"]);

    const r3 = toggleBookmarkEntry(r2.next, "src/b.ts", 12, "", 300);
    expect(r3.added).toBe(false);
    expect(r3.next.map((b) => `${b.path}:${b.line}`)).toEqual(["src/a.ts:4"]);
  });
});

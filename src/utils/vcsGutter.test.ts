import { describe, expect, it } from "vitest";
import { computeLineDiffMarkers, mergeLineMarkers } from "./vcsGutter";

describe("vcsGutter", () => {
  it("detects added, modified, and deleted line markers cleanly", () => {
    expect(computeLineDiffMarkers("a\nb", "a\nb")).toEqual([]);
    expect(computeLineDiffMarkers("a\nc", "a\nb\nc")).toEqual([
      { line: 2, kind: "added" },
    ]);
    expect(computeLineDiffMarkers("a\nb\nc", "a\nB\nc")).toEqual([
      { line: 2, kind: "modified" },
    ]);
    expect(computeLineDiffMarkers("a\nb\nc", "a\nc")).toEqual([
      { line: 1, kind: "deleted" },
    ]);
  });

  it("merges disk git markers with unsaved edits by line", () => {
    const merged = mergeLineMarkers(
      [
        { line: 2, kind: "added" },
        { line: 5, kind: "modified" },
      ],
      [{ line: 5, kind: "added" }, { line: 8, kind: "deleted" }],
    );
    expect(merged).toEqual([
      { line: 2, kind: "added" },
      { line: 5, kind: "added" },
      { line: 8, kind: "deleted" },
    ]);
  });
});

import { describe, expect, it } from "vitest";
import { formatFoldPreviewLines } from "./foldPreview";
import { computeHeuristicInlayHints, mergeInlayHints } from "./inlayHints";
import { collectLocalIntentions } from "./intentions";
import { detectTestTriggersInDocument } from "./testGutter";

describe("OpenIDEA editor intelligence utilities", () => {
  it("computes heuristic parameter & type inlay hints and merges with LSP hints", () => {
    const code = [
      "fn addItem(sku: &str, count: i32) {}",
      "fn main() {",
      "  let qty = 4;",
      '  addItem("SKU-1", qty);',
      "}",
    ].join("\n");

    const heuristic = computeHeuristicInlayHints("src/main.rs", code, 1, 5);
    expect(heuristic.some((h) => h.kind === "type" && h.label === ": i32")).toBe(true);
    expect(heuristic.some((h) => h.kind === "parameter" && h.label === "sku:")).toBe(true);
    expect(heuristic.some((h) => h.kind === "parameter" && h.label === "count:")).toBe(true);

    const merged = mergeInlayHints(
      [{ line: 3, col: heuristic.find((h) => h.line === 3)?.col ?? 10, label: ": usize", kind: "type" }],
      heuristic,
    );
    expect(merged.some((h) => h.line === 3 && h.label === ": usize")).toBe(true);
    expect(merged.some((h) => h.line === 3 && h.label === ": i32")).toBe(false);
  });

  it("detects runnable tests and entrypoints across languages", () => {
    const rs = "#[test]\nfn works() {}\nfn main() {}\n";
    expect(detectTestTriggersInDocument("src/lib.rs", rs)).toEqual([
      { line: 1, name: "works", kind: "test" },
      { line: 3, name: "main", kind: "main" },
    ]);

    const ts = 'describe("Suite", () => {\n  it("passes", () => {});\n});\n';
    expect(detectTestTriggersInDocument("src/app.test.ts", ts)).toEqual([
      { line: 1, name: "Suite", kind: "test" },
      { line: 2, name: "passes", kind: "test" },
    ]);
  });

  it("collects diagnostic quick fixes and local intentions", () => {
    const actions = collectLocalIntentions(
      "src/app.ts",
      '  let flag = true;',
      10,
      [{ path: "src/app.ts", line: 10, col: 3, severity: "warning", message: "unused", source: "eslint" }],
    );
    expect(actions.some((a) => a.id === "suppress-eslint")).toBe(true);
    expect(actions.some((a) => a.id === "let-to-const")).toBe(true);
    expect(actions.some((a) => a.id === "flip-bool-false")).toBe(true);
  });

  it("caps fold preview lines cleanly", () => {
    const lines = Array.from({ length: 50 }, (_, i) => `line ${i + 1}`);
    const res = formatFoldPreviewLines(lines, 2, 50);
    expect(res.lines.length).toBe(35);
    expect(res.truncated).toBe(true);
  });
});

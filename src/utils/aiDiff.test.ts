import { describe, expect, it } from "vitest";
import { buildCompactDiff, extractCodeBlocks } from "./aiDiff";

describe("aiDiff", () => {
  it("extracts non-empty fenced markdown code blocks", () => {
    const md = [
      "Aqui está a alteração:",
      "```rust",
      "fn main() {",
      "    println!(\"ok\");",
      "}",
      "```",
      "```txt",
      "   ",
      "```",
    ].join("\n");

    const blocks = extractCodeBlocks(md);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].lang).toBe("rust");
    expect(blocks[0].code).toContain("println!");
  });

  it("computes compact diff with context, deletions, and additions", () => {
    const before = "line 1\nline 2\nold value\nline 4\nline 5";
    const after = "line 1\nline 2\nnew value\nline 4\nline 5";

    const diff = buildCompactDiff(before, after);
    expect(diff.some((l) => l.kind === "del" && l.text === "- old value")).toBe(true);
    expect(diff.some((l) => l.kind === "add" && l.text === "+ new value")).toBe(true);
    expect(diff.some((l) => l.kind === "ctx" && l.text === "  line 2")).toBe(true);
  });
});

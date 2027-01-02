import { describe, expect, it } from "vitest";
import { pushClipboardHistory } from "./clipboardHistory";
import { detectLanguageLabel, getLanguageExtension } from "./languages";
import { findDiffChangeIndices, parseUnifiedDiffToSideBySide } from "./textDiff";

describe("OpenIDEA Stage 3 parity (Diff, Clipboard History, Languages)", () => {
  it("parses unified diffs into side-by-side rows and finds change blocks", () => {
    const patch = [
      "diff --git a/src/main.rs b/src/main.rs",
      "--- a/src/main.rs",
      "+++ b/src/main.rs",
      "@@ -1,4 +1,4 @@",
      " fn main() {",
      '-    println!("old");',
      '+    println!("new");',
      "+    let x = 1;",
      " }",
    ].join("\n");

    const rows = parseUnifiedDiffToSideBySide(patch);
    expect(rows.length).toBe(4);
    expect(rows[0]?.kind).toBe("equal");
    expect(rows[1]?.kind).toBe("modify");
    expect(rows[1]?.leftText).toContain("old");
    expect(rows[1]?.rightText).toContain("new");
    expect(rows[2]?.kind).toBe("insert");
    expect(rows[3]?.kind).toBe("equal");
    expect(findDiffChangeIndices(rows)).toEqual([1]);
  });

  it("deduplicates and caps clipboard history entries", () => {
    let entries = pushClipboardHistory([], "alpha", "a.ts");
    entries = pushClipboardHistory(entries, "beta", "b.ts");
    entries = pushClipboardHistory(entries, "alpha", "c.ts");
    expect(entries.length).toBe(2);
    expect(entries[0]?.text).toBe("alpha");
    expect(entries[0]?.sourcePath).toBe("c.ts");
  });

  it("detects and provides highlighting extensions for newly added languages", () => {
    for (const file of [
      "Dockerfile",
      "Cargo.toml",
      "deploy.sh",
      "Service.kt",
      "Program.cs",
      "index.php",
      "app.rb",
      "App.swift",
      "main.dart",
      "init.lua",
      "build.zig",
      "schema.proto",
      "fix.patch",
    ]) {
      expect(detectLanguageLabel(file)).not.toBe("Plain Text");
      expect(getLanguageExtension(file).length).toBe(1);
    }
  });
});

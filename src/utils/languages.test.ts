import { describe, expect, it } from "vitest";
import { detectLanguageLabel, getLanguageExtension } from "./languages";

describe("languages", () => {
  it("detects common project languages from file extensions", () => {
    expect(detectLanguageLabel("crates/grandoj-core/src/lib.rs")).toBe("Rust");
    expect(detectLanguageLabel("src/App.tsx")).toBe("TypeScript JSX");
    expect(detectLanguageLabel("package.json")).toBe("JSON");
    expect(detectLanguageLabel("README.md")).toBe("Markdown");
    expect(detectLanguageLabel("unknown.xyz")).toBe("Plain Text");
  });

  it("returns CodeMirror extensions for supported languages", () => {
    expect(getLanguageExtension("main.rs").length).toBe(1);
    expect(getLanguageExtension("App.tsx").length).toBe(1);
    expect(getLanguageExtension("notes.txt").length).toBe(0);
  });
});

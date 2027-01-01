import { describe, expect, it } from "vitest";
import { detectLanguageLabel, getLanguageExtension } from "./languages";

describe("languages", () => {
  it("detects common project languages from file extensions", () => {
    expect(detectLanguageLabel("crates/grandoj-core/src/lib.rs")).toBe("Rust");
    expect(detectLanguageLabel("src/App.tsx")).toBe("TypeScript JSX");
    expect(detectLanguageLabel("app.py")).toBe("Python");
    expect(detectLanguageLabel("Main.java")).toBe("Java");
    expect(detectLanguageLabel("main.go")).toBe("Go");
    expect(detectLanguageLabel("schema.sql")).toBe("SQL");
    expect(detectLanguageLabel(".github/workflows/ci.yml")).toBe("YAML");
    expect(detectLanguageLabel("package.json")).toBe("JSON");
    expect(detectLanguageLabel("README.md")).toBe("Markdown");
    expect(detectLanguageLabel("unknown.xyz")).toBe("Plain Text");
  });

  it("returns CodeMirror extensions for supported languages", () => {
    expect(getLanguageExtension("main.rs").length).toBe(1);
    expect(getLanguageExtension("App.tsx").length).toBe(1);
    expect(getLanguageExtension("app.py").length).toBe(1);
    expect(getLanguageExtension("Main.java").length).toBe(1);
    expect(getLanguageExtension("main.go").length).toBe(1);
    expect(getLanguageExtension("schema.sql").length).toBe(1);
    expect(getLanguageExtension("ci.yml").length).toBe(1);
    expect(getLanguageExtension("notes.txt").length).toBe(0);
  });
});

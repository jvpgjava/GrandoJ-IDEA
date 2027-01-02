import { describe, expect, it } from "vitest";
import { findActiveSymbolBreadcrumb } from "./breadcrumbs";
import { projectInitials, resolveFileVisual } from "./fileIcons";

describe("fileIcons & breadcrumbs", () => {
  it("resolves OpenIDEA visual specs across common languages and config files", () => {
    expect(resolveFileVisual("src/main.rs").id).toBe("rust");
    expect(resolveFileVisual("Dockerfile").id).toBe("docker");
    expect(resolveFileVisual("src/App.tsx").id).toBe("tsx");
    expect(resolveFileVisual("scripts/deploy.sh").id).toBe("shell");
    expect(resolveFileVisual("Service.kt").id).toBe("kotlin");
    expect(resolveFileVisual("Program.cs").id).toBe("csharp");
  });

  it("derives compact project avatar initials", () => {
    expect(projectInitials("GrandoJ-IDEA")).toBe("GI");
    expect(projectInitials("openidea")).toBe("OP");
  });

  it("picks the nearest symbol at or before cursor line", () => {
    const syms = [
      { name: "Config", kind: "struct", line: 4, detail: "struct" },
      { name: "loadConfig", kind: "function", line: 18, detail: "fn" },
      { name: "saveConfig", kind: "function", line: 42, detail: "fn" },
    ];
    expect(findActiveSymbolBreadcrumb(syms, 2)?.name).toBeUndefined();
    expect(findActiveSymbolBreadcrumb(syms, 10)?.name).toBe("Config");
    expect(findActiveSymbolBreadcrumb(syms, 25)?.name).toBe("loadConfig");
    expect(findActiveSymbolBreadcrumb(syms, 60)?.name).toBe("saveConfig");
  });
});

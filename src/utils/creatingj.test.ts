import { describe, expect, it } from "vitest";
import {
  buildAttachmentContextBlock,
  classifyPathTag,
  extractAtQuery,
  extractScreenshotPathFromEvidence,
  formatChipLabel,
  formatModelLine,
  formatUsageLine,
  isSecretPathClient,
  rankWorkspaceFilesForAtPicker,
  validateAttachmentSetLimits,
} from "./creatingj";

describe("creatingj helpers", () => {
  it("extracts @ query at word boundary without triggering inside email addresses", () => {
    expect(extractAtQuery("joao@creatingj.dev", 10)).toBeNull();
    expect(extractAtQuery("veja @src/App", 13)).toEqual({ query: "src/App", start: 5, end: 13 });
    expect(extractAtQuery("@", 1)).toEqual({ query: "", start: 0, end: 1 });
  });

  it("ranks workspace files and tags secrets, images, and documents", () => {
    const ranked = rankWorkspaceFilesForAtPicker(
      ["README.md", "src/components/AiPanel.tsx", "src/App.tsx", ".env.local"],
      "ai",
    );
    expect(ranked[0]).toBe("src/components/AiPanel.tsx");
    expect(isSecretPathClient(".env.local")).toBe(true);
    expect(classifyPathTag(".env.local")).toBe("segredo");
    expect(classifyPathTag("assets/logo.png")).toBe("imagem");
    expect(classifyPathTag("docs/spec.pdf")).toBe("documento");
  });

  it("formats chips, context blocks, limits, usage, and screenshot evidence", () => {
    const textAtt = {
      rel: "src/App.tsx",
      path: "/repo/src/App.tsx",
      name: "App.tsx",
      kind: "text" as const,
      size: 120,
      bytes: 120,
      secret: false,
      outside: false,
      truncated: false,
      content: "export function App() {}",
      meta: null,
      clipboard: false,
    };
    expect(formatChipLabel(textAtt)).toContain("src/App.tsx · 120 B");
    expect(buildAttachmentContextBlock([textAtt])).toContain("Anexo (src/App.tsx):");
    expect(validateAttachmentSetLimits([textAtt], textAtt, "creatingj")).toContain("já está anexado");

    expect(
      formatUsageLine({
        usedTokens: 500,
        remainingTokens: 9500,
        usedRequests: 2,
        remainingRequests: 48,
        recentRecords: [{}, {}],
        summary_line: "",
      }),
    ).toContain("tokens usados 500 · restam 9500");

    expect(formatModelLine("qwen3", "groq")).toBe("modelo: qwen3 · groq");
    expect(
      extractScreenshotPathFromEvidence(
        "[evidência local — BROWSER_TEST]\nscreenshot (anexável ao chat): /tmp/shot.png",
      ),
    ).toBe("/tmp/shot.png");
  });
});

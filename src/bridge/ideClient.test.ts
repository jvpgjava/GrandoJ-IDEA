import { describe, expect, it } from "vitest";
import { ideClient } from "./ideClient";

describe("ideClient preview mode", () => {
  it("supports workspace info, recent workspaces, and virtual file CRUD", async () => {
    const info = await ideClient.getWorkspaceInfo();
    expect(info.name).toBe("GrandoJ-IDEA");

    await ideClient.createFile("src/temp_test.ts", "export const x = 1;");
    const file = await ideClient.readFile("src/temp_test.ts");
    expect(file.content).toContain("export const x = 1;");
    await ideClient.deletePath("src/temp_test.ts");

    const ws = await ideClient.openWorkspaceDir("/workspace/OutroProjeto");
    expect(ws.name).toBe("OutroProjeto");
    const recents = await ideClient.listRecentWorkspaces();
    expect(recents[0]).toBe("/workspace/OutroProjeto");
  });

  it("supports DAP breakpoint toggle, git commit preview, and CreatingJ PKCE fallback", async () => {
    const afterAdd = await ideClient.dapToggleBreakpoint("README.md", 12);
    expect(afterAdd.some((b) => b.path === "README.md" && b.line === 12)).toBe(true);

    const afterRemove = await ideClient.dapToggleBreakpoint("README.md", 12);
    expect(afterRemove.some((b) => b.path === "README.md" && b.line === 12)).toBe(false);

    const commitDiff = await ideClient.gitShowCommit("0000001");
    expect(commitDiff).toContain("commit 0000001");

    const pkceCfg = await ideClient.aiPkceLogin();
    expect(pkceCfg.user_email).toBe("jvpgjava@creatingj.dev");
    const refreshedCfg = await ideClient.aiRefreshToken();
    expect(refreshedCfg.access_token).toContain("refreshed");

    const symbols = await ideClient.getDocumentOutline(
      "crates/grandoj-core/src/lib.rs",
      "pub struct IdeSettings {\n  pub font_size: u16,\n}\npub fn save_json() {}",
    );
    expect(symbols.some((s) => s.name === "IdeSettings" && s.kind === "struct")).toBe(true);
    expect(symbols.some((s) => s.name === "save_json" && s.kind === "fn")).toBe(true);
  });
});

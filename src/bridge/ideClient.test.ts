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

    await ideClient.createFile(
      "src/todo_sample.ts",
      "// TODO: integrar code vision\nexport function take() {}\nexport function intake() {}\nexport function caller() { return take(); }\n",
    );
    const usages = await ideClient.findUsages("take");
    expect(usages).toHaveLength(2);
    expect(usages.every((u) => !u.preview.includes("intake"))).toBe(true);

    const todos = await ideClient.scanTodos();
    expect(todos.some((t) => t.path === "src/todo_sample.ts" && t.tag === "TODO")).toBe(true);
    await ideClient.deletePath("src/todo_sample.ts");

    const hover = await ideClient.queryLspHover(
      "crates/grandoj-core/src/lib.rs",
      "pub struct IdeSettings {\n  pub font_size: u16,\n}",
      1,
      16,
    );
    expect(hover?.source).toBe("grandoj-preview-lsp");
    expect(hover?.contents).toContain("struct IdeSettings");
  });

  it("supports CreatingJ password login, modes, usage, projects, agent run, and secret attachment gating", async () => {
    await ideClient.aiLogout();
    const logged = await ideClient.aiLoginPassword("joao@creatingj.dev", "pass123");
    expect(logged.user_email).toBe("joao@creatingj.dev");

    const modeCfg = await ideClient.aiSetAssistantMode("ARCHITECT");
    expect(modeCfg.assistant_mode).toBe("ARCHITECT");

    const routingCfg = await ideClient.aiSetRoutingPreference("QUALITY");
    expect(routingCfg.routing_preference).toBe("QUALITY");

    const usage = await ideClient.aiUsage();
    expect(usage.summary_line).toContain("tokens");

    const projects = await ideClient.aiListProjects();
    expect(projects.length).toBeGreaterThan(0);

    const run = await ideClient.aiAgentRun(projects[0].id, {
      goal: "Analisar arquitetura",
      workspaceFiles: [],
      includeProjectRag: true,
      ragTopK: 5,
    });
    expect(run.proposals.length).toBe(2);

    const execRes = await ideClient.aiAgentExecuteLocal(run.proposals[0]);
    expect(execRes.ok).toBe(true);
    expect(execRes.evidence).toContain("evidência local");

    const history = await ideClient.aiGetConversationHistory("preview-conv-1");
    expect(history.messages.length).toBeGreaterThan(0);

    const secretGate = await ideClient.aiReadAttachment(".env.local", false, false);
    expect(secretGate.status).toBe("needs_confirmation");
    if (secretGate.status === "needs_confirmation") {
      expect(secretGate.gate).toBe("secret");
    }
  });
});

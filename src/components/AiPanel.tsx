import { Check, CheckCircle2, FileDiff, KeyRound, Plus, RefreshCw, Send, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import {
  ideClient,
  type ConversationSummary,
  type CreatingJConfig,
} from "../bridge/ideClient";

interface ChatItem {
  role: "user" | "assistant";
  content: string;
  meta?: string;
}

interface ExtractedBlock {
  lang: string;
  code: string;
}

interface DiffLine {
  kind: "ctx" | "add" | "del";
  text: string;
}

interface AiPanelProps {
  activePath: string | null;
  activeContent: string;
  onApplyCodeToActiveFile: (nextContent: string) => void;
  onStatusMessage: (msg: string) => void;
}

function extractCodeBlocks(markdown: string): ExtractedBlock[] {
  const blocks: ExtractedBlock[] = [];
  const regex = /```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(markdown)) !== null) {
    const code = match[2].trimEnd();
    if (code.trim().length > 0) {
      blocks.push({ lang: match[1] || "text", code });
    }
  }
  return blocks;
}

function buildCompactDiff(original: string, proposed: string): DiffLine[] {
  const oldLines = original.split("\n");
  const newLines = proposed.split("\n");
  const lines: DiffLine[] = [];

  let prefix = 0;
  while (
    prefix < oldLines.length &&
    prefix < newLines.length &&
    oldLines[prefix] === newLines[prefix]
  ) {
    prefix++;
  }

  let oldSuffix = oldLines.length;
  let newSuffix = newLines.length;
  while (
    oldSuffix > prefix &&
    newSuffix > prefix &&
    oldLines[oldSuffix - 1] === newLines[newSuffix - 1]
  ) {
    oldSuffix--;
    newSuffix--;
  }

  if (prefix > 0) {
    const ctxStart = Math.max(0, prefix - 2);
    for (let i = ctxStart; i < prefix; i++) {
      lines.push({ kind: "ctx", text: `  ${oldLines[i]}` });
    }
  }

  for (let i = prefix; i < oldSuffix; i++) {
    lines.push({ kind: "del", text: `- ${oldLines[i]}` });
  }
  for (let i = prefix; i < newSuffix; i++) {
    lines.push({ kind: "add", text: `+ ${newLines[i]}` });
  }

  const tailLimit = Math.min(oldLines.length, oldSuffix + 2);
  for (let i = oldSuffix; i < tailLimit; i++) {
    lines.push({ kind: "ctx", text: `  ${oldLines[i]}` });
  }

  return lines.slice(0, 60);
}

export function AiPanel({
  activePath,
  activeContent,
  onApplyCodeToActiveFile,
  onStatusMessage,
}: AiPanelProps) {
  const [config, setConfig] = useState<CreatingJConfig>({
    api_base_url: "http://127.0.0.1:8080",
    web_app_url: "http://localhost:4200",
    access_token: "",
    refresh_token: "",
    user_email: null,
    client_id: "creatingj-jetbrains",
    max_context_bytes: 65536,
  });
  const [statusLabel, setStatusLabel] = useState<string>("Não verificado");
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [activeConvId, setActiveConvId] = useState<string>("");
  const [messages, setMessages] = useState<ChatItem[]>([]);
  const [prompt, setPrompt] = useState("");
  const [includeActiveFile, setIncludeActiveFile] = useState(true);
  const [busy, setBusy] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [openDiffKey, setOpenDiffKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    ideClient
      .aiGetConfig()
      .then(setConfig)
      .catch(() => {});
  }, []);

  const loadConversationsIfAuthenticated = async (saved: CreatingJConfig) => {
    if (saved.access_token.trim()) {
      const list = await ideClient.aiListConversations();
      setConversations(list);
      if (list.length > 0 && !activeConvId) {
        setActiveConvId(list[0].id);
      }
    }
  };

  const saveAndTestConnection = async () => {
    setError(null);
    try {
      const saved = await ideClient.aiSaveConfig(config);
      setConfig(saved);
      const status = await ideClient.aiSystemStatus();
      setStatusLabel(`${status.service} (${status.status})`);
      onStatusMessage(`CreatingJ conectado: ${status.status}`);
      await loadConversationsIfAuthenticated(saved);
    } catch (err) {
      setStatusLabel("Offline / Erro");
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handlePkceLogin = async () => {
    setAuthBusy(true);
    setError(null);
    try {
      await ideClient.aiSaveConfig(config);
      onStatusMessage("Aguardando login PKCE no navegador (CreatingJ)...");
      const updated = await ideClient.aiPkceLogin();
      setConfig(updated);
      setStatusLabel(updated.user_email ? `PKCE (${updated.user_email})` : "PKCE Conectado");
      onStatusMessage(`Autenticado no CreatingJ: ${updated.user_email ?? "OK"}`);
      await loadConversationsIfAuthenticated(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleRefreshToken = async () => {
    setAuthBusy(true);
    setError(null);
    try {
      const updated = await ideClient.aiRefreshToken();
      setConfig(updated);
      onStatusMessage("Token CreatingJ renovado com sucesso.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setAuthBusy(false);
    }
  };

  const createNewConversation = async () => {
    setError(null);
    try {
      const conv = await ideClient.aiCreateConversation(
        `GrandoJ-IDEA: ${activePath ? activePath.split("/").pop() : "Workspace"}`,
      );
      setConversations((prev) => [conv, ...prev]);
      setActiveConvId(conv.id);
      setMessages([]);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const sendPrompt = async (customText?: string) => {
    const raw = (customText ?? prompt).trim();
    if (!raw || busy) return;
    setBusy(true);
    setError(null);
    if (!customText) setPrompt("");

    try {
      let convId = activeConvId;
      if (!convId) {
        const created = await ideClient.aiCreateConversation("Sessão GrandoJ-IDEA");
        setConversations((prev) => [created, ...prev]);
        convId = created.id;
        setActiveConvId(convId);
      }

      const fullPrompt =
        includeActiveFile && activePath
          ? `${raw}\n\nArquivo ativo (${activePath}):\n\`\`\`\n${activeContent.slice(0, 12000)}\n\`\`\``
          : raw;

      setMessages((prev) => [...prev, { role: "user", content: raw }]);
      const reply = await ideClient.aiSendMessage(convId, fullPrompt);
      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          content: reply.content || "(resposta vazia)",
          meta: reply.total_tokens ? `${reply.total_tokens} tokens` : undefined,
        },
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ai-panel">
      <div className="panel-header git-header">
        <span>
          <Sparkles size={12} /> CREATINGJ AI
        </span>
        <span className="ai-status-pill">{statusLabel}</span>
      </div>

      <div className="ai-config-box">
        <input
          type="text"
          value={config.api_base_url}
          onChange={(e) => setConfig({ ...config, api_base_url: e.target.value })}
          placeholder="URL da API CreatingJ (https://...)"
          aria-label="URL da API CreatingJ"
        />
        <input
          type="text"
          value={config.web_app_url}
          onChange={(e) => setConfig({ ...config, web_app_url: e.target.value })}
          placeholder="URL Web CreatingJ (PKCE)"
          aria-label="URL Web CreatingJ"
        />
        <input
          type="password"
          value={config.access_token}
          onChange={(e) => setConfig({ ...config, access_token: e.target.value })}
          placeholder="Access Token CreatingJ (ou use Login PKCE)"
          aria-label="Access Token CreatingJ"
        />
        {config.user_email ? (
          <div className="ai-user-badge">Sessão: {config.user_email}</div>
        ) : null}
        <div className="ai-config-actions">
          <button
            type="button"
            className="mini-btn is-accent"
            disabled={authBusy}
            onClick={() => void handlePkceLogin()}
          >
            <KeyRound size={11} /> {authBusy ? "Autenticando..." : "Login PKCE"}
          </button>
          <button
            type="button"
            className="mini-btn"
            disabled={authBusy || !config.refresh_token}
            onClick={() => void handleRefreshToken()}
            title="Renovar Access Token usando Refresh Token"
          >
            <RefreshCw size={11} /> Renovar
          </button>
          <button
            type="button"
            className="mini-btn"
            onClick={() => void saveAndTestConnection()}
          >
            <CheckCircle2 size={11} /> Salvar &amp; Testar
          </button>
          <button type="button" className="mini-btn" onClick={() => void createNewConversation()}>
            <Plus size={11} /> Nova Conversa
          </button>
        </div>

        {conversations.length > 0 ? (
          <select
            value={activeConvId}
            onChange={(e) => setActiveConvId(e.target.value)}
            aria-label="Conversa CreatingJ"
          >
            {conversations.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </select>
        ) : null}
      </div>

      <div className="ai-quick-actions">
        <button
          type="button"
          className="mini-btn"
          disabled={!activePath || busy}
          onClick={() => void sendPrompt("Explique a responsabilidade e os pontos principais deste arquivo.")}
        >
          Explicar arquivo
        </button>
        <button
          type="button"
          className="mini-btn"
          disabled={!activePath || busy}
          onClick={() => void sendPrompt("Sugira melhorias devolvendo o código completo atualizado em um bloco markdown.")}
        >
          Sugerir patch
        </button>
        <button
          type="button"
          className="mini-btn"
          disabled={!activePath || busy}
          onClick={() => void sendPrompt("Sugira testes unitários objetivos para este arquivo.")}
        >
          Gerar testes
        </button>
      </div>

      <label className="ai-context-toggle">
        <input
          type="checkbox"
          checked={includeActiveFile}
          onChange={(e) => setIncludeActiveFile(e.target.checked)}
        />
        <span>Anexar arquivo ativo (segredos mascarados)</span>
      </label>

      {error ? <div className="git-error">{error}</div> : null}

      <div className="ai-messages">
        {messages.length === 0 ? (
          <div className="task-empty">
            Conecte seu servidor CreatingJ via Login PKCE ou token e envie uma pergunta sobre o projeto.
          </div>
        ) : (
          messages.map((msg, idx) => {
            const blocks = msg.role === "assistant" ? extractCodeBlocks(msg.content) : [];
            return (
              <div key={idx} className={`ai-bubble is-${msg.role}`}>
                <div className="ai-role">{msg.role === "user" ? "Você" : "CreatingJ"}</div>
                <pre className="ai-text">{msg.content}</pre>
                {blocks.length > 0 ? (
                  <div className="ai-diff-actions">
                    {blocks.map((block, bIdx) => {
                      const diffKey = `${idx}-${bIdx}`;
                      const showDiff = openDiffKey === diffKey;
                      const diffLines = showDiff ? buildCompactDiff(activeContent, block.code) : [];
                      return (
                        <div key={diffKey} className="ai-diff-box">
                          <div className="ai-diff-header">
                            <span>Bloco {bIdx + 1} ({block.lang})</span>
                            <div className="ai-diff-buttons">
                              <button
                                type="button"
                                className="mini-btn"
                                disabled={!activePath}
                                onClick={() => setOpenDiffKey(showDiff ? null : diffKey)}
                              >
                                <FileDiff size={11} /> {showDiff ? "Ocultar Diff" : "Ver Diff"}
                              </button>
                              <button
                                type="button"
                                className="mini-btn is-accent"
                                disabled={!activePath}
                                onClick={() => onApplyCodeToActiveFile(block.code)}
                              >
                                <Check size={11} /> Aplicar no Arquivo Ativo
                              </button>
                            </div>
                          </div>
                          {showDiff ? (
                            <pre className="ai-diff-preview">
                              {diffLines.length === 0 ? (
                                <div className="diff-line">Conteúdo idêntico ao arquivo ativo.</div>
                              ) : (
                                diffLines.map((line, lIdx) => (
                                  <div
                                    key={lIdx}
                                    className={`diff-line ${
                                      line.kind === "add"
                                        ? "diff-add"
                                        : line.kind === "del"
                                          ? "diff-del"
                                          : ""
                                    }`}
                                  >
                                    {line.text}
                                  </div>
                                ))
                              )}
                            </pre>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                ) : null}
                {msg.meta ? <div className="ai-meta">{msg.meta}</div> : null}
              </div>
            );
          })
        )}
      </div>

      <div className="ai-input-row">
        <input
          type="text"
          value={prompt}
          disabled={busy}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void sendPrompt();
            }
          }}
          placeholder={busy ? "Gerando resposta..." : "Pergunte ao CreatingJ AI..."}
        />
        <button
          type="button"
          className="mini-btn is-accent"
          disabled={busy || !prompt.trim()}
          onClick={() => void sendPrompt()}
        >
          <Send size={11} />
        </button>
      </div>
    </div>
  );
}

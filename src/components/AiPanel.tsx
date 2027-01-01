import { CheckCircle2, Plus, Send, Sparkles } from "lucide-react";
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

interface AiPanelProps {
  activePath: string | null;
  activeContent: string;
  onStatusMessage: (msg: string) => void;
}

export function AiPanel({ activePath, activeContent, onStatusMessage }: AiPanelProps) {
  const [config, setConfig] = useState<CreatingJConfig>({
    api_base_url: "http://127.0.0.1:8080",
    web_app_url: "http://localhost:4200",
    access_token: "",
    max_context_bytes: 65536,
  });
  const [statusLabel, setStatusLabel] = useState<string>("Não verificado");
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [activeConvId, setActiveConvId] = useState<string>("");
  const [messages, setMessages] = useState<ChatItem[]>([]);
  const [prompt, setPrompt] = useState("");
  const [includeActiveFile, setIncludeActiveFile] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    ideClient
      .aiGetConfig()
      .then(setConfig)
      .catch(() => {});
  }, []);

  const saveAndTestConnection = async () => {
    setError(null);
    try {
      const saved = await ideClient.aiSaveConfig(config);
      setConfig(saved);
      const status = await ideClient.aiSystemStatus();
      setStatusLabel(`${status.service} (${status.status})`);
      onStatusMessage(`CreatingJ conectado: ${status.status}`);
      if (saved.access_token.trim()) {
        const list = await ideClient.aiListConversations();
        setConversations(list);
        if (list.length > 0 && !activeConvId) {
          setActiveConvId(list[0].id);
        }
      }
    } catch (err) {
      setStatusLabel("Offline / Erro");
      setError(err instanceof Error ? err.message : String(err));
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
        />
        <input
          type="password"
          value={config.access_token}
          onChange={(e) => setConfig({ ...config, access_token: e.target.value })}
          placeholder="Access Token CreatingJ (Bearer)"
        />
        <div className="ai-config-actions">
          <button
            type="button"
            className="mini-btn is-accent"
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
            Conecte seu servidor CreatingJ acima e envie uma pergunta sobre o projeto.
          </div>
        ) : (
          messages.map((msg, idx) => (
            <div key={idx} className={`ai-bubble is-${msg.role}`}>
              <div className="ai-role">{msg.role === "user" ? "Você" : "CreatingJ"}</div>
              <pre className="ai-text">{msg.content}</pre>
              {msg.meta ? <div className="ai-meta">{msg.meta}</div> : null}
            </div>
          ))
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

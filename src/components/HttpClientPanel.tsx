import { FileUp, Send } from "lucide-react";
import { useState } from "react";
import {
  ideClient,
  type HttpHeaderPair,
  type HttpResponsePayload,
} from "../bridge/ideClient";

interface HttpClientPanelProps {
  activePath: string | null;
  activeContent: string;
  onStatusMessage: (msg: string) => void;
}

export function HttpClientPanel({
  activePath,
  activeContent,
  onStatusMessage,
}: HttpClientPanelProps) {
  const [method, setMethod] = useState("GET");
  const [url, setUrl] = useState("https://api.github.com");
  const [headersRaw, setHeadersRaw] = useState("Accept: application/json");
  const [body, setBody] = useState("");
  const [loading, setLoading] = useState(false);
  const [response, setResponse] = useState<HttpResponsePayload | null>(null);
  const [error, setError] = useState<string | null>(null);

  const parseHeaders = (raw: string): HttpHeaderPair[] =>
    raw
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const idx = line.indexOf(":");
        if (idx === -1) return null;
        return { name: line.slice(0, idx).trim(), value: line.slice(idx + 1).trim() };
      })
      .filter((item): item is HttpHeaderPair => item !== null && item.name.length > 0);

  const handleSend = async () => {
    setLoading(true);
    setError(null);
    onStatusMessage(`HTTP ${method} ${url}`);
    try {
      const res = await ideClient.executeHttpRequest({
        name: "Manual",
        method,
        url,
        headers: parseHeaders(headersRaw),
        body,
      });
      setResponse(res);
      onStatusMessage(`HTTP ${res.status} (${res.duration_ms}ms)`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const loadFromActiveHttpFile = async () => {
    const parsed = await ideClient.parseHttpFile(activeContent);
    if (parsed.length === 0) {
      setError("Nenhuma requisição válida encontrada no arquivo atual.");
      return;
    }
    const first = parsed[0];
    setMethod(first.method);
    setUrl(first.url);
    setHeadersRaw(first.headers.map((h) => `${h.name}: ${h.value}`).join("\n"));
    setBody(first.body);
    setError(null);
  };

  return (
    <div className="http-panel">
      <div className="panel-header git-header">
        <span>CLIENTE HTTP</span>
        {activePath?.endsWith(".http") ? (
          <button
            type="button"
            className="mini-btn"
            onClick={() => void loadFromActiveHttpFile()}
            title="Importar primeira requisição do arquivo .http aberto"
          >
            <FileUp size={11} /> Importar .http
          </button>
        ) : null}
      </div>

      <div className="http-form">
        <div className="http-url-row">
          <select value={method} onChange={(e) => setMethod(e.target.value)} aria-label="Método HTTP">
            <option value="GET">GET</option>
            <option value="POST">POST</option>
            <option value="PUT">PUT</option>
            <option value="PATCH">PATCH</option>
            <option value="DELETE">DELETE</option>
          </select>
          <input
            type="text"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://..."
          />
          <button
            type="button"
            className="mini-btn is-accent"
            disabled={loading || !url.trim()}
            onClick={() => void handleSend()}
          >
            <Send size={11} />
          </button>
        </div>

        <div className="git-section-title">HEADERS</div>
        <textarea
          rows={2}
          value={headersRaw}
          onChange={(e) => setHeadersRaw(e.target.value)}
          placeholder="Content-Type: application/json"
        />

        {method !== "GET" && method !== "HEAD" ? (
          <>
            <div className="git-section-title">BODY</div>
            <textarea
              rows={4}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder='{"hello": "grandoj"}'
            />
          </>
        ) : null}
      </div>

      {error ? <div className="git-error">{error}</div> : null}

      {response ? (
        <div className="http-response">
          <div className="git-section-title">
            RESPOSTA: {response.status} {response.status_text} · {response.duration_ms}ms
          </div>
          <pre className="http-body-pre">{response.body || "(corpo vazio)"}</pre>
        </div>
      ) : null}
    </div>
  );
}

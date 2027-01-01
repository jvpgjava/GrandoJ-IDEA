import { AlertTriangle, CheckCircle2, CircleSlash, Code2, Info, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import {
  ideClient,
  type DiagnosticItem,
  type DocumentSymbolItem,
  type LspHoverResult,
  type LspServerStatus,
} from "../bridge/ideClient";

interface LspPanelProps {
  activePath: string | null;
  activeContent: string;
  cursor: { line: number; col: number };
  onJumpToLine: (line: number) => void;
}

export function LspPanel({ activePath, activeContent, cursor, onJumpToLine }: LspPanelProps) {
  const [servers, setServers] = useState<LspServerStatus[]>([]);
  const [symbols, setSymbols] = useState<DocumentSymbolItem[]>([]);
  const [diagnostics, setDiagnostics] = useState<DiagnosticItem[]>([]);
  const [hoverResult, setHoverResult] = useState<LspHoverResult | null>(null);
  const [hoverLoading, setHoverLoading] = useState(false);

  useEffect(() => {
    ideClient
      .listLspServers()
      .then(setServers)
      .catch(() => setServers([]));
  }, []);

  useEffect(() => {
    if (!activePath) {
      setSymbols([]);
      setDiagnostics([]);
      setHoverResult(null);
      return;
    }
    ideClient
      .getDocumentOutline(activePath, activeContent)
      .then(setSymbols)
      .catch(() => setSymbols([]));

    ideClient
      .getFileDiagnostics(activePath, activeContent)
      .then(setDiagnostics)
      .catch(() => setDiagnostics([]));
  }, [activePath, activeContent]);

  const inspectHover = async () => {
    if (!activePath) return;
    setHoverLoading(true);
    try {
      const res = await ideClient.queryLspHover(activePath, activeContent, cursor.line, cursor.col);
      setHoverResult(
        res ?? {
          contents: "Nenhuma informação LSP disponível nesta posição (ou servidor não instalado/não confiável).",
          source: "grandoj-lsp",
        },
      );
    } finally {
      setHoverLoading(false);
    }
  };

  return (
    <div className="lsp-panel">
      <div className="panel-header git-header">
        <span>ESTRUTURA &amp; LSP</span>
        <button
          type="button"
          className="mini-btn"
          disabled={!activePath || hoverLoading}
          onClick={() => void inspectHover()}
          title="Consultar hover LSP na posição atual do cursor"
        >
          <Sparkles size={11} /> Hover
        </button>
      </div>

      {hoverResult ? (
        <div className="lsp-hover-box">
          <div className="git-section-title">HOVER ({hoverResult.source})</div>
          <pre className="git-diff-pre">{hoverResult.contents}</pre>
        </div>
      ) : null}

      <div className="git-scroll">
        <div className="git-section-title">PROBLEMAS ({diagnostics.length})</div>
        {diagnostics.length === 0 ? (
          <div className="task-empty">Nenhum problema detectado no arquivo atual.</div>
        ) : (
          diagnostics.map((diag, idx) => (
            <button
              key={`${diag.line}:${diag.col}:${idx}`}
              type="button"
              className="lsp-symbol-row lsp-symbol-btn"
              onClick={() => onJumpToLine(diag.line)}
            >
              {diag.severity === "error" ? (
                <AlertTriangle size={12} className="diag-err" />
              ) : (
                <Info size={12} className="diag-warn" />
              )}
              <span className="lsp-name">{diag.message}</span>
              <span className="lsp-line">
                :{diag.line}:{diag.col}
              </span>
            </button>
          ))
        )}

        <div className="git-section-title">
          SÍMBOLOS ({activePath ? activePath.split("/").pop() : "nenhum"})
        </div>
        {symbols.length === 0 ? (
          <div className="task-empty">Nenhum símbolo encontrado neste arquivo.</div>
        ) : (
          symbols.map((sym, idx) => (
            <button
              key={`${sym.name}:${sym.line}:${idx}`}
              type="button"
              className="lsp-symbol-row lsp-symbol-btn"
              onClick={() => onJumpToLine(sym.line)}
            >
              <Code2 size={12} />
              <span className="lsp-kind">{sym.kind}</span>
              <span className="lsp-name">{sym.name}</span>
              <span className="lsp-line">:{sym.line}</span>
            </button>
          ))
        )}

        <div className="git-section-title">SERVIDORES LSP NA MÁQUINA</div>
        {servers.map((srv) => (
          <div key={srv.id} className="lsp-server-row">
            <div className="lsp-server-top">
              {srv.available ? (
                <CheckCircle2 size={13} className="lsp-ok" />
              ) : (
                <CircleSlash size={13} className="lsp-missing" />
              )}
              <strong>{srv.language}</strong>
              <span className="lsp-cmd">{srv.command}</span>
            </div>
            {!srv.available ? <div className="lsp-hint">{srv.install_hint}</div> : null}
          </div>
        ))}
      </div>
    </div>
  );
}

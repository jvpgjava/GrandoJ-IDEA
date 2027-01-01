import { CheckCircle2, CircleSlash, Code2 } from "lucide-react";
import { useEffect, useState } from "react";
import {
  ideClient,
  type DocumentSymbolItem,
  type LspServerStatus,
} from "../bridge/ideClient";

interface LspPanelProps {
  activePath: string | null;
  activeContent: string;
  onJumpToLine: (line: number) => void;
}

export function LspPanel({ activePath, activeContent, onJumpToLine }: LspPanelProps) {
  const [servers, setServers] = useState<LspServerStatus[]>([]);
  const [symbols, setSymbols] = useState<DocumentSymbolItem[]>([]);

  useEffect(() => {
    ideClient
      .listLspServers()
      .then(setServers)
      .catch(() => setServers([]));
  }, []);

  useEffect(() => {
    if (!activePath) {
      setSymbols([]);
      return;
    }
    ideClient
      .getDocumentOutline(activePath, activeContent)
      .then(setSymbols)
      .catch(() => setSymbols([]));
  }, [activePath, activeContent]);

  return (
    <div className="lsp-panel">
      <div className="panel-header">ESTRUTURA &amp; LSP</div>
      <div className="git-scroll">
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

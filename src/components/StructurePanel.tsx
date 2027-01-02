import { Code2, Edit3, RefreshCw } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { ideClient, type DocumentSymbolItem } from "../bridge/ideClient";

interface StructurePanelProps {
  activePath: string | null;
  activeContent: string;
  cursorLine: number;
  onJumpToLine: (line: number) => void;
  onRenameSymbol?: (symbol: string) => void;
}

export function StructurePanel({
  activePath,
  activeContent,
  cursorLine,
  onJumpToLine,
  onRenameSymbol,
}: StructurePanelProps) {
  const [symbols, setSymbols] = useState<DocumentSymbolItem[]>([]);
  const [filter, setFilter] = useState("");
  const [loading, setLoading] = useState(false);

  const loadOutline = async () => {
    if (!activePath) {
      setSymbols([]);
      return;
    }
    setLoading(true);
    try {
      const list = await ideClient.getDocumentOutline(activePath, activeContent);
      setSymbols(list);
    } catch {
      setSymbols([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadOutline();
  }, [activePath, activeContent]);

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return symbols;
    return symbols.filter(
      (s) => s.name.toLowerCase().includes(q) || s.kind.toLowerCase().includes(q),
    );
  }, [symbols, filter]);

  const activeSymbolLine = useMemo(() => {
    let bestLine = -1;
    for (const s of symbols) {
      if (s.line <= cursorLine && s.line > bestLine) {
        bestLine = s.line;
      }
    }
    return bestLine;
  }, [symbols, cursorLine]);

  return (
    <div className="structure-panel">
      <div className="panel-header git-header">
        <span>STRUCTURE (ALT+7)</span>
        <button
          type="button"
          className="icon-btn"
          onClick={() => void loadOutline()}
          disabled={loading || !activePath}
          title="Atualizar estrutura"
        >
          <RefreshCw size={12} />
        </button>
      </div>

      <div className="search-box">
        <input
          type="text"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Filtrar símbolos do arquivo..."
        />
      </div>

      <div className="search-results">
        {!activePath ? (
          <div className="panel-placeholder">Abra um arquivo para inspecionar sua estrutura.</div>
        ) : filtered.length === 0 ? (
          <div className="panel-placeholder">
            {loading ? "Lendo símbolos..." : "Nenhum símbolo encontrado neste arquivo."}
          </div>
        ) : (
          filtered.map((sym, idx) => {
            const isActive = sym.line === activeSymbolLine;
            return (
              <div
                key={`${sym.name}:${sym.line}:${idx}`}
                className={`structure-row ${isActive ? "is-active" : ""}`}
              >
                <button
                  type="button"
                  className="structure-jump-btn"
                  onClick={() => onJumpToLine(sym.line)}
                  title={`${sym.kind} ${sym.name} (linha ${sym.line})`}
                >
                  <Code2 size={12} />
                  <span className="lsp-kind">{sym.kind}</span>
                  <span className="lsp-name">{sym.name}</span>
                  <span className="lsp-line">:{sym.line}</span>
                </button>
                {onRenameSymbol ? (
                  <button
                    type="button"
                    className="icon-btn structure-rename-btn"
                    onClick={() => onRenameSymbol(sym.name)}
                    title={`Renomear ${sym.name} (Shift+F6)`}
                  >
                    <Edit3 size={11} />
                  </button>
                ) : null}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

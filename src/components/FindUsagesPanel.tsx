import { RefreshCw, SearchCode } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { UsageMatch } from "../bridge/ideClient";

interface FindUsagesPanelProps {
  symbolQuery: string;
  usages: UsageMatch[];
  loading: boolean;
  onSearchSymbol: (symbol: string) => void;
  onOpenLocation: (path: string, line: number) => void;
}

function renderHighlightedPreview(preview: string, symbol: string) {
  const sym = symbol.trim();
  if (!sym) return preview;
  const escaped = sym.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regex = new RegExp(`(\\b${escaped}\\b)`, "g");
  const parts = preview.split(regex);
  return parts.map((part, idx) =>
    part === sym ? (
      <mark key={idx} className="usage-hl">
        {part}
      </mark>
    ) : (
      <span key={idx}>{part}</span>
    ),
  );
}

export function FindUsagesPanel({
  symbolQuery,
  usages,
  loading,
  onSearchSymbol,
  onOpenLocation,
}: FindUsagesPanelProps) {
  const [draft, setDraft] = useState(symbolQuery);

  useEffect(() => {
    setDraft(symbolQuery);
  }, [symbolQuery]);

  const grouped = useMemo(() => {
    const map = new Map<string, UsageMatch[]>();
    for (const item of usages) {
      const list = map.get(item.path) ?? [];
      list.push(item);
      map.set(item.path, list);
    }
    return [...map.entries()];
  }, [usages]);

  return (
    <div className="usages-panel">
      <div className="panel-header git-header">
        <span>
          <SearchCode size={13} /> FIND USAGES (Alt+F7)
        </span>
        <button
          type="button"
          className="icon-btn"
          onClick={() => onSearchSymbol(draft)}
          title="Buscar usos do símbolo"
        >
          <RefreshCw size={13} />
        </button>
      </div>

      <div className="search-box">
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              onSearchSymbol(draft);
            }
          }}
          placeholder="Símbolo (ex: IdeSettings) + Enter"
        />
      </div>

      <div className="git-scroll">
        <div className="git-section-title">
          {loading
            ? "Buscando usos no workspace..."
            : symbolQuery.trim()
              ? `${usages.length} uso(s) de '${symbolQuery.trim()}' em ${grouped.length} arquivo(s)`
              : "Posicione o cursor em um símbolo e pressione Alt+F7"}
        </div>

        {grouped.map(([filePath, items]) => {
          const fileName = filePath.split("/").pop() ?? filePath;
          return (
            <div key={filePath} className="usage-group">
              <div className="usage-file-header" title={filePath}>
                <span className="usage-file-name">{fileName}</span>
                <span className="palette-sub">{filePath}</span>
                <span className="usage-count">{items.length}</span>
              </div>
              {items.map((item, idx) => (
                <button
                  key={`${item.path}:${item.line}:${item.col}:${idx}`}
                  type="button"
                  className="search-hit usage-hit"
                  onClick={() => onOpenLocation(item.path, item.line)}
                >
                  <span className="usage-line-num">{item.line}</span>
                  <span className="usage-preview">
                    {renderHighlightedPreview(item.preview, symbolQuery)}
                  </span>
                </button>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}

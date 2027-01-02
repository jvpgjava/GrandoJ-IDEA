import { ClipboardList, Search, Trash2, X } from "lucide-react";
import { useMemo, useState } from "react";
import type { ClipboardHistoryEntry } from "../utils/clipboardHistory";

interface PasteHistoryModalProps {
  entries: readonly ClipboardHistoryEntry[];
  onPaste: (text: string) => void;
  onClear: () => void;
  onClose: () => void;
}

export function PasteHistoryModal({
  entries,
  onPaste,
  onClear,
  onClose,
}: PasteHistoryModalProps) {
  const [query, setQuery] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(0);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [...entries];
    return entries.filter((e) => e.text.toLowerCase().includes(q));
  }, [entries, query]);

  const activeEntry = filtered[selectedIdx] ?? filtered[0] ?? null;

  return (
    <div className="palette-backdrop" onClick={onClose}>
      <div
        className="paste-history-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Histórico da Área de Transferência (Ctrl+Shift+V)"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onClose();
          } else if (e.key === "ArrowDown" && filtered.length > 0) {
            e.preventDefault();
            setSelectedIdx((prev) => (prev + 1) % filtered.length);
          } else if (e.key === "ArrowUp" && filtered.length > 0) {
            e.preventDefault();
            setSelectedIdx((prev) => (prev - 1 + filtered.length) % filtered.length);
          } else if (e.key === "Enter" && activeEntry) {
            e.preventDefault();
            onPaste(activeEntry.text);
          }
        }}
      >
        <div className="panel-header git-header">
          <span className="diff-viewer-title">
            <ClipboardList size={14} />
            <span>HISTÓRICO DO CLIPBOARD (Ctrl+Shift+V)</span>
          </span>
          <div className="dock-actions">
            {entries.length > 0 ? (
              <button
                type="button"
                className="mini-btn"
                onClick={onClear}
                title="Limpar histórico"
              >
                <Trash2 size={12} /> Limpar
              </button>
            ) : null}
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Fechar">
              <X size={14} />
            </button>
          </div>
        </div>

        <div className="search-box">
          <Search size={13} className="crumb-sep" />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIdx(0);
            }}
            placeholder="Filtrar trechos copiados..."
          />
        </div>

        {filtered.length === 0 ? (
          <div className="paste-empty">
            Nenhum trecho no histórico ainda. Copie ou recorte código no editor para gravar aqui.
          </div>
        ) : (
          <div className="paste-history-split">
            <div className="paste-history-list">
              {filtered.map((item, idx) => (
                <button
                  key={item.id}
                  type="button"
                  className={`paste-history-row ${idx === selectedIdx ? "is-selected" : ""}`}
                  onMouseEnter={() => setSelectedIdx(idx)}
                  onClick={() => onPaste(item.text)}
                >
                  <span className="paste-row-preview">{item.preview}</span>
                  <span className="palette-sub">
                    {item.text.length} chars
                    {item.sourcePath ? ` · ${item.sourcePath.split("/").pop()}` : ""}
                  </span>
                </button>
              ))}
            </div>
            <div className="paste-history-preview">
              <pre>{activeEntry?.text ?? ""}</pre>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

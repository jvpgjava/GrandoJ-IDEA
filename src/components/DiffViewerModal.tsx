import { ChevronDown, ChevronUp, Columns2, FileDiff, X } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { findDiffChangeIndices, parseUnifiedDiffToSideBySide } from "../utils/textDiff";

interface DiffViewerModalProps {
  title: string;
  unifiedDiff: string;
  onClose: () => void;
}

export function DiffViewerModal({ title, unifiedDiff, onClose }: DiffViewerModalProps) {
  const [sideBySide, setSideBySide] = useState(true);
  const [activeChangeCursor, setActiveChangeCursor] = useState(0);
  const rowRefs = useRef<Record<number, HTMLDivElement | null>>({});

  const rows = useMemo(() => parseUnifiedDiffToSideBySide(unifiedDiff), [unifiedDiff]);
  const changeStarts = useMemo(() => findDiffChangeIndices(rows), [rows]);

  const jumpToChange = (nextIdx: number) => {
    if (changeStarts.length === 0) return;
    const clamped = (nextIdx + changeStarts.length) % changeStarts.length;
    setActiveChangeCursor(clamped);
    const targetRow = changeStarts[clamped];
    if (targetRow !== undefined) {
      rowRefs.current[targetRow]?.scrollIntoView({ block: "center" });
    }
  };

  return (
    <div className="palette-backdrop" onClick={onClose}>
      <div
        className="diff-viewer-modal"
        role="dialog"
        aria-modal="true"
        aria-label={`Comparação visual: ${title}`}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Escape") onClose();
        }}
      >
        <div className="panel-header git-header">
          <span className="diff-viewer-title">
            <FileDiff size={14} />
            <span>{title}</span>
            <span className="palette-sub">
              {changeStarts.length} bloco(s) alterado(s)
            </span>
          </span>
          <div className="dock-actions">
            <button
              type="button"
              className="mini-btn"
              disabled={changeStarts.length === 0}
              onClick={() => jumpToChange(activeChangeCursor - 1)}
              title="Alteração anterior"
            >
              <ChevronUp size={12} />
            </button>
            <button
              type="button"
              className="mini-btn"
              disabled={changeStarts.length === 0}
              onClick={() => jumpToChange(activeChangeCursor + 1)}
              title="Próxima alteração"
            >
              <ChevronDown size={12} />
            </button>
            <button
              type="button"
              className={`mini-btn ${sideBySide ? "is-accent" : ""}`}
              onClick={() => setSideBySide((v) => !v)}
              title="Alternar lado a lado / unificado"
            >
              <Columns2 size={12} />
              {sideBySide ? "Lado a lado" : "Unificado"}
            </button>
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Fechar diff">
              <X size={14} />
            </button>
          </div>
        </div>

        {rows.length === 0 ? (
          <div className="diff-viewer-empty">
            <pre className="git-diff-pre">{unifiedDiff || "(sem alterações detectadas)"}</pre>
          </div>
        ) : sideBySide ? (
          <div className="diff-sbs-body">
            <div className="diff-sbs-headers">
              <div>Anterior (HEAD / Base)</div>
              <div>Atual (Working Tree)</div>
            </div>
            <div className="diff-sbs-scroll">
              {rows.map((row, idx) => (
                <div
                  key={idx}
                  ref={(el) => {
                    rowRefs.current[idx] = el;
                  }}
                  className={`diff-sbs-row is-${row.kind}`}
                >
                  <div className={`diff-sbs-cell is-left is-${row.kind}`}>
                    <span className="diff-sbs-num">{row.leftNum ?? ""}</span>
                    <code className="diff-sbs-code">{row.leftText || " "}</code>
                  </div>
                  <div className={`diff-sbs-cell is-right is-${row.kind}`}>
                    <span className="diff-sbs-num">{row.rightNum ?? ""}</span>
                    <code className="diff-sbs-code">{row.rightText || " "}</code>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="diff-sbs-scroll diff-unified-scroll">
            {unifiedDiff.split("\n").map((line, idx) => {
              const cls =
                line.startsWith("+") && !line.startsWith("+++")
                  ? "diff-add"
                  : line.startsWith("-") && !line.startsWith("---")
                    ? "diff-del"
                    : line.startsWith("@@")
                      ? "diff-hunk"
                      : "";
              return (
                <div key={idx} className={`diff-line ${cls}`}>
                  {line || " "}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

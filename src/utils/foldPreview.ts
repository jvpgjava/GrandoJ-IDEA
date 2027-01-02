import { foldedRanges } from "@codemirror/language";
import { EditorView, hoverTooltip } from "@codemirror/view";

const MAX_FOLD_PREVIEW_LINES = 35;

export function formatFoldPreviewLines(
  docLines: readonly string[],
  startLine: number,
  endLine: number,
): { lines: Array<{ number: number; text: string }>; truncated: boolean } {
  const from = Math.max(1, startLine);
  const to = Math.min(docLines.length, endLine);
  const last = Math.min(to, from + MAX_FOLD_PREVIEW_LINES - 1);
  const out: Array<{ number: number; text: string }> = [];
  for (let ln = from; ln <= last; ln += 1) {
    out.push({ number: ln, text: docLines[ln - 1] ?? "" });
  }
  return { lines: out, truncated: last < to };
}

export function createFoldPreviewExtension() {
  return hoverTooltip((view: EditorView, pos: number) => {
    let foldEnd: number | null = null;
    foldedRanges(view.state).between(pos, pos, (from, to) => {
      if (pos >= from - 1 && pos <= to) {
        foldEnd = Math.max(foldEnd ?? to, to);
      }
    });
    if (foldEnd === null) return null;

    const startLineObj = view.state.doc.lineAt(pos);
    const endLineObj = view.state.doc.lineAt(foldEnd);
    const firstBodyLine = Math.min(startLineObj.number + 1, endLineObj.number);
    const allLines: string[] = [];
    for (let ln = 1; ln <= endLineObj.number; ln += 1) {
      allLines.push(view.state.doc.line(ln).text);
    }
    const preview = formatFoldPreviewLines(allLines, firstBodyLine, endLineObj.number);
    if (preview.lines.length === 0) return null;

    return {
      pos,
      end: foldEnd,
      above: false,
      create() {
        const dom = document.createElement("div");
        dom.className = "cm-fold-preview";
        for (const row of preview.lines) {
          const lineEl = document.createElement("div");
          lineEl.className = "cm-fold-preview-row";
          const numEl = document.createElement("span");
          numEl.className = "cm-fold-preview-num";
          numEl.textContent = String(row.number);
          const codeEl = document.createElement("code");
          codeEl.className = "cm-fold-preview-code";
          codeEl.textContent = row.text || " ";
          lineEl.append(numEl, codeEl);
          dom.append(lineEl);
        }
        if (preview.truncated) {
          const more = document.createElement("div");
          more.className = "cm-fold-preview-more";
          more.textContent = "… mais linhas ocultas";
          dom.append(more);
        }
        return { dom };
      },
    };
  });
}

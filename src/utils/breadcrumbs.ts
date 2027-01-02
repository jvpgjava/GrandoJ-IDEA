import type { DocumentSymbolItem } from "../bridge/ideClient";

export function findActiveSymbolBreadcrumb(
  symbols: readonly DocumentSymbolItem[],
  line: number,
): DocumentSymbolItem | null {
  if (!symbols.length || line < 1) return null;
  let best: DocumentSymbolItem | null = null;
  for (const sym of symbols) {
    if (sym.line <= line) {
      if (!best || sym.line >= best.line) {
        best = sym;
      }
    }
  }
  return best;
}

import type { DocumentSymbolItem } from "../bridge/ideClient";

export function findStickySymbolForLine(
  symbols: DocumentSymbolItem[],
  topLine: number,
): DocumentSymbolItem | null {
  if (topLine <= 1 || symbols.length === 0) return null;
  let best: DocumentSymbolItem | null = null;
  for (const sym of symbols) {
    if (sym.line < topLine && (!best || sym.line > best.line)) {
      best = sym;
    }
  }
  return best;
}

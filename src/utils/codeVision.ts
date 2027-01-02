import type { DocumentSymbolItem, UsageMatch } from "../bridge/ideClient";

export interface CodeVisionItem {
  symbol: string;
  kind: string;
  line: number;
  indentSpaces: number;
  usagesCount: number;
}

export function formatUsageCountLabel(count: number): string {
  return count === 1 ? "1 uso" : `${count} usos`;
}

export function extractLineIndent(lineText: string): number {
  let count = 0;
  for (const ch of lineText) {
    if (ch === " ") count += 1;
    else if (ch === "\t") count += 2;
    else break;
  }
  return count;
}

export async function buildCodeVisionItems(
  content: string,
  outline: DocumentSymbolItem[],
  findUsages: (symbol: string, limit?: number) => Promise<UsageMatch[]>,
  maxSymbols = 10,
): Promise<CodeVisionItem[]> {
  const declarations = outline
    .filter((sym) => sym.kind !== "heading" && sym.name.trim().length > 0)
    .slice(0, maxSymbols);

  if (declarations.length === 0) return [];

  const lines = content.split("\n");
  const results = await Promise.all(
    declarations.map(async (sym) => {
      const hits = await findUsages(sym.name, 50).catch(() => []);
      const externalCount = Math.max(0, hits.length - 1);
      const lineText = lines[sym.line - 1] ?? "";
      return {
        symbol: sym.name,
        kind: sym.kind,
        line: sym.line,
        indentSpaces: extractLineIndent(lineText),
        usagesCount: externalCount,
      };
    }),
  );

  return results.sort((a, b) => a.line - b.line);
}

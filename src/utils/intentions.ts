import type { DiagnosticItem, LspCodeAction } from "../bridge/ideClient";

export interface IntentionActionItem {
  id: string;
  title: string;
  kind: "quickfix" | "intention" | "ai";
  replacementLine?: string;
  fullEdit?: {
    fromLine: number;
    fromCol: number;
    toLine: number;
    toCol: number;
    newText: string;
  };
  askAiPrompt?: string;
}

export function collectLocalIntentions(
  path: string,
  lineText: string,
  lineNumber: number,
  diagnosticsOnLine: readonly DiagnosticItem[],
  lspActions: readonly LspCodeAction[] = [],
): IntentionActionItem[] {
  const items: IntentionActionItem[] = [];
  const lower = path.toLowerCase();
  const indent = lineText.match(/^(\s*)/)?.[1] ?? "";
  const trimmed = lineText.trim();

  for (let i = 0; i < lspActions.length; i += 1) {
    const action = lspActions[i];
    if (!action) continue;
    items.push({
      id: `lsp:${i}:${action.title}`,
      title: action.title,
      kind: action.kind?.startsWith("quickfix") ? "quickfix" : "intention",
      fullEdit:
        action.edit_text !== undefined &&
        action.edit_text !== null &&
        action.start_line &&
        action.start_col &&
        action.end_line &&
        action.end_col
          ? {
              fromLine: action.start_line,
              fromCol: action.start_col,
              toLine: action.end_line,
              toCol: action.end_col,
              newText: action.edit_text,
            }
          : undefined,
    });
  }

  // Diagnostic suppressors / quick actions
  if (diagnosticsOnLine.length > 0) {
    if (lower.endsWith(".rs")) {
      items.push({
        id: "suppress-rust-lint",
        title: "Adicionar #[allow(dead_code)] acima da linha",
        kind: "quickfix",
        replacementLine: `${indent}#[allow(dead_code)]\n${lineText}`,
      });
    } else if (/\.(ts|tsx|js|jsx)$/.test(lower)) {
      items.push({
        id: "suppress-eslint",
        title: "Adicionar // eslint-disable-next-line",
        kind: "quickfix",
        replacementLine: `${indent}// eslint-disable-next-line\n${lineText}`,
      });
    } else if (lower.endsWith(".py")) {
      items.push({
        id: "suppress-py-noqa",
        title: "Adicionar # noqa no fim da linha",
        kind: "quickfix",
        replacementLine: lineText.includes("# noqa") ? lineText : `${lineText}  # noqa`,
      });
    }
    const diagSummary = diagnosticsOnLine[0]?.message ?? "erro";
    items.push({
      id: "ai-fix-diagnostic",
      title: `CreatingJ AI: corrigir "${diagSummary.slice(0, 48)}"`,
      kind: "ai",
      askAiPrompt: `Corrija o problema na linha ${lineNumber} de ${path}:\nDiagnóstico: ${diagSummary}\nCódigo:\n${trimmed}`,
    });
  }

  // TS/JS intentions
  if (/\.(ts|tsx|js|jsx)$/.test(lower)) {
    if (/^\s*let\s+/.test(lineText)) {
      items.push({
        id: "let-to-const",
        title: "Converter 'let' para 'const'",
        kind: "intention",
        replacementLine: lineText.replace(/^(\s*)let\b/, "$1const"),
      });
    } else if (/^\s*const\s+/.test(lineText)) {
      items.push({
        id: "const-to-let",
        title: "Converter 'const' para 'let'",
        kind: "intention",
        replacementLine: lineText.replace(/^(\s*)const\b/, "$1let"),
      });
    }
  }

  // String quote flip
  if (trimmed.includes('"') && !trimmed.includes("'")) {
    items.push({
      id: "flip-quotes-single",
      title: "Converter aspas duplas (\") para simples (')",
      kind: "intention",
      replacementLine: lineText.replaceAll('"', "'"),
    });
  } else if (trimmed.includes("'") && !trimmed.includes('"') && !lower.endsWith(".rs")) {
    items.push({
      id: "flip-quotes-double",
      title: "Converter aspas simples (') para duplas (\")",
      kind: "intention",
      replacementLine: lineText.replaceAll("'", '"'),
    });
  }

  // Boolean flip
  if (/\btrue\b/.test(trimmed)) {
    items.push({
      id: "flip-bool-false",
      title: "Inverter booleano true → false",
      kind: "intention",
      replacementLine: lineText.replace(/\btrue\b/, "false"),
    });
  } else if (/\bfalse\b/.test(trimmed)) {
    items.push({
      id: "flip-bool-true",
      title: "Inverter booleano false → true",
      kind: "intention",
      replacementLine: lineText.replace(/\bfalse\b/, "true"),
    });
  }

  // Wrap line in try/catch for TS/JS statements
  if (/\.(ts|tsx|js|jsx)$/.test(lower) && trimmed.length > 0 && !trimmed.startsWith("//") && !trimmed.startsWith("try")) {
    items.push({
      id: "wrap-try-catch",
      title: "Envolver instrução em try { ... } catch",
      kind: "intention",
      replacementLine: `${indent}try {\n${indent}  ${trimmed}\n${indent}} catch (err) {\n${indent}  console.error(err);\n${indent}}`,
    });
  }

  if (trimmed.length > 0) {
    items.push({
      id: "ai-explain-line",
      title: "CreatingJ AI: explicar / refatorar esta linha",
      kind: "ai",
      askAiPrompt: `Explique ou sugira melhoria limpa para esta linha (${path}:${lineNumber}):\n${trimmed}`,
    });
  }

  return items;
}

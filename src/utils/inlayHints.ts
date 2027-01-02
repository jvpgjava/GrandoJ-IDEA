import type { LspInlayHint } from "../bridge/ideClient";

const SKIP_FN_NAMES = new Set([
  "if",
  "for",
  "while",
  "match",
  "switch",
  "catch",
  "return",
  "sizeof",
  "typeof",
  "fn",
  "function",
  "def",
  "func",
]);

export function collectDeclaredParamMap(content: string): Map<string, string[]> {
  const map = new Map<string, string[]>();
  const declRe =
    /(?:^|[\s;])(?:pub\s+|export\s+|async\s+)*(?:fn|function|def|func)\s+([A-Za-z_]\w*)\s*\(([^()\n]{1,180})\)/gm;
  for (const m of content.matchAll(declRe)) {
    const fnName = m[1];
    const rawParams = m[2]?.trim();
    if (!fnName || !rawParams || SKIP_FN_NAMES.has(fnName)) continue;
    const names = rawParams
      .split(",")
      .map((part) => {
        const clean = part
          .replace(/^\s*(?:mut\s+|ref\s+|\*+|&+)/, "")
          .split(":")[0]
          ?.split("=")[0]
          ?.trim();
        if (!clean) return "";
        const tokens = clean.split(/\s+/);
        return tokens[tokens.length - 1] ?? "";
      })
      .filter((name) => /^[A-Za-z_]\w*$/.test(name) && name !== "self");
    if (names.length > 0 && names.length <= 6) {
      map.set(fnName, names);
    }
  }
  return map;
}

function splitTopLevelArgs(argsText: string): Array<{ start: number; text: string }> {
  const out: Array<{ start: number; text: string }> = [];
  let depth = 0;
  let inQuote: string | null = null;
  let argStart = 0;

  for (let i = 0; i < argsText.length; i += 1) {
    const ch = argsText[i] ?? "";
    const prev = i > 0 ? argsText[i - 1] : "";
    if (inQuote) {
      if (ch === inQuote && prev !== "\\") {
        inQuote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      inQuote = ch;
      continue;
    }
    if (ch === "(" || ch === "[" || ch === "{") {
      depth += 1;
      continue;
    }
    if (ch === ")" || ch === "]" || ch === "}") {
      depth = Math.max(0, depth - 1);
      continue;
    }
    if (ch === "," && depth === 0) {
      out.push({ start: argStart, text: argsText.slice(argStart, i) });
      argStart = i + 1;
    }
  }
  out.push({ start: argStart, text: argsText.slice(argStart) });
  return out;
}

function inferSimpleValueType(rhs: string, isRust: boolean): string | null {
  const trimmed = rhs.trim();
  if (/^vec!\[/.test(trimmed)) return ": Vec<_>";
  if (/^Vec::new\(\)/.test(trimmed)) return ": Vec<_>";
  if (/^HashMap::new\(\)/.test(trimmed)) return ": HashMap<_, _>";
  if (/^new\s+Map\b/.test(trimmed)) return ": Map";
  if (/^new\s+Set\b/.test(trimmed)) return ": Set";
  if (/^\[[^\]]*\]$/.test(trimmed)) return isRust ? ": [_; _]" : ": any[]";
  if (/^(true|false)$/.test(trimmed)) return isRust ? ": bool" : ": boolean";
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) {
    return isRust ? (trimmed.includes(".") ? ": f64" : ": i32") : ": number";
  }
  if (/^["'`].*["'`]$/.test(trimmed)) return isRust ? ": &str" : ": string";
  return null;
}

export function computeHeuristicInlayHints(
  path: string,
  content: string,
  startLine: number,
  endLine: number,
): LspInlayHint[] {
  const lower = path.toLowerCase();
  const isCode = /\.(rs|ts|tsx|js|jsx|py|go|kt|java|cs)$/.test(lower);
  if (!isCode) return [];

  const isRust = lower.endsWith(".rs");
  const lines = content.split("\n");
  const paramMap = collectDeclaredParamMap(content);
  const hints: LspInlayHint[] = [];

  const minLine = Math.max(1, startLine);
  const maxLine = Math.min(lines.length, endLine);

  for (let ln = minLine; ln <= maxLine; ln += 1) {
    const lineText = lines[ln - 1] ?? "";
    const trimmed = lineText.trim();
    if (!trimmed || trimmed.startsWith("//") || trimmed.startsWith("#")) continue;

    // 1. Inferred variable type hints (without duplicating explicit type annotations)
    const varMatch = lineText.match(
      /^\s*(?:const|let(?:\s+mut)?)\s+([A-Za-z_]\w*)\s*=\s*([^;]+?);?\s*$/,
    );
    if (varMatch) {
      const varName = varMatch[1];
      const rhs = varMatch[2] ?? "";
      const inferred = inferSimpleValueType(rhs, isRust);
      if (varName && inferred) {
        const nameEndIdx = lineText.indexOf(varName) + varName.length;
        hints.push({
          line: ln,
          col: nameEndIdx + 1,
          label: inferred,
          kind: "type",
        });
      }
    }

    // 2. Parameter name hints for calls matching declared functions in this file
    const callRe = /\b([A-Za-z_]\w*)\s*\(([^()\n]{1,140})\)/g;
    for (const cm of lineText.matchAll(callRe)) {
      const fnName = cm[1];
      const argsStr = cm[2];
      const matchIndex = cm.index ?? 0;
      if (!fnName || !argsStr) continue;
      const before = lineText.slice(0, matchIndex).trimEnd();
      if (/(?:fn|function|def|func)$/.test(before)) continue;
      const declared = paramMap.get(fnName);
      if (!declared || declared.length === 0) continue;

      const openParenOffset = lineText.indexOf("(", matchIndex);
      if (openParenOffset < 0) continue;

      const args = splitTopLevelArgs(argsStr);
      if (args.length === 0 || args.length > declared.length) continue;

      for (let i = 0; i < args.length; i += 1) {
        const arg = args[i];
        const paramName = declared[i];
        if (!arg || !paramName) continue;
        const cleanArg = arg.text.trim();
        if (!cleanArg || cleanArg === paramName || cleanArg.startsWith(`${paramName}:`)) {
          continue;
        }
        const leadingSpaces = arg.text.length - arg.text.trimStart().length;
        const col = openParenOffset + 1 + arg.start + leadingSpaces + 1;
        hints.push({
          line: ln,
          col,
          label: `${paramName}:`,
          kind: "parameter",
        });
      }
    }
  }

  return hints.slice(0, 80);
}

export function mergeInlayHints(
  lspHints: readonly LspInlayHint[],
  heuristicHints: readonly LspInlayHint[],
): LspInlayHint[] {
  const occupied = new Set<string>();
  const out: LspInlayHint[] = [];

  for (const hint of lspHints) {
    occupied.add(`${hint.line}:${hint.col}`);
    out.push(hint);
  }
  for (const hint of heuristicHints) {
    const key = `${hint.line}:${hint.col}`;
    if (!occupied.has(key)) {
      occupied.add(key);
      out.push(hint);
    }
  }

  out.sort((a, b) => a.line - b.line || a.col - b.col);
  return out;
}

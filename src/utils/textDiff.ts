export type DiffRowKind = "equal" | "insert" | "delete" | "modify";

export interface SideBySideDiffRow {
  leftNum: number | null;
  leftText: string;
  rightNum: number | null;
  rightText: string;
  kind: DiffRowKind;
}

export function parseUnifiedDiffToSideBySide(unifiedDiff: string): SideBySideDiffRow[] {
  const lines = unifiedDiff.replaceAll("\r\n", "\n").split("\n");
  const rows: SideBySideDiffRow[] = [];
  let leftNum = 0;
  let rightNum = 0;
  let pendingDeletes: Array<{ num: number; text: string }> = [];
  let pendingInserts: Array<{ num: number; text: string }> = [];

  const flushPending = () => {
    const count = Math.max(pendingDeletes.length, pendingInserts.length);
    for (let i = 0; i < count; i += 1) {
      const del = pendingDeletes[i];
      const ins = pendingInserts[i];
      if (del && ins) {
        rows.push({
          leftNum: del.num,
          leftText: del.text,
          rightNum: ins.num,
          rightText: ins.text,
          kind: "modify",
        });
      } else if (del) {
        rows.push({
          leftNum: del.num,
          leftText: del.text,
          rightNum: null,
          rightText: "",
          kind: "delete",
        });
      } else if (ins) {
        rows.push({
          leftNum: null,
          leftText: "",
          rightNum: ins.num,
          rightText: ins.text,
          kind: "insert",
        });
      }
    }
    pendingDeletes = [];
    pendingInserts = [];
  };

  for (const line of lines) {
    if (
      line.startsWith("diff --git ") ||
      line.startsWith("index ") ||
      line.startsWith("--- ") ||
      line.startsWith("+++ ")
    ) {
      flushPending();
      continue;
    }

    const hunk = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunk) {
      flushPending();
      leftNum = Number(hunk[1] ?? "1");
      rightNum = Number(hunk[2] ?? "1");
      continue;
    }

    if (leftNum === 0 && rightNum === 0 && !line.startsWith("+") && !line.startsWith("-")) {
      continue;
    }

    if (line.startsWith("-")) {
      pendingDeletes.push({ num: leftNum, text: line.slice(1) });
      leftNum += 1;
    } else if (line.startsWith("+")) {
      pendingInserts.push({ num: rightNum, text: line.slice(1) });
      rightNum += 1;
    } else if (line.startsWith(" ") || line === "") {
      flushPending();
      if (leftNum > 0 || rightNum > 0) {
        rows.push({
          leftNum: leftNum || null,
          leftText: line.startsWith(" ") ? line.slice(1) : "",
          rightNum: rightNum || null,
          rightText: line.startsWith(" ") ? line.slice(1) : "",
          kind: "equal",
        });
        if (leftNum > 0) leftNum += 1;
        if (rightNum > 0) rightNum += 1;
      }
    }
  }

  flushPending();
  return rows;
}

export function findDiffChangeIndices(rows: readonly SideBySideDiffRow[]): number[] {
  const indices: number[] = [];
  let inChange = false;
  for (let i = 0; i < rows.length; i += 1) {
    const isChanged = rows[i]?.kind !== "equal";
    if (isChanged && !inChange) {
      indices.push(i);
    }
    inChange = isChanged;
  }
  return indices;
}

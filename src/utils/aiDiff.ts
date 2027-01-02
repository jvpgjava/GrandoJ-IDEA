export interface ExtractedBlock {
  lang: string;
  code: string;
}

export interface DiffLine {
  kind: "ctx" | "add" | "del";
  text: string;
}

export interface DiffHunk {
  id: number;
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  oldLines: string[];
  newLines: string[];
  state: "pending" | "accepted" | "rejected";
}

export function extractCodeBlocks(markdown: string): ExtractedBlock[] {
  const blocks: ExtractedBlock[] = [];
  const regex = /```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(markdown)) !== null) {
    const code = match[2].trimEnd();
    if (code.trim().length > 0) {
      blocks.push({ lang: match[1] || "text", code });
    }
  }
  return blocks;
}

export function stripCodeFences(text: string): string {
  const match = text.match(/^\s*```[a-zA-Z0-9_+-]*\n([\s\S]*?)\n?```\s*$/);
  if (match) {
    return match[1];
  }
  return text.replace(/\s+$/, "");
}

export function computeDiffHunks(original: string, proposed: string): DiffHunk[] {
  const oldLines = original.split("\n");
  const newLines = proposed.split("\n");
  const m = oldLines.length;
  const n = newLines.length;

  // Para arquivos grandes, fallback direto em hunk único de prefixo/sufixo comum
  if (m * n > 250_000) {
    let prefix = 0;
    while (prefix < m && prefix < n && oldLines[prefix] === newLines[prefix]) {
      prefix++;
    }
    let oldEnd = m;
    let newEnd = n;
    while (oldEnd > prefix && newEnd > prefix && oldLines[oldEnd - 1] === newLines[newEnd - 1]) {
      oldEnd--;
      newEnd--;
    }
    if (prefix === oldEnd && prefix === newEnd) {
      return [];
    }
    return [
      {
        id: 1,
        oldStart: prefix,
        oldCount: oldEnd - prefix,
        newStart: prefix,
        newCount: newEnd - prefix,
        oldLines: oldLines.slice(prefix, oldEnd),
        newLines: newLines.slice(prefix, newEnd),
        state: "pending",
      },
    ];
  }

  // LCS matrix for line-level diff hunks
  const dp: Uint32Array[] = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (oldLines[i] === newLines[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  type Op = { kind: "eq" | "del" | "add"; oldIdx: number; newIdx: number; line: string };
  const ops: Op[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (oldLines[i] === newLines[j]) {
      ops.push({ kind: "eq", oldIdx: i, newIdx: j, line: oldLines[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ kind: "del", oldIdx: i, newIdx: j, line: oldLines[i] });
      i++;
    } else {
      ops.push({ kind: "add", oldIdx: i, newIdx: j, line: newLines[j] });
      j++;
    }
  }
  while (i < m) {
    ops.push({ kind: "del", oldIdx: i, newIdx: j, line: oldLines[i] });
    i++;
  }
  while (j < n) {
    ops.push({ kind: "add", oldIdx: i, newIdx: j, line: newLines[j] });
    j++;
  }

  const hunks: DiffHunk[] = [];
  let idx = 0;
  while (idx < ops.length) {
    if (ops[idx].kind === "eq") {
      idx++;
      continue;
    }
    const oldStart = ops[idx].oldIdx;
    const newStart = ops[idx].newIdx;
    const hOld: string[] = [];
    const hNew: string[] = [];
    while (idx < ops.length && ops[idx].kind !== "eq") {
      if (ops[idx].kind === "del") {
        hOld.push(ops[idx].line);
      } else {
        hNew.push(ops[idx].line);
      }
      idx++;
    }
    hunks.push({
      id: hunks.length + 1,
      oldStart,
      oldCount: hOld.length,
      newStart,
      newCount: hNew.length,
      oldLines: hOld,
      newLines: hNew,
      state: "pending",
    });
  }

  return hunks;
}

export function applyDiffHunk(
  currentText: string,
  hunks: DiffHunk[],
  hunkId: number,
): { ok: boolean; nextText: string; nextHunks: DiffHunk[]; message: string } {
  const targetIdx = hunks.findIndex((h) => h.id === hunkId);
  if (targetIdx === -1) {
    return { ok: false, nextText: currentText, nextHunks: hunks, message: `hunk inexistente: ${hunkId}` };
  }
  const target = hunks[targetIdx];
  if (target.state !== "pending") {
    return {
      ok: false,
      nextText: currentText,
      nextHunks: hunks,
      message: `hunk ${hunkId} já foi ${target.state === "accepted" ? "aceito" : "rejeitado"}`,
    };
  }

  const lines = currentText.split("\n");
  const sliceActual = lines.slice(target.oldStart, target.oldStart + target.oldCount);
  if (
    sliceActual.length !== target.oldLines.length ||
    sliceActual.some((l, k) => l !== target.oldLines[k])
  ) {
    return {
      ok: false,
      nextText: currentText,
      nextHunks: hunks,
      message: "o arquivo mudou desde o pedido; peça de novo para não sobrescrever edição nova",
    };
  }

  const nextLines = [
    ...lines.slice(0, target.oldStart),
    ...target.newLines,
    ...lines.slice(target.oldStart + target.oldCount),
  ];
  const delta = target.newLines.length - target.oldLines.length;

  const nextHunks = hunks.map((h) => {
    if (h.id === hunkId) {
      return { ...h, state: "accepted" as const };
    }
    if (h.state === "pending" && h.oldStart > target.oldStart) {
      return { ...h, oldStart: h.oldStart + delta };
    }
    return h;
  });

  const allDone = nextHunks.every((h) => h.state !== "pending");
  return {
    ok: true,
    nextText: nextLines.join("\n"),
    nextHunks,
    message: `hunk ${hunkId} aceito${allDone ? " — preview concluído" : ""}`,
  };
}

export function rejectDiffHunk(
  hunks: DiffHunk[],
  hunkId: number,
): { ok: boolean; nextHunks: DiffHunk[]; message: string } {
  const target = hunks.find((h) => h.id === hunkId);
  if (!target) {
    return { ok: false, nextHunks: hunks, message: `hunk inexistente: ${hunkId}` };
  }
  if (target.state !== "pending") {
    return {
      ok: false,
      nextHunks: hunks,
      message: `hunk ${hunkId} já foi ${target.state === "accepted" ? "aceito" : "rejeitado"}`,
    };
  }
  const nextHunks = hunks.map((h) => (h.id === hunkId ? { ...h, state: "rejected" as const } : h));
  const allDone = nextHunks.every((h) => h.state !== "pending");
  return {
    ok: true,
    nextHunks,
    message: `hunk ${hunkId} rejeitado${allDone ? " — preview concluído" : ""}`,
  };
}

export function applyAllPendingHunks(
  currentText: string,
  hunks: DiffHunk[],
): { ok: boolean; nextText: string; nextHunks: DiffHunk[]; message: string } {
  let workingText = currentText;
  let workingHunks = hunks;
  for (const h of hunks) {
    if (h.state === "pending") {
      const res = applyDiffHunk(workingText, workingHunks, h.id);
      if (!res.ok) {
        return res;
      }
      workingText = res.nextText;
      workingHunks = res.nextHunks;
    }
  }
  return {
    ok: true,
    nextText: workingText,
    nextHunks: workingHunks,
    message: "todas as alterações pendentes foram aplicadas",
  };
}

export function buildCompactDiff(original: string, proposed: string): DiffLine[] {
  const oldLines = original.split("\n");
  const newLines = proposed.split("\n");
  const lines: DiffLine[] = [];

  let prefix = 0;
  while (
    prefix < oldLines.length &&
    prefix < newLines.length &&
    oldLines[prefix] === newLines[prefix]
  ) {
    prefix++;
  }

  let oldSuffix = oldLines.length;
  let newSuffix = newLines.length;
  while (
    oldSuffix > prefix &&
    newSuffix > prefix &&
    oldLines[oldSuffix - 1] === newLines[newSuffix - 1]
  ) {
    oldSuffix--;
    newSuffix--;
  }

  if (prefix > 0) {
    const ctxStart = Math.max(0, prefix - 2);
    for (let i = ctxStart; i < prefix; i++) {
      lines.push({ kind: "ctx", text: `  ${oldLines[i]}` });
    }
  }

  for (let i = prefix; i < oldSuffix; i++) {
    lines.push({ kind: "del", text: `- ${oldLines[i]}` });
  }
  for (let i = prefix; i < newSuffix; i++) {
    lines.push({ kind: "add", text: `+ ${newLines[i]}` });
  }

  const tailLimit = Math.min(oldLines.length, oldSuffix + 2);
  for (let i = oldSuffix; i < tailLimit; i++) {
    lines.push({ kind: "ctx", text: `  ${oldLines[i]}` });
  }

  return lines.slice(0, 60);
}

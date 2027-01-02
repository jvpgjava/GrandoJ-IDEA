export interface ExtractedBlock {
  lang: string;
  code: string;
}

export interface DiffLine {
  kind: "ctx" | "add" | "del";
  text: string;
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

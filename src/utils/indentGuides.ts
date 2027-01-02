export function countIndentLevels(lineText: string, tabSize: number): number {
  if (!lineText || tabSize <= 0) return 0;
  let spaces = 0;
  for (let i = 0; i < lineText.length; i++) {
    const ch = lineText[i];
    if (ch === " ") {
      spaces++;
    } else if (ch === "\t") {
      spaces += tabSize;
    } else {
      break;
    }
  }
  return Math.floor(spaces / tabSize);
}

export function buildIndentGuideBackground(levels: number, tabSize: number): string | null {
  if (levels <= 0 || tabSize <= 0) return null;
  const maxGuides = Math.min(levels, 12);
  const images: string[] = [];
  const positions: string[] = [];
  const sizes: string[] = [];
  for (let level = 0; level < maxGuides; level++) {
    const colCh = level * tabSize;
    images.push("linear-gradient(var(--border-subtle), var(--border-subtle))");
    positions.push(`calc(8px + ${colCh}ch) 0`);
    sizes.push("1px 100%");
  }
  return `background-image: ${images.join(", ")}; background-position: ${positions.join(", ")}; background-size: ${sizes.join(", ")}; background-repeat: no-repeat;`;
}

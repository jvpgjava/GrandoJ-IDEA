import type { GitLineMarker } from "../bridge/ideClient";

/**
 * Calcula marcadores de diferença por linha comparando um texto base (salvo/HEAD)
 * com o conteúdo atual do editor (fallback imediato em preview e edições não salvas).
 */
export function computeLineDiffMarkers(baseline: string, current: string): GitLineMarker[] {
  if (baseline === current) return [];

  const oldLines = baseline.split("\n");
  const newLines = current.split("\n");

  let prefix = 0;
  const minLen = Math.min(oldLines.length, newLines.length);
  while (prefix < minLen && oldLines[prefix] === newLines[prefix]) {
    prefix++;
  }

  let oldEnd = oldLines.length - 1;
  let newEnd = newLines.length - 1;
  while (oldEnd >= prefix && newEnd >= prefix && oldLines[oldEnd] === newLines[newEnd]) {
    oldEnd--;
    newEnd--;
  }

  const oldSpan = oldEnd - prefix + 1;
  const newSpan = newEnd - prefix + 1;
  const markers: GitLineMarker[] = [];

  if (oldSpan === 0 && newSpan > 0) {
    for (let i = 0; i < newSpan; i++) {
      markers.push({ line: prefix + 1 + i, kind: "added" });
    }
  } else if (oldSpan > 0 && newSpan === 0) {
    markers.push({ line: Math.max(1, prefix), kind: "deleted" });
  } else if (oldSpan > 0 && newSpan > 0) {
    const shared = Math.min(oldSpan, newSpan);
    for (let i = 0; i < shared; i++) {
      markers.push({ line: prefix + 1 + i, kind: "modified" });
    }
    for (let i = shared; i < newSpan; i++) {
      markers.push({ line: prefix + 1 + i, kind: "added" });
    }
  }

  return markers;
}

export function mergeLineMarkers(
  diskMarkers: GitLineMarker[],
  unsavedMarkers: GitLineMarker[],
): GitLineMarker[] {
  if (unsavedMarkers.length === 0) return diskMarkers;
  const byLine = new Map<number, GitLineMarker>();
  for (const m of diskMarkers) {
    byLine.set(m.line, m);
  }
  for (const m of unsavedMarkers) {
    byLine.set(m.line, m);
  }
  return [...byLine.values()].sort((a, b) => a.line - b.line);
}

export interface ClipboardHistoryEntry {
  id: string;
  text: string;
  preview: string;
  copiedAt: number;
  sourcePath?: string;
}

const MAX_CLIPBOARD_ITEMS = 30;
const STORAGE_KEY = "grandoj_clipboard_history_v1";

function toPreview(text: string): string {
  const firstLine = text.replace(/\s+/g, " ").trim();
  return firstLine.length > 72 ? `${firstLine.slice(0, 69)}...` : firstLine;
}

export function loadClipboardHistory(): ClipboardHistoryEntry[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as ClipboardHistoryEntry[]) : [];
  } catch {
    return [];
  }
}

export function pushClipboardHistory(
  current: readonly ClipboardHistoryEntry[],
  text: string,
  sourcePath?: string,
): ClipboardHistoryEntry[] {
  if (!text) return [...current];
  const deduped = current.filter((item) => item.text !== text);
  const next: ClipboardHistoryEntry[] = [
    {
      id: `clip-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      text,
      preview: toPreview(text) || "(espaços em branco)",
      copiedAt: Date.now(),
      sourcePath,
    },
    ...deduped,
  ].slice(0, MAX_CLIPBOARD_ITEMS);

  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors in constrained environments
  }

  return next;
}

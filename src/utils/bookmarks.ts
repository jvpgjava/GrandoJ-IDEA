export interface EditorBookmark {
  path: string;
  line: number;
  preview: string;
  createdAt: number;
}

export function toggleBookmarkEntry(
  list: EditorBookmark[],
  path: string,
  line: number,
  preview: string,
  now = Date.now(),
): { next: EditorBookmark[]; added: boolean } {
  const exists = list.some((b) => b.path === path && b.line === line);
  if (exists) {
    return {
      next: list.filter((b) => !(b.path === path && b.line === line)),
      added: false,
    };
  }
  const cleanPreview = preview.trim().slice(0, 140) || `Linha ${line}`;
  const next = [...list, { path, line, preview: cleanPreview, createdAt: now }].sort((a, b) =>
    a.path === b.path ? a.line - b.line : a.path.localeCompare(b.path),
  );
  return { next, added: true };
}

export function loadStoredBookmarks(storageKey: string): EditorBookmark[] {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is EditorBookmark =>
        typeof item === "object" &&
        item !== null &&
        typeof (item as EditorBookmark).path === "string" &&
        typeof (item as EditorBookmark).line === "number",
    );
  } catch {
    return [];
  }
}

export function saveStoredBookmarks(storageKey: string, list: EditorBookmark[]): void {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(list));
  } catch {
    // ignore storage quota errors
  }
}

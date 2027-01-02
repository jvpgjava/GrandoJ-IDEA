export interface PaletteQuickAction {
  id: string;
  label: string;
  shortcut?: string;
  keywords?: string;
  run: () => void;
}

export function isLineJumpQuery(query: string): boolean {
  return query.trim().startsWith(":");
}

export function isSymbolOnlyQuery(query: string): boolean {
  return query.trim().startsWith("@");
}

export function filterQuickActions<T extends Pick<PaletteQuickAction, "id" | "label" | "shortcut" | "keywords">>(
  actions: T[],
  query: string,
): T[] {
  const trimmed = query.trim();
  if (trimmed.startsWith(":") || trimmed.startsWith("@")) {
    return [];
  }
  if (!trimmed) {
    return actions;
  }
  const needle = trimmed.toLowerCase();
  return actions.filter((action) => {
    const haystack = `${action.label} ${action.shortcut ?? ""} ${action.keywords ?? ""}`.toLowerCase();
    return haystack.includes(needle);
  });
}

export function stepSelectedIndex(current: number, delta: 1 | -1, total: number): number {
  if (total <= 0) return 0;
  const normalized = ((current % total) + total) % total;
  return (normalized + delta + total) % total;
}

export function parseLineJumpTarget(query: string): number | null {
  const trimmed = query.trim();
  if (!trimmed.startsWith(":")) return null;
  const parsed = Number(trimmed.slice(1));
  if (!Number.isFinite(parsed) || parsed < 1) return null;
  return Math.floor(parsed);
}

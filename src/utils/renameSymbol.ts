export function isValidIdentifier(name: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name.trim());
}

export function replaceWholeWordInText(
  text: string,
  oldName: string,
  newName: string,
): { nextText: string; count: number } {
  const from = oldName.trim();
  const to = newName.trim();
  if (!from || from === to || !isValidIdentifier(from) || !isValidIdentifier(to)) {
    return { nextText: text, count: 0 };
  }
  const escaped = from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regex = new RegExp(`(?<![A-Za-z0-9_])${escaped}(?![A-Za-z0-9_])`, "g");
  let count = 0;
  const nextText = text.replace(regex, () => {
    count++;
    return to;
  });
  return { nextText, count };
}

import { HighlightStyle } from "@codemirror/language";
import { oneDarkHighlightStyle } from "@codemirror/theme-one-dark";
import { EditorView } from "@codemirror/view";
import type { IdeTheme } from "../bridge/ideClient";

// Reuse the canonical @lezer/highlight Tag instances shipped via @codemirror/theme-one-dark
// so we stay 100% offline/lockfile-safe while applying OpenIDEA's Islands, High Contrast,
// and Solarized syntax palettes.
const odSpecs = oneDarkHighlightStyle.specs;

function tagsAt(specIndex: number): unknown[] {
  const entry = odSpecs[specIndex];
  if (!entry) return [];
  return Array.isArray(entry.tag) ? entry.tag : [entry.tag];
}

const keywordTag = tagsAt(0);
const nameGroup = tagsAt(1);
const functionAndLabelTag = tagsAt(2);
const constantAndStdTag = tagsAt(3);
const definitionAndSepTag = tagsAt(4);
const mixedTypesAndNums = tagsAt(5);
const operatorAndRegex = tagsAt(6);
const metaAndComment = tagsAt(7);
const strongTag = tagsAt(8);
const emphasisTag = tagsAt(9);
const strikeTag = tagsAt(10);
const headingTag = tagsAt(12);
const atomBoolSpecialVar = tagsAt(13);
const stringAndInserted = tagsAt(14);
const invalidTag = tagsAt(15);

type HighlightSpecArg = Parameters<typeof HighlightStyle.define>[0];

interface SyntaxPalette {
  isDark: boolean;
  keyword: string;
  string: string;
  func: string;
  number: string;
  annotation: string;
  property: string;
  constant: string;
  comment: string;
  self: string;
  text: string;
  escapeRegexp: string;
  invalid: string;
  heading: string;
}

const PALETTES: Record<IdeTheme, SyntaxPalette> = {
  grandoj_dark: {
    isDark: true,
    keyword: "#cf8e6d",
    string: "#6aab73",
    func: "#56a8f5",
    number: "#2aacb8",
    annotation: "#b3ae60",
    property: "#c77dbb",
    constant: "#c77dbb",
    comment: "#7a7e85",
    self: "#cf8e6d",
    text: "#bcbec4",
    escapeRegexp: "#cf8e6d",
    invalid: "#f57e84",
    heading: "#56a8f5",
  },
  grandoj_light: {
    isDark: false,
    keyword: "#0033b3",
    string: "#067d17",
    func: "#00627a",
    number: "#1750eb",
    annotation: "#9e880d",
    property: "#871094",
    constant: "#871094",
    comment: "#8c8c8c",
    self: "#94558d",
    text: "#080808",
    escapeRegexp: "#264eff",
    invalid: "#c54e58",
    heading: "#0033b3",
  },
  grandoj_hc: {
    isDark: true,
    keyword: "#e8a885",
    string: "#8ccc94",
    func: "#7cc0ff",
    number: "#4fd0dc",
    annotation: "#d6d17a",
    property: "#e0a0d6",
    constant: "#e0a0d6",
    comment: "#a5a9b0",
    self: "#d08ac8",
    text: "#e3e4e8",
    escapeRegexp: "#e8a885",
    invalid: "#ff8a95",
    heading: "#7cc0ff",
  },
  solarized_dark: {
    isDark: true,
    keyword: "#859900",
    string: "#2aa198",
    func: "#268bd2",
    number: "#d33682",
    annotation: "#b58900",
    property: "#cb4b16",
    constant: "#d33682",
    comment: "#586e75",
    self: "#b58900",
    text: "#93a1a1",
    escapeRegexp: "#dc322f",
    invalid: "#dc322f",
    heading: "#268bd2",
  },
  solarized_light: {
    isDark: false,
    keyword: "#859900",
    string: "#2aa198",
    func: "#268bd2",
    number: "#d33682",
    annotation: "#b58900",
    property: "#cb4b16",
    constant: "#d33682",
    comment: "#93a1a1",
    self: "#b58900",
    text: "#586e75",
    escapeRegexp: "#dc322f",
    invalid: "#dc322f",
    heading: "#268bd2",
  },
};

function buildHighlight(palette: SyntaxPalette): HighlightStyle {
  const propertyTag = nameGroup[3] ?? nameGroup;
  const macroTag = nameGroup[4] ?? propertyTag;
  const numberTag = mixedTypesAndNums[2] ?? mixedTypesAndNums;
  const annotationTag = mixedTypesAndNums[4] ?? numberTag;
  const modifierTag = mixedTypesAndNums[5] ?? keywordTag;
  const selfTag = mixedTypesAndNums[6] ?? keywordTag;
  const typeTags = [
    mixedTypesAndNums[0],
    mixedTypesAndNums[1],
    mixedTypesAndNums[7],
  ].filter(Boolean);
  const escapeRegexTags = [operatorAndRegex[3], operatorAndRegex[4], operatorAndRegex[6]].filter(
    Boolean,
  );
  const commentTag = metaAndComment[1] ?? metaAndComment;
  const metaTag = metaAndComment[0] ?? metaAndComment;

  const specs = [
    { tag: keywordTag, color: palette.keyword },
    { tag: modifierTag, color: palette.keyword },
    { tag: selfTag, color: palette.self },
    { tag: atomBoolSpecialVar, color: palette.keyword },
    { tag: functionAndLabelTag, color: palette.func },
    { tag: stringAndInserted, color: palette.string },
    { tag: numberTag, color: palette.number },
    { tag: propertyTag, color: palette.property },
    { tag: constantAndStdTag, color: palette.constant },
    { tag: [annotationTag, macroTag, metaTag].filter(Boolean), color: palette.annotation },
    { tag: typeTags, color: palette.text },
    { tag: definitionAndSepTag, color: palette.text },
    { tag: [operatorAndRegex[0], operatorAndRegex[1]].filter(Boolean), color: palette.text },
    { tag: escapeRegexTags, color: palette.escapeRegexp },
    { tag: commentTag, color: palette.comment, fontStyle: palette.isDark ? "normal" : "italic" },
    { tag: headingTag, color: palette.heading, fontWeight: "bold" },
    { tag: strongTag, fontWeight: "bold" },
    { tag: emphasisTag, fontStyle: "italic" },
    { tag: strikeTag, textDecoration: "line-through" },
    { tag: invalidTag, color: palette.invalid },
  ] as unknown as HighlightSpecArg;

  return HighlightStyle.define(specs);
}

export const THEME_HIGHLIGHTS: Record<IdeTheme, HighlightStyle> = {
  grandoj_dark: buildHighlight(PALETTES.grandoj_dark),
  grandoj_light: buildHighlight(PALETTES.grandoj_light),
  grandoj_hc: buildHighlight(PALETTES.grandoj_hc),
  solarized_dark: buildHighlight(PALETTES.solarized_dark),
  solarized_light: buildHighlight(PALETTES.solarized_light),
};

export const islandsDarkHighlight = THEME_HIGHLIGHTS.grandoj_dark;
export const islandsLightHighlight = THEME_HIGHLIGHTS.grandoj_light;

export function isDarkTheme(theme: IdeTheme): boolean {
  return theme !== "grandoj_light" && theme !== "solarized_light";
}

export function getHighlightStyle(theme: IdeTheme): HighlightStyle {
  return THEME_HIGHLIGHTS[theme] ?? THEME_HIGHLIGHTS.grandoj_dark;
}

export function createIslandsEditorTheme(isDark: boolean, fontSize: number) {
  return EditorView.theme(
    {
      "&": {
        height: "100%",
        fontSize: `${fontSize}px`,
        lineHeight: "22px",
        fontFamily: "'JetBrains Mono', ui-monospace, Menlo, Consolas, monospace",
        backgroundColor: "var(--bg-island)",
        color: "var(--fg-editor)",
      },
      ".cm-content": {
        caretColor: "var(--text)",
        paddingBottom: "88px",
      },
      ".cm-line": {
        padding: "0 12px 0 8px",
      },
      ".cm-cursor, .cm-dropCursor": {
        borderLeft: "2px solid var(--text)",
      },
      "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection":
        {
          backgroundColor: "var(--bg-editor-selection)",
        },
      ".cm-gutters": {
        backgroundColor: "var(--bg-island)",
        color: "var(--fg-gutter)",
        borderRight: "1px solid var(--border-subtle)",
        paddingRight: "2px",
      },
      ".cm-lineNumbers .cm-gutterElement": {
        minWidth: "24px",
        padding: "0 4px 0 8px",
        textAlign: "right",
        fontVariantNumeric: "tabular-nums",
      },
      ".cm-activeLineGutter": {
        backgroundColor: "var(--bg-current-line)",
        color: "var(--fg-line-current)",
      },
      ".cm-activeLine": {
        backgroundColor: "var(--bg-current-line)",
      },
      "&.cm-focused .cm-matchingBracket, &.cm-focused .cm-nonmatchingBracket": {
        backgroundColor: "var(--bg-matched-brace)",
        fontWeight: "700",
      },
      ".cm-selectionMatch": {
        backgroundColor: "var(--bg-identifier-under-caret)",
      },
      ".cm-tooltip": {
        border: "1px solid var(--border-strong)",
        borderRadius: "6px",
        backgroundColor: "var(--bg-elevated)",
        color: "var(--text)",
      },
      ".cm-tooltip-autocomplete > ul > li[aria-selected]": {
        backgroundColor: "var(--bg-selected)",
        color: "var(--text)",
      },
      ".cm-scroller": { overflow: "auto" },
    },
    { dark: isDark },
  );
}

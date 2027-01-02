import { HighlightStyle } from "@codemirror/language";
import { oneDarkHighlightStyle } from "@codemirror/theme-one-dark";
import { EditorView } from "@codemirror/view";

// Reuse the canonical @lezer/highlight Tag instances shipped via @codemirror/theme-one-dark
// so we stay 100% offline/lockfile-safe while applying OpenIDEA's Islands Dark & Light palettes.
const odSpecs = oneDarkHighlightStyle.specs;

function tagsAt(specIndex: number): unknown[] {
  const entry = odSpecs[specIndex];
  if (!entry) return [];
  return Array.isArray(entry.tag) ? entry.tag : [entry.tag];
}

const keywordTag = tagsAt(0); // keyword
const nameGroup = tagsAt(1); // [name, deleted, character, propertyName, macroName]
const functionAndLabelTag = tagsAt(2); // [function(variableName), labelName]
const constantAndStdTag = tagsAt(3); // [color, constant(name), standard(name)]
const definitionAndSepTag = tagsAt(4); // [definition(name), separator]
const mixedTypesAndNums = tagsAt(5); // [typeName, className, number, changed, annotation, modifier, self, namespace]
const operatorAndRegex = tagsAt(6); // [operator, operatorKeyword, url, escape, regexp, link, special(string)]
const metaAndComment = tagsAt(7); // [meta, comment]
const strongTag = tagsAt(8);
const emphasisTag = tagsAt(9);
const strikeTag = tagsAt(10);
const headingTag = tagsAt(12);
const atomBoolSpecialVar = tagsAt(13); // [atom, bool, special(variableName)]
const stringAndInserted = tagsAt(14); // [processingInstruction, string, inserted]
const invalidTag = tagsAt(15);

type HighlightSpecArg = Parameters<typeof HighlightStyle.define>[0];

function buildIslandsHighlight(isDark: boolean): HighlightStyle {
  const palette = isDark
    ? {
        keyword: "#cf8e6d",
        string: "#6aab73",
        func: "#56a8f5",
        number: "#2aacb8",
        annotation: "#b3ae60",
        property: "#c77dbb",
        constant: "#c77dbb",
        comment: "#7a7e85",
        meta: "#b3ae60",
        text: "#bcbec4",
        escapeRegexp: "#cf8e6d",
        invalid: "#f57e84",
        heading: "#56a8f5",
      }
    : {
        keyword: "#0033b3",
        string: "#067d17",
        func: "#00627a",
        number: "#1750eb",
        annotation: "#9e880d",
        property: "#871094",
        constant: "#871094",
        comment: "#8c8c8c",
        meta: "#9e880d",
        text: "#080808",
        escapeRegexp: "#264eff",
        invalid: "#c54e58",
        heading: "#0033b3",
      };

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
    { tag: selfTag, color: isDark ? palette.keyword : "#94558d" },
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
    { tag: commentTag, color: palette.comment, fontStyle: isDark ? "normal" : "italic" },
    { tag: headingTag, color: palette.heading, fontWeight: "bold" },
    { tag: strongTag, fontWeight: "bold" },
    { tag: emphasisTag, fontStyle: "italic" },
    { tag: strikeTag, textDecoration: "line-through" },
    { tag: invalidTag, color: palette.invalid },
  ] as unknown as HighlightSpecArg;

  return HighlightStyle.define(specs);
}

export const islandsDarkHighlight = buildIslandsHighlight(true);
export const islandsLightHighlight = buildIslandsHighlight(false);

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
        paddingRight: "4px",
      },
      ".cm-lineNumbers .cm-gutterElement": {
        minWidth: "28px",
        padding: "0 6px 0 4px",
        textAlign: "right",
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

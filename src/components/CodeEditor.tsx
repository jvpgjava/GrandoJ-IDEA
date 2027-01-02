import { useEffect, useRef } from "react";
import { autocompletion, closeBrackets, type CompletionContext } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import {
  bracketMatching,
  foldGutter,
  foldKeymap,
  indentOnInput,
  indentUnit,
  syntaxHighlighting,
} from "@codemirror/language";
import { linter, lintGutter, type Diagnostic } from "@codemirror/lint";
import { highlightSelectionMatches, search, searchKeymap } from "@codemirror/search";
import { EditorState, RangeSet, StateEffect, StateField } from "@codemirror/state";
import { EditorView, GutterMarker, gutter, keymap, lineNumbers } from "@codemirror/view";
import { vim } from "@replit/codemirror-vim";
import { ideClient, type IdeTheme, type KeymapProfile } from "../bridge/ideClient";
import {
  createIslandsEditorTheme,
  getHighlightStyle,
  isDarkTheme,
} from "../utils/islandsHighlight";
import { getLanguageExtension } from "../utils/languages";

const setBreakpointsEffect = StateEffect.define<number[]>();

class BreakpointMarker extends GutterMarker {
  toDOM() {
    const dot = document.createElement("span");
    dot.className = "cm-bp-dot";
    dot.textContent = "●";
    dot.title = "Breakpoint (clique ou F9 para remover)";
    return dot;
  }
}

const bpMarker = new BreakpointMarker();

function buildBreakpointField(initialLines: number[]) {
  const buildSet = (doc: EditorState["doc"], lines: number[]) => {
    const sorted = [...new Set(lines)]
      .filter((ln) => ln >= 1 && ln <= doc.lines)
      .sort((a, b) => a - b);
    return RangeSet.of(sorted.map((ln) => bpMarker.range(doc.line(ln).from)));
  };

  return StateField.define<RangeSet<GutterMarker>>({
    create(state) {
      return buildSet(state.doc, initialLines);
    },
    update(value, tr) {
      for (const effect of tr.effects) {
        if (effect.is(setBreakpointsEffect)) {
          return buildSet(tr.state.doc, effect.value);
        }
      }
      return tr.docChanged ? value.map(tr.changes) : value;
    },
  });
}

interface CodeEditorProps {
  path: string;
  value: string;
  theme: IdeTheme;
  keymapProfile: KeymapProfile;
  fontSize: number;
  tabSize: number;
  showLineNumbers: boolean;
  wordWrap: boolean;
  liteMode: boolean;
  breakpoints?: number[];
  jumpToLine?: { line: number; seq: number } | null;
  onChange: (nextValue: string) => void;
  onSave: () => void;
  onCursorChange: (line: number, col: number) => void;
  onGotoDefinition?: (path: string, line: number) => void;
  onToggleBreakpoint?: (line: number) => void;
  onFindUsages?: (symbol: string) => void;
}

const MAX_HIGHLIGHT_CHARS = 500_000;

export function CodeEditor({
  path,
  value,
  theme,
  keymapProfile,
  fontSize,
  tabSize,
  showLineNumbers,
  wordWrap,
  liteMode,
  breakpoints,
  jumpToLine,
  onChange,
  onSave,
  onCursorChange,
  onGotoDefinition,
  onToggleBreakpoint,
  onFindUsages,
}: CodeEditorProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const callbacksRef = useRef({
    onChange,
    onSave,
    onCursorChange,
    onGotoDefinition,
    onToggleBreakpoint,
    onFindUsages,
  });
  callbacksRef.current = {
    onChange,
    onSave,
    onCursorChange,
    onGotoDefinition,
    onToggleBreakpoint,
    onFindUsages,
  };
  const initialBreakpointsRef = useRef<number[]>(breakpoints ?? []);
  initialBreakpointsRef.current = breakpoints ?? [];

  const skipHeavyHighlight = liteMode || value.length > MAX_HIGHLIGHT_CHARS;

  useEffect(() => {
    const parent = containerRef.current;
    if (!parent) return;

    if (!skipHeavyHighlight) {
      void ideClient.lspSyncDocument(path, value);
    }

    const lspCompletionSource = async (ctx: CompletionContext) => {
      if (skipHeavyHighlight) return null;
      const word = ctx.matchBefore(/[\w.$:]+/);
      if (!word && !ctx.explicit) return null;
      const doc = ctx.state.doc;
      const lineInfo = doc.lineAt(ctx.pos);
      const items = await ideClient.lspComplete(
        path,
        doc.toString(),
        lineInfo.number,
        ctx.pos - lineInfo.from + 1,
      );
      if (items.length === 0) return null;
      return {
        from: word ? word.from : ctx.pos,
        options: items.map((item) => ({
          label: item.label,
          detail: item.detail ?? undefined,
          type: item.kind ?? undefined,
          apply: item.insert_text ?? item.label,
        })),
      };
    };

    const lspLinter = linter(
      async (view) => {
        if (skipHeavyHighlight) return [];
        const text = view.state.doc.toString();
        const items = await ideClient.getFileDiagnostics(path, text);
        const results: Diagnostic[] = [];
        for (const item of items) {
          const lineIdx = Math.max(1, Math.min(item.line, view.state.doc.lines));
          const lineObj = view.state.doc.line(lineIdx);
          const from = Math.min(lineObj.to, lineObj.from + Math.max(0, item.col - 1));
          const to = Math.min(lineObj.to, Math.max(from + 1, lineObj.to));
          results.push({
            from,
            to,
            severity:
              item.severity === "error"
                ? "error"
                : item.severity === "warning"
                  ? "warning"
                  : "info",
            message: `[${item.source}] ${item.message}`,
          });
        }
        return results;
      },
      { delay: 450 },
    );

    const bpField = buildBreakpointField(initialBreakpointsRef.current);

    const extensions = [
      bpField,
      gutter({
        class: "cm-bp-gutter",
        markers: (v) => v.state.field(bpField),
        initialSpacer: () => bpMarker,
        domEventHandlers: {
          mousedown(view, line) {
            const ln = view.state.doc.lineAt(line.from).number;
            callbacksRef.current.onToggleBreakpoint?.(ln);
            return true;
          },
        },
      }),
      ...(keymapProfile === "vim" ? [vim()] : []),
      history(),
      keymap.of([
        ...defaultKeymap,
        ...historyKeymap,
        ...searchKeymap,
        ...foldKeymap,
        indentWithTab,
        {
          key: "Mod-s",
          run: () => {
            callbacksRef.current.onSave();
            return true;
          },
        },
        {
          key: "F9",
          run: (view) => {
            const ln = view.state.doc.lineAt(view.state.selection.main.head).number;
            callbacksRef.current.onToggleBreakpoint?.(ln);
            return true;
          },
        },
        {
          key: "F12",
          run: (view) => {
            if (skipHeavyHighlight || !callbacksRef.current.onGotoDefinition) return false;
            const head = view.state.selection.main.head;
            const lineInfo = view.state.doc.lineAt(head);
            void ideClient
              .lspGotoDefinition(
                path,
                view.state.doc.toString(),
                lineInfo.number,
                head - lineInfo.from + 1,
              )
              .then((loc) => {
                if (loc && callbacksRef.current.onGotoDefinition) {
                  callbacksRef.current.onGotoDefinition(loc.path, loc.line);
                }
              });
            return true;
          },
        },
        {
          key: "Alt-F7",
          run: (view) => {
            if (!callbacksRef.current.onFindUsages) return false;
            const head = view.state.selection.main.head;
            const wordRange = view.state.wordAt(head);
            const selected =
              view.state.selection.main.empty && wordRange
                ? view.state.sliceDoc(wordRange.from, wordRange.to)
                : view.state.sliceDoc(
                    view.state.selection.main.from,
                    view.state.selection.main.to,
                  );
            const symbol = selected.trim();
            if (symbol) {
              callbacksRef.current.onFindUsages(symbol);
            }
            return true;
          },
        },
      ]),
      search({ top: true }),
      indentUnit.of(" ".repeat(tabSize)),
      ...(skipHeavyHighlight
        ? []
        : [
            ...getLanguageExtension(path),
            bracketMatching(),
            indentOnInput(),
            closeBrackets(),
            highlightSelectionMatches(),
            foldGutter(),
            autocompletion({ override: [lspCompletionSource] }),
            lintGutter(),
            lspLinter,
          ]),
      createIslandsEditorTheme(isDarkTheme(theme), fontSize),
      syntaxHighlighting(getHighlightStyle(theme)),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) {
          const next = update.state.doc.toString();
          callbacksRef.current.onChange(next);
          if (!skipHeavyHighlight) {
            void ideClient.lspSyncDocument(path, next);
          }
        }
        if (update.selectionSet || update.docChanged) {
          const head = update.state.selection.main.head;
          const line = update.state.doc.lineAt(head);
          callbacksRef.current.onCursorChange(line.number, head - line.from + 1);
        }
      }),
    ];

    if (showLineNumbers) {
      extensions.push(lineNumbers());
    }
    if (wordWrap) {
      extensions.push(EditorView.lineWrapping);
    }

    const state = EditorState.create({
      doc: value,
      extensions,
    });

    const view = new EditorView({ state, parent });
    viewRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, [path, theme, keymapProfile, fontSize, tabSize, showLineNumbers, wordWrap, skipHeavyHighlight]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: setBreakpointsEffect.of(breakpoints ?? []),
    });
  }, [breakpoints]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== value) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: value },
      });
    }
  }, [value]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view || !jumpToLine) return;
    const clampedLine = Math.max(1, Math.min(jumpToLine.line, view.state.doc.lines));
    const lineInfo = view.state.doc.line(clampedLine);
    view.dispatch({
      selection: { anchor: lineInfo.from },
      effects: EditorView.scrollIntoView(lineInfo.from, { y: "center" }),
    });
    view.focus();
  }, [jumpToLine]);

  return <div ref={containerRef} className="editor-host" />;
}

import { useEffect, useRef } from "react";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { indentUnit } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { oneDark } from "@codemirror/theme-one-dark";
import { EditorView, keymap, lineNumbers } from "@codemirror/view";
import { vim } from "@replit/codemirror-vim";
import type { IdeTheme, KeymapProfile } from "../bridge/ideClient";
import { getLanguageExtension } from "../utils/languages";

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
  jumpToLine?: { line: number; seq: number } | null;
  onChange: (nextValue: string) => void;
  onSave: () => void;
  onCursorChange: (line: number, col: number) => void;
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
  jumpToLine,
  onChange,
  onSave,
  onCursorChange,
}: CodeEditorProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const callbacksRef = useRef({ onChange, onSave, onCursorChange });
  callbacksRef.current = { onChange, onSave, onCursorChange };

  const skipHeavyHighlight = liteMode || value.length > MAX_HIGHLIGHT_CHARS;

  useEffect(() => {
    const parent = containerRef.current;
    if (!parent) return;

    const extensions = [
      ...(keymapProfile === "vim" ? [vim()] : []),
      history(),
      keymap.of([
        ...defaultKeymap,
        ...historyKeymap,
        indentWithTab,
        {
          key: "Mod-s",
          run: () => {
            callbacksRef.current.onSave();
            return true;
          },
        },
      ]),
      indentUnit.of(" ".repeat(tabSize)),
      ...(skipHeavyHighlight ? [] : getLanguageExtension(path)),
      EditorView.theme({
        "&": {
          height: "100%",
          fontSize: `${fontSize}px`,
          fontFamily: "'JetBrains Mono', Consolas, monospace",
          backgroundColor: "var(--bg-island)",
          color: "var(--fg-editor)",
        },
        ".cm-gutters": {
          backgroundColor: "var(--bg-island)",
          color: "var(--fg-gutter)",
          borderRight: "1px solid var(--border-subtle)",
        },
        ".cm-activeLineGutter": {
          backgroundColor: "transparent",
          color: "var(--fg-line-current)",
        },
        ".cm-activeLine": {
          backgroundColor: "var(--bg-current-line)",
        },
        ".cm-scroller": { overflow: "auto" },
      }),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) {
          callbacksRef.current.onChange(update.state.doc.toString());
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
    if (theme === "grandoj_dark") {
      extensions.push(oneDark);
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

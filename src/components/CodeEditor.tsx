import { useEffect, useRef } from "react";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { indentUnit } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { oneDark } from "@codemirror/theme-one-dark";
import { EditorView, keymap, lineNumbers } from "@codemirror/view";
import type { IdeTheme } from "../bridge/ideClient";
import { getLanguageExtension } from "../utils/languages";

interface CodeEditorProps {
  path: string;
  value: string;
  theme: IdeTheme;
  fontSize: number;
  tabSize: number;
  showLineNumbers: boolean;
  onChange: (nextValue: string) => void;
  onSave: () => void;
  onCursorChange: (line: number, col: number) => void;
}

export function CodeEditor({
  path,
  value,
  theme,
  fontSize,
  tabSize,
  showLineNumbers,
  onChange,
  onSave,
  onCursorChange,
}: CodeEditorProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const callbacksRef = useRef({ onChange, onSave, onCursorChange });
  callbacksRef.current = { onChange, onSave, onCursorChange };

  useEffect(() => {
    const parent = containerRef.current;
    if (!parent) return;

    const extensions = [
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
      ...getLanguageExtension(path),
      EditorView.theme({
        "&": {
          height: "100%",
          fontSize: `${fontSize}px`,
          fontFamily: "'JetBrains Mono', 'Fira Code', monospace",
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
  }, [path, theme, fontSize, tabSize, showLineNumbers]);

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

  return <div ref={containerRef} className="editor-host" />;
}

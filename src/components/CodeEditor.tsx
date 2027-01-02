import { useEffect, useRef, useState } from "react";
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
import { linter, type Diagnostic } from "@codemirror/lint";
import { highlightSelectionMatches, search, searchKeymap } from "@codemirror/search";
import { EditorState, RangeSet, StateEffect, StateField } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  GutterMarker,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
  gutter,
  hoverTooltip,
  keymap,
  lineNumberMarkers,
  lineNumbers,
} from "@codemirror/view";
import { vim } from "@replit/codemirror-vim";
import {
  ideClient,
  type DocumentSymbolItem,
  type GitLineMarker,
  type IdeTheme,
  type KeymapProfile,
} from "../bridge/ideClient";
import {
  buildCodeVisionItems,
  formatUsageCountLabel,
  type CodeVisionItem,
} from "../utils/codeVision";
import { buildIndentGuideBackground, countIndentLevels } from "../utils/indentGuides";
import {
  createIslandsEditorTheme,
  getHighlightStyle,
  isDarkTheme,
} from "../utils/islandsHighlight";
import { getLanguageExtension } from "../utils/languages";
import { findStickySymbolForLine } from "../utils/stickyScroll";

const setBreakpointsEffect = StateEffect.define<number[]>();
const setBookmarksEffect = StateEffect.define<number[]>();
const setCodeVisionEffect = StateEffect.define<CodeVisionItem[]>();
const setVcsMarkersEffect = StateEffect.define<GitLineMarker[]>();

class BookmarkLineMarker extends GutterMarker {
  elementClass = "cm-bm-active";
}

const bmMarker = new BookmarkLineMarker();

function buildBookmarkField(initialLines: number[]) {
  const buildSet = (doc: EditorState["doc"], lines: number[]) => {
    const sorted = [...new Set(lines)]
      .filter((ln) => ln >= 1 && ln <= doc.lines)
      .sort((a, b) => a - b);
    return RangeSet.of(sorted.map((ln) => bmMarker.range(doc.line(ln).from)));
  };

  return StateField.define<RangeSet<GutterMarker>>({
    create(state) {
      return buildSet(state.doc, initialLines);
    },
    update(value, tr) {
      for (const effect of tr.effects) {
        if (effect.is(setBookmarksEffect)) {
          return buildSet(tr.state.doc, effect.value);
        }
      }
      return tr.docChanged ? value.map(tr.changes) : value;
    },
    provide: (f) => lineNumberMarkers.from(f),
  });
}

function buildIndentGuidesPlugin(tabSize: number) {
  const compute = (view: EditorView): DecorationSet => {
    const widgets: ReturnType<Decoration["range"]>[] = [];
    for (const { from, to } of view.visibleRanges) {
      let pos = from;
      while (pos <= to) {
        const line = view.state.doc.lineAt(pos);
        const levels = countIndentLevels(line.text, tabSize);
        const style = buildIndentGuideBackground(levels, tabSize);
        if (style) {
          widgets.push(Decoration.line({ attributes: { style } }).range(line.from));
        }
        pos = line.to + 1;
      }
    }
    return Decoration.set(widgets, true);
  };

  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = compute(view);
      }
      update(update: ViewUpdate) {
        if (update.docChanged || update.viewportChanged) {
          this.decorations = compute(update.view);
        }
      }
    },
    { decorations: (v) => v.decorations },
  );
}

class VcsLineGutterMarker extends GutterMarker {
  constructor(readonly kind: GitLineMarker["kind"]) {
    super();
  }

  eq(other: VcsLineGutterMarker): boolean {
    return other.kind === this.kind;
  }

  toDOM() {
    const bar = document.createElement("span");
    bar.className = `cm-vcs-bar is-${this.kind}`;
    bar.title =
      this.kind === "added"
        ? "Git: linha adicionada"
        : this.kind === "deleted"
          ? "Git: linha removida"
          : "Git: linha modificada";
    return bar;
  }
}

const vcsMarkerCache: Record<GitLineMarker["kind"], VcsLineGutterMarker> = {
  added: new VcsLineGutterMarker("added"),
  modified: new VcsLineGutterMarker("modified"),
  deleted: new VcsLineGutterMarker("deleted"),
};

function buildVcsField(initialMarkers: GitLineMarker[]) {
  const buildSet = (doc: EditorState["doc"], markers: GitLineMarker[]) => {
    const seen = new Map<number, GitLineMarker["kind"]>();
    for (const m of markers) {
      if (m.line >= 1 && m.line <= doc.lines) {
        seen.set(m.line, m.kind);
      }
    }
    const sortedLines = [...seen.keys()].sort((a, b) => a - b);
    return RangeSet.of(
      sortedLines.map((ln) => {
        const kind = seen.get(ln) ?? "modified";
        return vcsMarkerCache[kind].range(doc.line(ln).from);
      }),
    );
  };

  return StateField.define<RangeSet<GutterMarker>>({
    create(state) {
      return buildSet(state.doc, initialMarkers);
    },
    update(value, tr) {
      for (const effect of tr.effects) {
        if (effect.is(setVcsMarkersEffect)) {
          return buildSet(tr.state.doc, effect.value);
        }
      }
      return tr.docChanged ? value.map(tr.changes) : value;
    },
  });
}

class BreakpointMarker extends GutterMarker {
  elementClass = "cm-bp-active";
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
    provide: (f) => lineNumberMarkers.from(f),
  });
}

class CodeVisionWidget extends WidgetType {
  constructor(
    readonly item: CodeVisionItem,
    readonly onClickSymbol: (symbol: string) => void,
  ) {
    super();
  }

  eq(other: CodeVisionWidget): boolean {
    return (
      other.item.symbol === this.item.symbol &&
      other.item.line === this.item.line &&
      other.item.indentSpaces === this.item.indentSpaces &&
      other.item.usagesCount === this.item.usagesCount
    );
  }

  toDOM(): HTMLElement {
    const row = document.createElement("div");
    row.className = "cm-code-vision-row";
    row.style.paddingLeft = `calc(8px + ${this.item.indentSpaces}ch)`;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "cm-code-vision-btn";
    btn.textContent = formatUsageCountLabel(this.item.usagesCount);
    btn.title = `${this.item.kind} ${this.item.symbol} — clique para abrir Find Usages (Alt+F7)`;
    btn.addEventListener("mousedown", (event) => {
      event.preventDefault();
      event.stopPropagation();
      this.onClickSymbol(this.item.symbol);
    });
    row.appendChild(btn);
    return row;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

function buildCodeVisionField(onClickSymbol: (symbol: string) => void) {
  return StateField.define<DecorationSet>({
    create() {
      return Decoration.none;
    },
    update(value, tr) {
      for (const effect of tr.effects) {
        if (effect.is(setCodeVisionEffect)) {
          const doc = tr.state.doc;
          const ranges = effect.value
            .filter((item) => item.line >= 1 && item.line <= doc.lines)
            .sort((a, b) => a.line - b.line)
            .map((item) =>
              Decoration.widget({
                widget: new CodeVisionWidget(item, onClickSymbol),
                side: -1,
                block: true,
              }).range(doc.line(item.line).from),
            );
          return Decoration.set(ranges, true);
        }
      }
      return tr.docChanged ? value.map(tr.changes) : value;
    },
    provide: (f) => EditorView.decorations.from(f),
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
  bookmarkLines?: number[];
  vcsMarkers?: GitLineMarker[];
  jumpToLine?: { line: number; seq: number } | null;
  onChange: (nextValue: string) => void;
  onSave: () => void;
  onCursorChange: (line: number, col: number) => void;
  onSelectionChange?: (selection: { text: string; startLine: number; endLine: number } | null) => void;
  onGotoDefinition?: (path: string, line: number) => void;
  onToggleBreakpoint?: (line: number) => void;
  onToggleBookmark?: (line: number, lineText: string) => void;
  onFindUsages?: (symbol: string) => void;
  onRequestRenameSymbol?: (symbol: string) => void;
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
  bookmarkLines,
  vcsMarkers,
  jumpToLine,
  onChange,
  onSave,
  onCursorChange,
  onSelectionChange,
  onGotoDefinition,
  onToggleBreakpoint,
  onToggleBookmark,
  onFindUsages,
  onRequestRenameSymbol,
}: CodeEditorProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const outlineRef = useRef<DocumentSymbolItem[]>([]);
  const [stickySymbol, setStickySymbol] = useState<DocumentSymbolItem | null>(null);
  const callbacksRef = useRef({
    onChange,
    onSave,
    onCursorChange,
    onSelectionChange,
    onGotoDefinition,
    onToggleBreakpoint,
    onToggleBookmark,
    onFindUsages,
    onRequestRenameSymbol,
  });
  callbacksRef.current = {
    onChange,
    onSave,
    onCursorChange,
    onSelectionChange,
    onGotoDefinition,
    onToggleBreakpoint,
    onToggleBookmark,
    onFindUsages,
    onRequestRenameSymbol,
  };
  const initialBreakpointsRef = useRef<number[]>(breakpoints ?? []);
  initialBreakpointsRef.current = breakpoints ?? [];
  const initialBookmarksRef = useRef<number[]>(bookmarkLines ?? []);
  initialBookmarksRef.current = bookmarkLines ?? [];
  const initialVcsRef = useRef<GitLineMarker[]>(vcsMarkers ?? []);
  initialVcsRef.current = vcsMarkers ?? [];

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
    const codeVisionField = buildCodeVisionField((sym) => {
      callbacksRef.current.onFindUsages?.(sym);
    });
    const lspHoverTooltip = hoverTooltip(
      async (view, pos) => {
        if (skipHeavyHighlight) return null;
        const wordRange = view.state.wordAt(pos);
        if (!wordRange) return null;
        const lineInfo = view.state.doc.lineAt(pos);
        const res = await ideClient
          .queryLspHover(
            path,
            view.state.doc.toString(),
            lineInfo.number,
            pos - lineInfo.from + 1,
          )
          .catch(() => null);
        if (!res || !res.contents.trim()) return null;
        return {
          pos: wordRange.from,
          end: wordRange.to,
          above: true,
          create() {
            const dom = document.createElement("div");
            dom.className = "cm-lsp-hover";
            const server = document.createElement("div");
            server.className = "cm-lsp-hover-server";
            server.textContent = res.source;
            const body = document.createElement("pre");
            body.className = "cm-lsp-hover-body";
            body.textContent = res.contents;
            dom.appendChild(server);
            dom.appendChild(body);
            return { dom };
          },
        };
      },
      { hoverTime: 350 },
    );

    const lineNumberExt = showLineNumbers
      ? [
          lineNumbers({
            domEventHandlers: {
              mousedown(view, line) {
                const ln = view.state.doc.lineAt(line.from).number;
                callbacksRef.current.onToggleBreakpoint?.(ln);
                return true;
              },
            },
          }),
        ]
      : [];

    const bmField = buildBookmarkField(initialBookmarksRef.current);
    const vcsField = buildVcsField(initialVcsRef.current);

    const extensions = [
      bpField,
      bmField,
      vcsField,
      codeVisionField,
      ...lineNumberExt,
      gutter({
        class: "cm-vcs-gutter",
        markers: (v) => v.state.field(vcsField),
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
          key: "F11",
          run: (view) => {
            if (!callbacksRef.current.onToggleBookmark) return false;
            const lineInfo = view.state.doc.lineAt(view.state.selection.main.head);
            callbacksRef.current.onToggleBookmark(lineInfo.number, lineInfo.text);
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
        {
          key: "Shift-F6",
          run: (view) => {
            if (!callbacksRef.current.onRequestRenameSymbol) return false;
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
              callbacksRef.current.onRequestRenameSymbol(symbol);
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
            buildIndentGuidesPlugin(tabSize),
            foldGutter(),
            autocompletion({ override: [lspCompletionSource] }),
            lspLinter,
            lspHoverTooltip,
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
          const sel = update.state.selection.main;
          const line = update.state.doc.lineAt(sel.head);
          callbacksRef.current.onCursorChange(line.number, sel.head - line.from + 1);
          if (callbacksRef.current.onSelectionChange) {
            if (sel.empty) {
              callbacksRef.current.onSelectionChange(null);
            } else {
              const startLine = update.state.doc.lineAt(sel.from).number;
              const endLine = update.state.doc.lineAt(sel.to).number;
              callbacksRef.current.onSelectionChange({
                text: update.state.sliceDoc(sel.from, sel.to),
                startLine,
                endLine,
              });
            }
          }
        }
      }),
    ];

    if (wordWrap) {
      extensions.push(EditorView.lineWrapping);
    }

    const state = EditorState.create({
      doc: value,
      extensions,
    });

    const view = new EditorView({ state, parent });
    viewRef.current = view;

    const updateSticky = () => {
      if (skipHeavyHighlight || view.scrollDOM.scrollTop <= 4) {
        setStickySymbol((prev) => (prev ? null : prev));
        return;
      }
      const topBlock = view.lineBlockAtHeight(view.scrollDOM.scrollTop);
      const topLine = view.state.doc.lineAt(topBlock.from).number;
      const next = findStickySymbolForLine(outlineRef.current, topLine);
      setStickySymbol((prev) =>
        prev?.name === next?.name && prev?.line === next?.line ? prev : next,
      );
    };
    view.scrollDOM.addEventListener("scroll", updateSticky, { passive: true });
    updateSticky();

    return () => {
      view.scrollDOM.removeEventListener("scroll", updateSticky);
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
    view.dispatch({
      effects: setBookmarksEffect.of(bookmarkLines ?? []),
    });
  }, [bookmarkLines]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: setVcsMarkersEffect.of(vcsMarkers ?? []),
    });
  }, [vcsMarkers]);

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
    if (!view) return;
    if (skipHeavyHighlight) {
      outlineRef.current = [];
      setStickySymbol(null);
      view.dispatch({ effects: setCodeVisionEffect.of([]) });
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void ideClient
        .getDocumentOutline(path, value)
        .then((outline) => {
          if (!cancelled) {
            outlineRef.current = outline;
          }
          return buildCodeVisionItems(value, outline, (sym, lim) => ideClient.findUsages(sym, lim));
        })
        .then((items) => {
          if (cancelled || !viewRef.current) return;
          viewRef.current.dispatch({
            effects: setCodeVisionEffect.of(items),
          });
        })
        .catch(() => {});
    }, 350);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [path, value, skipHeavyHighlight, theme, keymapProfile, fontSize, tabSize, showLineNumbers, wordWrap]);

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

  return (
    <div ref={containerRef} className="editor-host">
      {!skipHeavyHighlight && stickySymbol ? (
        <button
          type="button"
          className="cm-sticky-scroll"
          onClick={() => {
            const view = viewRef.current;
            if (!view) return;
            const ln = Math.max(1, Math.min(stickySymbol.line, view.state.doc.lines));
            const info = view.state.doc.line(ln);
            view.dispatch({
              selection: { anchor: info.from },
              effects: EditorView.scrollIntoView(info.from, { y: "start" }),
            });
            view.focus();
          }}
          title={`Ir para ${stickySymbol.kind} ${stickySymbol.name}:${stickySymbol.line}`}
        >
          <span className="lsp-kind">{stickySymbol.kind}</span>
          <span>{stickySymbol.name}</span>
          <span className="lsp-line">:{stickySymbol.line}</span>
        </button>
      ) : null}
    </div>
  );
}

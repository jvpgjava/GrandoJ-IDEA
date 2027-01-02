import { useCallback, useEffect, useRef, useState } from "react";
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
import { Lightbulb } from "lucide-react";
import {
  ideClient,
  type DiagnosticItem,
  type DocumentSymbolItem,
  type GitLineMarker,
  type IdeTheme,
  type KeymapProfile,
  type LspInlayHint,
} from "../bridge/ideClient";
import {
  buildCodeVisionItems,
  formatUsageCountLabel,
  type CodeVisionItem,
} from "../utils/codeVision";
import { createFoldPreviewExtension } from "../utils/foldPreview";
import { buildIndentGuideBackground, countIndentLevels } from "../utils/indentGuides";
import { computeHeuristicInlayHints, mergeInlayHints } from "../utils/inlayHints";
import { collectLocalIntentions, type IntentionActionItem } from "../utils/intentions";
import {
  createIslandsEditorTheme,
  getHighlightStyle,
  isDarkTheme,
} from "../utils/islandsHighlight";
import { getLanguageExtension } from "../utils/languages";
import { findStickySymbolForLine } from "../utils/stickyScroll";
import { detectTestTriggersInDocument, type TestGutterTarget } from "../utils/testGutter";

const setBreakpointsEffect = StateEffect.define<number[]>();
const setBookmarksEffect = StateEffect.define<number[]>();
const setCodeVisionEffect = StateEffect.define<CodeVisionItem[]>();
const setVcsMarkersEffect = StateEffect.define<GitLineMarker[]>();
const setInlayHintsEffect = StateEffect.define<LspInlayHint[]>();
const setTestTargetsEffect = StateEffect.define<TestGutterTarget[]>();

class InlayHintWidget extends WidgetType {
  constructor(readonly hint: LspInlayHint) {
    super();
  }

  eq(other: InlayHintWidget): boolean {
    return (
      other.hint.label === this.hint.label &&
      other.hint.kind === this.hint.kind &&
      other.hint.line === this.hint.line &&
      other.hint.col === this.hint.col
    );
  }

  toDOM(): HTMLElement {
    const span = document.createElement("span");
    span.className = `cm-inlay-hint is-${this.hint.kind}`;
    span.textContent = this.hint.label;
    span.title = `Inlay Hint (${this.hint.kind})`;
    return span;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

function buildInlayHintsField() {
  return StateField.define<DecorationSet>({
    create() {
      return Decoration.none;
    },
    update(value, tr) {
      for (const effect of tr.effects) {
        if (effect.is(setInlayHintsEffect)) {
          const doc = tr.state.doc;
          const ranges = effect.value
            .filter((h) => h.line >= 1 && h.line <= doc.lines)
            .map((h) => {
              const lineObj = doc.line(h.line);
              const pos = Math.min(lineObj.to, lineObj.from + Math.max(0, h.col - 1));
              return Decoration.widget({
                widget: new InlayHintWidget(h),
                side: h.kind === "parameter" ? -1 : 1,
              }).range(pos);
            });
          return Decoration.set(ranges, true);
        }
      }
      return tr.docChanged ? value.map(tr.changes) : value;
    },
    provide: (f) => EditorView.decorations.from(f),
  });
}

class TestRunGutterMarker extends GutterMarker {
  constructor(
    readonly target: TestGutterTarget,
    readonly onRun?: (target: TestGutterTarget) => void,
  ) {
    super();
  }

  eq(other: TestRunGutterMarker): boolean {
    return other.target.line === this.target.line && other.target.name === this.target.name;
  }

  toDOM(): HTMLElement {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "cm-test-run-btn";
    btn.textContent = "▷";
    btn.title =
      this.target.kind === "main"
        ? `Executar ${this.target.name}()`
        : `Executar teste: ${this.target.name}`;
    btn.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.onRun?.(this.target);
    });
    return btn;
  }
}

function buildTestTargetsField(onRun?: (target: TestGutterTarget) => void) {
  return StateField.define<RangeSet<GutterMarker>>({
    create() {
      return RangeSet.empty;
    },
    update(value, tr) {
      for (const effect of tr.effects) {
        if (effect.is(setTestTargetsEffect)) {
          const doc = tr.state.doc;
          const sorted = effect.value
            .filter((t) => t.line >= 1 && t.line <= doc.lines)
            .sort((a, b) => a.line - b.line);
          const seen = new Set<number>();
          const ranges = [];
          for (const t of sorted) {
            if (seen.has(t.line)) continue;
            seen.add(t.line);
            ranges.push(new TestRunGutterMarker(t, onRun).range(doc.line(t.line).from));
          }
          return RangeSet.of(ranges);
        }
      }
      return tr.docChanged ? value.map(tr.changes) : value;
    },
  });
}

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
  showInlayHints?: boolean;
  wordWrap: boolean;
  liteMode: boolean;
  breakpoints?: number[];
  bookmarkLines?: number[];
  vcsMarkers?: GitLineMarker[];
  diagnostics?: DiagnosticItem[];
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
  onRunTestAtLine?: (target: TestGutterTarget) => void;
  onAskAiPrompt?: (prompt: string) => void;
  onCopyText?: (text: string) => void;
  insertClipboardRequest?: { text: string; seq: number } | null;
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
  showInlayHints = true,
  wordWrap,
  liteMode,
  breakpoints,
  bookmarkLines,
  vcsMarkers,
  diagnostics,
  jumpToLine,
  insertClipboardRequest,
  onChange,
  onSave,
  onCursorChange,
  onSelectionChange,
  onGotoDefinition,
  onToggleBreakpoint,
  onToggleBookmark,
  onFindUsages,
  onRequestRenameSymbol,
  onRunTestAtLine,
  onAskAiPrompt,
  onCopyText,
}: CodeEditorProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const outlineRef = useRef<DocumentSymbolItem[]>([]);
  const [stickySymbol, setStickySymbol] = useState<DocumentSymbolItem | null>(null);
  const [hasQuickFixOnLine, setHasQuickFixOnLine] = useState(false);
  const [intentionsMenu, setIntentionsMenu] = useState<{
    line: number;
    items: IntentionActionItem[];
    selected: number;
  } | null>(null);
  const diagnosticsRef = useRef<DiagnosticItem[]>(diagnostics ?? []);
  diagnosticsRef.current = diagnostics ?? [];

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
    onRunTestAtLine,
    onAskAiPrompt,
    onCopyText,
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
    onRunTestAtLine,
    onAskAiPrompt,
    onCopyText,
  };
  const initialBreakpointsRef = useRef<number[]>(breakpoints ?? []);
  initialBreakpointsRef.current = breakpoints ?? [];
  const initialBookmarksRef = useRef<number[]>(bookmarkLines ?? []);
  initialBookmarksRef.current = bookmarkLines ?? [];
  const initialVcsRef = useRef<GitLineMarker[]>(vcsMarkers ?? []);
  initialVcsRef.current = vcsMarkers ?? [];

  const skipHeavyHighlight = liteMode || value.length > MAX_HIGHLIGHT_CHARS;

  const openIntentionsAtCursor = useCallback(
    async (view: EditorView) => {
      const head = view.state.selection.main.head;
      const lineInfo = view.state.doc.lineAt(head);
      const col = head - lineInfo.from + 1;
      const lineDiags = diagnosticsRef.current.filter((d) => d.line === lineInfo.number);
      const lspActions = !skipHeavyHighlight
        ? await ideClient
            .lspCodeActions(path, view.state.doc.toString(), lineInfo.number, col)
            .catch(() => [])
        : [];
      const items = collectLocalIntentions(
        path,
        lineInfo.text,
        lineInfo.number,
        lineDiags,
        lspActions,
      );
      if (items.length > 0) {
        setIntentionsMenu({ line: lineInfo.number, items, selected: 0 });
      }
    },
    [path, skipHeavyHighlight],
  );
  const openIntentionsRef = useRef(openIntentionsAtCursor);
  openIntentionsRef.current = openIntentionsAtCursor;

  const applyIntention = useCallback((action: IntentionActionItem) => {
    const view = viewRef.current;
    if (!view) return;
    if (action.askAiPrompt) {
      callbacksRef.current.onAskAiPrompt?.(action.askAiPrompt);
      setIntentionsMenu(null);
      return;
    }
    if (action.fullEdit) {
      const doc = view.state.doc;
      const sLine = doc.line(Math.max(1, Math.min(action.fullEdit.fromLine, doc.lines)));
      const eLine = doc.line(Math.max(1, Math.min(action.fullEdit.toLine, doc.lines)));
      const from = Math.min(sLine.to, sLine.from + Math.max(0, action.fullEdit.fromCol - 1));
      const to = Math.min(eLine.to, eLine.from + Math.max(0, action.fullEdit.toCol - 1));
      view.dispatch({
        changes: { from, to, insert: action.fullEdit.newText },
      });
    } else if (action.replacementLine !== undefined && intentionsMenu) {
      const clamped = Math.max(1, Math.min(intentionsMenu.line, view.state.doc.lines));
      const lineObj = view.state.doc.line(clamped);
      view.dispatch({
        changes: { from: lineObj.from, to: lineObj.to, insert: action.replacementLine },
      });
    }
    setIntentionsMenu(null);
    view.focus();
  }, [intentionsMenu]);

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
    const inlayHintsField = buildInlayHintsField();
    const testTargetsField = buildTestTargetsField((target) => {
      callbacksRef.current.onRunTestAtLine?.(target);
    });

    const extensions = [
      bpField,
      bmField,
      vcsField,
      codeVisionField,
      inlayHintsField,
      testTargetsField,
      gutter({
        class: "cm-test-gutter",
        markers: (v) => v.state.field(testTargetsField),
      }),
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
          key: "Alt-Enter",
          run: (view) => {
            void openIntentionsRef.current(view);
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
            createFoldPreviewExtension(),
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
          const lineDiags = diagnosticsRef.current.filter((d) => d.line === line.number);
          const localFixable = collectLocalIntentions(path, line.text, line.number, lineDiags);
          setHasQuickFixOnLine(localFixable.length > 0);
          if (update.selectionSet) {
            setIntentionsMenu(null);
          }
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
    const captureCopy = () => {
      const sel = view.state.selection.main;
      const text = sel.empty
        ? view.state.doc.lineAt(sel.head).text
        : view.state.sliceDoc(sel.from, sel.to);
      if (text) {
        callbacksRef.current.onCopyText?.(text);
      }
    };
    view.contentDOM.addEventListener("copy", captureCopy);
    view.contentDOM.addEventListener("cut", captureCopy);
    view.scrollDOM.addEventListener("scroll", updateSticky, { passive: true });
    updateSticky();

    return () => {
      view.contentDOM.removeEventListener("copy", captureCopy);
      view.contentDOM.removeEventListener("cut", captureCopy);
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
    if (!view) return;
    if (skipHeavyHighlight) {
      view.dispatch({ effects: setTestTargetsEffect.of([]) });
      return;
    }
    const targets = detectTestTriggersInDocument(path, value);
    view.dispatch({ effects: setTestTargetsEffect.of(targets) });
  }, [path, value, skipHeavyHighlight, theme, keymapProfile, fontSize, tabSize, showLineNumbers, wordWrap]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    if (skipHeavyHighlight || !showInlayHints) {
      view.dispatch({ effects: setInlayHintsEffect.of([]) });
      return;
    }
    let cancelled = false;
    const totalLines = view.state.doc.lines;
    const heuristics = computeHeuristicInlayHints(path, value, 1, Math.min(totalLines, 300));
    view.dispatch({ effects: setInlayHintsEffect.of(heuristics) });

    const timer = window.setTimeout(() => {
      void ideClient
        .lspInlayHints(path, value, 1, Math.min(totalLines, 300))
        .then((lspHints) => {
          if (cancelled || !viewRef.current || lspHints.length === 0) return;
          const merged = mergeInlayHints(lspHints, heuristics);
          viewRef.current.dispatch({ effects: setInlayHintsEffect.of(merged) });
        })
        .catch(() => {});
    }, 320);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [path, value, skipHeavyHighlight, showInlayHints, theme, keymapProfile, fontSize, tabSize, showLineNumbers, wordWrap]);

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

  useEffect(() => {
    const view = viewRef.current;
    if (!view || !insertClipboardRequest) return;
    const sel = view.state.selection.main;
    view.dispatch({
      changes: { from: sel.from, to: sel.to, insert: insertClipboardRequest.text },
      selection: { anchor: sel.from + insertClipboardRequest.text.length },
      scrollIntoView: true,
    });
    view.focus();
  }, [insertClipboardRequest]);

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

      {!skipHeavyHighlight && hasQuickFixOnLine ? (
        <button
          type="button"
          className="cm-lightbulb-btn"
          onClick={() => {
            if (viewRef.current) {
              void openIntentionsRef.current(viewRef.current);
            }
          }}
          title="Quick Fixes & Intenções (Alt+Enter)"
        >
          <Lightbulb size={13} />
          <span>Alt+Enter</span>
        </button>
      ) : null}

      {intentionsMenu ? (
        <div
          className="cm-intentions-popup"
          role="dialog"
          aria-label="Quick Fixes e Intenções"
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              setIntentionsMenu(null);
              viewRef.current?.focus();
            } else if (e.key === "ArrowDown") {
              e.preventDefault();
              setIntentionsMenu((prev) =>
                prev
                  ? { ...prev, selected: (prev.selected + 1) % prev.items.length }
                  : prev,
              );
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setIntentionsMenu((prev) =>
                prev
                  ? {
                      ...prev,
                      selected: (prev.selected - 1 + prev.items.length) % prev.items.length,
                    }
                  : prev,
              );
            } else if (e.key === "Enter") {
              e.preventDefault();
              const chosen = intentionsMenu.items[intentionsMenu.selected];
              if (chosen) applyIntention(chosen);
            }
          }}
        >
          <div className="cm-intentions-head">
            <span>
              <Lightbulb size={12} /> Quick Fixes & Intenções · L{intentionsMenu.line}
            </span>
            <button
              type="button"
              className="mini-btn"
              onClick={() => {
                setIntentionsMenu(null);
                viewRef.current?.focus();
              }}
            >
              Esc
            </button>
          </div>
          <div className="cm-intentions-list">
            {intentionsMenu.items.map((action, idx) => (
              <button
                key={action.id}
                type="button"
                autoFocus={idx === intentionsMenu.selected}
                className={`cm-intention-item ${
                  idx === intentionsMenu.selected ? "is-selected" : ""
                }`}
                onMouseEnter={() =>
                  setIntentionsMenu((prev) => (prev ? { ...prev, selected: idx } : prev))
                }
                onClick={() => applyIntention(action)}
              >
                <span className={`cm-intention-badge is-${action.kind}`}>
                  {action.kind === "quickfix"
                    ? "Fix"
                    : action.kind === "ai"
                      ? "AI"
                      : "Alt"}
                </span>
                <span>{action.title}</span>
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

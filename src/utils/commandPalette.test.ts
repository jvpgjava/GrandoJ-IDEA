import { describe, expect, it } from "vitest";
import {
  filterQuickActions,
  isLineJumpQuery,
  isSymbolOnlyQuery,
  parseLineJumpTarget,
  stepSelectedIndex,
} from "./commandPalette";

describe("commandPalette helpers", () => {
  const sampleActions = [
    { id: "zen", label: "Alternar Modo Foco / Zen", shortcut: "Ctrl+Shift+Z", keywords: "focus" },
    { id: "split", label: "Dividir Editor (Split)", keywords: "pane" },
    { id: "theme", label: "Alternar Tema", keywords: "dark light" },
  ];

  it("detects :line and @symbol modes and parses line numbers", () => {
    expect(isLineJumpQuery(":42")).toBe(true);
    expect(isSymbolOnlyQuery("@App")).toBe(true);
    expect(parseLineJumpTarget(":42")).toBe(42);
    expect(parseLineJumpTarget(":0")).toBeNull();
    expect(parseLineJumpTarget("App")).toBeNull();
  });

  it("filters quick actions by label, shortcut, or keywords and hides them in :/@ modes", () => {
    expect(filterQuickActions(sampleActions, "")).toHaveLength(3);
    expect(filterQuickActions(sampleActions, "zen").map((a) => a.id)).toEqual(["zen"]);
    expect(filterQuickActions(sampleActions, "light").map((a) => a.id)).toEqual(["theme"]);
    expect(filterQuickActions(sampleActions, ":10")).toEqual([]);
    expect(filterQuickActions(sampleActions, "@App")).toEqual([]);
  });

  it("wraps keyboard selection indices safely", () => {
    expect(stepSelectedIndex(0, 1, 3)).toBe(1);
    expect(stepSelectedIndex(2, 1, 3)).toBe(0);
    expect(stepSelectedIndex(0, -1, 3)).toBe(2);
    expect(stepSelectedIndex(0, 1, 0)).toBe(0);
  });
});

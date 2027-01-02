import { describe, expect, it } from "vitest";
import { isValidIdentifier, replaceWholeWordInText } from "./renameSymbol";

describe("renameSymbol", () => {
  it("validates identifiers cleanly", () => {
    expect(isValidIdentifier("IdeSettings")).toBe(true);
    expect(isValidIdentifier("_priv_2")).toBe(true);
    expect(isValidIdentifier("2bad")).toBe(false);
    expect(isValidIdentifier("bad-name")).toBe(false);
    expect(isValidIdentifier("")).toBe(false);
  });

  it("replaces whole-word identifiers without touching substrings", () => {
    const src = "fn take() {}\nfn intake() {}\nlet x = take + take_item;\n";
    const { nextText, count } = replaceWholeWordInText(src, "take", "consume");
    expect(count).toBe(2);
    expect(nextText).toBe("fn consume() {}\nfn intake() {}\nlet x = consume + take_item;\n");
  });
});

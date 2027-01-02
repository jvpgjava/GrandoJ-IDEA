import { describe, expect, it } from "vitest";
import {
  applyAllPendingHunks,
  applyDiffHunk,
  computeDiffHunks,
  rejectDiffHunk,
  stripCodeFences,
} from "./aiDiff";

describe("aiDiff hunk workflow", () => {
  it("computes multi-hunk diffs and applies or rejects individual hunks safely", () => {
    const original = ["const a = 1;", "const b = 2;", "const c = 3;", "const d = 4;"].join("\n");
    const proposed = [
      "const a = 10;",
      "const a2 = 11;",
      "const b = 2;",
      "const c = 3;",
      "const d = 40;",
    ].join("\n");

    const hunks = computeDiffHunks(original, proposed);
    expect(hunks).toHaveLength(2);
    expect(hunks[0].newLines).toEqual(["const a = 10;", "const a2 = 11;"]);
    expect(hunks[1].newLines).toEqual(["const d = 40;"]);

    // Reject hunk 1, accept hunk 2
    const rej = rejectDiffHunk(hunks, 1);
    expect(rej.ok).toBe(true);
    const acc = applyDiffHunk(original, rej.nextHunks, 2);
    expect(acc.ok).toBe(true);
    expect(acc.nextText).toBe(["const a = 1;", "const b = 2;", "const c = 3;", "const d = 40;"].join("\n"));
    expect(acc.message).toContain("preview concluído");
  });

  it("refuses applying hunk if file changed externally", () => {
    const original = "line 1\nline 2";
    const proposed = "line 1\nline 2 updated";
    const hunks = computeDiffHunks(original, proposed);
    const res = applyDiffHunk("line 1\nedited externally", hunks, 1);
    expect(res.ok).toBe(false);
    expect(res.message).toContain("mudou");
  });

  it("applies all pending hunks and adjusts downstream offsets", () => {
    const original = ["one", "keep", "two"].join("\n");
    const proposed = ["one-a", "one-b", "keep", "two-updated"].join("\n");
    const hunks = computeDiffHunks(original, proposed);
    const all = applyAllPendingHunks(original, hunks);
    expect(all.ok).toBe(true);
    expect(all.nextText).toBe(proposed);
  });

  it("strips outer markdown code fences cleanly", () => {
    expect(stripCodeFences("```ts\nconst x = 1;\n```")).toBe("const x = 1;");
  });
});

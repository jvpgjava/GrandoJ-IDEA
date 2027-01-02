export interface TestGutterTarget {
  line: number;
  name: string;
  kind: "test" | "main";
}

export function detectTestTriggersInDocument(
  path: string,
  content: string,
): TestGutterTarget[] {
  const lower = path.toLowerCase();
  const lines = content.split("\n");
  const targets: TestGutterTarget[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const lineNum = i + 1;
    const trimmed = (lines[i] ?? "").trim();

    if (lower.endsWith(".rs")) {
      if (trimmed === "#[test]" || trimmed.startsWith("#[tokio::test") || trimmed.startsWith("#[rstest")) {
        const nextFn = (lines[i + 1] ?? "").match(/fn\s+([A-Za-z_]\w*)/);
        targets.push({
          line: lineNum,
          name: nextFn?.[1] ?? `test_${lineNum}`,
          kind: "test",
        });
      } else if (/^(?:pub\s+)?(?:async\s+)?fn\s+main\s*\(/.test(trimmed)) {
        targets.push({ line: lineNum, name: "main", kind: "main" });
      }
      continue;
    }

    if (/\.(ts|tsx|js|jsx|mts|cts)$/.test(lower)) {
      const m = trimmed.match(/^(?:test|it|describe)\s*\(\s*["'`]([^"'`]+)["'`]/);
      if (m?.[1]) {
        targets.push({ line: lineNum, name: m[1], kind: "test" });
      }
      continue;
    }

    if (lower.endsWith(".py")) {
      const m = trimmed.match(/^(?:async\s+)?def\s+(test_[A-Za-z0-9_]+)\s*\(/);
      if (m?.[1]) {
        targets.push({ line: lineNum, name: m[1], kind: "test" });
      } else if (trimmed.startsWith('if __name__ == "__main__"') || trimmed.startsWith("if __name__ == '__main__'")) {
        targets.push({ line: lineNum, name: "__main__", kind: "main" });
      }
      continue;
    }

    if (lower.endsWith(".go")) {
      const m = trimmed.match(/^func\s+(Test[A-Za-z0-9_]+)\s*\(/);
      if (m?.[1]) {
        targets.push({ line: lineNum, name: m[1], kind: "test" });
      } else if (/^func\s+main\s*\(/.test(trimmed)) {
        targets.push({ line: lineNum, name: "main", kind: "main" });
      }
      continue;
    }

    if (lower.endsWith(".java") || lower.endsWith(".kt") || lower.endsWith(".cs")) {
      if (trimmed === "@Test" || trimmed.startsWith("@Test(") || trimmed === "[Fact]" || trimmed === "[Test]") {
        const nextMethod = (lines[i + 1] ?? "").match(/(?:void|fun)\s+([A-Za-z_]\w*)/);
        targets.push({
          line: lineNum,
          name: nextMethod?.[1] ?? `test_${lineNum}`,
          kind: "test",
        });
      }
    }
  }

  return targets;
}

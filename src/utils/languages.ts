import { cpp } from "@codemirror/lang-cpp";
import { css } from "@codemirror/lang-css";
import { go } from "@codemirror/lang-go";
import { html } from "@codemirror/lang-html";
import { java } from "@codemirror/lang-java";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { python } from "@codemirror/lang-python";
import { rust } from "@codemirror/lang-rust";
import { sql } from "@codemirror/lang-sql";
import { yaml } from "@codemirror/lang-yaml";
import type { Extension } from "@codemirror/state";

export function detectLanguageLabel(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith(".rs")) return "Rust";
  if (lower.endsWith(".tsx")) return "TypeScript JSX";
  if (lower.endsWith(".ts")) return "TypeScript";
  if (lower.endsWith(".jsx")) return "JavaScript JSX";
  if (lower.endsWith(".js") || lower.endsWith(".mjs") || lower.endsWith(".cjs")) return "JavaScript";
  if (lower.endsWith(".py")) return "Python";
  if (lower.endsWith(".java")) return "Java";
  if (lower.endsWith(".go")) return "Go";
  if (lower.endsWith(".c") || lower.endsWith(".h")) return "C";
  if (lower.endsWith(".cpp") || lower.endsWith(".hpp") || lower.endsWith(".cc")) return "C++";
  if (lower.endsWith(".html") || lower.endsWith(".htm")) return "HTML";
  if (lower.endsWith(".css") || lower.endsWith(".scss")) return "CSS";
  if (lower.endsWith(".sql")) return "SQL";
  if (lower.endsWith(".yaml") || lower.endsWith(".yml")) return "YAML";
  if (lower.endsWith(".json")) return "JSON";
  if (lower.endsWith(".md")) return "Markdown";
  if (lower.endsWith(".toml")) return "TOML";
  if (lower.endsWith(".http")) return "HTTP";
  if (lower.endsWith(".sh") || lower.endsWith(".bash")) return "Shell";
  return "Plain Text";
}

export function getLanguageExtension(path: string): Extension[] {
  const lower = path.toLowerCase();
  if (lower.endsWith(".rs")) return [rust()];
  if (lower.endsWith(".tsx")) return [javascript({ typescript: true, jsx: true })];
  if (lower.endsWith(".ts")) return [javascript({ typescript: true })];
  if (lower.endsWith(".jsx")) return [javascript({ jsx: true })];
  if (lower.endsWith(".js") || lower.endsWith(".mjs") || lower.endsWith(".cjs")) {
    return [javascript()];
  }
  if (lower.endsWith(".py")) return [python()];
  if (lower.endsWith(".java")) return [java()];
  if (lower.endsWith(".go")) return [go()];
  if (
    lower.endsWith(".c") ||
    lower.endsWith(".h") ||
    lower.endsWith(".cpp") ||
    lower.endsWith(".hpp") ||
    lower.endsWith(".cc")
  ) {
    return [cpp()];
  }
  if (lower.endsWith(".html") || lower.endsWith(".htm")) return [html()];
  if (lower.endsWith(".css") || lower.endsWith(".scss")) return [css()];
  if (lower.endsWith(".sql")) return [sql()];
  if (lower.endsWith(".yaml") || lower.endsWith(".yml")) return [yaml()];
  if (lower.endsWith(".json")) return [json()];
  if (lower.endsWith(".md")) return [markdown()];
  return [];
}

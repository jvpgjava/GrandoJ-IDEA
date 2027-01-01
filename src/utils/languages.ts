import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { rust } from "@codemirror/lang-rust";
import type { Extension } from "@codemirror/state";

export function detectLanguageLabel(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith(".rs")) return "Rust";
  if (lower.endsWith(".tsx")) return "TypeScript JSX";
  if (lower.endsWith(".ts")) return "TypeScript";
  if (lower.endsWith(".jsx")) return "JavaScript JSX";
  if (lower.endsWith(".js")) return "JavaScript";
  if (lower.endsWith(".json")) return "JSON";
  if (lower.endsWith(".md")) return "Markdown";
  if (lower.endsWith(".toml")) return "TOML";
  if (lower.endsWith(".css")) return "CSS";
  return "Plain Text";
}

export function getLanguageExtension(path: string): Extension[] {
  const lower = path.toLowerCase();
  if (lower.endsWith(".rs")) return [rust()];
  if (lower.endsWith(".tsx")) return [javascript({ typescript: true, jsx: true })];
  if (lower.endsWith(".ts")) return [javascript({ typescript: true })];
  if (lower.endsWith(".jsx")) return [javascript({ jsx: true })];
  if (lower.endsWith(".js")) return [javascript()];
  if (lower.endsWith(".json")) return [json()];
  if (lower.endsWith(".md")) return [markdown()];
  return [];
}

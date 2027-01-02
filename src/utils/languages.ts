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
import { StreamLanguage, type StringStream } from "@codemirror/language";
import type { Extension } from "@codemirror/state";

function makeKeywordHighlighter(
  keywords: Set<string>,
  lineComment: string,
  allowBlockComment = true,
) {
  return StreamLanguage.define<{ inComment: boolean }>({
    startState: () => ({ inComment: false }),
    token(stream: StringStream, state) {
      if (state.inComment) {
        if (stream.skipTo("*/")) {
          stream.match("*/");
          state.inComment = false;
        } else {
          stream.skipToEnd();
        }
        return "comment";
      }
      if (stream.eatSpace()) return null;
      if (lineComment && stream.match(lineComment)) {
        stream.skipToEnd();
        return "comment";
      }
      if (allowBlockComment && stream.match("/*")) {
        state.inComment = true;
        return "comment";
      }
      const ch = stream.peek();
      if (ch === '"' || ch === "'" || ch === "`") {
        const quote = stream.next();
        while (!stream.eol()) {
          const next = stream.next();
          if (next === "\\" && quote !== "`") {
            stream.next();
          } else if (next === quote) {
            break;
          }
        }
        return "string";
      }
      if (ch === "@" || ch === "$") {
        stream.next();
        stream.eatWhile(/[\w]/);
        return ch === "@" ? "meta" : "variableName";
      }
      if (/\d/.test(ch ?? "")) {
        stream.match(/^(?:0x[\da-fA-F_]+|0b[01_]+|\d[\d_]*(?:\.[\d_]+)?)/);
        return "number";
      }
      if (/[A-Za-z_]/.test(ch ?? "")) {
        stream.eatWhile(/[\w]/);
        const word = stream.current();
        if (keywords.has(word)) return "keyword";
        if (/^[A-Z]/.test(word)) return "typeName";
        if (stream.peek() === "(") return "function(variableName)";
        return "variableName";
      }
      stream.next();
      return null;
    },
  });
}

const shellLanguage = makeKeywordHighlighter(
  new Set([
    "if",
    "then",
    "else",
    "elif",
    "fi",
    "for",
    "while",
    "do",
    "done",
    "case",
    "esac",
    "function",
    "export",
    "local",
    "readonly",
    "return",
    "exit",
    "echo",
    "printf",
    "set",
    "unset",
    "source",
    "cd",
    "in",
  ]),
  "#",
  false,
);

const dockerLanguage = makeKeywordHighlighter(
  new Set([
    "FROM",
    "AS",
    "RUN",
    "CMD",
    "LABEL",
    "EXPOSE",
    "ENV",
    "ADD",
    "COPY",
    "ENTRYPOINT",
    "VOLUME",
    "USER",
    "WORKDIR",
    "ARG",
    "ONBUILD",
    "HEALTHCHECK",
    "SHELL",
  ]),
  "#",
  false,
);

const tomlIniLanguage = StreamLanguage.define({
  token(stream: StringStream) {
    if (stream.eatSpace()) return null;
    if (stream.match("#") || stream.match(";")) {
      stream.skipToEnd();
      return "comment";
    }
    if (stream.sol() && stream.match(/^\[+[^\]]+\]+/)) {
      return "heading";
    }
    const ch = stream.peek();
    if (ch === '"' || ch === "'") {
      const q = stream.next();
      while (!stream.eol()) {
        const c = stream.next();
        if (c === "\\" && q === '"') stream.next();
        else if (c === q) break;
      }
      return "string";
    }
    if (stream.match(/^(?:true|false)\b/)) return "bool";
    if (stream.match(/^-?\d+(?:\.\d+)?\b/)) return "number";
    if (stream.match(/^[A-Za-z0-9_.-]+(?=\s*=)/)) return "propertyName";
    stream.next();
    return null;
  },
});

const kotlinLanguage = makeKeywordHighlighter(
  new Set([
    "package",
    "import",
    "class",
    "interface",
    "object",
    "data",
    "sealed",
    "enum",
    "fun",
    "val",
    "var",
    "if",
    "else",
    "when",
    "for",
    "while",
    "return",
    "suspend",
    "override",
    "private",
    "public",
    "internal",
    "true",
    "false",
    "null",
    "companion",
  ]),
  "//",
);

const csharpLanguage = makeKeywordHighlighter(
  new Set([
    "using",
    "namespace",
    "class",
    "struct",
    "record",
    "interface",
    "enum",
    "public",
    "private",
    "protected",
    "internal",
    "static",
    "async",
    "await",
    "void",
    "var",
    "if",
    "else",
    "switch",
    "case",
    "for",
    "foreach",
    "while",
    "return",
    "new",
    "true",
    "false",
    "null",
  ]),
  "//",
);

const phpLanguage = makeKeywordHighlighter(
  new Set([
    "php",
    "namespace",
    "use",
    "class",
    "interface",
    "trait",
    "function",
    "public",
    "private",
    "protected",
    "static",
    "return",
    "if",
    "else",
    "elseif",
    "foreach",
    "for",
    "while",
    "switch",
    "match",
    "new",
    "echo",
    "true",
    "false",
    "null",
  ]),
  "//",
);

const rubyLanguage = makeKeywordHighlighter(
  new Set([
    "def",
    "end",
    "class",
    "module",
    "if",
    "elsif",
    "else",
    "unless",
    "while",
    "do",
    "return",
    "require",
    "include",
    "attr_reader",
    "attr_accessor",
    "true",
    "false",
    "nil",
    "self",
  ]),
  "#",
  false,
);

const scriptLangExtensionMap = {
  swift: makeKeywordHighlighter(
    new Set(["import", "struct", "class", "enum", "protocol", "func", "let", "var", "if", "else", "guard", "return", "async", "await", "true", "false", "nil"]),
    "//",
  ),
  dart: makeKeywordHighlighter(
    new Set(["import", "class", "mixin", "enum", "void", "final", "const", "var", "if", "else", "for", "while", "return", "async", "await", "true", "false", "null"]),
    "//",
  ),
  lua: makeKeywordHighlighter(
    new Set(["local", "function", "end", "if", "then", "else", "elseif", "for", "while", "do", "return", "true", "false", "nil", "and", "or", "not"]),
    "--",
    false,
  ),
  zig: makeKeywordHighlighter(
    new Set(["const", "var", "fn", "pub", "struct", "enum", "union", "if", "else", "for", "while", "return", "try", "catch", "defer", "true", "false", "null"]),
    "//",
    false,
  ),
  schema: makeKeywordHighlighter(
    new Set(["syntax", "package", "import", "message", "service", "rpc", "returns", "enum", "type", "query", "mutation", "input", "interface", "repeated", "optional"]),
    "//",
  ),
};

const diffLanguage = StreamLanguage.define({
  token(stream: StringStream) {
    if (stream.sol()) {
      if (stream.match(/^\+\+\+/) || stream.match(/^---/) || stream.match(/^diff /)) {
        stream.skipToEnd();
        return "heading";
      }
      if (stream.match(/^@@/)) {
        stream.skipToEnd();
        return "meta";
      }
      if (stream.match(/^\+/)) {
        stream.skipToEnd();
        return "inserted";
      }
      if (stream.match(/^-/)) {
        stream.skipToEnd();
        return "deleted";
      }
    }
    stream.skipToEnd();
    return null;
  },
});

export function detectLanguageLabel(path: string): string {
  const lower = path.toLowerCase();
  const base = lower.split(/[\\/]/).pop() ?? lower;
  if (base === "dockerfile" || base.startsWith("dockerfile.") || base.endsWith(".dockerfile")) {
    return "Dockerfile";
  }
  if (base === "makefile" || base === "cmakelists.txt" || lower.endsWith(".cmake")) {
    return base.includes("cmake") ? "CMake" : "Makefile";
  }
  if (base.startsWith(".env")) return "DotEnv";
  if (lower.endsWith(".rs")) return "Rust";
  if (lower.endsWith(".tsx")) return "TypeScript JSX";
  if (lower.endsWith(".ts") || lower.endsWith(".mts") || lower.endsWith(".cts")) return "TypeScript";
  if (lower.endsWith(".jsx")) return "JavaScript JSX";
  if (lower.endsWith(".js") || lower.endsWith(".mjs") || lower.endsWith(".cjs")) return "JavaScript";
  if (lower.endsWith(".py") || lower.endsWith(".pyi")) return "Python";
  if (lower.endsWith(".java")) return "Java";
  if (lower.endsWith(".kt") || lower.endsWith(".kts")) return "Kotlin";
  if (lower.endsWith(".cs") || lower.endsWith(".csx")) return "C#";
  if (lower.endsWith(".go")) return "Go";
  if (lower.endsWith(".c") || lower.endsWith(".h")) return "C";
  if (lower.endsWith(".cpp") || lower.endsWith(".hpp") || lower.endsWith(".cc")) return "C++";
  if (lower.endsWith(".php")) return "PHP";
  if (lower.endsWith(".rb") || lower.endsWith(".erb")) return "Ruby";
  if (lower.endsWith(".swift")) return "Swift";
  if (lower.endsWith(".dart")) return "Dart";
  if (lower.endsWith(".lua")) return "Lua";
  if (lower.endsWith(".zig")) return "Zig";
  if (lower.endsWith(".html") || lower.endsWith(".htm") || lower.endsWith(".vue") || lower.endsWith(".svelte") || lower.endsWith(".astro")) {
    return "HTML / Web";
  }
  if (lower.endsWith(".xml") || lower.endsWith(".svg") || lower.endsWith(".icls")) return "XML";
  if (lower.endsWith(".css") || lower.endsWith(".scss") || lower.endsWith(".less")) return "CSS";
  if (lower.endsWith(".sql")) return "SQL";
  if (lower.endsWith(".yaml") || lower.endsWith(".yml")) return "YAML";
  if (lower.endsWith(".json") || lower.endsWith(".jsonc")) return "JSON";
  if (lower.endsWith(".md") || lower.endsWith(".mdx")) return "Markdown";
  if (lower.endsWith(".toml")) return "TOML";
  if (lower.endsWith(".ini") || lower.endsWith(".conf")) return "INI";
  if (lower.endsWith(".proto")) return "Protobuf";
  if (lower.endsWith(".graphql") || lower.endsWith(".gql")) return "GraphQL";
  if (lower.endsWith(".diff") || lower.endsWith(".patch")) return "Diff";
  if (lower.endsWith(".http") || lower.endsWith(".rest")) return "HTTP";
  if (lower.endsWith(".sh") || lower.endsWith(".bash") || lower.endsWith(".zsh") || lower.endsWith(".fish")) {
    return "Shell";
  }
  return "Plain Text";
}

export function getLanguageExtension(path: string): Extension[] {
  const lower = path.toLowerCase();
  const base = lower.split(/[\\/]/).pop() ?? lower;
  if (base === "dockerfile" || base.startsWith("dockerfile.") || base.endsWith(".dockerfile")) {
    return [dockerLanguage];
  }
  if (base === "makefile" || base === "cmakelists.txt" || lower.endsWith(".cmake")) {
    return [shellLanguage];
  }
  if (base.startsWith(".env") || lower.endsWith(".toml") || lower.endsWith(".ini") || lower.endsWith(".conf")) {
    return [tomlIniLanguage];
  }
  if (lower.endsWith(".rs")) return [rust()];
  if (lower.endsWith(".tsx")) return [javascript({ typescript: true, jsx: true })];
  if (lower.endsWith(".ts") || lower.endsWith(".mts") || lower.endsWith(".cts")) {
    return [javascript({ typescript: true })];
  }
  if (lower.endsWith(".jsx")) return [javascript({ jsx: true })];
  if (lower.endsWith(".js") || lower.endsWith(".mjs") || lower.endsWith(".cjs")) {
    return [javascript()];
  }
  if (lower.endsWith(".py") || lower.endsWith(".pyi")) return [python()];
  if (lower.endsWith(".java")) return [java()];
  if (lower.endsWith(".kt") || lower.endsWith(".kts")) return [kotlinLanguage];
  if (lower.endsWith(".cs") || lower.endsWith(".csx")) return [csharpLanguage];
  if (lower.endsWith(".php")) return [phpLanguage];
  if (lower.endsWith(".rb") || lower.endsWith(".erb")) return [rubyLanguage];
  if (lower.endsWith(".swift")) return [scriptLangExtensionMap.swift];
  if (lower.endsWith(".dart")) return [scriptLangExtensionMap.dart];
  if (lower.endsWith(".lua")) return [scriptLangExtensionMap.lua];
  if (lower.endsWith(".zig")) return [scriptLangExtensionMap.zig];
  if (lower.endsWith(".proto") || lower.endsWith(".graphql") || lower.endsWith(".gql")) {
    return [scriptLangExtensionMap.schema];
  }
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
  if (
    lower.endsWith(".html") ||
    lower.endsWith(".htm") ||
    lower.endsWith(".xml") ||
    lower.endsWith(".svg") ||
    lower.endsWith(".icls") ||
    lower.endsWith(".vue") ||
    lower.endsWith(".svelte") ||
    lower.endsWith(".astro")
  ) {
    return [html()];
  }
  if (lower.endsWith(".css") || lower.endsWith(".scss") || lower.endsWith(".less")) return [css()];
  if (lower.endsWith(".sql")) return [sql()];
  if (lower.endsWith(".yaml") || lower.endsWith(".yml")) return [yaml()];
  if (lower.endsWith(".json") || lower.endsWith(".jsonc")) return [json()];
  if (lower.endsWith(".md") || lower.endsWith(".mdx")) return [markdown()];
  if (lower.endsWith(".sh") || lower.endsWith(".bash") || lower.endsWith(".zsh") || lower.endsWith(".fish")) {
    return [shellLanguage];
  }
  if (lower.endsWith(".diff") || lower.endsWith(".patch")) return [diffLanguage];
  return [];
}

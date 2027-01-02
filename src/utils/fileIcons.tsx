import type { CSSProperties } from "react";

export interface FileVisualSpec {
  id: string;
  glyph: string;
  color: string;
  accent?: string;
}

const PROJECT_GRADIENTS: readonly [string, string][] = [
  ["#e08855", "#e9806f"],
  ["#b08b14", "#bb7f19"],
  ["#989c4d", "#749c5d"],
  ["#4d9e69", "#3c8c78"],
  ["#3f8ec7", "#5a72d4"],
  ["#6d6cd6", "#9a5cd6"],
  ["#c75da8", "#d65d6e"],
  ["#5a8f99", "#4f729c"],
];

export function projectAvatarStyle(name: string): CSSProperties {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  const [start, end] = PROJECT_GRADIENTS[hash % PROJECT_GRADIENTS.length] ?? PROJECT_GRADIENTS[0];
  return {
    background: `linear-gradient(135deg, ${start}, ${end})`,
  };
}

export function projectInitials(name: string): string {
  const cleaned = name.trim();
  if (!cleaned) return "GJ";
  const parts = cleaned.split(/[\s._-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0] ?? ""}${parts[1][0] ?? ""}`.toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase();
}

export function resolveFileVisual(nameOrPath: string): FileVisualSpec {
  const base = nameOrPath.split(/[\\/]/).pop()?.toLowerCase() ?? "";

  if (base === "dockerfile" || base.startsWith("dockerfile.") || base.endsWith(".dockerfile")) {
    return { id: "docker", glyph: "D", color: "#389df0" };
  }
  if (base === "cargo.toml" || base === "cargo.lock") {
    return { id: "cargo", glyph: "R", color: "#dea584" };
  }
  if (base === "package.json" || base === "package-lock.json" || base === "pnpm-lock.yaml") {
    return { id: "npm", glyph: "N", color: base.endsWith("lock.json") || base.endsWith("lock.yaml") ? "#8c8f95" : "#e06c75" };
  }
  if (base.startsWith(".env")) {
    return { id: "env", glyph: "E", color: "#d5b778" };
  }
  if (base === ".gitignore" || base === ".gitattributes" || base === ".gitmodules") {
    return { id: "git", glyph: "G", color: "#f07178" };
  }
  if (base === "makefile" || base === "cmakelists.txt" || base.endsWith(".cmake")) {
    return { id: "build", glyph: "M", color: "#6aab73" };
  }

  if (base.endsWith(".rs")) return { id: "rust", glyph: "Rs", color: "#dea584" };
  if (base.endsWith(".tsx")) return { id: "tsx", glyph: "Tx", color: "#4ea7f0" };
  if (base.endsWith(".ts") || base.endsWith(".mts") || base.endsWith(".cts")) {
    return { id: "ts", glyph: "TS", color: "#548af7" };
  }
  if (base.endsWith(".jsx")) return { id: "jsx", glyph: "Jx", color: "#f2c55c" };
  if (base.endsWith(".js") || base.endsWith(".mjs") || base.endsWith(".cjs")) {
    return { id: "js", glyph: "JS", color: "#f2c55c" };
  }
  if (base.endsWith(".py") || base.endsWith(".pyi")) return { id: "python", glyph: "Py", color: "#56a8f5", accent: "#f2c55c" };
  if (base.endsWith(".java")) return { id: "java", glyph: "Jv", color: "#e07a5f" };
  if (base.endsWith(".kt") || base.endsWith(".kts")) return { id: "kotlin", glyph: "Kt", color: "#a97bff" };
  if (base.endsWith(".go")) return { id: "go", glyph: "Go", color: "#4ec9d4" };
  if (base.endsWith(".cs") || base.endsWith(".csx")) return { id: "csharp", glyph: "C#", color: "#b78cf2" };
  if (base.endsWith(".cpp") || base.endsWith(".hpp") || base.endsWith(".cc") || base.endsWith(".cxx")) {
    return { id: "cpp", glyph: "C+", color: "#56a8f5" };
  }
  if (base.endsWith(".c") || base.endsWith(".h")) return { id: "c", glyph: "C", color: "#70aeff" };
  if (base.endsWith(".php")) return { id: "php", glyph: "Ph", color: "#8888c6" };
  if (base.endsWith(".rb") || base.endsWith(".erb")) return { id: "ruby", glyph: "Rb", color: "#f07178" };
  if (base.endsWith(".swift")) return { id: "swift", glyph: "Sw", color: "#e88f64" };
  if (base.endsWith(".dart")) return { id: "dart", glyph: "Da", color: "#4ec9d4" };
  if (base.endsWith(".lua")) return { id: "lua", glyph: "Lu", color: "#548af7" };
  if (base.endsWith(".zig")) return { id: "zig", glyph: "Zg", color: "#f2c55c" };
  if (base.endsWith(".html") || base.endsWith(".htm") || base.endsWith(".vue") || base.endsWith(".svelte") || base.endsWith(".astro")) {
    return { id: "html", glyph: "<>", color: "#e07a5f" };
  }
  if (base.endsWith(".css") || base.endsWith(".scss") || base.endsWith(".sass") || base.endsWith(".less")) {
    return { id: "css", glyph: "#", color: "#56a8f5" };
  }
  if (base.endsWith(".json") || base.endsWith(".jsonc")) return { id: "json", glyph: "{}", color: "#d5b778" };
  if (base.endsWith(".yaml") || base.endsWith(".yml")) return { id: "yaml", glyph: "Y", color: "#e07a7c" };
  if (base.endsWith(".toml")) return { id: "toml", glyph: "T", color: "#c57633" };
  if (base.endsWith(".xml") || base.endsWith(".svg") || base.endsWith(".icls")) return { id: "xml", glyph: "</>", color: "#d5b778" };
  if (base.endsWith(".md") || base.endsWith(".mdx") || base.endsWith(".adoc")) return { id: "markdown", glyph: "M↓", color: "#70aeff" };
  if (base.endsWith(".sql") || base.endsWith(".sqlite")) return { id: "sql", glyph: "DB", color: "#c77dbb" };
  if (base.endsWith(".sh") || base.endsWith(".bash") || base.endsWith(".zsh") || base.endsWith(".ps1") || base.endsWith(".fish")) {
    return { id: "shell", glyph: "$_", color: "#6aab73" };
  }
  if (base.endsWith(".http") || base.endsWith(".rest")) return { id: "http", glyph: "HT", color: "#6db083" };
  if (base.endsWith(".proto") || base.endsWith(".graphql") || base.endsWith(".gql")) {
    return { id: "schema", glyph: "◈", color: "#c77dbb" };
  }
  if (base.endsWith(".lock") || base.endsWith(".log") || base.endsWith(".txt")) {
    return { id: "text", glyph: "≡", color: "#8c8f95" };
  }
  return { id: "file", glyph: "·", color: "#9fa2a8" };
}

export function FileTypeIcon({ name, size = 15 }: { name: string; size?: number }) {
  const spec = resolveFileVisual(name);
  const fontSize = spec.glyph.length >= 3 ? 6.1 : spec.glyph.length === 2 ? 7.2 : 8.6;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
      className="file-type-svg"
    >
      <rect
        x="1.5"
        y="1.5"
        width="13"
        height="13"
        rx="3"
        fill={`${spec.color}22`}
        stroke={spec.color}
        strokeWidth="1.1"
      />
      <text
        x="8"
        y="10.7"
        textAnchor="middle"
        fill={spec.accent ?? spec.color}
        fontSize={fontSize}
        fontWeight="700"
        fontFamily="var(--font-ui)"
        letterSpacing="-0.03em"
      >
        {spec.glyph}
      </text>
    </svg>
  );
}

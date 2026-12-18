import { createRequire } from "node:module";
import path from "node:path";
import Parser from "web-tree-sitter";
import type { LanguageId } from "../types.js";

const require = createRequire(import.meta.url);

const EXT_TO_LANG: Record<string, LanguageId> = {
  ".ts": "ts",
  ".mts": "ts",
  ".cts": "ts",
  ".tsx": "tsx",
  ".js": "js",
  ".mjs": "js",
  ".cjs": "js",
  ".jsx": "jsx",
  ".py": "py",
  ".go": "go",
  ".rs": "rs",
};

const LANG_TO_WASM: Record<LanguageId, string> = {
  ts: "tree-sitter-typescript.wasm",
  tsx: "tree-sitter-tsx.wasm",
  js: "tree-sitter-javascript.wasm",
  jsx: "tree-sitter-javascript.wasm",
  py: "tree-sitter-python.wasm",
  go: "tree-sitter-go.wasm",
  rs: "tree-sitter-rust.wasm",
};

let initPromise: Promise<void> | null = null;
const languageCache = new Map<LanguageId, Parser.Language>();
const parserCache = new Map<LanguageId, Parser>();

export function detectLanguage(filePath: string): LanguageId | null {
  const ext = path.extname(filePath).toLowerCase();
  return EXT_TO_LANG[ext] ?? null;
}

export function supportedExtensions(): string[] {
  return Object.keys(EXT_TO_LANG);
}

async function ensureInit(): Promise<void> {
  if (!initPromise) {
    initPromise = Parser.init();
  }
  await initPromise;
}

function wasmDirPath(): string {
  const pkgJson = require.resolve("tree-sitter-wasms/package.json");
  return path.join(path.dirname(pkgJson), "out");
}

export async function getParser(lang: LanguageId): Promise<Parser> {
  await ensureInit();
  const cachedParser = parserCache.get(lang);
  if (cachedParser) {
    return cachedParser;
  }

  let grammar = languageCache.get(lang);
  if (!grammar) {
    const wasmFile = path.join(wasmDirPath(), LANG_TO_WASM[lang]);
    grammar = await Parser.Language.load(wasmFile);
    languageCache.set(lang, grammar);
  }

  const parser = new Parser();
  parser.setLanguage(grammar);
  parserCache.set(lang, parser);
  return parser;
}

export async function parseWithTree<T>(
  lang: LanguageId,
  source: string,
  visitor: (root: Parser.SyntaxNode) => T,
): Promise<T> {
  const parser = await getParser(lang);
  const tree = parser.parse(source);
  try {
    return visitor(tree.rootNode);
  } finally {
    // Release WASM tree memory immediately so large repositories stay bounded.
    tree.delete();
  }
}

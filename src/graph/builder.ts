import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import type {
  ArchGraph,
  ArchLayer,
  EdgeKind,
  GraphEdge,
  GraphNode,
  LanguageId,
  ParsedFile,
} from "../types.js";
import { extractFile } from "../parser/extract.js";
import { detectLanguage } from "../parser/wasm.js";

export interface ScanOptions {
  maxFiles?: number;
  languages?: LanguageId[];
  includeTests?: boolean;
}

const IGNORED_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  "out",
  "target",
  ".next",
  ".nuxt",
  ".svelte-kit",
  ".venv",
  "venv",
  "__pycache__",
  "coverage",
  ".turbo",
  ".cache",
  "vendor",
  ".idea",
  ".vscode",
]);

const TEST_FILE_RE = /(?:^|\/)(?:__tests__|tests?|spec)\/|(?:\.(?:test|spec)|_test)\.[^.]+$/i;
const MAX_FILE_BYTES = 512 * 1024;

export async function scanRepository(
  rootDir: string,
  options: ScanOptions = {},
): Promise<ArchGraph> {
  const start = performance.now();
  const absRoot = path.resolve(rootDir);
  const repoName = path.basename(absRoot) || "repository";
  const maxFiles = options.maxFiles ?? 500;
  const ignoreMatchers = loadGitignoreMatchers(absRoot);
  const allowedLangs = options.languages?.length ? new Set(options.languages) : null;

  const sources = new Map<string, string>();
  const walk = (dir: string): void => {
    if (sources.size >= maxFiles) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (sources.size >= maxFiles) return;
      const full = path.join(dir, entry.name);
      const rel = path.relative(absRoot, full).replace(/\\/g, "/");
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name) || isGitignored(rel, true, ignoreMatchers)) {
          continue;
        }
        walk(full);
      } else if (entry.isFile()) {
        if (isGitignored(rel, false, ignoreMatchers)) continue;
        if (!options.includeTests && TEST_FILE_RE.test(rel)) continue;
        const lang = detectLanguage(rel);
        if (!lang) continue;
        if (allowedLangs && !allowedLangs.has(lang)) continue;
        try {
          const st = statSync(full);
          if (st.size > MAX_FILE_BYTES) continue;
          sources.set(rel, readFileSync(full, "utf8"));
        } catch {
          // Skip unreadable files rather than aborting repository scan.
        }
      }
    }
  };

  walk(absRoot);
  const pathAliases = loadTsPathAliases(absRoot);
  return buildGraphFromSources(repoName, absRoot, sources, start, pathAliases);
}

export async function buildGraphFromSources(
  repoName: string,
  rootPath: string,
  sources: Map<string, string>,
  startMs = performance.now(),
  pathAliases: Map<string, string> = new Map(),
): Promise<ArchGraph> {
  const parsedFiles: ParsedFile[] = [];
  const sortedPaths = Array.from(sources.keys()).sort();

  for (const relPath of sortedPaths) {
    const lang = detectLanguage(relPath);
    if (!lang) continue;
    const content = sources.get(relPath);
    if (content === undefined) continue;
    const parsed = await extractFile(relPath, lang, content);
    parsedFiles.push(parsed);
  }

  const fileSet = new Set(parsedFiles.map((f) => f.path));
  const crateRoots = discoverRustCrateRoots(parsedFiles, repoName);
  const nodesMap = new Map<string, GraphNode>();
  const edgeMap = new Map<string, GraphEdge>();

  const addEdge = (source: string, target: string, kind: EdgeKind, label?: string): void => {
    if (source === target) return;
    const id = `${source}->${target}:${kind}`;
    if (!edgeMap.has(id)) {
      edgeMap.set(id, { id, source, target, kind, label, diff: "unchanged" });
    }
  };

  const languages: Record<string, number> = {};
  let totalSymbols = 0;

  for (const pf of parsedFiles) {
    languages[pf.language] = (languages[pf.language] ?? 0) + 1;
    totalSymbols += pf.symbols.length;

    const id = fileNodeId(pf.path);
    const layer = inferFileLayer(pf);
    nodesMap.set(id, {
      id,
      label: path.posix.basename(pf.path),
      sublabel: path.posix.dirname(pf.path) === "." ? "" : path.posix.dirname(pf.path),
      kind: "file",
      layer,
      language: pf.language,
      filePath: pf.path,
      lines: pf.lines,
      symbols: pf.symbols,
      routes: pf.routes,
      queries: pf.queries,
      fanIn: 0,
      fanOut: 0,
      diff: "unchanged",
      hash: pf.hash,
    });
  }

  for (const pf of parsedFiles) {
    const srcId = fileNodeId(pf.path);

    for (const imp of pf.imports) {
      const targetPath = resolveImport(pf.path, pf.language, imp.specifier, fileSet, pathAliases, crateRoots);
      if (targetPath) {
        const label = imp.symbols.length > 0 ? imp.symbols.slice(0, 2).join(", ") : undefined;
        addEdge(srcId, fileNodeId(targetPath), "imports", label);
      }
    }

    for (const route of pf.routes) {
      const epId = `api:${route.method}:${route.path}`;
      if (!nodesMap.has(epId)) {
        nodesMap.set(epId, {
          id: epId,
          label: `${route.method} ${route.path}`,
          sublabel: route.handler ? `handler: ${route.handler}` : pf.path,
          kind: "endpoint",
          layer: "api",
          symbols: [],
          routes: [route],
          queries: [],
          fanIn: 0,
          fanOut: 0,
          diff: "unchanged",
          hash: `${route.method}:${route.path}:${route.handler ?? ""}`,
        });
      }
      addEdge(epId, srcId, "routes", route.handler);
    }

    for (const q of pf.queries) {
      const tableKey = q.table.toLowerCase();
      const dbId = `db:${tableKey}`;
      if (!nodesMap.has(dbId)) {
        nodesMap.set(dbId, {
          id: dbId,
          label: q.table,
          sublabel: `datastore (${q.source})`,
          kind: "datastore",
          layer: "data",
          symbols: [],
          routes: [],
          queries: [q],
          fanIn: 0,
          fanOut: 0,
          diff: "unchanged",
          hash: `db:${tableKey}`,
        });
      }
      addEdge(srcId, dbId, "queries", q.operation);
    }
  }

  const edges = Array.from(edgeMap.values()).sort((a, b) => a.id.localeCompare(b.id));
  for (const e of edges) {
    const s = nodesMap.get(e.source);
    const t = nodesMap.get(e.target);
    if (s) s.fanOut += 1;
    if (t) t.fanIn += 1;
  }

  const nodes = Array.from(nodesMap.values()).sort((a, b) => a.id.localeCompare(b.id));
  const cycles = detectCycles(nodes, edges);

  const endpointCount = nodes.filter((n) => n.kind === "endpoint").length;
  const datastoreCount = nodes.filter((n) => n.kind === "datastore").length;

  return {
    schemaVersion: "1.0",
    repoName,
    rootPath: rootPath.replace(/\\/g, "/"),
    generatedAt: new Date().toISOString(),
    stats: {
      totalFiles: parsedFiles.length,
      totalNodes: nodes.length,
      totalEdges: edges.length,
      totalSymbols,
      endpointCount,
      datastoreCount,
      cycleCount: cycles.length,
      languages,
      scanMs: Math.max(1, Math.round(performance.now() - startMs)),
    },
    cycles,
    nodes,
    edges,
  };
}

export function fileNodeId(relPath: string): string {
  return `file:${relPath.replace(/\\/g, "/")}`;
}

function inferFileLayer(pf: ParsedFile): ArchLayer {
  const lower = pf.path.toLowerCase();
  const base = path.posix.basename(lower);
  if (
    base.startsWith("main.") ||
    base.startsWith("cli.") ||
    base.startsWith("server.") ||
    base === "app.ts" ||
    base === "app.tsx" ||
    base === "app.py" ||
    base === "index.ts" ||
    base === "index.js"
  ) {
    return "entry";
  }
  if (
    pf.routes.length > 0 ||
    /(?:^|\/)(?:routes?|controllers?|handlers?|api|services?|proxy|gateway)\//.test(lower)
  ) {
    return "service";
  }
  if (
    pf.queries.length > 0 ||
    /(?:^|\/)(?:db|database|store|storage|models?|prisma|repositor(?:y|ies)|schema)\//.test(lower)
  ) {
    return "data";
  }
  return "module";
}

function resolveImport(
  fromPath: string,
  lang: LanguageId,
  specifier: string,
  fileSet: Set<string>,
  pathAliases: Map<string, string>,
  crateRoots: Map<string, string>,
): string | null {
  if (!specifier) return null;

  if (lang === "ts" || lang === "tsx" || lang === "js" || lang === "jsx") {
    return resolveJsImport(fromPath, specifier, fileSet, pathAliases);
  }
  if (lang === "py") {
    return resolvePythonImport(fromPath, specifier, fileSet);
  }
  if (lang === "go") {
    return resolveGoImport(specifier, fileSet);
  }
  if (lang === "rs") {
    return resolveRustImport(fromPath, specifier, fileSet, crateRoots);
  }
  return null;
}

const JS_CANDIDATE_EXTS = [".ts", ".tsx", ".js", ".jsx", ".mts", ".mjs"];

function resolveJsImport(
  fromPath: string,
  specifier: string,
  fileSet: Set<string>,
  pathAliases: Map<string, string>,
): string | null {
  let candidateBase: string | null = null;
  if (specifier.startsWith(".")) {
    const dir = path.posix.dirname(fromPath);
    candidateBase = path.posix.normalize(path.posix.join(dir, specifier));
  } else {
    for (const [prefix, target] of pathAliases) {
      if (specifier.startsWith(prefix)) {
        candidateBase = path.posix.normalize(target + specifier.slice(prefix.length));
        break;
      }
    }
    if (!candidateBase && specifier.startsWith("@/")) {
      candidateBase = path.posix.normalize("src/" + specifier.slice(2));
    }
  }

  if (!candidateBase) return null;
  if (fileSet.has(candidateBase)) return candidateBase;

  // Handle TypeScript ESM imports written with .js/.jsx extensions pointing to .ts/.tsx sources.
  const withoutJs = candidateBase.replace(/\.(?:m?js|jsx)$/, "");
  if (withoutJs !== candidateBase) {
    for (const ext of JS_CANDIDATE_EXTS) {
      if (fileSet.has(withoutJs + ext)) return withoutJs + ext;
    }
  }

  for (const ext of JS_CANDIDATE_EXTS) {
    if (fileSet.has(candidateBase + ext)) return candidateBase + ext;
  }
  for (const ext of JS_CANDIDATE_EXTS) {
    const idx = `${candidateBase}/index${ext}`;
    if (fileSet.has(idx)) return idx;
  }
  return null;
}

function resolvePythonImport(
  fromPath: string,
  specifier: string,
  fileSet: Set<string>,
): string | null {
  const dotsMatch = specifier.match(/^(\.+)(.*)$/);
  let baseDir = "";
  let modPart = specifier;

  if (dotsMatch?.[1]) {
    const levelsUp = dotsMatch[1].length - 1;
    baseDir = path.posix.dirname(fromPath);
    for (let i = 0; i < levelsUp; i += 1) {
      baseDir = path.posix.dirname(baseDir);
    }
    modPart = dotsMatch[2] ?? "";
  }

  const parts = modPart.split(".").filter(Boolean);
  const rel = parts.join("/");
  const candidates: string[] = [];
  if (baseDir && baseDir !== ".") {
    if (rel) {
      candidates.push(`${baseDir}/${rel}.py`, `${baseDir}/${rel}/__init__.py`);
    } else {
      candidates.push(`${baseDir}/__init__.py`);
    }
  }
  if (rel) {
    candidates.push(`${rel}.py`, `${rel}/__init__.py`, `src/${rel}.py`, `src/${rel}/__init__.py`);
  }

  for (const c of candidates) {
    const norm = path.posix.normalize(c);
    if (fileSet.has(norm)) return norm;
  }
  return null;
}

function resolveGoImport(specifier: string, fileSet: Set<string>): string | null {
  const segments = specifier.split("/").filter(Boolean);
  if (segments.length === 0) return null;
  for (let i = 0; i < segments.length; i += 1) {
    const suffix = segments.slice(i).join("/");
    for (const f of fileSet) {
      if (f.endsWith(".go") && path.posix.dirname(f) === suffix) {
        return f;
      }
    }
  }
  return null;
}

function discoverRustCrateRoots(files: ParsedFile[], repoName: string): Map<string, string> {
  const roots = new Map<string, string>();
  const prefix = repoName.toLowerCase().replace(/[^a-z0-9]+/g, "_");
  for (const f of files) {
    if (f.language !== "rs") continue;
    const match = f.path.match(/^(?:crates|packages)\/([^/]+)\/src\/(?:lib|main)\.rs$/);
    if (match?.[1]) {
      const crateIdent = match[1].replace(/-/g, "_");
      roots.set(crateIdent, f.path);
      if (prefix) {
        roots.set(`${prefix}_${crateIdent}`, f.path);
      }
    }
  }
  return roots;
}

function resolveRustImport(
  fromPath: string,
  specifier: string,
  fileSet: Set<string>,
  crateRoots: Map<string, string>,
): string | null {
  const dir = path.posix.dirname(fromPath);
  if (specifier.startsWith("./")) {
    const modName = specifier.slice(2);
    for (const c of [`${dir}/${modName}.rs`, `${dir}/${modName}/mod.rs`]) {
      const norm = path.posix.normalize(c);
      if (fileSet.has(norm)) return norm;
    }
    return null;
  }

  const head = specifier.split("::")[0] ?? "";
  const second = specifier.split("::")[1]?.replace(/[{}].*/, "") ?? "";
  if (head === "crate" && second) {
    const srcIdx = fromPath.indexOf("/src/");
    const srcBase = srcIdx >= 0 ? fromPath.slice(0, srcIdx + 4) : "src";
    for (const c of [`${srcBase}/${second}.rs`, `${srcBase}/${second}/mod.rs`]) {
      if (fileSet.has(c)) return c;
    }
  }
  if (head === "super" && second) {
    const parent = path.posix.dirname(dir);
    for (const c of [`${parent}/${second}.rs`, `${parent}/${second}/mod.rs`]) {
      const norm = path.posix.normalize(c);
      if (fileSet.has(norm)) return norm;
    }
  }
  if (head && crateRoots.has(head)) {
    const rootLib = crateRoots.get(head)!;
    const crateSrc = path.posix.dirname(rootLib);
    if (second) {
      const sub = `${crateSrc}/${second}.rs`;
      if (fileSet.has(sub)) return sub;
    }
    return rootLib;
  }
  return null;
}

function detectCycles(nodes: GraphNode[], edges: GraphEdge[]): string[][] {
  const adj = new Map<string, string[]>();
  for (const n of nodes) {
    if (n.kind === "file") adj.set(n.id, []);
  }
  for (const e of edges) {
    if (e.kind === "imports" && adj.has(e.source) && adj.has(e.target)) {
      adj.get(e.source)!.push(e.target);
    }
  }

  let index = 0;
  const indices = new Map<string, number>();
  const lowlink = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const cycles: string[][] = [];

  const strongConnect = (v: string): void => {
    indices.set(v, index);
    lowlink.set(v, index);
    index += 1;
    stack.push(v);
    onStack.add(v);

    for (const w of adj.get(v) ?? []) {
      if (!indices.has(w)) {
        strongConnect(w);
        lowlink.set(v, Math.min(lowlink.get(v)!, lowlink.get(w)!));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v)!, indices.get(w)!));
      }
    }

    if (lowlink.get(v) === indices.get(v)) {
      const scc: string[] = [];
      let w: string | undefined;
      do {
        w = stack.pop();
        if (w) {
          onStack.delete(w);
          scc.push(w);
        }
      } while (w && w !== v);
      if (scc.length > 1) {
        cycles.push(scc.sort());
      }
    }
  };

  for (const v of adj.keys()) {
    if (!indices.has(v)) strongConnect(v);
  }
  return cycles;
}

function loadTsPathAliases(rootDir: string): Map<string, string> {
  const map = new Map<string, string>();
  const tsconfigPath = path.join(rootDir, "tsconfig.json");
  if (!existsSync(tsconfigPath)) return map;
  try {
    const raw = readFileSync(tsconfigPath, "utf8")
      .replace(/^\uFEFF/, "")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/(^|[^:])\/\/.*$/gm, "$1")
      .replace(/,\s*([}\]])/g, "$1");
    const parsed = JSON.parse(raw) as {
      compilerOptions?: { baseUrl?: string; paths?: Record<string, string[]> };
    };
    const baseUrl = parsed.compilerOptions?.baseUrl ?? ".";
    const paths = parsed.compilerOptions?.paths ?? {};
    for (const [alias, targets] of Object.entries(paths)) {
      const first = targets[0];
      if (!first) continue;
      const prefix = alias.endsWith("*") ? alias.slice(0, -1) : alias;
      const target = first.endsWith("*") ? first.slice(0, -1) : first;
      const joined = path.posix.normalize(path.posix.join(baseUrl.replace(/\\/g, "/"), target));
      map.set(prefix, joined.endsWith("/") ? joined : `${joined}/`);
    }
  } catch {
    // Ignore malformed tsconfig files and fall back to relative resolution.
  }
  return map;
}

interface IgnoreRule {
  dirOnly: boolean;
  regex: RegExp;
}

function loadGitignoreMatchers(rootDir: string): IgnoreRule[] {
  const file = path.join(rootDir, ".gitignore");
  if (!existsSync(file)) return [];
  const rules: IgnoreRule[] = [];
  for (const rawLine of readFileSync(file, "utf8").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#") || line.startsWith("!")) continue;
    const dirOnly = line.endsWith("/");
    const clean = line.replace(/^\/+/, "").replace(/\/+$/, "");
    if (!clean) continue;
    const escaped = clean
      .replace(/[.+^${}()|[\]\\]/g, "\\$&")
      .replace(/\*\*/g, ".*")
      .replace(/\*/g, "[^/]*");
    const anchored = line.startsWith("/") || clean.includes("/");
    const pattern = anchored ? `^${escaped}(?:$|/)` : `(?:^|/)${escaped}(?:$|/)`;
    rules.push({ dirOnly, regex: new RegExp(pattern) });
  }
  return rules;
}

function isGitignored(relPath: string, isDir: boolean, rules: IgnoreRule[]): boolean {
  for (const r of rules) {
    if (r.dirOnly && !isDir) continue;
    if (r.regex.test(relPath)) return true;
  }
  return false;
}

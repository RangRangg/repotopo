import { execFileSync } from "node:child_process";
import path from "node:path";
import type { ArchGraph, DiffSummary, GraphEdge, GraphNode } from "../types.js";
import { detectLanguage } from "../parser/wasm.js";
import { buildGraphFromSources, scanRepository, type ScanOptions } from "./builder.js";
import { traceFromNode } from "./trace.js";

const TEST_FILE_RE = /(?:^|\/)(?:__tests__|tests?|spec)\/|(?:\.(?:test|spec)|_test)\.[^.]+$/i;

export interface DiffOptions extends ScanOptions {
  baseRef: string;
  headRef?: string;
}

export async function diffRepository(
  rootDir: string,
  options: DiffOptions,
): Promise<ArchGraph> {
  const start = performance.now();
  const absRoot = path.resolve(rootDir);
  const repoName = path.basename(absRoot) || "repository";
  const maxFiles = options.maxFiles ?? 500;

  // Verify the target directory is inside a git repository and baseRef resolves cleanly.
  runGit(absRoot, ["rev-parse", "--verify", options.baseRef]);

  const baseSources = readSourcesFromGitRef(absRoot, options.baseRef, maxFiles, options);
  const baseGraph = await buildGraphFromSources(repoName, absRoot, baseSources, start);

  let headGraph: ArchGraph;
  const headLabel = options.headRef ?? "WORKING_TREE";
  if (options.headRef) {
    runGit(absRoot, ["rev-parse", "--verify", options.headRef]);
    const headSources = readSourcesFromGitRef(absRoot, options.headRef, maxFiles, options);
    headGraph = await buildGraphFromSources(repoName, absRoot, headSources, start);
  } else {
    headGraph = await scanRepository(absRoot, options);
  }

  return mergeDiffGraphs(baseGraph, headGraph, options.baseRef, headLabel);
}

export function mergeDiffGraphs(
  baseGraph: ArchGraph,
  headGraph: ArchGraph,
  baseRef: string,
  headRef: string,
): ArchGraph {
  const baseNodes = new Map<string, GraphNode>();
  for (const n of baseGraph.nodes) baseNodes.set(n.id, n);

  const headNodes = new Map<string, GraphNode>();
  for (const n of headGraph.nodes) headNodes.set(n.id, n);

  const mergedNodes: GraphNode[] = [];
  let addedNodes = 0;
  let modifiedNodes = 0;
  let removedNodes = 0;

  for (const h of headGraph.nodes) {
    const b = baseNodes.get(h.id);
    if (!b) {
      addedNodes += 1;
      mergedNodes.push({ ...h, diff: "added" });
    } else if (isNodeModified(b, h)) {
      modifiedNodes += 1;
      mergedNodes.push({ ...h, diff: "modified" });
    } else {
      mergedNodes.push({ ...h, diff: "unchanged" });
    }
  }

  for (const b of baseGraph.nodes) {
    if (!headNodes.has(b.id)) {
      removedNodes += 1;
      mergedNodes.push({ ...b, diff: "removed" });
    }
  }

  const baseEdges = new Map<string, GraphEdge>();
  for (const e of baseGraph.edges) baseEdges.set(e.id, e);
  const headEdges = new Map<string, GraphEdge>();
  for (const e of headGraph.edges) headEdges.set(e.id, e);

  const mergedEdges: GraphEdge[] = [];
  let addedEdges = 0;
  let removedEdges = 0;

  for (const e of headGraph.edges) {
    if (!baseEdges.has(e.id)) {
      addedEdges += 1;
      mergedEdges.push({ ...e, diff: "added" });
    } else {
      mergedEdges.push({ ...e, diff: "unchanged" });
    }
  }

  for (const e of baseGraph.edges) {
    if (!headEdges.has(e.id)) {
      removedEdges += 1;
      mergedEdges.push({ ...e, diff: "removed" });
    }
  }

  mergedNodes.sort((a, b) => a.id.localeCompare(b.id));
  mergedEdges.sort((a, b) => a.id.localeCompare(b.id));

  const merged: ArchGraph = {
    ...headGraph,
    nodes: mergedNodes,
    edges: mergedEdges,
    stats: {
      ...headGraph.stats,
      totalNodes: mergedNodes.length,
      totalEdges: mergedEdges.length,
    },
  };

  // Compute architectural blast radius for every added, modified, or removed node.
  const impactedEndpoints = new Set<string>();
  const impactedDatastores = new Set<string>();
  for (const n of mergedNodes) {
    if (n.diff === "unchanged") continue;
    const up = traceFromNode(merged, n.id, "upstream");
    for (const ep of up?.endpoints ?? []) impactedEndpoints.add(ep.label);
    const down = traceFromNode(merged, n.id, "downstream");
    for (const db of down?.datastores ?? []) impactedDatastores.add(db.label);
  }

  const summary: DiffSummary = {
    baseRef,
    headRef,
    addedNodes,
    modifiedNodes,
    removedNodes,
    addedEdges,
    removedEdges,
    impactedEndpoints: Array.from(impactedEndpoints).sort(),
    impactedDatastores: Array.from(impactedDatastores).sort(),
  };

  return { ...merged, diff: summary };
}

function isNodeModified(base: GraphNode, head: GraphNode): boolean {
  if (base.hash && head.hash && base.hash !== head.hash) return true;
  if (base.symbols.length !== head.symbols.length) return true;
  if (base.routes.length !== head.routes.length) return true;
  if (base.queries.length !== head.queries.length) return true;
  return false;
}

function readSourcesFromGitRef(
  rootDir: string,
  ref: string,
  maxFiles: number,
  options: ScanOptions,
): Map<string, string> {
  const allowedLangs = options.languages?.length ? new Set(options.languages) : null;
  const listOut = runGit(rootDir, ["ls-tree", "-r", "--name-only", ref]);
  const files = listOut
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const sources = new Map<string, string>();
  for (const rel of files) {
    if (sources.size >= maxFiles) break;
    if (!options.includeTests && TEST_FILE_RE.test(rel)) continue;
    const lang = detectLanguage(rel);
    if (!lang) continue;
    if (allowedLangs && !allowedLangs.has(lang)) continue;
    try {
      const content = runGit(rootDir, ["show", `${ref}:${rel}`]);
      sources.set(rel, content);
    } catch {
      // Skip binary or unreadable blob objects at baseRef.
    }
  }
  return sources;
}

function runGit(cwd: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

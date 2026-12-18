export type LanguageId = "ts" | "tsx" | "js" | "jsx" | "py" | "go" | "rs";

export type NodeKind = "file" | "endpoint" | "datastore";

export type ArchLayer = "api" | "entry" | "service" | "module" | "data";

export type DiffStatus = "unchanged" | "added" | "modified" | "removed";

export type EdgeKind = "imports" | "routes" | "queries" | "calls";

export type SymbolKind =
  | "function"
  | "class"
  | "interface"
  | "type"
  | "struct"
  | "trait"
  | "enum"
  | "method"
  | "const";

export interface SymbolInfo {
  name: string;
  kind: SymbolKind;
  line: number;
  exported: boolean;
}

export interface RouteInfo {
  method: string;
  path: string;
  handler?: string;
  line: number;
}

export interface DbQueryInfo {
  table: string;
  operation: "read" | "write" | "query";
  source: string;
  line: number;
}

export interface RawImport {
  specifier: string;
  symbols: string[];
  line: number;
}

export interface ParsedFile {
  path: string;
  language: LanguageId;
  lines: number;
  symbols: SymbolInfo[];
  imports: RawImport[];
  routes: RouteInfo[];
  queries: DbQueryInfo[];
  calls: string[];
  hash: string;
}

export interface GraphNode {
  id: string;
  label: string;
  sublabel?: string;
  kind: NodeKind;
  layer: ArchLayer;
  language?: LanguageId;
  filePath?: string;
  lines?: number;
  symbols: SymbolInfo[];
  routes: RouteInfo[];
  queries: DbQueryInfo[];
  fanIn: number;
  fanOut: number;
  diff: DiffStatus;
  hash?: string;
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  kind: EdgeKind;
  label?: string;
  diff: DiffStatus;
}

export interface DiffSummary {
  baseRef: string;
  headRef: string;
  addedNodes: number;
  modifiedNodes: number;
  removedNodes: number;
  addedEdges: number;
  removedEdges: number;
  impactedEndpoints: string[];
  impactedDatastores: string[];
}

export interface RepoStats {
  totalFiles: number;
  totalNodes: number;
  totalEdges: number;
  totalSymbols: number;
  endpointCount: number;
  datastoreCount: number;
  cycleCount: number;
  languages: Record<string, number>;
  scanMs: number;
}

export interface ArchGraph {
  schemaVersion: "1.0";
  repoName: string;
  rootPath: string;
  generatedAt: string;
  stats: RepoStats;
  cycles: string[][];
  diff?: DiffSummary;
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export type TraceDirection = "downstream" | "upstream" | "both";

export interface TraceHop {
  nodeId: string;
  depth: number;
  via: EdgeKind;
}

export interface TraceResult {
  originId: string;
  direction: TraceDirection;
  nodeIds: string[];
  edgeIds: string[];
  hops: TraceHop[];
  endpoints: GraphNode[];
  modules: GraphNode[];
  datastores: GraphNode[];
}

export interface LayoutNodePos {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LayoutEdgeRoute {
  id: string;
  points: Array<{ x: number; y: number }>;
}

export interface LayoutResult {
  width: number;
  height: number;
  direction: "RIGHT" | "DOWN";
  nodes: Record<string, LayoutNodePos>;
  edges: Record<string, LayoutEdgeRoute>;
}

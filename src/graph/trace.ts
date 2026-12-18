import type {
  ArchGraph,
  GraphEdge,
  GraphNode,
  TraceDirection,
  TraceHop,
  TraceResult,
} from "../types.js";

export function traceFromNode(
  graph: ArchGraph,
  originId: string,
  direction: TraceDirection = "both",
): TraceResult | null {
  const nodeMap = new Map<string, GraphNode>();
  for (const n of graph.nodes) nodeMap.set(n.id, n);
  if (!nodeMap.has(originId)) return null;

  const outgoing = new Map<string, GraphEdge[]>();
  const incoming = new Map<string, GraphEdge[]>();
  for (const e of graph.edges) {
    if (!outgoing.has(e.source)) outgoing.set(e.source, []);
    if (!incoming.has(e.target)) incoming.set(e.target, []);
    outgoing.get(e.source)!.push(e);
    incoming.get(e.target)!.push(e);
  }

  const visitedNodes = new Set<string>([originId]);
  const visitedEdges = new Set<string>();
  const hops: TraceHop[] = [];

  const bfs = (dir: "downstream" | "upstream"): void => {
    const seen = new Set<string>([originId]);
    const queue: Array<{ id: string; depth: number }> = [{ id: originId, depth: 0 }];
    while (queue.length > 0) {
      const cur = queue.shift()!;
      const edges = dir === "downstream" ? outgoing.get(cur.id) ?? [] : incoming.get(cur.id) ?? [];
      for (const e of edges) {
        const nextId = dir === "downstream" ? e.target : e.source;
        visitedEdges.add(e.id);
        visitedNodes.add(nextId);
        if (!seen.has(nextId)) {
          seen.add(nextId);
          hops.push({ nodeId: nextId, depth: cur.depth + 1, via: e.kind });
          queue.push({ id: nextId, depth: cur.depth + 1 });
        }
      }
    }
  };

  if (direction === "downstream" || direction === "both") bfs("downstream");
  if (direction === "upstream" || direction === "both") bfs("upstream");

  const touched = Array.from(visitedNodes)
    .map((id) => nodeMap.get(id))
    .filter((n): n is GraphNode => Boolean(n));

  return {
    originId,
    direction,
    nodeIds: Array.from(visitedNodes),
    edgeIds: Array.from(visitedEdges),
    hops,
    endpoints: touched.filter((n) => n.kind === "endpoint"),
    modules: touched.filter((n) => n.kind === "file"),
    datastores: touched.filter((n) => n.kind === "datastore"),
  };
}

export function findNodeByQuery(graph: ArchGraph, query: string): GraphNode | null {
  const q = query.trim().toLowerCase();
  if (!q) return null;
  const exact = graph.nodes.find(
    (n) =>
      n.id.toLowerCase() === q ||
      n.label.toLowerCase() === q ||
      n.filePath?.toLowerCase() === q,
  );
  if (exact) return exact;
  return (
    graph.nodes.find(
      (n) =>
        n.id.toLowerCase().includes(q) ||
        n.label.toLowerCase().includes(q) ||
        (n.filePath?.toLowerCase().includes(q) ?? false),
    ) ?? null
  );
}

export function pickSpotlightOrigin(graph: ArchGraph): string | null {
  const candidates = graph.nodes.filter((n) => n.kind === "endpoint");
  const pool =
    candidates.length > 0
      ? candidates
      : graph.nodes.filter((n) => n.layer === "entry" || n.fanOut > 0);
  let bestId: string | null = null;
  let bestScore = -1;

  for (const node of pool) {
    const tr = traceFromNode(graph, node.id, "downstream");
    if (!tr) continue;
    const score = tr.nodeIds.length + tr.datastores.length * 3;
    if (score > bestScore) {
      bestScore = score;
      bestId = node.id;
    }
  }
  return bestId ?? graph.nodes[0]?.id ?? null;
}

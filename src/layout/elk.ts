import ElkModule from "elkjs/lib/elk.bundled.js";
import type {
  ArchGraph,
  GraphNode,
  LayoutEdgeRoute,
  LayoutNodePos,
  LayoutResult,
} from "../types.js";

interface ElkSection {
  startPoint: { x: number; y: number };
  endPoint: { x: number; y: number };
  bendPoints?: Array<{ x: number; y: number }>;
}

interface ElkLayoutOutput {
  width?: number;
  height?: number;
  children?: Array<{ id: string; x?: number; y?: number; width?: number; height?: number }>;
  edges?: Array<{ id: string; sections?: ElkSection[] }>;
}

type ElkConstructor = new () => { layout: (graph: unknown) => Promise<ElkLayoutOutput> };

const ELK =
  ((ElkModule as unknown as { default?: ElkConstructor }).default ??
    (ElkModule as unknown as ElkConstructor));

const elk = new ELK();

export function estimateNodeSize(node: GraphNode): { width: number; height: number } {
  const labelWidth = Math.max(node.label.length, (node.sublabel ?? "").length) * 7.4 + 44;
  if (node.kind === "endpoint" || node.kind === "datastore") {
    return {
      width: Math.round(Math.min(300, Math.max(196, labelWidth))),
      height: 68,
    };
  }
  return {
    width: Math.round(Math.min(286, Math.max(210, labelWidth))),
    height: 86,
  };
}

export async function computeElkLayout(
  graph: ArchGraph,
  direction: "RIGHT" | "DOWN" = "RIGHT",
): Promise<LayoutResult> {
  const nodeMap = new Map<string, GraphNode>();
  for (const n of graph.nodes) nodeMap.set(n.id, n);

  const validEdges = graph.edges.filter(
    (e) => nodeMap.has(e.source) && nodeMap.has(e.target) && e.source !== e.target,
  );

  const elkGraph = {
    id: "root",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": direction,
      "elk.edgeRouting": "ORTHOGONAL",
      "elk.layered.spacing.nodeNodeBetweenLayers": direction === "RIGHT" ? "84" : "68",
      "elk.spacing.nodeNode": "34",
      "elk.spacing.edgeNode": "24",
      "elk.spacing.edgeEdge": "16",
      "elk.layered.nodePlacement.strategy": "NETWORK_SIMPLEX",
      "elk.padding": "[top=32,left=32,bottom=32,right=32]",
    },
    children: graph.nodes.map((node) => {
      const size = estimateNodeSize(node);
      return {
        id: node.id,
        width: size.width,
        height: size.height,
      };
    }),
    edges: validEdges.map((edge) => ({
      id: edge.id,
      sources: [edge.source],
      targets: [edge.target],
    })),
  };

  const laidOut = await elk.layout(elkGraph);

  const nodes: Record<string, LayoutNodePos> = {};
  for (const child of laidOut.children ?? []) {
    nodes[child.id] = {
      id: child.id,
      x: Math.round(child.x ?? 0),
      y: Math.round(child.y ?? 0),
      width: Math.round(child.width ?? 220),
      height: Math.round(child.height ?? 80),
    };
  }

  const edges: Record<string, LayoutEdgeRoute> = {};
  for (const edge of laidOut.edges ?? []) {
    const pts: Array<{ x: number; y: number }> = [];
    for (const sec of edge.sections ?? []) {
      pts.push({ x: Math.round(sec.startPoint.x), y: Math.round(sec.startPoint.y) });
      for (const bend of sec.bendPoints ?? []) {
        pts.push({ x: Math.round(bend.x), y: Math.round(bend.y) });
      }
      pts.push({ x: Math.round(sec.endPoint.x), y: Math.round(sec.endPoint.y) });
    }
    edges[edge.id] = { id: edge.id, points: pts };
  }

  return {
    width: Math.max(400, Math.round(laidOut.width ?? 800)),
    height: Math.max(300, Math.round(laidOut.height ?? 500)),
    direction,
    nodes,
    edges,
  };
}

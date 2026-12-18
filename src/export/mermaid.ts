import type { ArchGraph, ArchLayer, GraphNode } from "../types.js";

const LAYER_ORDER: ArchLayer[] = ["api", "entry", "service", "module", "data"];

const LAYER_LABELS: Record<ArchLayer, string> = {
  api: "API Endpoints",
  entry: "Entry Points",
  service: "Services & Handlers",
  module: "Core Modules",
  data: "Data & Storage",
};

export interface MermaidOptions {
  direction?: "LR" | "TD";
  maxNodes?: number;
  diffOnly?: boolean;
}

export function exportMermaid(graph: ArchGraph, options: MermaidOptions = {}): string {
  const dir = options.direction ?? "LR";
  const maxNodes = options.maxNodes ?? 80;

  let nodes = [...graph.nodes];
  if (options.diffOnly && graph.diff) {
    const changed = new Set(nodes.filter((n) => n.diff !== "unchanged").map((n) => n.id));
    for (const e of graph.edges) {
      if (changed.has(e.source) || changed.has(e.target)) {
        changed.add(e.source);
        changed.add(e.target);
      }
    }
    nodes = nodes.filter((n) => changed.has(n.id));
  }

  if (nodes.length > maxNodes) {
    nodes = [...nodes]
      .sort((a, b) => {
        const diffRank = (n: GraphNode) => (n.diff !== "unchanged" ? 1 : 0);
        if (diffRank(b) !== diffRank(a)) return diffRank(b) - diffRank(a);
        return b.fanIn + b.fanOut - (a.fanIn + a.fanOut);
      })
      .slice(0, maxNodes)
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  const keptIds = new Set(nodes.map((n) => n.id));
  const idMap = new Map<string, string>();
  nodes.forEach((n, idx) => idMap.set(n.id, `n${idx}`));

  const lines: string[] = [`flowchart ${dir}`];

  for (const layer of LAYER_ORDER) {
    const group = nodes.filter((n) => n.layer === layer);
    if (group.length === 0) continue;
    lines.push(`  subgraph ${layer}["${LAYER_LABELS[layer]}"]`);
    for (const node of group) {
      const mid = idMap.get(node.id)!;
      const diffTag = node.diff !== "unchanged" ? ` [${node.diff.toUpperCase()}]` : "";
      const text = escapeMermaidLabel(`${node.label}${diffTag}`);
      if (node.kind === "datastore") {
        lines.push(`    ${mid}[("${text}")]`);
      } else if (node.kind === "endpoint") {
        lines.push(`    ${mid}(["${text}"])`);
      } else {
        lines.push(`    ${mid}["${text}"]`);
      }
    }
    lines.push("  end");
  }

  for (const edge of graph.edges) {
    if (!keptIds.has(edge.source) || !keptIds.has(edge.target)) continue;
    const src = idMap.get(edge.source)!;
    const dst = idMap.get(edge.target)!;
    const arrow = edge.diff === "removed" ? "-.->" : "-->";
    const edgeLabel = edge.kind === "imports" ? "" : edge.kind;
    if (edgeLabel) {
      lines.push(`  ${src} ${arrow}|"${escapeMermaidLabel(edgeLabel)}"| ${dst}`);
    } else {
      lines.push(`  ${src} ${arrow} ${dst}`);
    }
  }

  lines.push("  classDef added fill:#DCFCE7,stroke:#166534,color:#166534,stroke-width:2px");
  lines.push("  classDef modified fill:#FEF3C7,stroke:#854D0E,color:#854D0E,stroke-width:2px");
  lines.push("  classDef removed fill:#FEE2E2,stroke:#991B1B,color:#991B1B,stroke-dasharray:5 3");
  lines.push("  classDef api fill:#DBEAFE,stroke:#1E40AF,color:#1E40AF");
  lines.push("  classDef datastore fill:#F3E8FF,stroke:#6B21A8,color:#6B21A8");

  for (const node of nodes) {
    const mid = idMap.get(node.id)!;
    if (node.diff !== "unchanged") {
      lines.push(`  class ${mid} ${node.diff}`);
    } else if (node.kind === "endpoint") {
      lines.push(`  class ${mid} api`);
    } else if (node.kind === "datastore") {
      lines.push(`  class ${mid} datastore`);
    }
  }

  return lines.join("\n") + "\n";
}

export function formatPrCommentMarkdown(graph: ArchGraph): string {
  const diff = graph.diff;
  const lines: string[] = [
    `## repotopo architecture diff: \`${graph.repoName}\``,
    "",
  ];

  if (diff) {
    lines.push(
      `Comparing \`${diff.baseRef}\` against \`${diff.headRef}\`.`,
      "",
      "| Metric | Count |",
      "| --- | ---: |",
      `| Added nodes | +${diff.addedNodes} |`,
      `| Modified nodes | ~${diff.modifiedNodes} |`,
      `| Removed nodes | -${diff.removedNodes} |`,
      `| Added edges | +${diff.addedEdges} |`,
      `| Removed edges | -${diff.removedEdges} |`,
      `| Circular dependencies | ${graph.cycles.length} |`,
      "",
    );

    if (diff.impactedEndpoints.length > 0) {
      lines.push(
        `**Impacted API endpoints (${diff.impactedEndpoints.length}):** ${diff.impactedEndpoints.map((e) => `\`${e}\``).join(", ")}`,
        "",
      );
    }
    if (diff.impactedDatastores.length > 0) {
      lines.push(
        `**Touched datastores (${diff.impactedDatastores.length}):** ${diff.impactedDatastores.map((d) => `\`${d}\``).join(", ")}`,
        "",
      );
    }
  }

  const changedNodes = graph.nodes.filter((n) => n.diff !== "unchanged");
  if (changedNodes.length > 0) {
    lines.push("### Changed components", "");
    for (const n of changedNodes.slice(0, 25)) {
      const badge = n.diff.toUpperCase();
      const loc = n.filePath ?? n.label;
      lines.push(`- \`${badge}\` **${n.label}** (${n.layer}) \`${loc}\``);
    }
    if (changedNodes.length > 25) {
      lines.push(`- ... and ${changedNodes.length - 25} more component(s)`);
    }
    lines.push("");
  }

  const mermaid = exportMermaid(graph, {
    direction: "LR",
    maxNodes: 40,
    diffOnly: Boolean(diff && changedNodes.length > 0),
  });
  lines.push("```mermaid", mermaid.trimEnd(), "```", "");
  lines.push(
    `Generated locally with [repotopo](https://github.com/RangRangg/repotopo) (${graph.stats.totalFiles} files, ${graph.stats.totalEdges} edges, ${graph.stats.scanMs} ms).`,
  );

  return lines.join("\n") + "\n";
}

function escapeMermaidLabel(text: string): string {
  return text.replace(/"/g, "'").replace(/[<>]/g, "");
}

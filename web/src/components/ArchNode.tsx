import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import type { GraphNode } from "../../../src/types";

export interface ArchNodeData extends Record<string, unknown> {
  node: GraphNode;
  width: number;
  height: number;
  direction: "RIGHT" | "DOWN";
  selected: boolean;
  traced: boolean;
  dimmed: boolean;
}

export type ArchFlowNode = Node<ArchNodeData, "archNode">;

function layerTagClass(node: GraphNode): string {
  if (node.kind === "endpoint") return "tag-api";
  if (node.kind === "datastore") return "tag-db";
  if (node.layer === "entry") return "tag-entry";
  return "tag-neutral";
}

function diffTagClass(diff: GraphNode["diff"]): string {
  if (diff === "added") return "tag-added";
  if (diff === "modified") return "tag-modified";
  if (diff === "removed") return "tag-removed";
  return "tag-neutral";
}

export function ArchNode({ data }: NodeProps<ArchFlowNode>) {
  const { node, width, height, direction, selected, traced, dimmed } = data;
  const targetPos = direction === "RIGHT" ? Position.Left : Position.Top;
  const sourcePos = direction === "RIGHT" ? Position.Right : Position.Bottom;

  const classes = [
    "arch-node",
    `kind-${node.kind}`,
    node.diff !== "unchanged" ? `diff-${node.diff}` : "",
    selected ? "is-selected" : "",
    traced && !selected ? "is-traced" : "",
    dimmed ? "is-dimmed" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const rightLabel =
    node.diff !== "unchanged"
      ? node.diff.toUpperCase()
      : node.language
        ? node.language.toUpperCase()
        : null;

  const metaLine =
    node.kind === "file"
      ? `${node.sublabel || "root"} | ${node.symbols.length} sym | in:${node.fanIn} out:${node.fanOut}`
      : node.sublabel || `in:${node.fanIn} out:${node.fanOut}`;

  return (
    <div className={classes} style={{ width, minHeight: height }}>
      <Handle type="target" position={targetPos} style={{ opacity: 0 }} />
      <div className="arch-node-rule" />
      <div className="arch-node-head">
        <span className={`tag ${layerTagClass(node)}`}>{node.layer.toUpperCase()}</span>
        {rightLabel ? (
          <span className={`tag ${node.diff !== "unchanged" ? diffTagClass(node.diff) : "tag-neutral"}`}>
            {rightLabel}
          </span>
        ) : null}
      </div>
      <div className="arch-node-body">
        <div className="arch-node-title" title={node.label}>
          {node.label}
        </div>
        <div className="arch-node-sub" title={metaLine}>
          {metaLine}
        </div>
      </div>
      <Handle type="source" position={sourcePos} style={{ opacity: 0 }} />
    </div>
  );
}

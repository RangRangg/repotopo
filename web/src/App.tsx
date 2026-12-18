import {
  Background,
  BackgroundVariant,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Edge,
} from "@xyflow/react";
import ElkModule from "elkjs/lib/elk.bundled.js";
import { toPng } from "html-to-image";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { exportMermaid } from "../../src/export/mermaid";
import { renderArchitectureSvg } from "../../src/export/svg";
import { traceFromNode } from "../../src/graph/trace";
import type {
  ArchGraph,
  ArchLayer,
  GraphNode,
  LayoutResult,
  TraceDirection,
} from "../../src/types";
import { ArchNode, type ArchFlowNode, type ArchNodeData } from "./components/ArchNode";
import { Inspector } from "./components/Inspector";

declare global {
  interface Window {
    __REPOTOPO_GRAPH__?: ArchGraph;
  }
}

type ElkCtor = new () => {
  layout: (g: unknown) => Promise<{
    width?: number;
    height?: number;
    children?: Array<{ id: string; x?: number; y?: number; width?: number; height?: number }>;
    edges?: Array<{
      id: string;
      sections?: Array<{
        startPoint: { x: number; y: number };
        endPoint: { x: number; y: number };
        bendPoints?: Array<{ x: number; y: number }>;
      }>;
    }>;
  }>;
};

const ELK =
  (ElkModule as unknown as { default?: ElkCtor }).default ?? (ElkModule as unknown as ElkCtor);

const ALL_LAYERS: ArchLayer[] = ["api", "entry", "service", "module", "data"];
const elk = new ELK();
const nodeTypes = { archNode: ArchNode };

function estimateSize(node: GraphNode): { width: number; height: number } {
  const w = Math.max(node.label.length, (node.sublabel ?? "").length) * 7.4 + 44;
  return {
    width: Math.round(Math.min(290, Math.max(205, w))),
    height: node.kind === "file" ? 86 : 68,
  };
}

async function layoutInBrowser(
  graph: ArchGraph,
  nodes: GraphNode[],
  direction: "RIGHT" | "DOWN",
): Promise<LayoutResult> {
  const kept = new Set(nodes.map((n) => n.id));
  const edges = graph.edges.filter(
    (e) => kept.has(e.source) && kept.has(e.target) && e.source !== e.target,
  );
  const res = await elk.layout({
    id: "root",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": direction,
      "elk.edgeRouting": "ORTHOGONAL",
      "elk.layered.spacing.nodeNodeBetweenLayers": direction === "RIGHT" ? "84" : "68",
      "elk.spacing.nodeNode": "34",
      "elk.layered.nodePlacement.strategy": "NETWORK_SIMPLEX",
      "elk.padding": "[top=28,left=28,bottom=28,right=28]",
    },
    children: nodes.map((n) => ({ id: n.id, ...estimateSize(n) })),
    edges: edges.map((e) => ({ id: e.id, sources: [e.source], targets: [e.target] })),
  });

  const outNodes: LayoutResult["nodes"] = {};
  for (const c of res.children ?? []) {
    outNodes[c.id] = {
      id: c.id,
      x: Math.round(c.x ?? 0),
      y: Math.round(c.y ?? 0),
      width: Math.round(c.width ?? 220),
      height: Math.round(c.height ?? 80),
    };
  }
  const outEdges: LayoutResult["edges"] = {};
  for (const e of res.edges ?? []) {
    const pts: Array<{ x: number; y: number }> = [];
    for (const sec of e.sections ?? []) {
      pts.push({ x: Math.round(sec.startPoint.x), y: Math.round(sec.startPoint.y) });
      for (const b of sec.bendPoints ?? []) {
        pts.push({ x: Math.round(b.x), y: Math.round(b.y) });
      }
      pts.push({ x: Math.round(sec.endPoint.x), y: Math.round(sec.endPoint.y) });
    }
    outEdges[e.id] = { id: e.id, points: pts };
  }
  return {
    width: Math.max(400, Math.round(res.width ?? 800)),
    height: Math.max(300, Math.round(res.height ?? 500)),
    direction,
    nodes: outNodes,
    edges: outEdges,
  };
}

function downloadBlob(filename: string, content: string | Blob, mime: string): void {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function StudioInner() {
  const { fitView, setCenter } = useReactFlow();
  const canvasWrapRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const [graph, setGraph] = useState<ArchGraph | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [theme, setTheme] = useState<"light" | "dark">(() =>
    localStorage.getItem("repotopo_theme") === "dark" ? "dark" : "light",
  );
  const [direction, setDirection] = useState<"RIGHT" | "DOWN">("RIGHT");
  const [query, setQuery] = useState("");
  const [activeLayers, setActiveLayers] = useState<Set<ArchLayer>>(() => new Set(ALL_LAYERS));
  const [diffOnly, setDiffOnly] = useState(false);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [traceDirection, setTraceDirection] = useState<TraceDirection>("downstream");
  const [layout, setLayout] = useState<LayoutResult | null>(null);
  const [railOpen, setRailOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportStatus, setExportStatus] = useState<string | null>(null);

  useEffect(() => {
    if (theme === "dark") {
      document.documentElement.dataset.theme = "dark";
    } else {
      delete document.documentElement.dataset.theme;
    }
    localStorage.setItem("repotopo_theme", theme);
  }, [theme]);

  const loadGraph = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (window.__REPOTOPO_GRAPH__) {
        setGraph(window.__REPOTOPO_GRAPH__);
        setLoading(false);
        return;
      }
      const resp = await fetch("/api/graph");
      if (!resp.ok) {
        throw new Error(`Failed to fetch graph (HTTP ${resp.status})`);
      }
      const data = (await resp.json()) as ArchGraph;
      setGraph(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadGraph();
  }, [loadGraph]);

  const visibleNodes = useMemo(() => {
    if (!graph) return [];
    const q = query.trim().toLowerCase();
    return graph.nodes.filter((n) => {
      if (!activeLayers.has(n.layer)) return false;
      if (diffOnly && graph.diff && n.diff === "unchanged") return false;
      if (q) {
        const hay = `${n.label} ${n.filePath ?? ""} ${n.sublabel ?? ""} ${n.symbols.map((s) => s.name).join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [graph, activeLayers, diffOnly, query]);

  useEffect(() => {
    if (!graph) return;
    let cancelled = false;
    void layoutInBrowser(graph, visibleNodes, direction).then((res) => {
      if (!cancelled) {
        setLayout(res);
        setTimeout(() => {
          void fitView({ padding: 0.14, duration: 150 });
        }, 20);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [graph, visibleNodes, direction, fitView]);

  const trace = useMemo(() => {
    if (!graph || !selectedId) return null;
    return traceFromNode(graph, selectedId, traceDirection);
  }, [graph, selectedId, traceDirection]);

  const tracedNodeSet = useMemo(() => new Set(trace?.nodeIds ?? []), [trace]);
  const tracedEdgeSet = useMemo(() => new Set(trace?.edgeIds ?? []), [trace]);

  const selectedNode = useMemo(
    () => (graph && selectedId ? graph.nodes.find((n) => n.id === selectedId) ?? null : null),
    [graph, selectedId],
  );

  const selectAndCenter = useCallback(
    (id: string) => {
      setSelectedId(id);
      setRailOpen(false);
      const pos = layout?.nodes[id];
      if (pos) {
        void setCenter(pos.x + pos.width / 2, pos.y + pos.height / 2, {
          zoom: 1,
          duration: 180,
        });
      }
    },
    [layout, setCenter],
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setExportOpen(false);
        setRailOpen(false);
        setSelectedId(null);
      } else if (
        e.key === "/" &&
        document.activeElement?.tagName !== "INPUT" &&
        document.activeElement?.tagName !== "TEXTAREA"
      ) {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const flowNodes: ArchFlowNode[] = useMemo(() => {
    if (!layout) return [];
    const hasTrace = Boolean(selectedId && trace);
    return visibleNodes.map((n) => {
      const pos = layout.nodes[n.id] ?? { x: 0, y: 0, width: 220, height: 80 };
      const isTraced = tracedNodeSet.has(n.id);
      return {
        id: n.id,
        type: "archNode",
        position: { x: pos.x, y: pos.y },
        data: {
          node: n,
          width: pos.width,
          height: pos.height,
          direction,
          selected: n.id === selectedId,
          traced: isTraced,
          dimmed: hasTrace && !isTraced,
        },
      };
    });
  }, [layout, visibleNodes, direction, selectedId, trace, tracedNodeSet]);

  const flowEdges: Edge[] = useMemo(() => {
    if (!graph) return [];
    const kept = new Set(visibleNodes.map((n) => n.id));
    const hasTrace = Boolean(selectedId && trace);
    const accentColor = theme === "dark" ? "#60A5FA" : "#1D4ED8";
    const baseColor = theme === "dark" ? "#7B8A9E" : "#646F7D";
    const addedColor = theme === "dark" ? "#86EFAC" : "#166534";
    const removedColor = theme === "dark" ? "#FCA5A5" : "#991B1B";

    return graph.edges
      .filter((e) => kept.has(e.source) && kept.has(e.target))
      .map((e) => {
        const active = tracedEdgeSet.has(e.id);
        let stroke = baseColor;
        if (active) stroke = accentColor;
        else if (e.diff === "added") stroke = addedColor;
        else if (e.diff === "removed") stroke = removedColor;

        return {
          id: e.id,
          source: e.source,
          target: e.target,
          type: "smoothstep",
          animated: active,
          style: {
            stroke,
            strokeWidth: active ? 2.5 : e.diff !== "unchanged" ? 2 : 1.4,
            strokeDasharray: e.diff === "removed" || e.kind === "queries" ? "6 4" : undefined,
            opacity: hasTrace ? (active ? 1 : 0.14) : 0.85,
          },
          markerEnd: {
            type: MarkerType.ArrowClosed,
            color: stroke,
            width: 16,
            height: 16,
          },
        };
      });
  }, [graph, visibleNodes, selectedId, trace, tracedEdgeSet, theme]);

  const toggleLayer = (layer: ArchLayer) => {
    setActiveLayers((prev) => {
      const next = new Set(prev);
      if (next.has(layer)) {
        if (next.size > 1) next.delete(layer);
      } else {
        next.add(layer);
      }
      return next;
    });
  };

  const handleExport = async (kind: "mermaid" | "svg" | "png" | "json") => {
    if (!graph) return;
    setExportOpen(false);
    const base = graph.repoName.replace(/[^a-zA-Z0-9_-]+/g, "-") || "architecture";
    try {
      if (kind === "mermaid") {
        downloadBlob(`${base}.mmd`, exportMermaid(graph, { diffOnly }), "text/plain;charset=utf-8");
        setExportStatus("Exported Mermaid");
      } else if (kind === "json") {
        downloadBlob(`${base}-graph.json`, JSON.stringify(graph, null, 2), "application/json");
        setExportStatus("Exported JSON");
      } else if (kind === "svg" && layout) {
        const svg = renderArchitectureSvg(graph, layout, {
          theme,
          highlightNodeIds: selectedId ? tracedNodeSet : undefined,
          highlightEdgeIds: selectedId ? tracedEdgeSet : undefined,
        });
        downloadBlob(`${base}.svg`, svg, "image/svg+xml;charset=utf-8");
        setExportStatus("Exported SVG");
      } else if (kind === "png" && canvasWrapRef.current) {
        const dataUrl = await toPng(canvasWrapRef.current, {
          backgroundColor: theme === "dark" ? "#11161D" : "#F7F4ED",
          pixelRatio: 2,
        });
        const a = document.createElement("a");
        a.href = dataUrl;
        a.download = `${base}.png`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setExportStatus("Exported PNG");
      }
    } catch (err) {
      setExportStatus(`Export failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    setTimeout(() => setExportStatus(null), 2200);
  };

  const layerCounts = useMemo(() => {
    const counts: Record<ArchLayer, number> = { api: 0, entry: 0, service: 0, module: 0, data: 0 };
    for (const n of graph?.nodes ?? []) counts[n.layer] += 1;
    return counts;
  }, [graph]);

  const showBackdrop = railOpen || Boolean(selectedNode);

  if (loading) {
    return (
      <div className="state-screen">
        <div className="state-card" role="status" aria-live="polite">
          <h1>Loading architecture graph...</h1>
          <p>Parsing AST nodes and computing ELK layout coordinates.</p>
        </div>
      </div>
    );
  }

  if (error || !graph) {
    return (
      <div className="state-screen">
        <div className="state-card" role="alert">
          <h1>Unable to load architecture map</h1>
          <p>{error ?? "No graph data was supplied by the local server."}</p>
          <button type="button" className="btn btn-primary" onClick={() => void loadGraph()}>
            Retry
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="studio-shell">
      <a className="skip-link" href="#canvas-region">
        Skip to architecture canvas
      </a>

      <header className="topbar">
        <div className="brand-group">
          <span className="brand-mark">repotopo</span>
          <span className="brand-repo" title={graph.rootPath}>
            {graph.repoName}
          </span>
          <span className="tag tag-neutral mono">
            {visibleNodes.length}/{graph.stats.totalNodes}
          </span>
        </div>

        <div className="topbar-controls">
          {exportStatus ? (
            <span className="tag tag-entry" role="status" aria-live="polite">
              {exportStatus}
            </span>
          ) : null}

          <button
            type="button"
            className="btn btn-ghost topbar-desktop-only"
            onClick={() => setDirection((d) => (d === "RIGHT" ? "DOWN" : "RIGHT"))}
          >
            Layout: {direction === "RIGHT" ? "LR" : "TB"}
          </button>

          <button
            type="button"
            className="btn btn-ghost topbar-desktop-only"
            onClick={() => void fitView({ padding: 0.14, duration: 150 })}
          >
            Fit view
          </button>

          <div className="export-wrap">
            <button
              type="button"
              className="btn btn-primary"
              aria-expanded={exportOpen}
              aria-haspopup="menu"
              onClick={() => setExportOpen((o) => !o)}
            >
              Export
            </button>
            {exportOpen ? (
              <div className="export-menu" role="menu">
                <button
                  type="button"
                  className="export-item"
                  role="menuitem"
                  onClick={() => void handleExport("mermaid")}
                >
                  <span>Mermaid flowchart</span>
                  <span className="mono" style={{ color: "var(--ink-muted)" }}>
                    .mmd
                  </span>
                </button>
                <button
                  type="button"
                  className="export-item"
                  role="menuitem"
                  onClick={() => void handleExport("svg")}
                >
                  <span>Vector SVG</span>
                  <span className="mono" style={{ color: "var(--ink-muted)" }}>
                    .svg
                  </span>
                </button>
                <button
                  type="button"
                  className="export-item"
                  role="menuitem"
                  onClick={() => void handleExport("png")}
                >
                  <span>Canvas PNG</span>
                  <span className="mono" style={{ color: "var(--ink-muted)" }}>
                    .png
                  </span>
                </button>
                <button
                  type="button"
                  className="export-item"
                  role="menuitem"
                  onClick={() => void handleExport("json")}
                >
                  <span>Graph data</span>
                  <span className="mono" style={{ color: "var(--ink-muted)" }}>
                    .json
                  </span>
                </button>
              </div>
            ) : null}
          </div>

          <button
            type="button"
            className="btn btn-ghost"
            aria-pressed={theme === "dark"}
            onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
          >
            {theme === "dark" ? "Light" : "Dark"}
          </button>

          <button
            type="button"
            className="btn btn-ghost mobile-rail-toggle"
            aria-expanded={railOpen}
            aria-controls="filter-rail"
            onClick={() => setRailOpen((o) => !o)}
          >
            Filters
          </button>
        </div>
      </header>

      <div className={`workspace-body${selectedNode ? " has-inspector" : ""}`}>
        {showBackdrop ? (
          <div
            className="drawer-backdrop"
            onClick={() => {
              setRailOpen(false);
              setSelectedId(null);
            }}
          />
        ) : null}

        <aside
          id="filter-rail"
          className={`rail${railOpen ? " is-open" : ""}`}
          aria-label="Filters and component directory"
        >
          <div className="rail-mobile-head">
            <span className="rail-heading">FILTERS &amp; DIRECTORY</span>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => setRailOpen(false)}
            >
              Close
            </button>
          </div>

          <div className="rail-section">
            <label htmlFor="node-search" className="rail-heading">
              SEARCH COMPONENTS (/)
            </label>
            <input
              ref={searchInputRef}
              id="node-search"
              type="search"
              className="field"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Route, file, table, symbol"
            />
          </div>

          <div className="stat-strip">
            <div className="stat-cell">
              <div className="stat-label">Files</div>
              <div className="stat-value">{graph.stats.totalFiles}</div>
            </div>
            <div className="stat-cell">
              <div className="stat-label">Edges</div>
              <div className="stat-value">{graph.stats.totalEdges}</div>
            </div>
            <div className="stat-cell">
              <div className="stat-label">Endpoints</div>
              <div className="stat-value">{graph.stats.endpointCount}</div>
            </div>
            <div className="stat-cell">
              <div className="stat-label">Datastores</div>
              <div className="stat-value">{graph.stats.datastoreCount}</div>
            </div>
          </div>

          {graph.diff ? (
            <div className="rail-section">
              <h2 className="rail-heading">
                PR DIFF ({graph.diff.baseRef} -&gt; {graph.diff.headRef})
              </h2>
              <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap" }}>
                <span className="tag tag-added">+{graph.diff.addedNodes} ADDED</span>
                <span className="tag tag-modified">~{graph.diff.modifiedNodes} MOD</span>
                <span className="tag tag-removed">-{graph.diff.removedNodes} REM</span>
              </div>
              <button
                type="button"
                className="btn btn-ghost"
                aria-pressed={diffOnly}
                onClick={() => setDiffOnly((d) => !d)}
              >
                {diffOnly ? "Showing changed nodes" : "Show changed only"}
              </button>
            </div>
          ) : null}

          <div className="rail-section">
            <h2 className="rail-heading">ARCHITECTURE LAYERS</h2>
            <div className="chip-grid">
              {ALL_LAYERS.map((layer) => (
                <button
                  key={layer}
                  type="button"
                  className="chip-btn"
                  aria-pressed={activeLayers.has(layer)}
                  onClick={() => toggleLayer(layer)}
                >
                  <span>{layer.toUpperCase()}</span>
                  <span style={{ opacity: 0.78 }}>{layerCounts[layer]}</span>
                </button>
              ))}
            </div>
          </div>

          {graph.cycles.length > 0 ? (
            <div className="rail-section">
              <h2 className="rail-heading">CIRCULAR DEPENDENCIES ({graph.cycles.length})</h2>
              <div className="tag tag-removed" style={{ whiteSpace: "normal" }}>
                {graph.cycles[0]?.map((id) => id.replace(/^file:/, "")).join(" -> ")}
              </div>
            </div>
          ) : null}

          <div className="rail-section">
            <h2 className="rail-heading">COMPONENTS ({visibleNodes.length})</h2>
            <div className="node-directory" role="list">
              {visibleNodes.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  role="listitem"
                  className={`dir-row${selectedId === n.id ? " is-active" : ""}`}
                  onClick={() => selectAndCenter(n.id)}
                >
                  <span className="dir-label">{n.label}</span>
                  <span className={`tag ${n.diff !== "unchanged" ? `tag-${n.diff}` : "tag-neutral"}`}>
                    {n.diff !== "unchanged" ? n.diff.slice(0, 3).toUpperCase() : n.layer.slice(0, 3).toUpperCase()}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </aside>

        <main id="canvas-region" ref={canvasWrapRef} className="canvas-region" tabIndex={-1}>
          {selectedNode && trace ? (
            <div className="trace-banner" role="status" aria-live="polite">
              <span className="tag tag-entry">TRACE</span>
              <span className="mono">
                {selectedNode.label} ({traceDirection}: {trace.nodeIds.length} nodes,{" "}
                {trace.datastores.length} datastore)
              </span>
              <button
                type="button"
                className="btn btn-ghost"
                style={{ minHeight: "2.75rem", padding: "0.2rem 0.6rem" }}
                onClick={() => setSelectedId(null)}
              >
                Clear trace
              </button>
            </div>
          ) : null}

          {visibleNodes.length === 0 ? (
            <div className="state-screen">
              <div className="state-card">
                <h1>
                  {graph.nodes.length === 0
                    ? "No supported source files found"
                    : "No components match these filters"}
                </h1>
                <p>
                  {graph.nodes.length === 0
                    ? "Run repotopo on a directory containing TypeScript, JavaScript, Python, Go, or Rust files."
                    : "Clear the search query or re-enable architectural layers in the filter rail."}
                </p>
                {graph.nodes.length > 0 ? (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => {
                      setQuery("");
                      setDiffOnly(false);
                      setActiveLayers(new Set(ALL_LAYERS));
                    }}
                  >
                    Clear filters
                  </button>
                ) : null}
              </div>
            </div>
          ) : (
            <ReactFlow
              nodes={flowNodes}
              edges={flowEdges}
              nodeTypes={nodeTypes}
              onNodeClick={(_evt, node) => setSelectedId(node.id)}
              onPaneClick={() => setSelectedId(null)}
              fitView
              minZoom={0.2}
              maxZoom={2}
              proOptions={{ hideAttribution: true }}
            >
              <Background
                variant={BackgroundVariant.Dots}
                gap={24}
                size={1.2}
                color={theme === "dark" ? "#2E3C50" : "#C7BFAE"}
              />
              <Controls showInteractive={false} />
              <MiniMap
                pannable
                zoomable
                bgColor={theme === "dark" ? "#18202A" : "#FFFDF9"}
                maskColor={theme === "dark" ? "rgba(17, 22, 29, 0.65)" : "rgba(20, 25, 31, 0.14)"}
                nodeColor={(n) => {
                  const data = n.data as ArchNodeData | undefined;
                  if (data?.node.diff === "added") return "#166534";
                  if (data?.node.diff === "modified") return "#854D0E";
                  if (data?.node.diff === "removed") return "#991B1B";
                  if (data?.node.kind === "endpoint") return "#1D4ED8";
                  if (data?.node.kind === "datastore") return "#6B21A8";
                  return theme === "dark" ? "#64748B" : "#94A3B8";
                }}
              />
            </ReactFlow>
          )}
        </main>

        {selectedNode ? (
          <Inspector
            node={selectedNode}
            trace={trace}
            traceDirection={traceDirection}
            onTraceDirectionChange={setTraceDirection}
            onSelectNode={selectAndCenter}
            onClose={() => setSelectedId(null)}
          />
        ) : null}
      </div>
    </div>
  );
}

export function App() {
  return (
    <ReactFlowProvider>
      <StudioInner />
    </ReactFlowProvider>
  );
}

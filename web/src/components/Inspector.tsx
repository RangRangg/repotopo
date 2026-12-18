import type { GraphNode, TraceDirection, TraceResult } from "../../../src/types";

interface InspectorProps {
  node: GraphNode;
  trace: TraceResult | null;
  traceDirection: TraceDirection;
  onTraceDirectionChange: (dir: TraceDirection) => void;
  onSelectNode: (id: string) => void;
  onClose: () => void;
}

export function Inspector({
  node,
  trace,
  traceDirection,
  onTraceDirectionChange,
  onSelectNode,
  onClose,
}: InspectorProps) {
  return (
    <aside className="inspector" aria-label="Component and trace inspector">
      <div className="inspector-head">
        <div style={{ minWidth: 0 }}>
          <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap" }}>
            <span
              className={`tag ${
                node.kind === "endpoint"
                  ? "tag-api"
                  : node.kind === "datastore"
                    ? "tag-db"
                    : node.layer === "entry"
                      ? "tag-entry"
                      : "tag-neutral"
              }`}
            >
              {node.layer.toUpperCase()}
            </span>
            {node.language ? (
              <span className="tag tag-neutral">{node.language.toUpperCase()}</span>
            ) : null}
            {node.diff !== "unchanged" ? (
              <span className={`tag tag-${node.diff}`}>{node.diff.toUpperCase()}</span>
            ) : null}
          </div>
          <h2>{node.label}</h2>
        </div>
        <button type="button" className="btn btn-ghost" onClick={onClose}>
          Close
        </button>
      </div>

      <div className="inspector-body">
        <div className="insp-section">
          <h3>TRACE DIRECTION</h3>
          <div className="chip-grid" role="group" aria-label="Trace direction">
            {(["downstream", "upstream", "both"] as TraceDirection[]).map((dir) => (
              <button
                key={dir}
                type="button"
                className="chip-btn"
                aria-pressed={traceDirection === dir}
                onClick={() => onTraceDirectionChange(dir)}
              >
                {dir}
              </button>
            ))}
          </div>
        </div>

        <div className="stat-strip">
          <div className="stat-cell">
            <div className="stat-label">Fan-in / out</div>
            <div className="stat-value">
              {node.fanIn} / {node.fanOut}
            </div>
          </div>
          <div className="stat-cell">
            <div className="stat-label">Trace reach</div>
            <div className="stat-value">{trace ? trace.nodeIds.length : 1} nodes</div>
          </div>
          <div className="stat-cell">
            <div className="stat-label">Lines</div>
            <div className="stat-value">{node.lines ?? "-"}</div>
          </div>
          <div className="stat-cell">
            <div className="stat-label">Symbols</div>
            <div className="stat-value">{node.symbols.length}</div>
          </div>
        </div>

        {node.filePath ? (
          <div className="insp-section">
            <h3>SOURCE PATH</h3>
            <div className="mono" style={{ fontSize: "0.8rem", wordBreak: "break-all" }}>
              {node.filePath}
            </div>
          </div>
        ) : null}

        {trace ? (
          <>
            <div className="insp-section">
              <h3>TOUCHED API ENDPOINTS ({trace.endpoints.length})</h3>
              {trace.endpoints.length === 0 ? (
                <div style={{ fontSize: "0.82rem", color: "var(--ink-muted)" }}>
                  No API endpoints in this trace direction.
                </div>
              ) : (
                <div className="jump-list">
                  {trace.endpoints.map((ep) => (
                    <button
                      key={ep.id}
                      type="button"
                      className="jump-btn"
                      onClick={() => onSelectNode(ep.id)}
                    >
                      <span>{ep.label}</span>
                      <span className="tag tag-api">API</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="insp-section">
              <h3>TOUCHED DATASTORES ({trace.datastores.length})</h3>
              {trace.datastores.length === 0 ? (
                <div style={{ fontSize: "0.82rem", color: "var(--ink-muted)" }}>
                  No database tables or stores reached in this direction.
                </div>
              ) : (
                <div className="jump-list">
                  {trace.datastores.map((db) => (
                    <button
                      key={db.id}
                      type="button"
                      className="jump-btn"
                      onClick={() => onSelectNode(db.id)}
                    >
                      <span>{db.label}</span>
                      <span className="tag tag-db">DATA</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="insp-section">
              <h3>CONNECTED MODULES ({trace.modules.length})</h3>
              <div className="jump-list">
                {trace.modules.slice(0, 20).map((mod) => (
                  <button
                    key={mod.id}
                    type="button"
                    className="jump-btn"
                    onClick={() => onSelectNode(mod.id)}
                  >
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
                      {mod.filePath ?? mod.label}
                    </span>
                    {mod.diff !== "unchanged" ? (
                      <span className={`tag tag-${mod.diff}`}>{mod.diff.toUpperCase()}</span>
                    ) : null}
                  </button>
                ))}
              </div>
            </div>
          </>
        ) : null}

        {node.symbols.length > 0 ? (
          <div className="insp-section">
            <h3>EXTRACTED AST SYMBOLS ({node.symbols.length})</h3>
            <div>
              {node.symbols.slice(0, 30).map((sym, idx) => (
                <div key={`${sym.name}-${sym.line}-${idx}`} className="symbol-row">
                  <span>
                    <strong style={{ color: sym.exported ? "var(--ink)" : "var(--ink-muted)" }}>
                      {sym.name}
                    </strong>{" "}
                    <span style={{ color: "var(--ink-muted)" }}>{sym.kind}</span>
                  </span>
                  <span style={{ color: "var(--ink-muted)" }}>L{sym.line}</span>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {node.routes.length > 0 ? (
          <div className="insp-section">
            <h3>DECLARED ROUTES ({node.routes.length})</h3>
            {node.routes.map((r, idx) => (
              <div key={`${r.method}-${r.path}-${idx}`} className="symbol-row">
                <span>
                  {r.method} {r.path}
                </span>
                <span style={{ color: "var(--ink-muted)" }}>L{r.line}</span>
              </div>
            ))}
          </div>
        ) : null}

        {node.queries.length > 0 ? (
          <div className="insp-section">
            <h3>DATASTORE QUERIES ({node.queries.length})</h3>
            {node.queries.map((q, idx) => (
              <div key={`${q.table}-${q.line}-${idx}`} className="symbol-row">
                <span>
                  {q.table} ({q.operation}, {q.source})
                </span>
                <span style={{ color: "var(--ink-muted)" }}>L{q.line}</span>
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </aside>
  );
}

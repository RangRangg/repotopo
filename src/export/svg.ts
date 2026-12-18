import type { ArchGraph, ArchLayer, DiffStatus, GraphNode, LayoutResult } from "../types.js";

export type SvgTheme = "light" | "dark";

export interface SvgRenderOptions {
  theme?: SvgTheme;
  width?: number;
  height?: number;
  title?: string;
  subtitle?: string;
  footer?: string;
  highlightNodeIds?: Set<string>;
  highlightEdgeIds?: Set<string>;
  nodeOpacity?: (node: GraphNode) => number;
  edgeProgress?: number;
  pulseT?: number;
  headerOpacity?: number;
}

interface Palette {
  bg: string;
  surface: string;
  surfaceAlt: string;
  ink: string;
  muted: string;
  border: string;
  rule: string;
  accent: string;
  accentSoft: string;
  addedInk: string;
  addedBg: string;
  modInk: string;
  modBg: string;
  remInk: string;
  remBg: string;
  apiInk: string;
  apiBg: string;
  dbInk: string;
  dbBg: string;
}

const LIGHT: Palette = {
  bg: "#F7F4ED",
  surface: "#FFFDF9",
  surfaceAlt: "#ECE7DC",
  ink: "#14191F",
  muted: "#475261",
  border: "#646F7D",
  rule: "#D7D0C3",
  accent: "#1D4ED8",
  accentSoft: "#DBEAFE",
  addedInk: "#166534",
  addedBg: "#DCFCE7",
  modInk: "#854D0E",
  modBg: "#FEF3C7",
  remInk: "#991B1B",
  remBg: "#FEE2E2",
  apiInk: "#1E40AF",
  apiBg: "#DBEAFE",
  dbInk: "#6B21A8",
  dbBg: "#F3E8FF",
};

const DARK: Palette = {
  bg: "#11161D",
  surface: "#18202A",
  surfaceAlt: "#202A37",
  ink: "#EDF2F7",
  muted: "#A0AEC0",
  border: "#7B8A9E",
  rule: "#2B3748",
  accent: "#60A5FA",
  accentSoft: "#1E3354",
  addedInk: "#86EFAC",
  addedBg: "#132E20",
  modInk: "#FCD34D",
  modBg: "#33260D",
  remInk: "#FCA5A5",
  remBg: "#3B1818",
  apiInk: "#93C5FD",
  apiBg: "#162A45",
  dbInk: "#D8B4FE",
  dbBg: "#2B1940",
};

const SANS = "Segoe UI, IBM Plex Sans, DejaVu Sans, Arial, sans-serif";
const MONO = "Consolas, IBM Plex Mono, DejaVu Sans Mono, monospace";

export function renderArchitectureSvg(
  graph: ArchGraph,
  layout: LayoutResult,
  options: SvgRenderOptions = {},
): string {
  const pal = options.theme === "dark" ? DARK : LIGHT;
  const headerH = 86;
  const footerH = 44;
  const pad = 28;

  const naturalW = Math.max(960, layout.width + pad * 2);
  const naturalH = Math.max(580, layout.height + headerH + footerH + pad * 2);
  const canvasW = options.width ?? naturalW;
  const canvasH = options.height ?? naturalH;

  const innerW = canvasW - pad * 2;
  const innerH = canvasH - headerH - footerH - pad * 2;
  const scale = Math.min(innerW / Math.max(1, layout.width), innerH / Math.max(1, layout.height), 1.35);
  const offsetX = Math.round(pad + (innerW - layout.width * scale) / 2);
  const offsetY = Math.round(headerH + pad + (innerH - layout.height * scale) / 2);

  const title = options.title ?? `${graph.repoName} architecture map`;
  const langList = Object.entries(graph.stats.languages)
    .map(([k, v]) => `${k.toUpperCase()}:${v}`)
    .join("  ");
  const subtitle =
    options.subtitle ??
    `${graph.stats.totalFiles} files  |  ${graph.stats.totalNodes} nodes  |  ${graph.stats.totalEdges} edges  |  ${graph.stats.endpointCount} endpoints  |  ${graph.stats.datastoreCount} datastores${langList ? "  |  " + langList : ""}`;
  const footer =
    options.footer ??
    (graph.diff
      ? `PR diff ${graph.diff.baseRef} -> ${graph.diff.headRef}  (+${graph.diff.addedNodes} / ~${graph.diff.modifiedNodes} / -${graph.diff.removedNodes})  |  repotopo`
      : `Generated locally by repotopo  |  ${graph.stats.scanMs} ms AST scan`);

  const hasHighlight = Boolean(options.highlightNodeIds && options.highlightNodeIds.size > 0);
  const headerOp = options.headerOpacity ?? 1;
  const edgeReveal = options.edgeProgress ?? 1;

  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${canvasW}" height="${canvasH}" viewBox="0 0 ${canvasW} ${canvasH}">`,
    `<defs>`,
    `<marker id="arrow-base" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="${pal.border}"/></marker>`,
    `<marker id="arrow-accent" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="${pal.accent}"/></marker>`,
    `<marker id="arrow-added" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="${pal.addedInk}"/></marker>`,
    `<marker id="arrow-removed" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="${pal.remInk}"/></marker>`,
    `</defs>`,
    `<rect width="${canvasW}" height="${canvasH}" fill="${pal.bg}"/>`,
    `<rect x="0" y="0" width="${canvasW}" height="4" fill="${pal.accent}"/>`,
    `<g opacity="${headerOp.toFixed(3)}">`,
    `<rect x="0" y="4" width="${canvasW}" height="${headerH - 4}" fill="${pal.surface}"/>`,
    `<line x1="0" y1="${headerH}" x2="${canvasW}" y2="${headerH}" stroke="${pal.rule}" stroke-width="1"/>`,
    `<text x="${pad}" y="38" font-family="${SANS}" font-size="22" font-weight="700" fill="${pal.ink}">${esc(title)}</text>`,
    `<text x="${pad}" y="64" font-family="${MONO}" font-size="13" fill="${pal.muted}">${esc(subtitle)}</text>`,
    `</g>`,
  ];

  parts.push(`<g transform="translate(${offsetX} ${offsetY}) scale(${scale.toFixed(4)})">`);

  // Edges rendered first so node plates sit cleanly on top.
  for (const edge of graph.edges) {
    const route = layout.edges[edge.id];
    const pts = route?.points ?? fallbackEdgePoints(layout, edge.source, edge.target);
    if (pts.length < 2) continue;

    const active = options.highlightEdgeIds?.has(edge.id) ?? false;
    const baseOp = hasHighlight ? (active ? 1 : 0.16) : 0.85;
    const op = baseOp * Math.max(0, Math.min(1, edgeReveal));
    if (op <= 0.01) continue;

    let stroke = pal.border;
    let marker = "url(#arrow-base)";
    let strokeW = 1.6;
    let dash = edge.kind === "queries" ? "5 4" : "";

    if (active) {
      stroke = pal.accent;
      marker = "url(#arrow-accent)";
      strokeW = 2.6;
    } else if (edge.diff === "added") {
      stroke = pal.addedInk;
      marker = "url(#arrow-added)";
      strokeW = 2.2;
    } else if (edge.diff === "removed") {
      stroke = pal.remInk;
      marker = "url(#arrow-removed)";
      dash = "6 4";
    }

    const d = pts.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x} ${p.y}`).join(" ");
    const len = polylineLength(pts);
    const dashAttr =
      edgeReveal < 0.999
        ? ` stroke-dasharray="${len.toFixed(1)}" stroke-dashoffset="${(len * (1 - edgeReveal)).toFixed(1)}"`
        : dash
          ? ` stroke-dasharray="${dash}"`
          : "";

    parts.push(
      `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${strokeW}" opacity="${op.toFixed(3)}" marker-end="${marker}"${dashAttr}/>`,
    );

    // Animated traveling signal dot along active trace/diff edges during launch film spotlight.
    if (active && typeof options.pulseT === "number") {
      const pt = pointAlongPolyline(pts, options.pulseT);
      if (pt) {
        parts.push(
          `<circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="4.5" fill="${pal.accent}"/>`,
        );
      }
    }
  }

  for (const node of graph.nodes) {
    const pos = layout.nodes[node.id];
    if (!pos) continue;
    const animOp = options.nodeOpacity ? options.nodeOpacity(node) : 1;
    if (animOp <= 0.01) continue;

    const active = options.highlightNodeIds?.has(node.id) ?? false;
    const op = animOp * (hasHighlight ? (active ? 1 : 0.24) : 1);

    const badgeColors = nodeBadgeColors(node, pal);
    const stroke = active
      ? pal.accent
      : diffBorderColor(node.diff, pal) ?? (node.kind === "endpoint" ? pal.apiInk : node.kind === "datastore" ? pal.dbInk : pal.border);
    const strokeW = active || node.diff !== "unchanged" ? 2.2 : 1.25;
    const strokeDash = node.diff === "removed" ? ' stroke-dasharray="6 3"' : "";
    const topBarColor =
      diffBorderColor(node.diff, pal) ??
      (node.kind === "endpoint" ? pal.apiInk : node.kind === "datastore" ? pal.dbInk : pal.accent);

    parts.push(`<g transform="translate(${pos.x} ${pos.y})" opacity="${op.toFixed(3)}">`);
    parts.push(
      `<rect width="${pos.width}" height="${pos.height}" rx="4" fill="${pal.surface}" stroke="${stroke}" stroke-width="${strokeW}"${strokeDash}/>`,
    );
    parts.push(`<rect x="1" y="1" width="${pos.width - 2}" height="3" fill="${topBarColor}"/>`);

    // Header band
    parts.push(`<rect x="1" y="4" width="${pos.width - 2}" height="24" fill="${pal.surfaceAlt}"/>`);
    parts.push(`<line x1="1" y1="28" x2="${pos.width - 1}" y2="28" stroke="${pal.rule}" stroke-width="1"/>`);

    // Layer badge
    const layerTag = layerShortLabel(node.layer);
    const tagW = layerTag.length * 7 + 12;
    parts.push(`<rect x="8" y="8" width="${tagW}" height="16" rx="2" fill="${badgeColors.bg}"/>`);
    parts.push(
      `<text x="${8 + tagW / 2}" y="19.5" text-anchor="middle" font-family="${MONO}" font-size="10" font-weight="700" fill="${badgeColors.ink}">${layerTag}</text>`,
    );

    // Optional diff or language tag on right side of node header
    const rightTag =
      node.diff !== "unchanged"
        ? { text: node.diff.toUpperCase(), ...diffTagColors(node.diff, pal) }
        : node.language
          ? { text: node.language.toUpperCase(), bg: pal.surface, ink: pal.muted }
          : null;
    if (rightTag) {
      const rw = rightTag.text.length * 6.5 + 10;
      const rx = pos.width - rw - 8;
      parts.push(`<rect x="${rx}" y="8" width="${rw}" height="16" rx="2" fill="${rightTag.bg}"/>`);
      parts.push(
        `<text x="${rx + rw / 2}" y="19.5" text-anchor="middle" font-family="${MONO}" font-size="10" font-weight="700" fill="${rightTag.ink}">${rightTag.text}</text>`,
      );
    }

    const maxChars = Math.max(14, Math.floor((pos.width - 20) / 7.8));
    parts.push(
      `<text x="10" y="48" font-family="${MONO}" font-size="12.5" font-weight="700" fill="${pal.ink}">${esc(truncate(node.label, maxChars))}</text>`,
    );

    if (pos.height >= 78) {
      const meta =
        node.kind === "file"
          ? `${truncate(node.sublabel || "root", Math.max(12, maxChars - 10))}  |  ${node.symbols.length} sym`
          : truncate(node.sublabel || "", maxChars);
      parts.push(
        `<text x="10" y="68" font-family="${MONO}" font-size="10.5" fill="${pal.muted}">${esc(meta)}</text>`,
      );
    } else if (node.sublabel) {
      parts.push(
        `<text x="10" y="60" font-family="${MONO}" font-size="10" fill="${pal.muted}">${esc(truncate(node.sublabel, maxChars))}</text>`,
      );
    }

    parts.push("</g>");
  }

  parts.push("</g>");

  // Footer band
  const footerY = canvasH - footerH;
  parts.push(`<rect x="0" y="${footerY}" width="${canvasW}" height="${footerH}" fill="${pal.surface}"/>`);
  parts.push(`<line x1="0" y1="${footerY}" x2="${canvasW}" y2="${footerY}" stroke="${pal.rule}" stroke-width="1"/>`);
  parts.push(
    `<text x="${pad}" y="${footerY + 27}" font-family="${MONO}" font-size="12.5" fill="${pal.muted}">${esc(footer)}</text>`,
  );

  parts.push("</svg>");
  return parts.join("");
}

function layerShortLabel(layer: ArchLayer): string {
  switch (layer) {
    case "api":
      return "API";
    case "entry":
      return "ENTRY";
    case "service":
      return "SERVICE";
    case "data":
      return "DATA";
    default:
      return "MODULE";
  }
}

function nodeBadgeColors(node: GraphNode, pal: Palette): { bg: string; ink: string } {
  if (node.kind === "endpoint") return { bg: pal.apiBg, ink: pal.apiInk };
  if (node.kind === "datastore") return { bg: pal.dbBg, ink: pal.dbInk };
  if (node.layer === "entry") return { bg: pal.accentSoft, ink: pal.accent };
  return { bg: pal.surface, ink: pal.muted };
}

function diffBorderColor(diff: DiffStatus, pal: Palette): string | null {
  if (diff === "added") return pal.addedInk;
  if (diff === "modified") return pal.modInk;
  if (diff === "removed") return pal.remInk;
  return null;
}

function diffTagColors(diff: DiffStatus, pal: Palette): { bg: string; ink: string } {
  if (diff === "added") return { bg: pal.addedBg, ink: pal.addedInk };
  if (diff === "modified") return { bg: pal.modBg, ink: pal.modInk };
  return { bg: pal.remBg, ink: pal.remInk };
}

function fallbackEdgePoints(
  layout: LayoutResult,
  sourceId: string,
  targetId: string,
): Array<{ x: number; y: number }> {
  const s = layout.nodes[sourceId];
  const t = layout.nodes[targetId];
  if (!s || !t) return [];
  return [
    { x: s.x + s.width, y: s.y + s.height / 2 },
    { x: t.x, y: t.y + t.height / 2 },
  ];
}

function polylineLength(pts: Array<{ x: number; y: number }>): number {
  let sum = 0;
  for (let i = 1; i < pts.length; i += 1) {
    sum += Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.y - pts[i - 1]!.y);
  }
  return Math.max(1, sum);
}

function pointAlongPolyline(
  pts: Array<{ x: number; y: number }>,
  t: number,
): { x: number; y: number } | null {
  if (pts.length < 2) return null;
  const clamped = ((t % 1) + 1) % 1;
  const total = polylineLength(pts);
  let target = clamped * total;
  for (let i = 1; i < pts.length; i += 1) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    const seg = Math.hypot(b.x - a.x, b.y - a.y);
    if (target <= seg || i === pts.length - 1) {
      const f = seg > 0 ? target / seg : 0;
      return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
    }
    target -= seg;
  }
  return pts[pts.length - 1]!;
}

function truncate(s: string, max: number): string {
  if (s.length <= max) return s;
  return `${s.slice(0, Math.max(1, max - 3))}...`;
}

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { initWasm, Resvg } from "@resvg/resvg-wasm";
import type { ArchGraph, ArchLayer, LayoutResult } from "../types.js";
import { pickSpotlightOrigin, traceFromNode } from "../graph/trace.js";
import { renderArchitectureSvg, type SvgTheme } from "./svg.js";

const require = createRequire(import.meta.url);

let resvgReady: Promise<void> | null = null;
let cachedFontConfig: {
  buffers: Uint8Array[];
  sansFamily: string;
  monoFamily: string;
} | null = null;

export interface FilmOptions {
  outputPath: string;
  format?: "mp4" | "gif";
  theme?: SvgTheme;
  aspect?: "16:9" | "9:16";
  fps?: number;
  durationSec?: number;
}

export interface FilmResult {
  outputPath: string;
  width: number;
  height: number;
  fps: number;
  frames: number;
  durationSec: number;
}

const LAYER_STAGGER: Record<ArchLayer, number> = {
  api: 0.0,
  entry: 0.2,
  service: 0.4,
  module: 0.62,
  data: 0.82,
};

export function hasFfmpeg(): boolean {
  const probe = spawnSync("ffmpeg", ["-version"], { stdio: "ignore" });
  return probe.status === 0;
}

async function ensureResvg(): Promise<void> {
  if (!resvgReady) {
    const wasmPath = require.resolve("@resvg/resvg-wasm/index_bg.wasm");
    resvgReady = initWasm(readFileSync(wasmPath));
  }
  await resvgReady;
}

function loadFontBuffers(): {
  buffers: Uint8Array[];
  sansFamily: string;
  monoFamily: string;
} {
  if (cachedFontConfig) return cachedFontConfig;

  const fontSets: Array<{ sansFamily: string; monoFamily: string; paths: string[] }> = [
    {
      sansFamily: "Segoe UI",
      monoFamily: "Consolas",
      paths: [
        "C:\\Windows\\Fonts\\segoeui.ttf",
        "C:\\Windows\\Fonts\\segoeuib.ttf",
        "C:\\Windows\\Fonts\\consola.ttf",
        "C:\\Windows\\Fonts\\consolab.ttf",
      ],
    },
    {
      sansFamily: "Arial",
      monoFamily: "Courier New",
      paths: [
        "/System/Library/Fonts/Supplemental/Arial.ttf",
        "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
        "/System/Library/Fonts/Supplemental/Courier New.ttf",
        "/System/Library/Fonts/Supplemental/Courier New Bold.ttf",
      ],
    },
    {
      sansFamily: "DejaVu Sans",
      monoFamily: "DejaVu Sans Mono",
      paths: [
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf",
      ],
    },
    {
      sansFamily: "Liberation Sans",
      monoFamily: "Liberation Mono",
      paths: [
        "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationMono-Regular.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationMono-Bold.ttf",
      ],
    },
  ];

  // @resvg/resvg-wasm has no direct filesystem access, so read TTF bytes into memory buffers.
  for (const set of fontSets) {
    const found = set.paths.filter((p) => existsSync(p));
    if (found.length > 0) {
      cachedFontConfig = {
        buffers: found.map((p) => new Uint8Array(readFileSync(p))),
        sansFamily: set.sansFamily,
        monoFamily: set.monoFamily,
      };
      return cachedFontConfig;
    }
  }

  cachedFontConfig = { buffers: [], sansFamily: "sans-serif", monoFamily: "monospace" };
  return cachedFontConfig;
}

export async function renderLaunchFilm(
  graph: ArchGraph,
  layout: LayoutResult,
  options: FilmOptions,
): Promise<FilmResult> {
  if (!hasFfmpeg()) {
    throw new Error(
      "ffmpeg was not found on PATH. Install ffmpeg to render MP4/GIF architecture launch films.",
    );
  }
  await ensureResvg();

  const format = options.format ?? (options.outputPath.endsWith(".gif") ? "gif" : "mp4");
  const aspect = options.aspect ?? "16:9";
  const width = aspect === "9:16" ? 1080 : 1280;
  const height = aspect === "9:16" ? 1920 : 720;
  const fps = options.fps ?? (format === "gif" ? 15 : 30);
  const durationSec = Math.max(3, Math.min(20, options.durationSec ?? 7));
  const totalFrames = Math.round(fps * durationSec);
  const theme = options.theme ?? "light";
  const fonts = loadFontBuffers();

  // Pick spotlight set: PR diff blast radius if available, otherwise top API/entry trace path.
  const spotlightNodes = new Set<string>();
  const spotlightEdges = new Set<string>();
  let spotlightCaption = "Full architecture overview";

  const changed = graph.nodes.filter((n) => n.diff !== "unchanged");
  if (graph.diff && changed.length > 0) {
    for (const n of changed) {
      spotlightNodes.add(n.id);
      const tr = traceFromNode(graph, n.id, "both");
      if (tr) {
        for (const id of tr.nodeIds) spotlightNodes.add(id);
        for (const eid of tr.edgeIds) spotlightEdges.add(eid);
      }
    }
    spotlightCaption = `PR diff blast radius (+${graph.diff.addedNodes} / ~${graph.diff.modifiedNodes} / -${graph.diff.removedNodes})`;
  } else {
    const origin = pickSpotlightOrigin(graph);
    if (origin) {
      const tr = traceFromNode(graph, origin, "downstream");
      if (tr) {
        for (const id of tr.nodeIds) spotlightNodes.add(id);
        for (const eid of tr.edgeIds) spotlightEdges.add(eid);
        const originNode = graph.nodes.find((n) => n.id === origin);
        spotlightCaption = `Trace spotlight: ${originNode?.label ?? origin} (${tr.nodeIds.length} nodes, ${tr.datastores.length} datastore(s))`;
      }
    }
  }

  const ffArgs =
    format === "gif"
      ? [
          "-y",
          "-f",
          "rawvideo",
          "-pix_fmt",
          "rgba",
          "-s",
          `${width}x${height}`,
          "-r",
          String(fps),
          "-i",
          "pipe:0",
          "-vf",
          "split[s0][s1];[s0]palettegen=max_colors=128[p];[s1][p]paletteuse=dither=bayer",
          options.outputPath,
        ]
      : [
          "-y",
          "-f",
          "rawvideo",
          "-pix_fmt",
          "rgba",
          "-s",
          `${width}x${height}`,
          "-r",
          String(fps),
          "-i",
          "pipe:0",
          "-c:v",
          "libx264",
          "-preset",
          "medium",
          "-crf",
          "20",
          "-pix_fmt",
          "yuv420p",
          "-movflags",
          "+faststart",
          options.outputPath,
        ];

  const ff = spawn("ffmpeg", ffArgs, { stdio: ["pipe", "ignore", "pipe"] });
  let stderr = "";
  ff.stderr.on("data", (chunk: Buffer) => {
    stderr += chunk.toString("utf8");
  });

  const done = new Promise<void>((resolve, reject) => {
    ff.on("error", reject);
    ff.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg exited with code ${code}: ${stderr.slice(-400)}`));
    });
  });

  for (let frame = 0; frame < totalFrames; frame += 1) {
    const p = frame / Math.max(1, totalFrames - 1);
    const headerOpacity = easeOut(clamp01(p / 0.14));
    const revealPhase = clamp01((p - 0.1) / 0.44);
    const edgeProgress = easeOut(clamp01((p - 0.28) / 0.3));
    const inSpotlight = p >= 0.56 && p < 0.86 && spotlightNodes.size > 0;
    const pulseT = inSpotlight ? ((p - 0.56) / 0.3) * 2.2 : undefined;

    const svg = renderArchitectureSvg(graph, layout, {
      theme,
      width,
      height,
      headerOpacity,
      edgeProgress,
      pulseT,
      highlightNodeIds: inSpotlight ? spotlightNodes : undefined,
      highlightEdgeIds: inSpotlight ? spotlightEdges : undefined,
      footer: inSpotlight ? spotlightCaption : undefined,
      nodeOpacity: (node) => {
        const startAt = LAYER_STAGGER[node.layer] * 0.65;
        return easeOut(clamp01((revealPhase - startAt) / 0.35));
      },
    });

    const resvg = new Resvg(svg, {
      fitTo: { mode: "width", value: width },
      font: {
        fontBuffers: fonts.buffers,
        defaultFontFamily: fonts.sansFamily,
        sansSerifFamily: fonts.sansFamily,
        monospaceFamily: fonts.monoFamily,
      },
    });
    const rendered = resvg.render();
    const rgba = Buffer.from(rendered.pixels);
    rendered.free();
    resvg.free();

    if (!ff.stdin.write(rgba)) {
      await new Promise<void>((resolve) => ff.stdin.once("drain", resolve));
    }
  }

  ff.stdin.end();
  await done;

  return {
    outputPath: options.outputPath,
    width,
    height,
    fps,
    frames: totalFrames,
    durationSec,
  };
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function easeOut(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

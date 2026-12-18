import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ArchGraph } from "../types.js";

export function resolveWebIndexHtmlPath(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, "../web/index.html"),
    path.resolve(here, "../../dist/web/index.html"),
  ];
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  throw new Error(
    "Built interactive studio bundle not found at dist/web/index.html. Run `npm run build` first.",
  );
}

export function exportStandaloneHtml(graph: ArchGraph): string {
  const template = readFileSync(resolveWebIndexHtmlPath(), "utf8");
  // Escape closing script tags and HTML comment openers so repo text cannot break script parsing.
  const safeJson = JSON.stringify(graph)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
  const bootstrap = `<script>window.__REPOTOPO_GRAPH__=${safeJson};</script>`;
  if (template.includes("</head>")) {
    return template.replace("</head>", `${bootstrap}\n</head>`);
  }
  return `${bootstrap}\n${template}`;
}

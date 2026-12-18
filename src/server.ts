import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import type { ArchGraph } from "./types.js";
import { exportStandaloneHtml, resolveWebIndexHtmlPath } from "./export/html.js";
import { exportMermaid } from "./export/mermaid.js";
import { renderArchitectureSvg } from "./export/svg.js";
import { computeElkLayout } from "./layout/elk.js";

export interface StudioServerOptions {
  port?: number;
  host?: string;
}

export interface RunningStudioServer {
  url: string;
  port: number;
  close: () => Promise<void>;
}

function isLoopbackOrigin(origin: string | undefined): boolean {
  if (!origin) return true;
  try {
    const parsed = new URL(origin);
    return (
      parsed.hostname === "localhost" ||
      parsed.hostname === "127.0.0.1" ||
      parsed.hostname === "::1" ||
      parsed.hostname === "[::1]"
    );
  } catch {
    return false;
  }
}

export async function startStudioServer(
  graph: ArchGraph,
  options: StudioServerOptions = {},
): Promise<RunningStudioServer> {
  const host = options.host ?? "127.0.0.1";
  const requestedPort = options.port ?? 0;
  const htmlTemplate = readFileSync(resolveWebIndexHtmlPath(), "utf8");
  const graphJson = JSON.stringify(graph);

  const server = http.createServer(async (req, res) => {
    const origin = req.headers.origin;
    if (origin && !isLoopbackOrigin(origin)) {
      res.writeHead(403, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: "Cross-origin requests are blocked in loopback mode." }));
      return;
    }

    const url = new URL(req.url ?? "/", `http://${host}`);

    if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(htmlTemplate);
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/graph") {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(graphJson);
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/export/mermaid") {
      const mmd = exportMermaid(graph, { diffOnly: url.searchParams.get("diffOnly") === "1" });
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
      res.end(mmd);
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/export/svg") {
      const theme = url.searchParams.get("theme") === "dark" ? "dark" : "light";
      const layout = await computeElkLayout(graph, "RIGHT");
      const svg = renderArchitectureSvg(graph, layout, { theme });
      res.writeHead(200, { "Content-Type": "image/svg+xml; charset=utf-8" });
      res.end(svg);
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/export/html") {
      const html = exportStandaloneHtml(graph);
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Disposition": `attachment; filename="${graph.repoName}-architecture.html"`,
      });
      res.end(html);
      return;
    }

    res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ error: "Not found" }));
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(requestedPort, host, () => resolve());
  });

  const addr = server.address() as AddressInfo;
  const url = `http://${host}:${addr.port}`;

  return {
    url,
    port: addr.port,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

export function openInBrowser(url: string): void {
  try {
    if (process.platform === "win32") {
      spawn("cmd", ["/c", "start", "", url], { detached: true, stdio: "ignore" }).unref();
    } else if (process.platform === "darwin") {
      spawn("open", [url], { detached: true, stdio: "ignore" }).unref();
    } else {
      spawn("xdg-open", [url], { detached: true, stdio: "ignore" }).unref();
    }
  } catch {
    // Headless environments without a browser launcher still print the loopback URL.
  }
}

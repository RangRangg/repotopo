import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { hasFfmpeg, renderLaunchFilm } from "../src/export/film.js";
import { exportStandaloneHtml } from "../src/export/html.js";
import { exportMermaid, formatPrCommentMarkdown } from "../src/export/mermaid.js";
import { renderArchitectureSvg } from "../src/export/svg.js";
import { buildGraphFromSources, scanRepository } from "../src/graph/builder.js";
import { diffRepository } from "../src/graph/diff.js";
import { findNodeByQuery, traceFromNode } from "../src/graph/trace.js";
import { computeElkLayout } from "../src/layout/elk.js";
import { extractFile } from "../src/parser/extract.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterAll(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("multi-language web-tree-sitter AST extraction", () => {
  it("extracts TypeScript routes, imports, symbols, and Prisma/SQL queries", async () => {
    const src = `
      import { createOrder } from "./services/orders.js";
      export interface OrderInput { sku: string; }
      export function registerRoutes(app: any) {
        app.post("/api/orders", createOrder);
      }
      export async function loadRecent(prisma: any) {
        return prisma.orders.findMany({ take: 10 });
      }
    `;
    const parsed = await extractFile("src/routes/orders.ts", "ts", src);
    expect(parsed.imports.map((i) => i.specifier)).toContain("./services/orders.js");
    expect(parsed.symbols.map((s) => s.name)).toEqual(
      expect.arrayContaining(["OrderInput", "registerRoutes", "loadRecent"]),
    );
    expect(parsed.routes).toEqual(
      expect.arrayContaining([expect.objectContaining({ method: "POST", path: "/api/orders" })]),
    );
    expect(parsed.queries).toEqual(
      expect.arrayContaining([expect.objectContaining({ table: "orders", operation: "read" })]),
    );
  });

  it("extracts Python FastAPI routes, relative imports, and SQL tables", async () => {
    const src = `
from .db import fetch_rows

@app.get("/v1/invoices")
def list_invoices():
    return fetch_rows("SELECT id FROM invoices JOIN customers ON customers.id = invoices.customer_id")
`;
    const parsed = await extractFile("api/invoices.py", "py", src);
    expect(parsed.imports[0]?.specifier).toBe(".db");
    expect(parsed.routes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ method: "GET", path: "/v1/invoices", handler: "list_invoices" }),
      ]),
    );
    expect(parsed.queries.map((q) => q.table)).toEqual(
      expect.arrayContaining(["invoices", "customers"]),
    );
  });

  it("extracts Go handlers and Rust Axum routes plus redb tables", async () => {
    const goSrc = `
package main
import "net/http"
func Start(mux *http.ServeMux) {
  mux.HandleFunc("/healthz", HealthHandler)
}
func HealthHandler(w http.ResponseWriter, r *http.Request) {}
`;
    const goParsed = await extractFile("cmd/api/main.go", "go", goSrc);
    expect(goParsed.routes).toEqual(
      expect.arrayContaining([expect.objectContaining({ path: "/healthz" })]),
    );
    expect(goParsed.symbols.filter((s) => s.exported).map((s) => s.name)).toEqual(
      expect.arrayContaining(["Start", "HealthHandler"]),
    );

    const rustSrc = `
use crate::store;
const TRACES: TableDefinition<u64, &str> = TableDefinition::new("traces");
pub fn build_router(r: Router) -> Router {
    r.route("/api/traces", get(list_traces))
}
pub fn list_traces() {}
`;
    const rsParsed = await extractFile("src/server.rs", "rs", rustSrc);
    expect(rsParsed.routes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ method: "GET", path: "/api/traces", handler: "list_traces" }),
      ]),
    );
    expect(rsParsed.queries).toEqual(
      expect.arrayContaining([expect.objectContaining({ table: "traces", source: "redb" })]),
    );
  });
});

describe("graph builder, trace mode, and cycle detection", () => {
  it("connects API endpoints through service modules to database tables and traces downstream", async () => {
    const sources = new Map<string, string>([
      [
        "src/routes/checkout.ts",
        `
        import { processOrder } from "../services/orderService.js";
        export function mount(app: any) {
          app.post("/api/checkout", processOrder);
        }
        `,
      ],
      [
        "src/services/orderService.ts",
        `
        import { insertOrder } from "../db/ordersRepo.js";
        export function processOrder(req: any) {
          return insertOrder(req.body);
        }
        `,
      ],
      [
        "src/db/ordersRepo.ts",
        `
        export function insertOrder(data: any) {
          return db.query("INSERT INTO orders (id) VALUES ($1)", [data.id]);
        }
        `,
      ],
      ["src/cycleA.ts", `import { b } from "./cycleB.js"; export const a = () => b();`],
      ["src/cycleB.ts", `import { a } from "./cycleA.js"; export const b = () => a();`],
    ]);

    const graph = await buildGraphFromSources("shop-demo", "/shop-demo", sources);
    expect(graph.stats.endpointCount).toBe(1);
    expect(graph.stats.datastoreCount).toBe(1);
    expect(graph.cycles.length).toBe(1);

    const endpoint = findNodeByQuery(graph, "/api/checkout");
    expect(endpoint).not.toBeNull();
    const tr = traceFromNode(graph, endpoint!.id, "downstream");
    expect(tr).not.toBeNull();
    expect(tr!.modules.map((m) => m.filePath)).toEqual(
      expect.arrayContaining([
        "src/routes/checkout.ts",
        "src/services/orderService.ts",
        "src/db/ordersRepo.ts",
      ]),
    );
    expect(tr!.datastores.map((d) => d.label)).toContain("orders");
  });
});

describe("git PR diff engine and exporters", () => {
  it("marks added, modified, and removed nodes and generates PR Markdown, SVG, HTML, and MP4", async () => {
    const repo = makeTempDir("repotopo-git-");
    const runGit = (args: string[]) =>
      execFileSync("git", args, { cwd: repo, stdio: "pipe", encoding: "utf8" });

    runGit(["init", "-b", "main"]);
    runGit(["config", "user.name", "Test"]);
    runGit(["config", "user.email", "test@example.com"]);

    mkdirSync(path.join(repo, "src/routes"), { recursive: true });
    mkdirSync(path.join(repo, "src/db"), { recursive: true });

    writeFileSync(
      path.join(repo, "src/routes/users.ts"),
      `import { findUsers } from "../db/users.js";\nexport function mount(app: any) { app.get("/api/users", findUsers); }\n`,
    );
    writeFileSync(
      path.join(repo, "src/db/users.ts"),
      `export function findUsers(db: any) { return db.query("SELECT * FROM users"); }\n`,
    );
    writeFileSync(path.join(repo, "src/legacy.ts"), `export const oldHelper = () => 1;\n`);

    runGit(["add", "."]);
    runGit(["commit", "-m", "initial"]);

    // Modify users.ts, add billing.ts + table, and remove legacy.ts in working tree.
    writeFileSync(
      path.join(repo, "src/db/users.ts"),
      `export function findUsers(db: any) { return db.query("SELECT id, email FROM users"); }\nexport function countUsers() { return 1; }\n`,
    );
    writeFileSync(
      path.join(repo, "src/routes/billing.ts"),
      `export function mountBilling(app: any) { app.post("/api/charge", charge); }\nexport function charge(db: any) { return db.query("INSERT INTO invoices VALUES (1)"); }\n`,
    );
    rmSync(path.join(repo, "src/legacy.ts"));

    const diffGraph = await diffRepository(repo, { baseRef: "main" });
    expect(diffGraph.diff).toBeDefined();
    expect(diffGraph.diff!.addedNodes).toBeGreaterThanOrEqual(3); // billing.ts + endpoint + invoices
    expect(diffGraph.diff!.modifiedNodes).toBeGreaterThanOrEqual(1); // db/users.ts
    expect(diffGraph.diff!.removedNodes).toBe(1); // legacy.ts
    expect(diffGraph.diff!.impactedEndpoints).toContain("GET /api/users");
    expect(diffGraph.diff!.impactedDatastores).toEqual(
      expect.arrayContaining(["users", "invoices"]),
    );

    const prMd = formatPrCommentMarkdown(diffGraph);
    expect(prMd).toContain("```mermaid");
    expect(prMd).toContain("GET /api/users");
    expect(prMd).toContain("ADDED");

    const mmd = exportMermaid(diffGraph, { diffOnly: true });
    expect(mmd).toContain("flowchart LR");
    expect(mmd).toContain("classDef added");

    const layout = await computeElkLayout(diffGraph, "RIGHT");
    const svg = renderArchitectureSvg(diffGraph, layout, { theme: "dark" });
    expect(svg.startsWith("<svg ")).toBe(true);
    expect(svg).toContain("#11161D");

    const scan = await scanRepository(repo);
    expect(scan.stats.totalFiles).toBe(3);

    // If web bundle has been built, verify standalone HTML export too.
    const distWeb = path.resolve("dist/web/index.html");
    if (existsSync(distWeb)) {
      const html = exportStandaloneHtml(diffGraph);
      expect(html).toContain("window.__REPOTOPO_GRAPH__=");
      expect(html).toContain("repotopo");
    }

    if (hasFfmpeg()) {
      const mp4Path = path.join(repo, "launch.mp4");
      const film = await renderLaunchFilm(diffGraph, layout, {
        outputPath: mp4Path,
        format: "mp4",
        durationSec: 3,
        fps: 10,
      });
      expect(film.frames).toBe(30);
      const bytes = readFileSync(mp4Path);
      expect(bytes.length).toBeGreaterThan(4000);
      expect(bytes.subarray(4, 8).toString("ascii")).toBe("ftyp");
    }
  });
});

#!/usr/bin/env node
import { writeFileSync } from "node:fs";
import path from "node:path";
import chalk from "chalk";
import { Command } from "commander";
import ora from "ora";
import { renderLaunchFilm } from "./export/film.js";
import { exportStandaloneHtml } from "./export/html.js";
import { exportMermaid, formatPrCommentMarkdown } from "./export/mermaid.js";
import { renderArchitectureSvg } from "./export/svg.js";
import { scanRepository } from "./graph/builder.js";
import { diffRepository } from "./graph/diff.js";
import { findNodeByQuery, traceFromNode } from "./graph/trace.js";
import { computeElkLayout } from "./layout/elk.js";
import { openInBrowser, startStudioServer } from "./server.js";
import type { ArchGraph, LanguageId, TraceDirection } from "./types.js";

const VERSION = "0.1.0";

function parseLangs(raw?: string): LanguageId[] | undefined {
  if (!raw) return undefined;
  const valid = new Set<LanguageId>(["ts", "tsx", "js", "jsx", "py", "go", "rs"]);
  const parsed = raw
    .split(",")
    .map((s) => s.trim().toLowerCase() as LanguageId)
    .filter((s) => valid.has(s));
  return parsed.length > 0 ? parsed : undefined;
}

async function loadGraph(
  targetPath: string,
  opts: { base?: string; head?: string; maxFiles?: string; includeTests?: boolean; lang?: string },
): Promise<ArchGraph> {
  const common = {
    maxFiles: opts.maxFiles ? Number(opts.maxFiles) : 500,
    includeTests: Boolean(opts.includeTests),
    languages: parseLangs(opts.lang),
  };
  if (opts.base) {
    return diffRepository(targetPath, { ...common, baseRef: opts.base, headRef: opts.head });
  }
  return scanRepository(targetPath, common);
}

function printSummary(graph: ArchGraph): void {
  const langs = Object.entries(graph.stats.languages)
    .map(([k, v]) => `${k}:${v}`)
    .join(", ");
  console.log(
    `${chalk.bold("repotopo")} ${chalk.dim(VERSION)}  ${chalk.cyan(graph.repoName)} (${graph.stats.scanMs} ms)`,
  );
  console.log(
    `  files: ${graph.stats.totalFiles}  nodes: ${graph.stats.totalNodes}  edges: ${graph.stats.totalEdges}  symbols: ${graph.stats.totalSymbols}`,
  );
  console.log(
    `  endpoints: ${graph.stats.endpointCount}  datastores: ${graph.stats.datastoreCount}  cycles: ${graph.stats.cycleCount}${langs ? `  languages: ${langs}` : ""}`,
  );
  if (graph.diff) {
    console.log(
      `  diff (${graph.diff.baseRef} -> ${graph.diff.headRef}): ` +
        `${chalk.green(`+${graph.diff.addedNodes} added`)}  ` +
        `${chalk.yellow(`~${graph.diff.modifiedNodes} modified`)}  ` +
        `${chalk.red(`-${graph.diff.removedNodes} removed`)}`,
    );
  }
}

const program = new Command();

program
  .name("repotopo")
  .description("Local-first AST code-to-interactive-architecture visualizer, PR diff mapper, and launch-film generator")
  .version(VERSION);

program
  .argument("[path]", "Repository directory to inspect", ".")
  .option("--base <ref>", "Git base ref for PR diff highlighting (for example main or origin/main)")
  .option("--head <ref>", "Optional git head ref (defaults to working tree)")
  .option("-p, --port <port>", "Loopback HTTP port for the interactive studio", "4173")
  .option("--no-open", "Do not automatically open the browser")
  .option("--max-files <n>", "Maximum source files to parse", "500")
  .option("--include-tests", "Include test and spec files")
  .option("--lang <langs>", "Comma-separated language filter (ts,tsx,js,jsx,py,go,rs)")
  .option("--out <file>", "Also write arch-graph.json to disk")
  .action(async (targetPath: string, opts) => {
    const spinner = ora(`Scanning AST in ${path.resolve(targetPath)}`).start();
    try {
      const graph = await loadGraph(targetPath, opts);
      spinner.succeed(`Mapped ${graph.stats.totalNodes} nodes and ${graph.stats.totalEdges} edges in ${graph.stats.scanMs} ms`);
      if (opts.out) {
        writeFileSync(opts.out, JSON.stringify(graph, null, 2), "utf8");
        console.log(`Wrote graph JSON to ${opts.out}`);
      }
      printSummary(graph);

      const srv = await startStudioServer(graph, { port: Number(opts.port) || 0 });
      console.log(`\nInteractive studio listening at ${chalk.underline(srv.url)} (Ctrl+C to stop)`);
      if (opts.open !== false) {
        openInBrowser(srv.url);
      }

      const stop = async () => {
        await srv.close();
        process.exit(0);
      };
      process.once("SIGINT", () => void stop());
      process.once("SIGTERM", () => void stop());
    } catch (err) {
      spinner.fail(err instanceof Error ? err.message : String(err));
      process.exit(2);
    }
  });

program
  .command("scan [path]")
  .description("Parse repository AST and print summary or write arch-graph.json")
  .option("-o, --out <file>", "Write JSON graph to file")
  .option("--json", "Print JSON graph to stdout")
  .option("--max-files <n>", "Maximum source files to parse", "500")
  .option("--include-tests", "Include test and spec files")
  .option("--lang <langs>", "Comma-separated language filter")
  .option("--fail-on-cycles", "Exit with code 1 if circular dependencies are detected")
  .action(async (targetPath = ".", opts) => {
    try {
      const graph = await loadGraph(targetPath, opts);
      if (opts.out) {
        writeFileSync(opts.out, JSON.stringify(graph, null, 2), "utf8");
        if (!opts.json) console.log(`Wrote ${opts.out}`);
      }
      if (opts.json) {
        process.stdout.write(JSON.stringify(graph, null, 2) + "\n");
      } else {
        printSummary(graph);
      }
      if (opts.failOnCycles && graph.cycles.length > 0) {
        process.exit(1);
      }
    } catch (err) {
      console.error(chalk.red(`repotopo error: ${err instanceof Error ? err.message : String(err)}`));
      process.exit(2);
    }
  });

program
  .command("diff [path]")
  .description("Compare architecture against a base Git ref and flag added, modified, and removed components")
  .requiredOption("--base <ref>", "Base Git ref (for example main, origin/main, HEAD~1)")
  .option("--head <ref>", "Head Git ref (defaults to working tree)")
  .option("--pr-comment", "Print a GitHub Pull Request Markdown comment with Mermaid diff diagram")
  .option("-o, --out <file>", "Write output to a file")
  .option("--json", "Output full diff ArchGraph as JSON")
  .option("--max-files <n>", "Maximum source files to parse", "500")
  .option("--include-tests", "Include test and spec files")
  .option("--fail-on-cycles", "Exit with code 1 if circular dependencies exist")
  .action(async (targetPath = ".", opts) => {
    try {
      const graph = await loadGraph(targetPath, opts);
      let output: string | null = null;
      if (opts.prComment) {
        output = formatPrCommentMarkdown(graph);
      } else if (opts.json) {
        output = JSON.stringify(graph, null, 2) + "\n";
      }

      if (output !== null) {
        if (opts.out) writeFileSync(opts.out, output, "utf8");
        else process.stdout.write(output);
      } else {
        printSummary(graph);
        if (graph.diff && graph.diff.impactedEndpoints.length > 0) {
          console.log(`  impacted endpoints: ${graph.diff.impactedEndpoints.join(", ")}`);
        }
        if (graph.diff && graph.diff.impactedDatastores.length > 0) {
          console.log(`  impacted datastores: ${graph.diff.impactedDatastores.join(", ")}`);
        }
      }
      if (opts.failOnCycles && graph.cycles.length > 0) {
        process.exit(1);
      }
    } catch (err) {
      console.error(chalk.red(`repotopo error: ${err instanceof Error ? err.message : String(err)}`));
      process.exit(2);
    }
  });

program
  .command("trace <query> [path]")
  .description("Trace dependencies from an API endpoint, module, or datastore to all touched components")
  .option("-d, --direction <dir>", "Trace direction: downstream, upstream, or both", "downstream")
  .option("--json", "Output trace result as JSON")
  .option("--max-files <n>", "Maximum source files to parse", "500")
  .option("--include-tests", "Include test and spec files")
  .action(async (query: string, targetPath = ".", opts) => {
    try {
      const graph = await loadGraph(targetPath, opts);
      const origin = findNodeByQuery(graph, query);
      if (!origin) {
        console.error(chalk.red(`No node matching "${query}" found in ${graph.repoName}.`));
        process.exit(1);
      }
      const dir = (["downstream", "upstream", "both"].includes(opts.direction)
        ? opts.direction
        : "downstream") as TraceDirection;
      const result = traceFromNode(graph, origin.id, dir);
      if (!result) process.exit(1);

      if (opts.json) {
        process.stdout.write(JSON.stringify(result, null, 2) + "\n");
        return;
      }

      console.log(
        `${chalk.bold("Trace")} ${chalk.cyan(origin.label)} (${dir}: ${result.nodeIds.length} nodes, ${result.edgeIds.length} edges)`,
      );
      if (result.endpoints.length > 0) {
        console.log(`  API endpoints: ${result.endpoints.map((e) => e.label).join(", ")}`);
      }
      if (result.modules.length > 0) {
        console.log(`  Modules (${result.modules.length}):`);
        for (const m of result.modules) {
          console.log(`    - ${m.filePath ?? m.label} (${m.symbols.length} symbols)`);
        }
      }
      if (result.datastores.length > 0) {
        console.log(`  Datastores: ${result.datastores.map((d) => d.label).join(", ")}`);
      }
    } catch (err) {
      console.error(chalk.red(`repotopo error: ${err instanceof Error ? err.message : String(err)}`));
      process.exit(2);
    }
  });

program
  .command("export [path]")
  .description("Export architecture diagram to Mermaid, SVG, standalone interactive HTML, JSON, MP4, or GIF")
  .requiredOption("-f, --format <fmt>", "Output format: mermaid, svg, html, json, mp4, or gif")
  .option("-o, --out <file>", "Output file path (required for mp4/gif; defaults to stdout for text formats)")
  .option("--base <ref>", "Optional Git base ref for PR diff highlighting")
  .option("--head <ref>", "Optional Git head ref")
  .option("--theme <theme>", "Color theme for SVG/MP4/GIF: light or dark", "light")
  .option("--direction <dir>", "Graph layout direction: LR or TD", "LR")
  .option("--aspect <ratio>", "Video aspect ratio for MP4/GIF: 16:9 or 9:16", "16:9")
  .option("--duration <sec>", "Launch film duration in seconds (3 to 20)", "7")
  .option("--diff-only", "Mermaid export: restrict diagram to changed nodes and neighbors")
  .option("--max-files <n>", "Maximum source files to parse", "500")
  .option("--include-tests", "Include test and spec files")
  .action(async (targetPath = ".", opts) => {
    const fmt = String(opts.format).toLowerCase();
    const spinner = opts.out ? ora(`Exporting ${fmt} for ${path.resolve(targetPath)}`).start() : null;
    try {
      const graph = await loadGraph(targetPath, opts);
      const theme = opts.theme === "dark" ? "dark" : "light";
      const elkDir = opts.direction === "TD" ? "DOWN" : "RIGHT";

      if (fmt === "mermaid" || fmt === "mmd") {
        const text = exportMermaid(graph, {
          direction: opts.direction === "TD" ? "TD" : "LR",
          diffOnly: Boolean(opts.diffOnly),
        });
        if (opts.out) {
          writeFileSync(opts.out, text, "utf8");
          spinner?.succeed(`Wrote Mermaid diagram to ${opts.out}`);
        } else {
          process.stdout.write(text);
        }
      } else if (fmt === "json") {
        const text = JSON.stringify(graph, null, 2) + "\n";
        if (opts.out) {
          writeFileSync(opts.out, text, "utf8");
          spinner?.succeed(`Wrote JSON graph to ${opts.out}`);
        } else {
          process.stdout.write(text);
        }
      } else if (fmt === "svg") {
        const layout = await computeElkLayout(graph, elkDir);
        const svg = renderArchitectureSvg(graph, layout, { theme });
        if (opts.out) {
          writeFileSync(opts.out, svg, "utf8");
          spinner?.succeed(`Wrote vector SVG to ${opts.out}`);
        } else {
          process.stdout.write(svg);
        }
      } else if (fmt === "html") {
        const html = exportStandaloneHtml(graph);
        if (opts.out) {
          writeFileSync(opts.out, html, "utf8");
          spinner?.succeed(`Wrote standalone interactive HTML to ${opts.out}`);
        } else {
          process.stdout.write(html);
        }
      } else if (fmt === "mp4" || fmt === "gif") {
        const outPath = opts.out ?? `${graph.repoName}-architecture.${fmt}`;
        const layout = await computeElkLayout(graph, opts.aspect === "9:16" ? "DOWN" : elkDir);
        const res = await renderLaunchFilm(graph, layout, {
          outputPath: outPath,
          format: fmt,
          theme,
          aspect: opts.aspect === "9:16" ? "9:16" : "16:9",
          durationSec: Number(opts.duration) || 7,
        });
        const msg = `Rendered ${res.frames} frames (${res.width}x${res.height} @ ${res.fps}fps) to ${res.outputPath}`;
        if (spinner) spinner.succeed(msg);
        else console.log(msg);
      } else {
        throw new Error(`Unsupported export format "${fmt}". Expected mermaid, svg, html, json, mp4, or gif.`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (spinner) spinner.fail(msg);
      else console.error(chalk.red(`repotopo error: ${msg}`));
      process.exit(2);
    }
  });

await program.parseAsync(process.argv);

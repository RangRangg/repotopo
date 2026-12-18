# repotopo

`repotopo` is a local-first CLI and GitHub Action that parses a codebase's Abstract Syntax Tree (AST) with `web-tree-sitter` (WebAssembly), maps its files, symbols, API routes, and database queries into an architecture graph, highlights Pull Request architectural diffs, and renders interactive React Flow maps, Mermaid diagrams, vector SVGs, standalone HTML files, and animated MP4/GIF launch films directly from source code.

Everything runs locally on your machine with zero C++ native compilation (`node-gyp` is never required) and zero external font or API calls.

![repotopo animated architecture launch film mapping its own repository](assets/demo-launch.gif)

*Rendered directly from this repository using `repotopo export . -f gif --theme light --duration 6 -o assets/demo-launch.gif` (21 files, 52 edges, automated trace spotlight on `cli.ts`).*

## Architecture

```mermaid
flowchart LR
  code["Source Repository (TS/JS/Python/Go/Rust)"] --> ast["web-tree-sitter WASM AST Engine"]
  ast --> graph["Graph Builder + Tarjan Cycle Detector"]
  git["Git Base Ref (git show in-memory)"] --> diff["PR Diff & Blast Radius Engine"]
  graph --> diff
  diff --> elk["ELK Layered Auto-Layout (elkjs)"]
  elk --> ui["React Flow Interactive Studio (Web UI)"]
  elk --> mmd["Mermaid + PR Comment Markdown"]
  elk --> svg["Vector SVG & Standalone HTML"]
  svg --> film["@resvg/resvg-wasm + ffmpeg MP4/GIF"]
```

## Key features

- **Multi-language WASM AST parsing:** parses TypeScript (`.ts`, `.mts`), TSX (`.tsx`), JavaScript (`.js`, `.mjs`, `.cjs`), JSX (`.jsx`), Python (`.py`), Go (`.go`), and Rust (`.rs`) via `web-tree-sitter` and `tree-sitter-wasms` without compiling native addons.
- **API route and datastore extraction:** extracts Express/Fastify/Hono routes, Next.js App Router (`app/.../route.ts`), Python FastAPI/Flask decorators, Go `net/http`/Chi/Gin/Echo handlers, Rust Axum/Actix routes, Prisma/Drizzle/SQLAlchemy queries, `redb::TableDefinition`, and SQL statements, linking them to handler files and modules.
- **Interactive Trace Mode:** click any API endpoint, module, or datastore in the React Flow studio (or run `repotopo trace <query>`) to highlight downstream, upstream, or bidirectional paths and list all touched endpoints, modules, symbols, and database tables.
- **Diff-aware PR architecture mapping:** `repotopo diff --base origin/main` reads base-branch sources via `git ls-tree` and `git show` in memory without modifying your working tree, marks nodes and edges as `ADDED`, `MODIFIED`, or `REMOVED`, computes impacted endpoints and datastores, and formats a GitHub Pull Request comment with a diff-styled Mermaid diagram.
- **Multiple export formats:**
  - **Mermaid (`.mmd`)**: layered `flowchart LR`/`TD` with `added`/`modified`/`removed` styles.
  - **Vector SVG (`.svg`)**: deterministic ELK-laid-out drafting sheet in light or dark theme.
  - **Standalone Interactive HTML (`.html`)**: single self-contained file embedding the React Flow studio and `arch-graph.json` inline for zero-dependency sharing.
  - **Animated MP4 / GIF launch films (`.mp4`, `.gif`)**: 4-beat choreographed reveal (title slate, layer-by-layer node entrances, progressive edge drawing, automated API-to-DB trace or PR-diff spotlight with traveling flow pulses) rasterized via `@resvg/resvg-wasm` and streamed directly to `ffmpeg` in `16:9` (1280x720) or `9:16` (1080x1920).
- **Cartographic Drafting Studio UI:** warm drafting paper light default with a working Blueprint Slate dark mode toggle, keyboard shortcuts (`/` search, `Escape` clear trace/drawers), 3 responsive breakpoints, and zero external CDN requests (see [DESIGN.md](DESIGN.md)).

## Requirements

- Node.js `>= 22.0.0`
- `git` on `PATH` (only required for `repotopo diff` and `--base`)
- `ffmpeg` on `PATH` (only required for `export --format mp4` and `gif`)

## Installation

### Run from source

```sh
git clone https://github.com/RangRangg/repotopo.git
cd repotopo
npm ci
npm run build
node dist/cli.js .
```

Or link globally for local CLI use:

```sh
npm link
repotopo .
```

## Quick start

Launch the interactive React Flow studio for the current repository (binds `127.0.0.1:4173` and opens your browser):

```sh
repotopo .
```

Open the studio with Pull Request diff highlighting against `main`:

```sh
repotopo . --base main
```

Export a standalone shareable interactive HTML file, Mermaid flowchart, SVG, or animated MP4 launch film:

```sh
repotopo export . --format html --out architecture.html
repotopo export . --format mermaid --out architecture.mmd
repotopo export . --format svg --theme dark --out architecture.svg
repotopo export . --format mp4 --theme light --aspect 16:9 --duration 7 --out launch-film.mp4
```

## Example output

Captured from `repotopo 0.1.0` scanning a 5-crate Rust workspace (`mcpvalve`) and its own TypeScript + React repository:

```text
$ repotopo scan ../mcpvalve
repotopo 0.1.0  mcpvalve (729 ms)
  files: 17  nodes: 37  edges: 64  symbols: 228
  endpoints: 16  datastores: 4  cycles: 0  languages: rs:16, js:1
```

```text
$ repotopo scan . --fail-on-cycles
repotopo 0.1.0  repotopo (903 ms)
  files: 21  nodes: 21  edges: 52  symbols: 129
  endpoints: 0  datastores: 0  cycles: 0  languages: js:1, ts:16, tsx:4
```

```text
$ repotopo trace "/api/traces" ../mcpvalve --direction downstream
Trace GET /api/traces (downstream: 17 nodes, 30 edges)
  API endpoints: GET /api/traces
  Modules (12):
    - crates/server/src/lib.rs (28 symbols)
    - crates/core/src/model.rs (20 symbols)
    - crates/proxy/src/gateway.rs (25 symbols)
    - crates/store/src/lib.rs (18 symbols)
    - crates/core/src/config.rs (21 symbols)
    - crates/core/src/policy.rs (10 symbols)
    - crates/core/src/protocol.rs (8 symbols)
    - crates/core/src/redact.rs (9 symbols)
    - crates/core/src/time.rs (4 symbols)
    - crates/core/src/tokens.rs (2 symbols)
    - crates/proxy/src/downstream.rs (16 symbols)
    - crates/proxy/src/resilience.rs (15 symbols)
  Datastores: meta, sessions, tool_overrides, traces
```

```text
$ repotopo export ../mcpvalve -f mp4 --theme light --duration 4 -o mcpvalve-launch.mp4
Rendered 120 frames (1280x720 @ 30fps) to mcpvalve-launch.mp4
```

## CLI reference

| Command | Purpose |
| --- | --- |
| `repotopo [path]` | Scan repository (or diff with `--base <ref>`) and open the interactive React Flow studio (`--port`, `--no-open`, `--out <json>`, `--lang`, `--max-files`, `--include-tests`) |
| `repotopo scan [path]` | Print architecture metrics or write `arch-graph.json` (`-o, --out`, `--json`, `--fail-on-cycles`) |
| `repotopo diff [path] --base <ref>` | Diff architecture against a base Git ref (`--head`, `--pr-comment`, `--json`, `-o, --out`, `--fail-on-cycles`) |
| `repotopo trace <query> [path]` | Trace from any matched endpoint, module, or datastore (`-d downstream\|upstream\|both`, `--json`) |
| `repotopo export [path] -f <fmt>` | Export `mermaid`, `svg`, `html`, `json`, `mp4`, or `gif` (`-o, --out`, `--base`, `--theme light\|dark`, `--direction LR\|TD`, `--aspect 16:9\|9:16`, `--duration`, `--diff-only`) |

## GitHub Action (PR architecture diff)

Use [action.yml](action.yml) in a pull request workflow to post and update a diff-aware Mermaid architecture comment automatically:

```yaml
name: Architecture Diff

on:
  pull_request:

permissions:
  contents: read
  pull-requests: write

jobs:
  arch-diff:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          fetch-depth: 0
      - uses: RangRangg/repotopo@v0.1.1
        with:
          path: "."
          fail-on-cycles: "false"
          post-comment: "true"
```

## Project structure

- `src/parser/`: `web-tree-sitter` WASM loader (`wasm.ts`) and multi-language AST extractor (`extract.ts`).
- `src/graph/`: repository scanner and import resolver (`builder.ts`), BFS trace traversal (`trace.ts`), and in-memory Git ref diff engine (`diff.ts`).
- `src/layout/`: deterministic `elkjs` orthogonal layered layout (`elk.ts`).
- `src/export/`: Mermaid + PR Markdown (`mermaid.ts`), vector SVG (`svg.ts`), standalone single-file HTML (`html.ts`), and `@resvg/resvg-wasm` + `ffmpeg` MP4/GIF launch film renderer (`film.ts`).
- `src/server.ts`, `src/cli.ts`, `src/index.ts`: loopback HTTP studio server, `commander` CLI, and public ESM library exports.
- `web/`: React 19 + `@xyflow/react` + Tailwind CSS v4 studio compiled into `dist/web/index.html` via Vite and `vite-plugin-singlefile`.
- `test/repotopo.test.ts`: `vitest` suite covering AST extraction, trace mode, cycle detection, live Git PR diffing, and Mermaid/SVG/HTML/MP4 exports.

## Limitations

- Import and route analysis is static AST-based; dynamically computed import paths, reflection-registered routes, or macro-generated tables outside standard patterns are not resolved.
- Default `max-files` is `500` (configurable with `--max-files`) so very large monorepos remain fast; pass `--lang` or target a subdirectory for focused views.
- The local studio server binds `127.0.0.1` and rejects cross-origin `Origin` headers with `403`.

## Exit codes

- `0`: command succeeded (or interactive studio exited cleanly on `Ctrl+C`).
- `1`: `--fail-on-cycles` detected circular dependencies, or `trace` query matched no node.
- `2`: invalid arguments, Git ref resolution error, missing `ffmpeg` for video export, or runtime failure.

## License

MIT. See [LICENSE](LICENSE).

# repotopo Design Direction

Direction selected by project owner (`RangRangg`): **Cartographic Drafting Studio** (light default) with a working dark mode toggle (**Blueprint Slate**).

- **Identity:** Technical cartography sheet and architectural drawing board. Warm vellum canvas, crisp slate ink, disciplined cobalt technical accents, zero neon SaaS chrome.
- **Personality:** Analytical, precise, calm, spatial.
- **Dial:** `ENERGY 2 / RHYTHM 2 / MOTION 1` (Web UI)
  - `ENERGY 2`: deliberate 3px cobalt datum rule along the header and inspector top edge, solid cobalt primary action button, crisp typographic weight contrast without spectacle.
  - `RHYTHM 2`: distinct functional regions (top command strip, collapsible filter/legend rail, central React Flow drafting canvas, right-hand node/trace inspector) rather than repetitive dashboard cards.
  - `MOTION 1`: static drafting surfaces with brief `120ms` hover/focus/selection transitions and crisp trace highlight opacity dimming; no ambient floating cards or pulsing dots. Exported MP4 launch films are standalone animation artifacts.

## Palette (verified with WCAG 2.x contrast-check.py)

### Light mode: Cartographic Drafting Studio (default)

| Token | Hex | Role | Verified contrast |
| --- | --- | --- | --- |
| `--bg` | `#F7F4ED` | Warm drafting paper canvas | base |
| `--surface` | `#FFFDF9` | Elevated card, toolbar, and inspector sheet | base |
| `--surface-alt` | `#ECE7DC` | Recessed node header and panel band | base |
| `--ink` | `#14191F` | Primary slate charcoal ink | 16.08:1 on `--bg`, 17.39:1 on `--surface` |
| `--ink-muted` | `#475261` | Secondary metadata and file paths | 7.22:1 on `--bg`, 6.43:1 on `--surface-alt` |
| `--border` | `#646F7D` | Interactive control and node border | 4.65:1 on `--bg`, 5.03:1 on `--surface` |
| `--rule` | `#D7D0C3` | Non-interactive 1px hairline divider | structural |
| `--accent` | `#1D4ED8` | Technical cobalt (datum rule, trace path, primary action) | 6.10:1 on `--bg`, 6.60:1 on `--surface`, 6.70:1 with `#FFFFFF` |
| `--accent-ink` / `--accent-soft` | `#1E3A8A` / `#DBEAFE` | Active filter and selection fill | 8.49:1 |
| `--added-ink` / `--added-bg` | `#166534` / `#DCFCE7` | PR diff `ADDED` node/edge | 6.49:1 |
| `--mod-ink` / `--mod-bg` | `#854D0E` / `#FEF3C7` | PR diff `MODIFIED` node/edge | 6.15:1 |
| `--rem-ink` / `--rem-bg` | `#991B1B` / `#FEE2E2` | PR diff `REMOVED` node/edge | 6.80:1 |
| `--api-ink` / `--api-bg` | `#1E40AF` / `#DBEAFE` | `API` endpoint node badge | 7.15:1 |
| `--db-ink` / `--db-bg` | `#6B21A8` / `#F3E8FF` | `DATA` datastore/table node badge | 7.39:1 |

### Dark mode: Blueprint Slate (`[data-theme="dark"]`)

| Token | Hex | Role | Verified contrast |
| --- | --- | --- | --- |
| `--bg` | `#11161D` | Deep blueprint slate canvas | base |
| `--surface` | `#18202A` | Elevated drafting plate | base |
| `--surface-alt` | `#202A37` | Recessed header and toolbar surface | base |
| `--ink` | `#EDF2F7` | Primary crisp chalk ink | 16.12:1 on `--bg`, 14.58:1 on `--surface` |
| `--ink-muted` | `#A0AEC0` | Secondary metadata and file paths | 8.05:1 on `--bg`, 6.43:1 on `--surface-alt` |
| `--border` | `#7B8A9E` | Interactive control and node border | 4.67:1 on `--surface` |
| `--rule` | `#2B3748` | Non-interactive 1px hairline divider | structural |
| `--accent` | `#60A5FA` | Luminous technical blue (datum rule, trace path, primary button) | 7.14:1 on `--bg`, 6.46:1 on `--surface`, 7.02:1 with `#0F172A` |
| `--accent-ink` / `--accent-soft` | `#BFDBFE` / `#1E3354` | Active selection fill | 8.92:1 |
| `--added-ink` / `--added-bg` | `#86EFAC` / `#132E20` | PR diff `ADDED` node/edge | 10.39:1 |
| `--mod-ink` / `--mod-bg` | `#FCD34D` / `#33260D` | PR diff `MODIFIED` node/edge | 10.23:1 |
| `--rem-ink` / `--rem-bg` | `#FCA5A5` / `#3B1818` | PR diff `REMOVED` node/edge | 8.32:1 |
| `--api-ink` / `--api-bg` | `#93C5FD` / `#162A45` | `API` endpoint node badge | 8.02:1 |
| `--db-ink` / `--db-bg` | `#D8B4FE` / `#2B1940` | `DATA` datastore/table node badge | 9.03:1 |

## Typography

Zero external font network requests so local CLI sessions and standalone exported HTML files work completely offline:

- **UI sans:** `"IBM Plex Sans", "Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, sans-serif`
- **Code & telemetry mono:** `"IBM Plex Mono", "Cascadia Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace` with `font-variant-numeric: tabular-nums` for line numbers, symbol counts, hop depths, and diff deltas.

## Identity Motif & Radii

- **Motif:** 3px cobalt datum rule along the top of the header and active inspector, ruled 1px node headers with explicit layer (`API`, `ENTRY`, `SERVICE`, `MODULE`, `DATA`) and language (`TS`, `JS`, `PY`, `GO`, `RS`) tags, and explicit word-labeled PR diff badges (`ADDED`, `MODIFIED`, `REMOVED`).
- **Radii:** Sharp architectural corners: `2px` on tags/inputs/badges, `4px` on buttons and graph nodes, `0px` on docked structural rails.
- **Elevation:** Flat surfaces separated by `--rule` and `--border`; a single subtle shadow only on overlay drawers and export popover menus.
- **Canvas reference grid:** The interactive React Flow canvas uses a low-contrast 24px dot field solely as a spatial pan/zoom reference so engineers can judge canvas displacement and zoom scale while exploring large graphs.

## Responsive States (3 bands)

- **Phone (`< 44rem` / 704px):** Single-row compact header (`repotopo`, node count tag, `Dark`, `Filters` toggle), full-bleed interactive canvas, collapsible filter drawer, full-viewport inspector sheet (`100dvh`) closable via button or `Escape`, all tap targets at least `44px x 44px`.
- **Tablet (`44rem` to `67.99rem` / 704px..1088px):** Inline command bar with search + layer toggles; selecting a node opens the right-hand inspector as an overlay drawer (`min(24rem, 92vw)`) so the graph canvas stays unobstructed.
- **Desktop (`>= 68rem` / 1088px):** Docked left filter/legend rail (`16rem`), central interactive React Flow canvas (`1fr`), and docked right trace/node inspector (`23rem`) when a node is selected.

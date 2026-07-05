# de-compiler

Strip any website down to its **raw layout primitives, grids, and design tokens** —
by bypassing the source code (HTML/CSS) and treating the rendered page as a visual
canvas. It reads the *computed* layout (bounding boxes + computed styles) from a real
headless browser, then uses geometric heuristics to reconstruct the structure.

```
[Target URL] ➔ [Headless Browser] ➔ [Bounding-Box Extraction] ➔ [Primitive Aggregation] ➔ [Design Schema]
```

## Why not just parse the CSS?

Modern sites use utility-class frameworks (Tailwind), deeply nested wrapper `<div>`s,
hidden overflows, and runtime-injected styles that mask the real visual structure.
The *rendered geometry* is the ground truth, so we analyze that instead.

## Install

```bash
npm install        # also downloads Chromium via Playwright
```

Requires Node ≥ 22 (uses native TypeScript type-stripping; no build step).

## Usage

```bash
# basic
npm run decompile -- https://stripe.com

# or call the script directly
node --experimental-strip-types src/cli.ts <url> [options]
```

Options:

| flag | meaning |
|------|---------|
| `--out <file>`            | output path (default: `<slug>.schema.json`) |
| `--viewports 375,768,1440`| viewport widths to capture (default shown) |
| `--no-media`              | abort fonts/media requests for speed |
| `--raw <file>`            | also dump the raw multi-viewport capture |
| `--print`                 | print the schema JSON to stdout |

## The pipeline (mapped to the code)

1. **Visual capture** — `src/capture.ts`
   Playwright renders the URL at 375 / 768 / 1440 px, waits for network-idle,
   auto-scrolls to trigger lazy content, then runs an in-page extractor that records
   `x, y, width, height` + the computed styles we use (color, font, margins, padding,
   radius, z-index) for every **visible** element. Invisible / zero-size / off-page
   nodes are filtered out at the source.

2. **Structural extraction** — done inside `capture.ts`'s `extractInPage()`
   Boxes are stored in **document coordinates** (scroll-adjusted) so every viewport
   shares one coordinate system. Colors are normalized to hex; the role of each node
   (text / image / control / container) is inferred.

3. **Geometric heuristic engine** — `src/geometry.ts`
   - **X/Y axis projection** (`cluster1D`, `detectColumnLines`): edges are projected
     onto a 1-D axis and agglomeratively clustered. Aligned clusters reveal grid
     columns / row baselines.
   - **Spacing aggregation** (`spacingScale`): gaps between adjacent boxes are
     histogrammed; the statistical mode is the site's hidden spacing scale.
   - **Visual tree flattening** (`buildContainmentTree`): the DOM hierarchy is erased
     and rebuilt purely from spatial containment — a node's parent is the *smallest*
     box that fully contains it.

4. **Tokenization & primitives** — `src/primitives.ts` + `src/tokens.ts`
   Each container is labeled **Stack** (vertical), **Row** (horizontal),
   **Grid** (multi-column matrix), or **Absolute** (overlays). Fonts and colors are
   deduplicated into a palette. Out-of-flow / overlapping elements are peeled into a
   separate z-layer before layout analysis (handles sticky navbars, modals, blobs).

## Output schema

```jsonc
{
  "url": "...",
  "tokens": {
    "colors":  { "background": "#ffffff", "text": "#000000", "primary": "#ff6600" },
    "fonts":   ["Verdana", "monospace"],
    "fontSizes": [12, 14, 16, 24],
    "spacing": [4, 8, 16, 24, 32],
    "radii":   [4, 8]
  },
  "responsive": {
    "gridColumnsByViewport": { "375": 1, "768": 2, "1440": 3 },
    "classification": "responsive"   // fixed | responsive | fluid | unknown
  },
  "layout": {
    "type": "Stack",
    "box": { "x": 0, "y": 0, "width": 1440, "height": 4200 },
    "gap": 32,
    "children": [
      { "type": "Row",  "alignment": "space-between", "children": [ /* Logo, Nav */ ] },
      { "type": "Grid", "columns": 3, "gap": 48, "children": [ /* cards */ ] }
    ]
  }
}
```

## Edge cases handled

- **Overlapping elements** (modals, sticky navbars, decorative blobs): peeled into an
  `Absolute` layer by `position` + overlap-ratio before axis projection, so they don't
  skew the grid math.
- **Text wrapping / responsiveness**: the page is captured at 3 viewport widths and the
  dominant grid column count is compared across them to classify the layout as
  `fixed` / `responsive` / `fluid`.

## Architecture notes & limits

- The geometric engine (`geometry.ts`) is **pure** (`RawNode[] → numbers/trees`) with no
  DOM or Playwright dependency. That boundary is deliberate: for very large/complex pages
  you can drop in a **Rust/WASM** implementation of the clustering behind the same
  interface without touching the scraper. The TS version is fast enough for typical pages
  (HN ≈ 800 nodes, GitHub Features ≈ 1300 nodes run in a couple of seconds of analysis).
- Heuristics are tuned, not perfect: pages that squeeze fixed-width tables into narrow
  viewports (e.g. old table layouts) can produce spurious column clusters and a `fluid`
  classification. Tune the tolerances in `geometry.ts` (`Y_TOL`, cluster `tol`,
  `minMembers`) and `primitives.ts` (`FILL_RATIO`) per use case.

## File map

```
src/
  types.ts       shared types + output schema
  capture.ts     step 1+2: Playwright render + in-page bounding-box extraction
  geometry.ts    step 3: clustering, spacing mode, containment tree (pure, Rust-swappable)
  primitives.ts  step 4a: Stack/Row/Grid/Absolute classification
  tokens.ts      step 4b: color/font/spacing token extraction
  decompile.ts   orchestrator: capture -> schema + responsive analysis
  cli.ts         command-line entrypoint
```

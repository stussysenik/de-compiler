// Orchestrator: PageCapture -> DesignSchema.
// Picks the widest viewport as the canonical desktop layout, runs the geometry
// + primitive + token passes, and cross-references the narrower viewports to
// classify the page as fixed / responsive / fluid.

import type {
  PageCapture,
  DesignSchema,
  RawNode,
  LayoutPrimitive,
  ResponsiveReport,
} from "./types.ts";
import { buildContainmentTree } from "./geometry.ts";
import { toPrimitive } from "./primitives.ts";
import { extractTokens } from "./tokens.ts";

export function decompile(capture: PageCapture): DesignSchema {
  const viewports = [...capture.viewports].sort((a, b) => b.width - a.width);
  const desktop = viewports[0];

  const nodes = denoise(desktop.nodes);
  const tree = buildContainmentTree(nodes);
  const layout = toPrimitive(tree);
  const tokens = extractTokens(nodes);
  const responsive = analyzeResponsive(capture, layout);

  return {
    url: capture.url,
    capturedAt: capture.capturedAt,
    tokens,
    responsive,
    layout,
  };
}

/**
 * Drop noise: zero-ish boxes, fully-transparent structural wrappers that carry
 * no text and aren't images/controls, and near-duplicate boxes (a node sharing
 * essentially the same rect as another — typical of nested wrapper spans).
 */
function denoise(nodes: RawNode[]): RawNode[] {
  const kept: RawNode[] = [];
  const seen = new Set<string>();

  for (const n of nodes) {
    if (n.width < 4 || n.height < 4) continue;

    // collapse near-identical rects (wrapper chains)
    const key = `${Math.round(n.x / 4)}:${Math.round(n.y / 4)}:${Math.round(
      n.width / 4
    )}:${Math.round(n.height / 4)}`;
    const meaningful =
      n.role === "image" ||
      n.role === "control" ||
      n.role === "media" ||
      n.text.length > 0 ||
      n.styles.backgroundColor !== "transparent";
    if (seen.has(key) && !meaningful) continue;
    seen.add(key);

    kept.push(n);
  }
  return kept;
}

function analyzeResponsive(
  capture: PageCapture,
  desktopLayout: LayoutPrimitive
): ResponsiveReport {
  const byViewport: Record<number, number> = {};
  for (const vp of capture.viewports) {
    const nodes = denoise(vp.nodes);
    const layout = toPrimitive(buildContainmentTree(nodes));
    byViewport[vp.width] = maxGridColumns(layout);
  }

  const widths = Object.keys(byViewport)
    .map(Number)
    .sort((a, b) => a - b);
  const cols = widths.map((w) => byViewport[w]);

  let classification: ResponsiveReport["classification"] = "unknown";
  if (cols.length >= 2) {
    const allSame = cols.every((c) => c === cols[0]);
    const monotonicUp = cols.every(
      (c, i) => i === 0 || c >= cols[i - 1]
    );
    if (allSame) classification = "fixed";
    else if (monotonicUp) classification = "responsive";
    else classification = "fluid";
  }

  return { gridColumnsByViewport: byViewport, classification };
}

/** Deepest/widest grid column count anywhere in the tree. */
function maxGridColumns(p: LayoutPrimitive): number {
  let max = p.type === "Grid" ? p.columns ?? 1 : 1;
  for (const c of p.children ?? []) {
    max = Math.max(max, maxGridColumns(c));
  }
  return max;
}

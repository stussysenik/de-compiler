// Step 3: Grid & alignment detection — the geometric heuristic engine.
// Pure functions over bounding boxes; no DOM, no Playwright. This is the part
// that would be swapped for a Rust/WASM service if you needed to crunch very
// large pages fast (the interface is just `RawNode[] -> numbers/trees`).

import type { RawNode } from "./types.ts";

export interface Cluster {
  center: number;
  members: number[]; // node ids contributing an edge here
}

/** 1-D agglomerative clustering: sort values, merge any within `tol`. */
export function cluster1D(
  points: { value: number; id: number }[],
  tol: number
): Cluster[] {
  if (points.length === 0) return [];
  const sorted = [...points].sort((a, b) => a.value - b.value);
  const clusters: Cluster[] = [];
  let bucket: { value: number; id: number }[] = [sorted[0]];

  const flush = () => {
    const center =
      bucket.reduce((s, p) => s + p.value, 0) / bucket.length;
    clusters.push({
      center: Math.round(center),
      members: [...new Set(bucket.map((p) => p.id))],
    });
  };

  for (let i = 1; i < sorted.length; i++) {
    const prev = bucket[bucket.length - 1].value;
    if (sorted[i].value - prev <= tol) bucket.push(sorted[i]);
    else {
      flush();
      bucket = [sorted[i]];
    }
  }
  flush();
  return clusters;
}

/**
 * Detect vertical grid lines by projecting left edges onto the X axis.
 * Returns clusters that are "significant" — shared by >= minMembers boxes.
 */
export function detectColumnLines(
  nodes: RawNode[],
  tol = 6,
  minMembers = 3
): Cluster[] {
  const lefts = nodes.map((n) => ({ value: n.x, id: n.id }));
  return cluster1D(lefts, tol).filter((c) => c.members.length >= minMembers);
}

/**
 * Estimate the dominant column count among a set of sibling boxes.
 * Looks at how many distinct left-edge clusters the children fall into.
 */
export function dominantColumns(nodes: RawNode[], tol = 8): number {
  if (nodes.length < 2) return 1;
  const cols = cluster1D(
    nodes.map((n) => ({ value: n.x, id: n.id })),
    tol
  );
  return cols.length;
}

/**
 * Spacing-scale discovery. Collect gaps between vertically- and
 * horizontally-adjacent boxes, round to whole px, and return the most common
 * values (the site's hidden spacing scale).
 */
export function spacingScale(nodes: RawNode[]): number[] {
  const gaps = new Map<number, number>(); // gap -> frequency
  const bump = (g: number) => {
    if (g <= 0 || g > 200) return;
    const r = roundToScale(g);
    gaps.set(r, (gaps.get(r) ?? 0) + 1);
  };

  // vertical gaps: sort by y, measure gap to the next non-overlapping box
  const byY = [...nodes].sort((a, b) => a.y - b.y);
  for (let i = 0; i < byY.length - 1; i++) {
    const a = byY[i];
    for (let j = i + 1; j < byY.length; j++) {
      const b = byY[j];
      if (b.y < a.y + a.height) continue; // overlapping vertically
      if (!horizontallyOverlap(a, b)) continue;
      bump(b.y - (a.y + a.height));
      break;
    }
  }

  // horizontal gaps among row-aligned boxes
  const byX = [...nodes].sort((a, b) => a.x - b.x);
  for (let i = 0; i < byX.length - 1; i++) {
    const a = byX[i];
    const b = byX[i + 1];
    if (!verticallyOverlap(a, b)) continue;
    if (b.x < a.x + a.width) continue;
    bump(b.x - (a.x + a.width));
  }

  return [...gaps.entries()]
    .filter(([, freq]) => freq >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([g]) => g)
    .sort((a, b) => a - b);
}

/** Snap near-common spacing values onto a tidy scale to absorb sub-px noise. */
function roundToScale(g: number): number {
  const common = [4, 8, 12, 16, 20, 24, 32, 40, 48, 56, 64, 80, 96, 128];
  let best = Math.round(g);
  let bestDelta = Infinity;
  for (const c of common) {
    const d = Math.abs(c - g);
    if (d <= 3 && d < bestDelta) {
      best = c;
      bestDelta = d;
    }
  }
  return best;
}

// ---- containment tree -----------------------------------------------------

export interface TreeNode {
  node: RawNode;
  children: TreeNode[];
}

const PAD = 2; // px tolerance for "fully contains"

export function contains(outer: RawNode, inner: RawNode): boolean {
  return (
    outer.x - PAD <= inner.x &&
    outer.y - PAD <= inner.y &&
    outer.x + outer.width + PAD >= inner.x + inner.width &&
    outer.y + outer.height + PAD >= inner.y + inner.height &&
    outer.area > inner.area
  );
}

/**
 * Visual tree flattening: erase the DOM hierarchy and rebuild it purely from
 * spatial containment. Each node's parent is the *smallest* box that fully
 * contains it. Returns a synthetic root covering the whole page.
 */
export function buildContainmentTree(nodes: RawNode[]): TreeNode {
  // Largest first so a parent is always processed before its children.
  const sorted = [...nodes].sort((a, b) => b.area - a.area);
  const treeNodes = new Map<number, TreeNode>();
  for (const n of sorted) treeNodes.set(n.id, { node: n, children: [] });

  const root: TreeNode = {
    node: {
      id: -1, tag: "page", x: 0, y: 0,
      width: Math.max(...nodes.map((n) => n.x + n.width), 1),
      height: Math.max(...nodes.map((n) => n.y + n.height), 1),
      area: Infinity, z: 0, position: "static", text: "", role: "container",
      styles: {} as RawNode["styles"],
    },
    children: [],
  };

  for (let i = 0; i < sorted.length; i++) {
    const inner = sorted[i];
    let parent: RawNode | null = null;
    // Smallest container = the last (smallest-area) one that still contains it.
    for (let j = 0; j < i; j++) {
      const outer = sorted[j];
      if (contains(outer, inner)) {
        if (!parent || outer.area < parent.area) parent = outer;
      }
    }
    const self = treeNodes.get(inner.id)!;
    if (parent) treeNodes.get(parent.id)!.children.push(self);
    else root.children.push(self);
  }

  return root;
}

// ---- small geometry helpers ----------------------------------------------

export function horizontallyOverlap(a: RawNode, b: RawNode): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width;
}
export function verticallyOverlap(a: RawNode, b: RawNode): boolean {
  return a.y < b.y + b.height && b.y < a.y + a.height;
}
export function overlap(a: RawNode, b: RawNode): boolean {
  return horizontallyOverlap(a, b) && verticallyOverlap(a, b);
}

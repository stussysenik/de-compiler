// Step 4a: Primitive aggregation. Walk the spatial containment tree and label
// each container as a Stack / Row / Grid / Absolute primitive based on how its
// children are arranged. Trivial single-child wrappers are collapsed so the
// output reflects *visual* structure, not DOM nesting.

import type { RawNode, LayoutPrimitive, PrimitiveType } from "./types.ts";
import {
  cluster1D,
  dominantColumns,
  overlap,
  type TreeNode,
} from "./geometry.ts";

const Y_TOL = 12; // px: two boxes share a "row" if their tops are within this
const FILL_RATIO = 0.92; // child considered to "fill" parent above this

export function toPrimitive(tree: TreeNode): LayoutPrimitive {
  return classify(tree);
}

function box(n: RawNode) {
  return { x: n.x, y: n.y, width: n.width, height: n.height };
}

function leafLabel(n: RawNode): string {
  switch (n.role) {
    case "image":
      // logo heuristic: small image near the very top of the page
      return n.y < 120 && n.area < 60_000 ? "LogoPrimitive" : "ImagePrimitive";
    case "media":
      return "MediaPrimitive";
    case "control":
      return "ControlPrimitive";
    case "text":
      return "TextPrimitive";
    default:
      return "BlockPrimitive";
  }
}

function classify(tree: TreeNode): LayoutPrimitive {
  const self = tree.node;

  // Collapse trivial wrappers: a single child that visually fills the parent.
  if (tree.children.length === 1) {
    const c = tree.children[0];
    if (c.node.area / Math.max(self.area, 1) >= FILL_RATIO) {
      return classify(c);
    }
  }

  // Leaf
  if (tree.children.length === 0) {
    return {
      type: "Leaf",
      label: leafLabel(self),
      box: box(self),
      ...(self.text ? { text: self.text } : {}),
    };
  }

  // Separate out-of-flow / overlapping children into an Absolute layer.
  const flow: TreeNode[] = [];
  const absolute: TreeNode[] = [];
  for (const child of tree.children) {
    const oof =
      child.node.position === "absolute" ||
      child.node.position === "fixed" ||
      child.node.position === "sticky";
    if (oof) absolute.push(child);
    else flow.push(child);
  }
  // Also peel siblings that significantly overlap each other (stacked layers).
  peelOverlaps(flow, absolute);

  const flowPrims = flow
    .sort((a, b) => a.node.y - b.node.y || a.node.x - b.node.x)
    .map(classify);

  const { type, gap, columns, alignment } = arrange(self, flow);

  const children: LayoutPrimitive[] = [...flowPrims];
  if (absolute.length > 0) {
    children.push({
      type: "Absolute",
      box: box(self),
      children: absolute
        .sort((a, b) => a.node.z - b.node.z)
        .map(classify),
    });
  }

  return {
    type,
    box: box(self),
    ...(gap !== undefined ? { gap } : {}),
    ...(columns !== undefined ? { columns } : {}),
    ...(alignment ? { alignment } : {}),
    children,
  };
}

/** Move children that overlap an already-kept sibling into the absolute layer. */
function peelOverlaps(flow: TreeNode[], absolute: TreeNode[]): void {
  const kept: TreeNode[] = [];
  for (const c of [...flow].sort((a, b) => b.node.area - a.node.area)) {
    const clash = kept.find(
      (k) => overlap(k.node, c.node) && overlapRatio(k.node, c.node) > 0.6
    );
    if (clash) absolute.push(c);
    else kept.push(c);
  }
  flow.length = 0;
  flow.push(...kept);
}

function overlapRatio(a: RawNode, b: RawNode): number {
  const ix = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const iy = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  const inter = ix * iy;
  return inter / Math.min(a.area, b.area || 1);
}

interface Arrangement {
  type: PrimitiveType;
  gap?: number;
  columns?: number;
  alignment?: LayoutPrimitive["alignment"];
}

/** Decide Stack vs Row vs Grid from the geometry of flow children. */
function arrange(parent: RawNode, flow: TreeNode[]): Arrangement {
  if (flow.length <= 1) return { type: "Stack" };

  const nodes = flow.map((f) => f.node);
  // Group into visual rows by top edge.
  const rowClusters = cluster1D(
    nodes.map((n) => ({ value: n.y, id: n.id })),
    Y_TOL
  );
  const rows = rowClusters.length;
  const cols = dominantColumns(nodes);

  // Single row of multiple items -> Row.
  if (rows === 1) {
    return {
      type: "Row",
      gap: medianGap(nodes, "x"),
      alignment: rowAlignment(parent, nodes),
    };
  }

  // Multiple rows AND multiple columns, with even distribution -> Grid.
  const perRow = nodes.length / rows;
  if (rows >= 2 && cols >= 2 && perRow >= 1.6) {
    return { type: "Grid", columns: cols, gap: medianGap(nodes, "x") };
  }

  // Otherwise it's a vertical stack.
  return { type: "Stack", gap: medianGap(nodes, "y") };
}

function medianGap(nodes: RawNode[], axis: "x" | "y"): number {
  const sorted = [...nodes].sort((a, b) =>
    axis === "x" ? a.x - b.x : a.y - b.y
  );
  const gaps: number[] = [];
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    const g =
      axis === "x" ? b.x - (a.x + a.width) : b.y - (a.y + a.height);
    if (g >= 0 && g < 300) gaps.push(Math.round(g));
  }
  if (gaps.length === 0) return 0;
  gaps.sort((a, b) => a - b);
  return gaps[Math.floor(gaps.length / 2)];
}

function rowAlignment(
  parent: RawNode,
  nodes: RawNode[]
): LayoutPrimitive["alignment"] {
  const sorted = [...nodes].sort((a, b) => a.x - b.x);
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  const leftGap = first.x - parent.x;
  const rightGap = parent.x + parent.width - (last.x + last.width);
  const childW = nodes.reduce((s, n) => s + n.width, 0);
  const free = parent.width - childW;

  // Big interior gaps with small outer margins => space-between.
  if (free > parent.width * 0.25 && leftGap < free * 0.3 && rightGap < free * 0.3) {
    return "space-between";
  }
  if (Math.abs(leftGap - rightGap) < 12) return "center";
  if (leftGap < rightGap) return "start";
  return "end";
}

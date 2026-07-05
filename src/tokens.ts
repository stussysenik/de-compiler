// Step 4b: Design-rule tokenization. Deduplicate fonts/colors/sizes across all
// captured nodes and surface the dominant ones as named tokens.

import type { RawNode, DesignTokens } from "./types.ts";
import { spacingScale } from "./geometry.ts";

export function extractTokens(nodes: RawNode[]): DesignTokens {
  return {
    colors: extractColors(nodes),
    fonts: dedupeFonts(nodes),
    fontSizes: dedupeNumbers(nodes.map((n) => n.styles.fontSize)).filter((s) => s >= 8),
    spacing: spacingScale(nodes),
    radii: dedupeNumbers(nodes.map((n) => n.styles.borderRadius)).filter((r) => r > 0),
  };
}

function extractColors(nodes: RawNode[]): Record<string, string> {
  // weight background colors by area, text colors by node count
  const bg = new Map<string, number>();
  const fg = new Map<string, number>();
  const accents = new Map<string, number>();

  for (const n of nodes) {
    const b = n.styles.backgroundColor;
    if (b !== "transparent") {
      bg.set(b, (bg.get(b) ?? 0) + n.area);
      if (!isNeutral(b)) accents.set(b, (accents.get(b) ?? 0) + n.area);
    }
    if (n.role === "text" && n.styles.color !== "transparent") {
      fg.set(n.styles.color, (fg.get(n.styles.color) ?? 0) + 1);
      if (!isNeutral(n.styles.color))
        accents.set(n.styles.color, (accents.get(n.styles.color) ?? 0) + n.area * 0.1);
    }
  }

  const top = (m: Map<string, number>) =>
    [...m.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c);

  const background = top(bg)[0] ?? "#ffffff";
  const text = top(fg)[0] ?? "#000000";
  const accentList = top(accents).filter((c) => c !== background && c !== text);

  const colors: Record<string, string> = { background, text };
  if (accentList[0]) colors.primary = accentList[0];
  if (accentList[1]) colors.secondary = accentList[1];
  // include a small deduped palette for downstream tooling
  accentList.slice(0, 6).forEach((c, i) => {
    colors[`accent${i + 1}`] = c;
  });
  return colors;
}

// neutral = grey/black/white-ish (low saturation) — excluded from accents
function isNeutral(hex: string): boolean {
  const m = hex.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  if (!m) return true;
  const r = parseInt(m[1], 16);
  const g = parseInt(m[2], 16);
  const b = parseInt(m[3], 16);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  return max - min < 24; // near-grey
}

function dedupeFonts(nodes: RawNode[]): string[] {
  const freq = new Map<string, number>();
  for (const n of nodes) {
    const f = n.styles.fontFamily;
    if (f) freq.set(f, (freq.get(f) ?? 0) + 1);
  }
  return [...freq.entries()].sort((a, b) => b[1] - a[1]).map(([f]) => f);
}

function dedupeNumbers(vals: number[]): number[] {
  const set = new Set<number>();
  for (const v of vals) {
    if (Number.isFinite(v) && v > 0) set.add(Math.round(v));
  }
  return [...set].sort((a, b) => a - b);
}

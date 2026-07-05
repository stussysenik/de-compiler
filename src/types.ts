// Shared type definitions for the de-compiler pipeline.

/** A single visible element captured from the rendered page (document coordinates). */
export interface RawNode {
  id: number;
  tag: string;
  // Bounding box in *document* space (scroll-adjusted), so boxes from different
  // scroll positions / viewports share one coordinate system.
  x: number;
  y: number;
  width: number;
  height: number;
  area: number;
  z: number; // resolved stacking order (zIndex, falling back to DOM order)
  position: string; // computed `position`
  text: string; // trimmed textContent of *direct* text (truncated)
  role: NodeRole;
  styles: ComputedBits;
}

/** Coarse semantic role inferred while walking the DOM. */
export type NodeRole =
  | "text"
  | "image"
  | "media"
  | "control" // button / input / a
  | "container"
  | "decorative";

/** The handful of computed-style values we actually use downstream. */
export interface ComputedBits {
  color: string;
  backgroundColor: string;
  borderColor: string;
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  lineHeight: number;
  marginTop: number;
  marginRight: number;
  marginBottom: number;
  marginLeft: number;
  paddingTop: number;
  paddingRight: number;
  paddingBottom: number;
  paddingLeft: number;
  borderRadius: number;
  display: string;
  opacity: number;
}

/** One viewport's worth of captured nodes. */
export interface ViewportCapture {
  width: number;
  height: number;
  scrollHeight: number;
  nodes: RawNode[];
}

/** The full multi-viewport capture for a URL. */
export interface PageCapture {
  url: string;
  capturedAt: string;
  viewports: ViewportCapture[];
}

// ---- Output schema -------------------------------------------------------

export type PrimitiveType = "Stack" | "Row" | "Grid" | "Absolute" | "Leaf";

export interface LayoutPrimitive {
  type: PrimitiveType;
  // semantic label for leaves (e.g. "LogoPrimitive", "TextPrimitive")
  label?: string;
  // geometry (document coords, desktop viewport)
  box: { x: number; y: number; width: number; height: number };
  // layout metadata
  gap?: number;
  columns?: number;
  alignment?: "start" | "center" | "end" | "space-between" | "stretch";
  text?: string;
  children?: LayoutPrimitive[];
}

export interface DesignTokens {
  colors: Record<string, string>;
  fonts: string[];
  fontSizes: number[];
  spacing: number[];
  radii: number[];
}

export interface ResponsiveReport {
  // columns detected for the dominant grid at each captured viewport width
  gridColumnsByViewport: Record<number, number>;
  classification: "fixed" | "fluid" | "responsive" | "unknown";
}

export interface DesignSchema {
  url: string;
  capturedAt: string;
  tokens: DesignTokens;
  responsive: ResponsiveReport;
  layout: LayoutPrimitive;
}

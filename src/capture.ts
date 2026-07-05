// Step 1 + 2: Visual capture (headless browser) and structural extraction
// (computed layout object model). Renders the target URL at several viewport
// widths, auto-scrolls to trigger lazy content, and pulls bounding boxes +
// the computed styles we care about for every *visible* element.

import { chromium, type Browser } from "playwright";
import type { PageCapture, ViewportCapture, RawNode } from "./types.ts";

export interface CaptureOptions {
  viewports?: number[]; // widths in px
  timeoutMs?: number;
  blockMedia?: boolean; // speed up by aborting heavy media
}

const DEFAULT_VIEWPORTS = [375, 768, 1440];

export async function capture(
  url: string,
  opts: CaptureOptions = {}
): Promise<PageCapture> {
  const viewports = opts.viewports ?? DEFAULT_VIEWPORTS;
  const timeout = opts.timeoutMs ?? 45_000;

  const browser: Browser = await chromium.launch({ args: ["--no-sandbox"] });
  const captures: ViewportCapture[] = [];

  try {
    for (const width of viewports) {
      const ctx = await browser.newContext({
        viewport: { width, height: 900 },
        deviceScaleFactor: 1,
        userAgent:
          "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 " +
          "(KHTML, like Gecko) Chrome/124.0 Safari/537.36",
      });
      const page = await ctx.newPage();

      if (opts.blockMedia) {
        await page.route("**/*", (route) => {
          const t = route.request().resourceType();
          if (t === "media" || t === "font") return route.abort();
          return route.continue();
        });
      }

      await page.goto(url, { waitUntil: "domcontentloaded", timeout });
      // best-effort settle; networkidle frequently never fires on live sites
      await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
      await autoScroll(page);
      await page.waitForTimeout(400);

      const result = await page.evaluate(extractInPage);
      captures.push({
        width,
        height: 900,
        scrollHeight: result.scrollHeight,
        nodes: result.nodes as RawNode[],
      });

      await ctx.close();
    }
  } finally {
    await browser.close();
  }

  return {
    url,
    capturedAt: new Date().toISOString(),
    viewports: captures,
  };
}

/** Scroll to the bottom in steps to trigger lazy-loaded / intersection content. */
async function autoScroll(page: import("playwright").Page): Promise<void> {
  await page.evaluate(async () => {
    await new Promise<void>((resolve) => {
      let total = 0;
      const step = 600;
      const timer = setInterval(() => {
        const { scrollHeight } = document.documentElement;
        window.scrollBy(0, step);
        total += step;
        if (total >= scrollHeight - window.innerHeight) {
          clearInterval(timer);
          window.scrollTo(0, 0);
          resolve();
        }
      }, 60);
    });
  });
}

// ---------------------------------------------------------------------------
// The function below is serialized and executed *inside the page*. It must be
// self-contained (no imports, no outer references) and use only DOM globals.
// ---------------------------------------------------------------------------
function extractInPage() {
  const num = (v: string): number => {
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : 0;
  };

  // Normalize any CSS color to #rrggbb / "transparent".
  const toHex = (c: string): string => {
    if (!c || c === "transparent" || c === "rgba(0, 0, 0, 0)") return "transparent";
    const m = c.match(/rgba?\(([^)]+)\)/);
    if (!m) return c;
    const parts = m[1].split(",").map((s) => parseFloat(s.trim()));
    const [r, g, b, a = 1] = parts;
    if (a === 0) return "transparent";
    const hex = (x: number) =>
      Math.round(Math.max(0, Math.min(255, x))).toString(16).padStart(2, "0");
    return `#${hex(r)}${hex(g)}${hex(b)}`;
  };

  const scrollX = window.scrollX;
  const scrollY = window.scrollY;
  const vw = window.innerWidth;
  const docH = document.documentElement.scrollHeight;

  const SKIP = new Set([
    "SCRIPT", "STYLE", "NOSCRIPT", "META", "LINK", "HEAD", "TITLE", "BR", "WBR",
    "TEMPLATE", "PATH", "SVG", "DEFS", "USE", "G",
  ]);

  type Out = {
    id: number; tag: string; x: number; y: number; width: number; height: number;
    area: number; z: number; position: string; text: string; role: string; styles: any;
  };
  const out: Out[] = [];
  let id = 0;

  const all = document.body ? document.body.querySelectorAll("*") : [];
  all.forEach((el) => {
    const tag = el.tagName;
    if (SKIP.has(tag)) return;

    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden") return;
    const opacity = num(cs.opacity);
    if (opacity === 0) return;

    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return;

    // Document-space box.
    const x = r.left + scrollX;
    const y = r.top + scrollY;
    // Ignore boxes entirely outside the rendered document.
    if (y > docH + 200 || y + r.height < -200) return;

    // z order: explicit zIndex, else 0; bumped for non-static positioning.
    let z = parseInt(cs.zIndex, 10);
    if (!Number.isFinite(z)) z = cs.position === "static" ? 0 : 1;

    // crude direct-text extraction (ignore text owned by children)
    let directText = "";
    for (const node of Array.from(el.childNodes)) {
      if (node.nodeType === 3) directText += node.textContent ?? "";
    }
    directText = directText.replace(/\s+/g, " ").trim().slice(0, 120);

    // role inference
    let role = "container";
    if (tag === "IMG" || tag === "PICTURE" || tag === "svg" || tag === "SVG") role = "image";
    else if (tag === "VIDEO" || tag === "CANVAS" || tag === "IFRAME") role = "media";
    else if (tag === "BUTTON" || tag === "A" || tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") role = "control";
    else if (directText.length > 0) role = "text";

    out.push({
      id: id++,
      tag: tag.toLowerCase(),
      x: Math.round(x),
      y: Math.round(y),
      width: Math.round(r.width),
      height: Math.round(r.height),
      area: Math.round(r.width * r.height),
      z,
      position: cs.position,
      text: directText,
      role,
      styles: {
        color: toHex(cs.color),
        backgroundColor: toHex(cs.backgroundColor),
        borderColor: toHex(cs.borderTopColor),
        fontFamily: (cs.fontFamily.split(",")[0] || "").replace(/["']/g, "").trim(),
        fontSize: num(cs.fontSize),
        fontWeight: num(cs.fontWeight) || 400,
        lineHeight: num(cs.lineHeight),
        marginTop: num(cs.marginTop),
        marginRight: num(cs.marginRight),
        marginBottom: num(cs.marginBottom),
        marginLeft: num(cs.marginLeft),
        paddingTop: num(cs.paddingTop),
        paddingRight: num(cs.paddingRight),
        paddingBottom: num(cs.paddingBottom),
        paddingLeft: num(cs.paddingLeft),
        borderRadius: num(cs.borderTopLeftRadius),
        display: cs.display,
        opacity,
      },
    });
  });

  return { scrollHeight: docH, viewportWidth: vw, nodes: out };
}

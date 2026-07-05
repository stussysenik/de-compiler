#!/usr/bin/env -S node --experimental-strip-types
// CLI: decompile <url> [--out file.json] [--viewports 375,768,1440]
//      [--no-media] [--raw raw.json] [--print]

import { writeFile } from "node:fs/promises";
import { capture } from "./capture.ts";
import { decompile } from "./decompile.ts";

interface Args {
  url?: string;
  out?: string;
  raw?: string;
  viewports?: number[];
  blockMedia: boolean;
  print: boolean;
}

function parseArgs(argv: string[]): Args {
  const a: Args = { blockMedia: false, print: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--out") a.out = argv[++i];
    else if (arg === "--raw") a.raw = argv[++i];
    else if (arg === "--no-media") a.blockMedia = true;
    else if (arg === "--print") a.print = true;
    else if (arg === "--viewports")
      a.viewports = argv[++i].split(",").map((s) => parseInt(s.trim(), 10));
    else if (!arg.startsWith("-") && !a.url) a.url = arg;
  }
  return a;
}

function slug(url: string): string {
  return url
    .replace(/^https?:\/\//, "")
    .replace(/[^a-z0-9]+/gi, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.url) {
    console.error(
      "Usage: decompile <url> [--out file.json] [--viewports 375,768,1440] [--no-media] [--raw raw.json] [--print]"
    );
    process.exit(1);
  }
  const url = /^https?:\/\//.test(args.url) ? args.url : `https://${args.url}`;

  console.error(`▸ Capturing ${url} ...`);
  const pageCapture = await capture(url, {
    viewports: args.viewports,
    blockMedia: args.blockMedia,
  });
  for (const vp of pageCapture.viewports) {
    console.error(`  • ${vp.width}px → ${vp.nodes.length} visible nodes`);
  }

  if (args.raw) {
    await writeFile(args.raw, JSON.stringify(pageCapture, null, 2));
    console.error(`▸ Raw capture written to ${args.raw}`);
  }

  console.error("▸ De-compiling layout ...");
  const schema = decompile(pageCapture);
  const json = JSON.stringify(schema, null, 2);

  const out = args.out ?? `${slug(url)}.schema.json`;
  await writeFile(out, json);
  console.error(`▸ Design schema written to ${out}`);
  console.error(
    `  tokens: ${Object.keys(schema.tokens.colors).length} colors, ` +
      `${schema.tokens.fonts.length} fonts, spacing [${schema.tokens.spacing.join(
        ", "
      )}]`
  );
  console.error(`  responsive: ${schema.responsive.classification}`);

  if (args.print) console.log(json);
}

main().catch((err) => {
  console.error("✗ De-compilation failed:", err?.message ?? err);
  process.exit(1);
});

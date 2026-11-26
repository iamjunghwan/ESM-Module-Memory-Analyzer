import { statSync } from "node:fs";
import type { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import type { ModuleFormat, RawEvent } from "./types.ts";

type HookOptions = Parameters<typeof registerHooks>[0];
export type ResolveHook = NonNullable<HookOptions["resolve"]>;
export type LoadHook = NonNullable<HookOptions["load"]>;

export interface RecorderOptions {
  write: (event: RawEvent) => void;
  now: () => number;
  memory: () => { heapUsed: number; rss: number };
  /** 이 접두사로 시작하는 URL(esm-viz 자신)은 기록하지 않는다 */
  ignorePrefix: string;
}

// CJS가 require한 파일은 load 결과에 format이 비어 온다. ESM load는 항상 format이 있다.
function formatFromUrl(url: string): ModuleFormat {
  let pathname = url;
  try {
    pathname = new URL(url).pathname;
  } catch {
    pathname = url.split(/[?#]/)[0] ?? url;
  }
  const lower = pathname.toLowerCase();
  if (lower.endsWith(".json")) return "json";
  if (lower.endsWith(".wasm")) return "wasm";
  if (lower.endsWith(".node")) return "other";
  if (lower.endsWith(".mjs") || lower.endsWith(".mts")) return "module";
  if (lower.endsWith(".cjs") || lower.endsWith(".cts")) return "commonjs";
  return "commonjs";
}

export function toFormat(format: string | null | undefined, url: string): ModuleFormat {
  if (url.startsWith("node:")) return "builtin";
  if (!format) return formatFromUrl(url);
  if (format.startsWith("module")) return "module";
  if (format.startsWith("commonjs")) return "commonjs";
  if (format === "json" || format === "builtin" || format === "wasm") return format;
  return "other";
}

export function sourceSize(source: unknown, url: string): number {
  if (typeof source === "string") return Buffer.byteLength(source);
  if (source instanceof ArrayBuffer) return source.byteLength;
  if (ArrayBuffer.isView(source)) return source.byteLength;
  if (url.startsWith("file:")) {
    try {
      return statSync(fileURLToPath(url)).size;
    } catch {
      return 0;
    }
  }
  return 0;
}

const DYNAMIC_IMPORT = /\bimport\s*\(\s*(['"`])([^'"`$]+?)\1/g;

export function dynamicSpecifiers(source: unknown): Set<string> | null {
  let text: string;
  if (typeof source === "string") {
    text = source;
  } else if (ArrayBuffer.isView(source)) {
    const buf = Buffer.from(source.buffer, source.byteOffset, source.byteLength);
    if (buf.indexOf("import(") === -1 && buf.indexOf("import (") === -1) return null;
    text = buf.toString("utf8");
  } else {
    return null;
  }
  const found = new Set<string>();
  for (const match of text.matchAll(DYNAMIC_IMPORT)) found.add(match[2] as string);
  return found.size > 0 ? found : null;
}

export function createRecorder(opts: RecorderOptions) {
  let enabled = true;
  const loaded = new Set<string>();
  const dynamicByUrl = new Map<string, Set<string>>();

  function fail(error: unknown): void {
    if (!enabled) return;
    enabled = false;
    try {
      const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
      opts.write({ t: "error", message, at: opts.now() });
    } catch {
      // 기록조차 못 하면 조용히 끈다
    }
  }

  const resolve: ResolveHook = (specifier, context, nextResolve) => {
    const result = nextResolve(specifier, context);
    if (enabled) {
      try {
        const from = context.parentURL ?? null;
        const to = result.url;
        const own = to.startsWith(opts.ignorePrefix) || (from !== null && from.startsWith(opts.ignorePrefix));
        if (!own) {
          const dyn = from !== null && (dynamicByUrl.get(from)?.has(specifier) ?? false);
          opts.write({ t: "resolve", from, to, spec: specifier, dyn, at: opts.now() });
        }
      } catch (error) {
        fail(error);
      }
    }
    return result;
  };

  const load: LoadHook = (url, context, nextLoad) => {
    const start = enabled ? opts.now() : 0;
    const result = nextLoad(url, context);
    if (enabled && !loaded.has(url) && !url.startsWith(opts.ignorePrefix)) {
      try {
        loaded.add(url);
        const end = opts.now();
        const { heapUsed, rss } = opts.memory();
        const specs = dynamicSpecifiers(result.source);
        if (specs) dynamicByUrl.set(url, specs);
        opts.write({
          t: "load",
          url,
          format: toFormat(result.format, url),
          bytes: sourceSize(result.source, url),
          start,
          end,
          heapUsed,
          rss,
        });
      } catch (error) {
        fail(error);
      }
    }
    return result;
  };

  return { resolve, load, fail };
}

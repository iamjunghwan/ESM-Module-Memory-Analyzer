import { readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { ProcessRecord, ReportData, ReportModule, ReportProcess } from "./types.ts";

export const PROJECT = "(project)";
export const BUILTIN = "(node)";

export interface PackageLocation {
  name: string;
  dirUrl: string;
  subpath: string;
}

const NODE_MODULES = "/node_modules/";

export function packageOf(url: string): PackageLocation | null {
  const at = url.lastIndexOf(NODE_MODULES);
  if (at === -1) return null;
  const parts = url.slice(at + NODE_MODULES.length).split("/");
  const size = parts[0]?.startsWith("@") ? 2 : 1;
  const nameParts = parts.slice(0, size);
  if (nameParts.length < size || nameParts.some((p) => p === "")) return null;
  return {
    name: decodeURIComponent(nameParts.join("/")),
    dirUrl: url.slice(0, at + NODE_MODULES.length) + nameParts.join("/"),
    subpath: decodeURIComponent(parts.slice(size).join("/")),
  };
}

export function readPackageVersion(dirUrl: string): string | null {
  try {
    const pkg = JSON.parse(readFileSync(new URL(`${dirUrl}/package.json`), "utf8")) as { version?: unknown };
    return typeof pkg.version === "string" ? pkg.version : null;
  } catch {
    return null;
  }
}

/** id에서 parent를 따라 진입점까지 간다. 결과는 진입점이 먼저. 브라우저에도 그대로 들어간다 */
export function whyChain(modules: ReadonlyArray<{ parent: number | null }>, id: number): number[] {
  const chain: number[] = [];
  const seen = new Set<number>();
  let current: number | null = id;
  while (current !== null && current >= 0 && current < modules.length && !seen.has(current)) {
    seen.add(current);
    chain.push(current);
    current = modules[current]?.parent ?? null;
  }
  return chain.reverse();
}

function labelFor(url: string, pkg: PackageLocation | null, cwdUrl: string): string {
  if (pkg) return pkg.subpath;
  if (url.startsWith(cwdUrl)) return decodeURIComponent(url.slice(cwdUrl.length));
  if (url.startsWith("file:")) return fileURLToPath(url);
  return url;
}

export function buildProcess(
  record: ProcessRecord,
  cwd: string,
  readVersion: (dirUrl: string) => string | null,
): ReportProcess {
  const cwdUrl = pathToFileURL(cwd).href.replace(/\/?$/, "/");
  const index = new Map(record.modules.map((m, i) => [m.url, i]));
  const heapByUrl = record.heap ? new Map(record.heap.map((h) => [h.url, h.bytes])) : null;
  const versions = new Map<string, string | null>();
  const importCount = record.modules.map(() => 0);
  const importers = record.modules.map(() => new Set<number>());
  const firstDynamic = new Map<string, boolean>();

  for (const edge of record.edges) {
    const to = index.get(edge.to);
    const from = index.get(edge.from);
    if (to === undefined || from === undefined) continue;
    importCount[to] = (importCount[to] ?? 0) + 1;
    importers[to]?.add(from);
    const key = `${edge.from}\n${edge.to}`;
    if (!firstDynamic.has(key)) firstDynamic.set(key, edge.dynamic);
  }

  const modules: ReportModule[] = record.modules.map((m, id) => {
    const builtin = m.format === "builtin";
    const pkg = builtin ? null : packageOf(m.url);
    let version: string | null = null;
    if (pkg) {
      if (!versions.has(pkg.dirUrl)) versions.set(pkg.dirUrl, readVersion(pkg.dirUrl));
      version = versions.get(pkg.dirUrl) ?? null;
    }
    const parent = m.firstParent === null ? null : (index.get(m.firstParent) ?? null);
    return {
      id,
      url: m.url,
      label: labelFor(m.url, pkg, cwdUrl),
      pkg: builtin ? BUILTIN : pkg ? pkg.name : PROJECT,
      version,
      format: m.format,
      sourceBytes: m.sourceBytes,
      heapBytes: heapByUrl ? (heapByUrl.get(m.url) ?? 0) : null,
      loadStartMs: m.loadStartMs,
      loadEndMs: m.loadEndMs,
      parent,
      importCount: importCount[id] ?? 0,
      importers: [...(importers[id] ?? [])],
      dynamic: parent !== null && (firstDynamic.get(`${m.firstParent}\n${m.url}`) ?? false),
    };
  });

  return {
    pid: record.pid,
    threadId: record.threadId,
    ppid: record.ppid,
    argv: record.argv,
    nodeVersion: record.nodeVersion,
    startedAt: record.startedAt,
    durationMs: record.durationMs,
    exitedNormally: record.exitedNormally,
    exitCode: record.exitCode,
    measureError: record.measureError,
    hasHeap: record.heap !== undefined,
    modules,
    memory: record.memory,
  };
}

export interface BuildReportOptions {
  cwd: string;
  command: string[];
  exitCode: number | null;
  readVersion?: (dirUrl: string) => string | null;
  now?: Date;
}

export function buildReport(records: ProcessRecord[], opts: BuildReportOptions): ReportData {
  const readVersion = opts.readVersion ?? readPackageVersion;
  const processes = records
    .map((r) => buildProcess(r, opts.cwd, readVersion))
    .sort((a, b) => b.modules.length - a.modules.length);
  return {
    generatedAt: (opts.now ?? new Date()).toISOString(),
    cwd: opts.cwd,
    command: opts.command,
    exitCode: opts.exitCode,
    processes,
  };
}

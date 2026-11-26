import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { aggregateHeap, type HeapSnapshotJson } from "./heap.ts";
import type { EventOf, ImportEdge, MemorySample, ModuleRecord, ProcessRecord, RawEvent } from "./types.ts";

export function parseEvents(text: string): RawEvent[] {
  const events: RawEvent[] = [];
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    try {
      events.push(JSON.parse(line) as RawEvent);
    } catch {
      // 강제 종료로 끊긴 줄
    }
  }
  return events;
}

export function assembleRecord(events: RawEvent[]): ProcessRecord | null {
  const start = events.find((e): e is EventOf<"start"> => e.t === "start");
  if (!start) return null;

  const loadedUrls = new Set(events.filter((e): e is EventOf<"load"> => e.t === "load").map((e) => e.url));
  const modules: ModuleRecord[] = [];
  const byUrl = new Map<string, ModuleRecord>();
  const firstParent = new Map<string, string | null>();
  const resolves: EventOf<"resolve">[] = [];
  const memory: MemorySample[] = [];
  let exit: EventOf<"exit"> | null = null;
  let measureError: string | null = null;
  let lastAt = 0;

  const addModule = (m: ModuleRecord) => {
    modules.push(m);
    byUrl.set(m.url, m);
  };

  for (const e of events) {
    if (e.t === "resolve") {
      resolves.push(e);
      lastAt = Math.max(lastAt, e.at);
      if (!firstParent.has(e.to)) firstParent.set(e.to, e.from);
      if (e.to.startsWith("node:") && !loadedUrls.has(e.to) && !byUrl.has(e.to)) {
        addModule({ url: e.to, format: "builtin", sourceBytes: 0, loadStartMs: e.at, loadEndMs: e.at, firstParent: null });
      }
    } else if (e.t === "load") {
      lastAt = Math.max(lastAt, e.end);
      if (byUrl.has(e.url)) continue;
      addModule({ url: e.url, format: e.format, sourceBytes: e.bytes, loadStartMs: e.start, loadEndMs: e.end, firstParent: null });
      memory.push({ atMs: e.end, heapUsed: e.heapUsed, rss: e.rss, afterUrl: e.url });
    } else if (e.t === "exit") {
      exit = e;
      lastAt = Math.max(lastAt, e.at);
    } else if (e.t === "error") {
      lastAt = Math.max(lastAt, e.at);
      measureError ??= e.message;
    }
  }

  for (const m of modules) {
    const parent = firstParent.get(m.url) ?? null;
    m.firstParent = parent !== null && parent !== m.url && byUrl.has(parent) ? parent : null;
  }

  const edges: ImportEdge[] = resolves
    .filter((r) => r.from !== null && byUrl.has(r.from) && byUrl.has(r.to))
    .map((r) => ({ from: r.from as string, to: r.to, specifier: r.spec, dynamic: r.dyn }));

  return {
    pid: start.pid,
    threadId: start.threadId,
    ppid: start.ppid,
    argv: start.argv,
    nodeVersion: start.nodeVersion,
    startedAt: start.startedAt,
    durationMs: exit ? exit.at : lastAt,
    exitedNormally: exit !== null,
    exitCode: exit ? exit.code : null,
    measureError,
    modules,
    edges,
    memory,
  };
}

const RECORD_FILE = /^(\d+)-(\d+)\.ndjson$/;

export function readRecords(dir: string, warn: (message: string) => void = () => {}): ProcessRecord[] {
  const records: ProcessRecord[] = [];
  for (const name of readdirSync(dir).sort()) {
    const match = RECORD_FILE.exec(name);
    if (!match) continue;
    const record = assembleRecord(parseEvents(readFileSync(join(dir, name), "utf8")));
    if (!record) continue;
    const snapshot = join(dir, `${match[1]}-${match[2]}.heapsnapshot`);
    if (existsSync(snapshot)) {
      try {
        record.heap = aggregateHeap(JSON.parse(readFileSync(snapshot, "utf8")) as HeapSnapshotJson);
      } catch (error) {
        warn(`힙 스냅샷을 읽지 못했다 (${name}): ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    records.push(record);
  }
  return records;
}

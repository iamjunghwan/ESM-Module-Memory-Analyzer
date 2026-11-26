import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { assembleRecord, parseEvents, readRecords } from "./record.ts";
import type { RawEvent } from "./types.ts";

const MAIN = "file:///app/main.mjs";
const A = "file:///app/a.cjs";
const start: RawEvent = { t: "start", pid: 10, threadId: 0, ppid: 1, argv: ["node", "main.mjs"], nodeVersion: "v24.18.0", startedAt: 1_700_000_000_000 };
const load = (url: string, at: number, format: "module" | "commonjs" | "builtin" = "module"): RawEvent => ({
  t: "load", url, format, bytes: format === "builtin" ? 0 : 100, start: at, end: at + 1, heapUsed: at * 10, rss: at * 20,
});
const resolve = (from: string | null, to: string, at: number, dyn = false): RawEvent => ({
  t: "resolve", from, to, spec: to.split("/").pop() as string, dyn, at,
});

const events: RawEvent[] = [
  start,
  resolve("file:///app/", MAIN, 1),
  load(MAIN, 2),
  resolve(MAIN, "node:fs", 4),
  resolve(MAIN, A, 5),
  load(A, 6, "commonjs"),
  resolve(MAIN, A, 8, true),
  resolve(MAIN, "file:///app/node_modules/esbuild/esbuild.exe", 9),
  resolve(A, "node:path", 10),
  load("node:path", 11, "builtin"),
  { t: "exit", code: 0, at: 20 },
];

test("parseEvents는 끊긴 마지막 줄과 빈 줄을 건너뛴다", () => {
  const text = `${JSON.stringify(start)}\n\n${JSON.stringify(load(MAIN, 2))}\n{"t":"load","url":"fi`;
  assert.deepEqual(parseEvents(text), [start, load(MAIN, 2)]);
});

test("모듈은 로드 순서대로 한 번씩, load 없는 builtin은 첫 resolve 시각으로 넣는다", () => {
  const record = assembleRecord(events);
  assert.ok(record);
  assert.deepEqual(record.modules.map((m) => [m.url, m.format, m.loadStartMs]), [
    [MAIN, "module", 2],
    ["node:fs", "builtin", 4],
    [A, "commonjs", 6],
    ["node:path", "builtin", 11],
  ]);
  assert.equal(record.modules[1]?.sourceBytes, 0);
});

test("firstParent는 기록된 모듈일 때만 남긴다", () => {
  const record = assembleRecord(events);
  assert.deepEqual(record?.modules.map((m) => m.firstParent), [null, MAIN, MAIN, A]);
});

test("edges는 기록된 모듈 사이의 import만, 중복을 포함해 남긴다", () => {
  const record = assembleRecord(events);
  assert.deepEqual(record?.edges, [
    { from: MAIN, to: "node:fs", specifier: "node:fs", dynamic: false },
    { from: MAIN, to: A, specifier: "a.cjs", dynamic: false },
    { from: MAIN, to: A, specifier: "a.cjs", dynamic: true },
    { from: A, to: "node:path", specifier: "node:path", dynamic: false },
  ]);
});

test("메모리 샘플은 load마다 하나, exit가 있으면 정상 종료다", () => {
  const record = assembleRecord(events);
  assert.deepEqual(record?.memory, [
    { atMs: 3, heapUsed: 20, rss: 40, afterUrl: MAIN },
    { atMs: 7, heapUsed: 60, rss: 120, afterUrl: A },
    { atMs: 12, heapUsed: 110, rss: 220, afterUrl: "node:path" },
  ]);
  assert.equal(record?.exitedNormally, true);
  assert.equal(record?.exitCode, 0);
  assert.equal(record?.durationMs, 20);
  assert.equal(record?.pid, 10);
  assert.equal(record?.measureError, null);
});

test("exit가 없으면 비정상 종료로, 마지막 이벤트 시각을 길이로 본다", () => {
  const record = assembleRecord(events.slice(0, -1));
  assert.equal(record?.exitedNormally, false);
  assert.equal(record?.exitCode, null);
  assert.equal(record?.durationMs, 12);
});

test("error 이벤트가 있으면 measureError에 남긴다", () => {
  const record = assembleRecord([start, load(MAIN, 2), { t: "error", message: "Error: boom\n    at x", at: 5 }]);
  assert.equal(record?.measureError, "Error: boom\n    at x");
});

test("start가 없으면 null이다", () => {
  assert.equal(assembleRecord([load(MAIN, 2)]), null);
});

test("readRecords는 기록 파일마다 하나씩 읽고 힙 스냅샷을 붙인다", () => {
  const dir = mkdtempSync(join(tmpdir(), "esm-viz-record-"));
  writeFileSync(join(dir, "10-0-1000.ndjson"), events.map((e) => JSON.stringify(e)).join("\n"));
  writeFileSync(join(dir, "11-0-1000.ndjson"), [{ ...start, pid: 11 }, load(MAIN, 2)].map((e) => JSON.stringify(e)).join("\n"));
  writeFileSync(join(dir, "notes.txt"), "무시한다");
  writeFileSync(
    join(dir, "10-0-1000.heapsnapshot"),
    JSON.stringify({
      snapshot: { meta: { node_fields: ["type", "name", "id", "self_size", "edge_count"], node_types: [["code"]], edge_fields: ["type", "name_or_index", "to_node"], edge_types: [["internal"]] } },
      nodes: [],
      edges: [],
      strings: [],
    }),
  );
  writeFileSync(join(dir, "11-0-1000.heapsnapshot"), "{ 깨진 파일");
  const warnings: string[] = [];
  const records = readRecords(dir, (m) => warnings.push(m));
  assert.deepEqual(records.map((r) => r.pid), [10, 11]);
  assert.deepEqual(records[0]?.heap, []);
  assert.equal(records[1]?.heap, undefined);
  assert.equal(warnings.length, 1);
});

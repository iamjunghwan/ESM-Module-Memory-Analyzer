import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { EventOf, RawEvent } from "../src/types.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const REGISTER = pathToFileURL(join(ROOT, "src", "register.ts")).href;
const BASIC = join(ROOT, "fixtures", "basic");

function runWithRegister(extraEnv: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "esm-viz-reg-"));
  const env: NodeJS.ProcessEnv = { ...process.env, NODE_OPTIONS: "", ESM_VIZ_DIR: dir, ...extraEnv };
  delete env.NODE_TEST_CONTEXT;
  const result = spawnSync(process.execPath, ["--import", REGISTER, "main.mjs"], { cwd: BASIC, env, encoding: "utf8", timeout: 60_000 });
  return { result, dir, files: readdirSync(dir) };
}

function readEvents(file: string): RawEvent[] {
  return readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line) as RawEvent);
}

const ofType = <T extends RawEvent["t"]>(events: RawEvent[], t: T) =>
  events.filter((e): e is EventOf<T> => e.t === t);

test("register는 이벤트를 프로세스별 NDJSON에 남긴다", () => {
  const { result, dir, files } = runWithRegister();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /hello basic/);
  const ndjson = files.filter((f) => f.endsWith(".ndjson"));
  assert.equal(ndjson.length, 1);
  assert.match(ndjson[0] as string, /^\d+-0-\d+\.ndjson$/);

  const events = readEvents(join(dir, ndjson[0] as string));
  assert.equal(events[0]?.t, "start");
  assert.equal(events.at(-1)?.t, "exit");
  assert.equal(ofType(events, "error").length, 0);

  const loads = ofType(events, "load");
  const formatOf = (suffix: string) => loads.find((e) => e.url.endsWith(suffix))?.format;
  assert.equal(formatOf("/basic/main.mjs"), "module");
  assert.equal(formatOf("/lib/greet.cjs"), "commonjs");
  assert.equal(formatOf("/lib/util.cjs"), "commonjs");
  assert.equal(formatOf("/data.json"), "json");
  assert.equal(formatOf("/node_modules/dep/index.js"), "commonjs");
  assert.equal(formatOf("/node_modules/@scope/pkg/index.js"), "module");
  assert.ok(loads.every((e) => e.heapUsed > 0 && e.rss > 0));

  const resolves = ofType(events, "resolve");
  assert.equal(resolves.find((e) => e.spec === "./later.mjs")?.dyn, true);
  assert.equal(resolves.find((e) => e.spec === "./lib/greet.cjs")?.dyn, false);

  const self = pathToFileURL(join(ROOT, "src")).href;
  assert.ok(loads.every((e) => !e.url.startsWith(self)), "esm-viz 자신은 기록하지 않는다");
});

test("ESM_VIZ_HEAP=1이면 종료할 때 힙 스냅샷을 남긴다", () => {
  const { result, files } = runWithRegister({ ESM_VIZ_HEAP: "1" });
  assert.equal(result.status, 0, result.stderr);
  assert.ok(files.some((f) => /^\d+-0-\d+\.heapsnapshot$/.test(f)), files.join(", "));
});

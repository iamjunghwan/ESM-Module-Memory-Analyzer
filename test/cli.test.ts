import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { ReportData, ReportProcess } from "../src/types.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const CLI = join(ROOT, "src", "cli.ts");
const REGISTER = pathToFileURL(join(ROOT, "src", "register.ts")).href;
const TSX_CLI = fileURLToPath(import.meta.resolve("tsx/cli"));
const NODE = process.execPath;

function cleanEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, NODE_OPTIONS: "" };
  delete env.NODE_TEST_CONTEXT;
  delete env.ESM_VIZ_DIR;
  delete env.ESM_VIZ_HEAP;
  return { ...env, ...extra };
}

function readReport(file: string): ReportData | null {
  if (!existsSync(file)) return null;
  const match = /<script type="application\/json" id="esm-viz-data">([\s\S]*?)<\/script>/.exec(readFileSync(file, "utf8"));
  return match ? (JSON.parse(match[1] as string) as ReportData) : null;
}

function runCli(fixture: string, command: string[], flags: string[] = []) {
  const out = join(mkdtempSync(join(tmpdir(), "esm-viz-cli-")), "report.html");
  const result = spawnSync(NODE, [CLI, ...flags, "--out", out, "--", ...command], {
    cwd: join(ROOT, "fixtures", fixture),
    encoding: "utf8",
    timeout: 60_000,
    env: cleanEnv(),
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr, data: readReport(out) };
}

const find = (p: ReportProcess | undefined, suffix: string) => p?.modules.find((m) => m.url.endsWith(suffix));

test("basic: ESM·CJS·JSON·builtin·동적 import·재사용을 기록한다", () => {
  const { status, stdout, stderr, data } = runCli("basic", [NODE, "main.mjs"]);
  assert.equal(status, 0, stderr);
  assert.match(stdout, /hello basic/);
  assert.match(stderr, /esm-viz: 리포트/);
  assert.ok(data);
  assert.equal(data.exitCode, 0);
  assert.equal(data.processes.length, 1);
  const p = data.processes[0];
  assert.equal(p?.exitedNormally, true);
  assert.equal(p?.hasHeap, false);

  const main = find(p, "/basic/main.mjs");
  assert.equal(main?.format, "module");
  assert.equal(main?.pkg, "(project)");
  assert.equal(main?.parent, null);
  assert.equal(find(p, "/data.json")?.format, "json");
  assert.equal(p?.modules.find((m) => m.url === "node:fs")?.format, "builtin");
  assert.equal(p?.modules.find((m) => m.url === "node:path")?.pkg, "(node)");
  assert.deepEqual([find(p, "/dep/index.js")?.pkg, find(p, "/dep/index.js")?.version, find(p, "/dep/index.js")?.format], ["dep", "1.2.3", "commonjs"]);
  assert.deepEqual([find(p, "/@scope/pkg/index.js")?.pkg, find(p, "/@scope/pkg/index.js")?.version], ["@scope/pkg", "0.1.0"]);

  const later = find(p, "/later.mjs");
  assert.equal(later?.dynamic, true);
  assert.equal(later?.parent, main?.id);
  const greet = find(p, "/lib/greet.cjs");
  assert.equal(greet?.importCount, 2);
  assert.deepEqual(greet?.importers.sort(), [main?.id, later?.id].sort());

  const self = pathToFileURL(join(ROOT, "src")).href;
  assert.ok(p?.modules.every((m) => !m.url.startsWith(self)), "esm-viz 자신은 없다");
  assert.ok((p?.memory.length ?? 0) > 0);
});

test("--heap이면 모듈별 heap 추정이 채워진다", () => {
  const { status, stderr, data } = runCli("basic", [NODE, "main.mjs"], ["--heap"]);
  assert.equal(status, 0, stderr);
  const p = data?.processes[0];
  assert.equal(p?.hasHeap, true);
  assert.ok((find(p, "/basic/main.mjs")?.heapBytes ?? 0) > 0);
});

test("child: 자식 프로세스도 따로 기록하고 모듈이 많은 쪽을 앞에 둔다", () => {
  const { status, stderr, data } = runCli("child", [NODE, "main.mjs"]);
  assert.equal(status, 0, stderr);
  assert.equal(data?.processes.length, 2);
  const [first, second] = data?.processes ?? [];
  assert.ok(find(first, "/child.mjs"), "모듈이 많은 자식이 먼저");
  assert.ok(find(second, "/child/main.mjs"));
  assert.equal(first?.ppid, second?.pid);
});

test("tsx: tsx로 돌린 TypeScript 모듈을 기록한다", () => {
  const { status, stderr, data } = runCli("tsx", [NODE, TSX_CLI, "main.ts"]);
  assert.equal(status, 0, stderr);
  const p = data?.processes.find((q) => find(q, "/tsx/main.ts"));
  assert.ok(p, "main.ts를 실행한 프로세스가 있다");
  const main = find(p, "/tsx/main.ts");
  const util = find(p, "/tsx/util.ts");
  assert.equal(main?.format, "module");
  assert.equal(util?.parent, main?.id);
});

test("fail: 대상의 exit code를 그대로 돌려주고 리포트에 남긴다", () => {
  const { status, data } = runCli("fail", [NODE, "main.mjs"]);
  assert.equal(status, 3);
  assert.equal(data?.exitCode, 3);
  assert.equal(data?.processes[0]?.exitCode, 3);
  assert.ok(find(data?.processes[0], "/loaded.mjs"));
});

test("fail: 강제 종료된 프로세스는 비정상 종료로 남고 그때까지의 기록은 남는다", () => {
  const { status, data } = runCli("fail", [NODE, "killed.mjs"]);
  assert.notEqual(status, 0);
  assert.equal(data?.processes[0]?.exitedNormally, false);
  assert.ok(find(data?.processes[0], "/loaded.mjs"));
});

test("report: CLI 없이 --import로 남긴 기록에서 리포트를 만든다", () => {
  const dir = mkdtempSync(join(tmpdir(), "esm-viz-direct-"));
  const run = spawnSync(NODE, ["--import", REGISTER, "main.mjs"], {
    cwd: join(ROOT, "fixtures", "basic"),
    encoding: "utf8",
    timeout: 60_000,
    env: cleanEnv({ ESM_VIZ_DIR: dir }),
  });
  assert.equal(run.status, 0, run.stderr);
  const out = join(dir, "report.html");
  const report = spawnSync(NODE, [CLI, "report", dir, "--out", out], { encoding: "utf8", env: cleanEnv(), timeout: 60_000 });
  assert.equal(report.status, 0, report.stderr);
  const data = readReport(out);
  assert.equal(data?.processes.length, 1);
  assert.equal(data?.exitCode, null);
});

test("인자가 없으면 사용법을 보이고 2로 끝난다", () => {
  const result = spawnSync(NODE, [CLI], { encoding: "utf8", env: cleanEnv(), timeout: 60_000 });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /사용법/);
});

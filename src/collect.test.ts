import assert from "node:assert/strict";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { BUILTIN, PROJECT, buildProcess, buildReport, packageOf, whyChain } from "./collect.ts";
import type { ProcessRecord } from "./types.ts";

const CWD = process.platform === "win32" ? "C:\\proj" : "/proj";
const ROOT = pathToFileURL(CWD).href;
const MAIN = `${ROOT}/src/main.js`;
const DEP = `${ROOT}/node_modules/dep/index.js`;
const SCOPED = `${ROOT}/node_modules/@s/p/lib/x.js`;

function record(overrides: Partial<ProcessRecord> = {}): ProcessRecord {
  const mod = (url: string, format: "module" | "commonjs" | "builtin", at: number, firstParent: string | null) => ({
    url, format, sourceBytes: format === "builtin" ? 0 : at * 100, loadStartMs: at, loadEndMs: at + 1, firstParent,
  });
  return {
    pid: 1, threadId: 0, ppid: 0, argv: ["node", "main.js"], nodeVersion: "v24.18.0", startedAt: 0,
    durationMs: 50, exitedNormally: true, exitCode: 0, measureError: null,
    modules: [mod(MAIN, "module", 1, null), mod(DEP, "commonjs", 2, MAIN), mod(SCOPED, "module", 3, MAIN), mod("node:fs", "builtin", 4, DEP)],
    edges: [
      { from: MAIN, to: DEP, specifier: "dep", dynamic: false },
      { from: MAIN, to: SCOPED, specifier: "@s/p", dynamic: true },
      { from: SCOPED, to: DEP, specifier: "dep", dynamic: false },
      { from: SCOPED, to: DEP, specifier: "dep", dynamic: false },
      { from: DEP, to: "node:fs", specifier: "fs", dynamic: false },
    ],
    memory: [{ atMs: 2, heapUsed: 1, rss: 2, afterUrl: MAIN }],
    ...overrides,
  };
}

test("packageOf는 마지막 node_modules 다음의 패키지를 찾는다", () => {
  assert.deepEqual(packageOf("file:///p/node_modules/dep/index.js"), { name: "dep", dirUrl: "file:///p/node_modules/dep", subpath: "index.js" });
  assert.deepEqual(packageOf("file:///p/node_modules/@scope/pkg/lib/a.js"), { name: "@scope/pkg", dirUrl: "file:///p/node_modules/@scope/pkg", subpath: "lib/a.js" });
  assert.deepEqual(packageOf("file:///p/node_modules/.pnpm/tsx@4.23.15/node_modules/tsx/dist/cli.mjs"), {
    name: "tsx", dirUrl: "file:///p/node_modules/.pnpm/tsx@4.23.15/node_modules/tsx", subpath: "dist/cli.mjs",
  });
  assert.equal(packageOf("file:///p/src/main.js"), null);
  assert.equal(packageOf("node:fs"), null);
});

test("whyChain은 parent를 따라 진입점부터 늘어놓는다", () => {
  assert.deepEqual(whyChain([{ parent: null }, { parent: 0 }, { parent: 1 }], 2), [0, 1, 2]);
  assert.deepEqual(whyChain([{ parent: null }], 0), [0]);
});

test("whyChain은 순환이 있어도 멈춘다", () => {
  assert.deepEqual(whyChain([{ parent: 1 }, { parent: 0 }], 0), [1, 0]);
});

test("buildProcess는 패키지·라벨·버전을 붙인다", () => {
  const calls: string[] = [];
  const p = buildProcess(record(), CWD, (dir) => {
    calls.push(dir);
    return dir.endsWith("/dep") ? "1.2.3" : null;
  });
  assert.deepEqual(p.modules.map((m) => [m.pkg, m.label, m.version]), [
    [PROJECT, "src/main.js", null],
    ["dep", "index.js", "1.2.3"],
    ["@s/p", "lib/x.js", null],
    [BUILTIN, "node:fs", null],
  ]);
  assert.equal(calls.length, 2, "패키지마다 버전을 한 번만 읽는다");
});

test("buildProcess는 재사용 횟수·import한 곳·parent·동적 여부를 계산한다", () => {
  const p = buildProcess(record(), CWD, () => null);
  const dep = p.modules[1];
  assert.equal(dep?.importCount, 3);
  assert.deepEqual(dep?.importers, [0, 2]);
  assert.equal(dep?.parent, 0);
  assert.equal(dep?.dynamic, false);
  assert.equal(p.modules[2]?.dynamic, true);
  assert.equal(p.modules[0]?.parent, null);
  assert.deepEqual(p.modules.map((m) => m.id), [0, 1, 2, 3]);
});

test("heap이 있으면 모듈별 heapBytes를 채우고 없으면 null이다", () => {
  assert.equal(buildProcess(record(), CWD, () => null).hasHeap, false);
  assert.equal(buildProcess(record(), CWD, () => null).modules[0]?.heapBytes, null);
  const p = buildProcess(record({ heap: [{ url: MAIN, bytes: 4096 }] }), CWD, () => null);
  assert.equal(p.hasHeap, true);
  assert.deepEqual(p.modules.map((m) => m.heapBytes), [4096, 0, 0, 0]);
});

test("buildReport는 모듈이 많은 프로세스를 앞에 둔다", () => {
  const small = record({ pid: 2, modules: record().modules.slice(0, 1), edges: [] });
  const data = buildReport([small, record()], { cwd: CWD, command: ["node", "main.js"], exitCode: 0, readVersion: () => null, now: new Date("2026-11-26T00:00:00Z") });
  assert.deepEqual(data.processes.map((p) => p.pid), [1, 2]);
  assert.equal(data.generatedAt, "2026-11-26T00:00:00.000Z");
  assert.equal(data.exitCode, 0);
  assert.deepEqual(data.command, ["node", "main.js"]);
});

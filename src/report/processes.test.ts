import assert from "node:assert/strict";
import { test } from "node:test";
import { buildProcessTree, processRole, type ProcInput, type ProcNode, type ProcRow } from "./processes.ts";

const NEXT = "C:\\b\\node_modules\\.pnpm\\next@16.4.6\\node_modules\\next";
const P = (pid: number, ppid: number, entry: string, startedAt: number, mainFile: string | null = null, args: string[] = [], threadId = 0): ProcInput => ({
  pid, threadId, ppid, startedAt, argv: ["C:\\node.exe", entry, ...args], mainFile,
});

/** next build를 pnpm으로 돌렸을 때의 모양. 순서는 모듈 수 순이라 뒤섞여 있다 */
const NEXT_BUILD: ProcInput[] = [
  /* 0 */ P(2364, 32036, `${NEXT}\\dist\\bin\\next`, 10, null, ["build"]),
  /* 1 */ P(32036, 33776, `${NEXT}\\dist\\bin\\next`, 5, null, ["build"]),
  ...Array.from({ length: 15 }, (_, k) =>
    /* 2..16 */ P(100 + k, 2364, `${NEXT}\\dist\\compiled\\jest-worker\\processChild.js`, 20 + k, `.next/server/app/p${k}/page.js`)),
  /* 17 */ P(500, 2364, "C:\\b\\.next\\build\\chunks\\pool_entry-[turbopack-node]_transforms_postcss_ts_0tp._.js", 15, null, ["55003"]),
  /* 18 */ P(600, 2364, "C:\\b\\node_modules\\.pnpm\\typescript@5.8.3\\node_modules\\typescript\\bin\\tsc", 12, null, ["--noEmit"]),
  /* 19 */ P(700, 9828, "C:\\npm\\node_modules\\pnpm\\bin\\pnpm.mjs", 1, null, ["build"]),
];

function flatten(rows: ProcRow[]): ProcNode[] {
  return rows.flatMap((r) => (r.kind === "group" ? flatten(r.members) : [r, ...flatten(r.children)]));
}

test("processRole은 잘 알려진 도구에 사람이 읽는 이름을 붙인다", () => {
  assert.equal(processRole(["node", `${NEXT}\\dist\\bin\\next`, "build"], true), "Next CLI");
  assert.equal(processRole(["node", `${NEXT}\\dist\\bin\\next`, "build"], false), "Next 빌드");
  assert.equal(processRole(["node", `${NEXT}\\dist\\compiled\\jest-worker\\processChild.js`], false), "Next 빌드 워커");
  assert.equal(processRole(["node", "C:\\b\\.next\\build\\chunks\\pool_entry-[turbopack-node]_transforms_postcss_ts_0tp._.js"], false), "Turbopack PostCSS 변환");
  assert.equal(processRole(["node", "C:\\b\\.next\\build\\chunks\\pool_entry-[turbopack-node]_other_x._.js"], false), "Turbopack 변환");
  assert.equal(processRole(["node", "/x/node_modules/typescript/bin/tsc", "--noEmit"], false), "타입 검사 (tsc)");
  assert.equal(processRole(["node", "/x/node_modules/typescript/bin/tsc", "--showConfig", "--project", "tsconfig.json"], false), "tsconfig 읽기 (tsc)");
  assert.equal(processRole(["node", "/x/node_modules/pnpm/bin/pnpm.cjs"], false), "pnpm 실행기");
  assert.equal(processRole(["node", "/x/node_modules/tsx/dist/cli.mjs"], false), "tsx 실행기");
  assert.equal(processRole(["node", "/x/node_modules/tailwindcss/lib/cli.js"], false), "Tailwind CSS");
});

test("processRole은 모르는 도구를 패키지와 파일 이름으로, 프로젝트 스크립트를 파일 이름으로 부른다", () => {
  assert.equal(processRole(["node", "/x/node_modules/@scope/tool/bin/run.js"], false), "@scope/tool › run.js");
  assert.equal(processRole(["node", "/x/node_modules/.pnpm/esbuild@0.28/node_modules/esbuild/lib/main.js"], false), "esbuild › main.js");
  assert.equal(processRole(["node", "C:\\proj\\scripts\\build.ts"], false), "build.ts");
  assert.equal(processRole(["node"], false), "node");
});

test("buildProcessTree는 부모·자식 트리를 시작 순서로 만든다", () => {
  const rows = buildProcessTree(NEXT_BUILD);
  assert.deepEqual(rows.map((r) => (r.kind === "process" ? [r.index, r.role] : r.key)), [[19, "pnpm 실행기"], [1, "Next CLI"]]);
  const cli = rows[1] as ProcNode;
  assert.deepEqual(cli.children.map((r) => (r.kind === "process" ? [r.index, r.role, r.detail] : r.key)), [[0, "Next 빌드", "build"]]);
  const build = cli.children[0] as ProcNode;
  assert.deepEqual(build.children.map((r) => [r.kind, r.role]), [
    ["process", "타입 검사 (tsc)"],
    ["process", "Turbopack PostCSS 변환"],
    ["group", "Next 빌드 워커"],
  ]);
  assert.equal((build.children[0] as ProcNode).detail, "--noEmit");
});

test("같은 역할의 형제가 셋 이상이면 시작 순서대로 묶는다", () => {
  const build = ((buildProcessTree(NEXT_BUILD)[1] as ProcNode).children[0] as ProcNode);
  const group = build.children[2];
  assert.ok(group && group.kind === "group");
  assert.equal(group.key, "0:Next 빌드 워커");
  assert.equal(group.members.length, 15);
  assert.deepEqual(group.members.slice(0, 2).map((m) => [m.index, m.detail]), [[2, ".next/server/app/p0/page.js"], [3, ".next/server/app/p1/page.js"]]);
});

test("형제가 둘뿐이면 묶지 않는다", () => {
  const rows = buildProcessTree([
    P(1, 0, "/x/main.js", 0),
    P(2, 1, `${NEXT}/dist/compiled/jest-worker/processChild.js`, 1, "a.js"),
    P(3, 1, `${NEXT}/dist/compiled/jest-worker/processChild.js`, 2, "b.js"),
  ]);
  assert.deepEqual((rows[0] as ProcNode).children.map((r) => r.kind), ["process", "process"]);
});

test("워커 스레드는 같은 pid의 메인 스레드 아래에 둔다", () => {
  const rows = buildProcessTree([P(1, 0, "/x/main.js", 0), P(1, 0, "/x/main.js", 1, null, [], 2)]);
  assert.equal(rows.length, 1);
  assert.deepEqual((rows[0] as ProcNode).children.map((r) => r.kind === "process" && r.index), [1]);
});

test("ppid가 순환해도 멈추고 모든 프로세스를 한 번씩 담는다", () => {
  const procs = [P(1, 2, "/x/a.js", 0), P(2, 1, "/x/b.js", 1), P(3, 3, "/x/c.js", 2)];
  const all = flatten(buildProcessTree(procs)).map((n) => n.index).sort();
  assert.deepEqual(all, [0, 1, 2]);
});

test("모든 프로세스가 정확히 한 번 나온다", () => {
  const all = flatten(buildProcessTree(NEXT_BUILD)).map((n) => n.index).sort((a, b) => a - b);
  assert.deepEqual(all, NEXT_BUILD.map((_, i) => i));
});

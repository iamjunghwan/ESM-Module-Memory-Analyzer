# 프로세스 표 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 리포트의 프로세스 선택 상자를 "하는 일 · 대표 파일 · 시간 · rss · 모듈 · 상태"가 보이는 트리 표로 바꾼다.

**Architecture:** 역할 이름과 트리·묶음 계산은 순수 함수 `processRole`·`buildProcessTree`(`src/report/processes.ts`)가 맡는다. `squarify`처럼 `toString()`으로 브라우저 스크립트에 넣는다. `clientMain`은 그 결과를 표로 그리고, 행을 누르면 기존 선택 흐름(`state.proc` → `renderAll`)을 탄다. `ReportData` 형식은 바꾸지 않는다.

**Tech Stack:** TypeScript (erasable syntax), node:test, 외부 의존성 없음

**Spec:** [docs/superpowers/specs/2026-11-26-process-table-design.md](../specs/2026-11-26-process-table-design.md)

## Global Constraints

- 프로젝트: `C:\Users\oT26116\Desktop\my\esm-viz`. Windows, Node 24.2+, pnpm 10
- 런타임 의존성 0개. `erasableSyntaxOnly`. 상대 import는 `.ts` 확장자
- `processRole` `buildProcessTree` `squarify` `whyChain` `clientMain`은 `toString()`으로 HTML에 들어간다. import·바깥 변수를 쓰면 안 된다(이 다섯 함수끼리 서로 부르는 것은 된다)
- 테스트 이름과 사용자에게 보이는 문구는 한국어 `-다`체
- 커밋은 태스크마다 한다(승인됨). gitmoji + `-다`체, 끝에 `Co-Authored-By: Claude <실제 모델> <noreply@anthropic.com>`. 푸시하지 않는다

---

### Task 1: 역할 이름과 프로세스 트리

**Files:**
- Create: `src/report/processes.ts`, `src/report/processes.test.ts`

**Interfaces:**
- Produces:
  - `interface ProcInput { pid: number; threadId: number; ppid: number; startedAt: number; argv: string[]; mainFile: string | null }`
  - `interface ProcNode { kind: "process"; index: number; role: string; detail: string; children: ProcRow[] }`
  - `interface ProcGroup { kind: "group"; key: string; role: string; members: ProcNode[] }`
  - `type ProcRow = ProcNode | ProcGroup`
  - `processRole(argv: string[], relaunches: boolean): string`
  - `buildProcessTree(procs: ProcInput[]): ProcRow[]` — `index`는 `procs` 안의 위치

- [ ] **Step 1: 테스트를 쓴다** — `src/report/processes.test.ts`

```ts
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
```

- [ ] **Step 2: 실패하는지 본다**

Run: `pnpm exec tsx --test src/report/processes.test.ts`
Expected: FAIL — `Cannot find module ... processes.ts`

- [ ] **Step 3: `src/report/processes.ts`를 쓴다**

```ts
export interface ProcInput {
  pid: number;
  threadId: number;
  ppid: number;
  startedAt: number;
  argv: string[];
  /** 처음 불러온 프로젝트 JS 모듈의 라벨. 없으면 null */
  mainFile: string | null;
}

export interface ProcNode {
  kind: "process";
  index: number;
  role: string;
  detail: string;
  children: ProcRow[];
}

export interface ProcGroup {
  kind: "group";
  key: string;
  role: string;
  members: ProcNode[];
}

export type ProcRow = ProcNode | ProcGroup;

/**
 * entry 스크립트(argv[1])로 사람이 읽는 역할 이름을 붙인다.
 * relaunches: 자식 중에 같은 entry가 있다 (Next CLI가 자기 자신을 다시 띄우는 경우).
 * 브라우저 스크립트에 toString()으로 들어가므로 바깥을 참조하지 않는다.
 */
export function processRole(argv: string[], relaunches: boolean): string {
  const entry = (argv[1] ?? "").replace(/\\/g, "/");
  if (/\/next\/dist\/bin\/next$/.test(entry)) return relaunches ? "Next CLI" : "Next 빌드";
  const known: [RegExp, string][] = [
    [/\/jest-worker\/processChild\.js$/, "Next 빌드 워커"],
    [/pool_entry-\[turbopack-node\]_transforms_postcss/, "Turbopack PostCSS 변환"],
    [/pool_entry-\[turbopack-node\]/, "Turbopack 변환"],
    [/\/typescript\/bin\/tsc$/, "타입 검사 (tsc)"],
    [/\/pnpm\/bin\/pnpm\.[cm]?js$/, "pnpm 실행기"],
    [/\/tsx\/dist\/cli\.m?js$/, "tsx 실행기"],
    [/\/tailwindcss\/(.*\/)?cli/, "Tailwind CSS"],
  ];
  for (const [pattern, name] of known) if (pattern.test(entry)) return name;
  if (entry === "") return "node";
  const base = entry.split("/").pop() || entry;
  const marker = "/node_modules/";
  const at = entry.lastIndexOf(marker);
  if (at === -1) return base;
  const parts = entry.slice(at + marker.length).split("/");
  const pkg = parts[0]?.startsWith("@") ? parts.slice(0, 2).join("/") : (parts[0] ?? "");
  return `${pkg} › ${base}`;
}

/**
 * 프로세스를 부모·자식 트리로 늘어놓고, 같은 부모 아래 같은 역할이 셋 이상이면 묶는다.
 * 브라우저 스크립트에 toString()으로 들어간다. 바깥에서는 processRole만 부른다.
 */
export function buildProcessTree(procs: ProcInput[]): ProcRow[] {
  const entryOf = (p: ProcInput) => (p.argv[1] ?? "").replace(/\\/g, "/");
  const parentOf = (i: number): number => {
    const p = procs[i] as ProcInput;
    const host = p.threadId !== 0 ? p.pid : p.ppid;
    const j = procs.findIndex((q) => q.pid === host && q.threadId === 0);
    return j === i ? -1 : j;
  };
  const kids = new Map<number, number[]>();
  const roots: number[] = [];
  procs.forEach((_, i) => {
    const parent = parentOf(i);
    if (parent < 0) roots.push(i);
    else kids.set(parent, [...(kids.get(parent) ?? []), i]);
  });
  const byStart = (a: number, b: number) => (procs[a] as ProcInput).startedAt - (procs[b] as ProcInput).startedAt;

  const group = (nodes: ProcNode[], parent: number): ProcRow[] => {
    const byRole = new Map<string, ProcNode[]>();
    for (const n of nodes) byRole.set(n.role, [...(byRole.get(n.role) ?? []), n]);
    const out: ProcRow[] = [];
    const placed = new Set<string>();
    for (const n of nodes) {
      const same = byRole.get(n.role) ?? [n];
      if (same.length < 3) out.push(n);
      else if (!placed.has(n.role)) {
        placed.add(n.role);
        out.push({ kind: "group", key: `${parent}:${n.role}`, role: n.role, members: same });
      }
    }
    return out;
  };

  const seen = new Set<number>();
  const build = (i: number): ProcNode | null => {
    if (seen.has(i)) return null;
    seen.add(i);
    const p = procs[i] as ProcInput;
    const childIndexes = [...(kids.get(i) ?? [])].sort(byStart);
    const relaunches = childIndexes.some((k) => entryOf(procs[k] as ProcInput) === entryOf(p));
    const children: ProcNode[] = [];
    for (const k of childIndexes) {
      const child = build(k);
      if (child) children.push(child);
    }
    return {
      kind: "process",
      index: i,
      role: processRole(p.argv, relaunches),
      detail: p.mainFile ?? p.argv.slice(2).join(" "),
      children: group(children, i),
    };
  };

  const top: ProcNode[] = [];
  for (const r of [...roots].sort(byStart)) {
    const n = build(r);
    if (n) top.push(n);
  }
  // 순환하는 ppid 때문에 뿌리에서 닿지 않은 것
  for (let i = 0; i < procs.length; i++) {
    const n = build(i);
    if (n) top.push(n);
  }
  return group(top, -1);
}
```

- [ ] **Step 4: 통과하는지 본다**

Run: `pnpm exec tsx --test src/report/processes.test.ts` 그다음 `pnpm typecheck`
Expected: PASS (8 tests), 타입 오류 없음

- [ ] **Step 5: 커밋한다**

```bash
git add src/report/processes.ts src/report/processes.test.ts docs/superpowers
git commit -m "✨ feat: 프로세스에 역할 이름을 붙이고 트리로 묶는다"
```

---

### Task 2: 리포트에 프로세스 표를 넣는다

**Files:**
- Modify: `src/report/client.ts`, `src/report/html.ts`, `src/report/style.ts`, `src/report/html.test.ts`, `docs/worklog/2026-11-26-esm-viz.md`

**Interfaces:**
- Consumes: `processRole`, `buildProcessTree`, `ProcRow`, `ProcInput` (Task 1)
- Produces: 리포트 HTML의 `<section id="procs">` 표. 요약(`#summary`)에는 더 이상 `<select id="proc">`가 없다

- [ ] **Step 1: html 테스트를 고친다** — `src/report/html.test.ts`의 마지막 테스트

```ts
test("브라우저 스크립트는 문법이 맞고 넣은 함수를 모두 담는다", () => {
  const code = clientScript();
  assert.ok(!code.includes("</script"));
  assert.doesNotThrow(() => new Function(code));
  for (const name of ["function squarify", "function whyChain", "function processRole", "function buildProcessTree", "function clientMain", "clientMain();"]) {
    assert.ok(code.includes(name), name);
  }
});

test("renderHtml에는 프로세스 표 자리가 있다", () => {
  assert.ok(renderHtml(DATA).includes('<section id="procs" class="panel" hidden></section>'));
});
```

Run: `pnpm exec tsx --test src/report/html.test.ts` → FAIL (`function processRole`, procs 자리 없음)

- [ ] **Step 2: `src/report/html.ts`를 고친다**

import에 `import { buildProcessTree, processRole } from "./processes.ts";`를 더한다. `clientScript()`의 배열에서 `whyChain.toString(),` 다음에 두 줄을 넣는다.

```ts
    processRole.toString(),
    buildProcessTree.toString(),
```

`<header id="summary" class="summary"></header>` 바로 다음 줄에 넣는다.

```html
<section id="procs" class="panel" hidden></section>
```

- [ ] **Step 3: `src/report/style.ts`를 고친다**

`.proc { … }`, `.proc select { … }` 두 줄을 지우고 STYLE 끝(닫는 백틱 앞)에 더한다.

```css
.procs-scroll { max-height: 320px; overflow: auto; }
.procs-table { width: 100%; border-collapse: collapse; font-size: 13px; }
.procs-table th { text-align: left; font-weight: 600; color: var(--muted); font-size: 12px; padding: 4px 8px; border-bottom: 1px solid var(--line); position: sticky; top: 0; background: var(--panel); }
.procs-table td { padding: 4px 8px; border-bottom: 1px solid var(--line); white-space: nowrap; }
.procs-table .num { text-align: right; font-variant-numeric: tabular-nums; }
.procs-table .file { max-width: 420px; overflow: hidden; text-overflow: ellipsis; color: var(--muted); }
.procs-table .st { color: var(--muted); font-size: 12px; }
.procs-table tr[data-proc], .procs-table tr.group { cursor: pointer; }
.procs-table tr[data-proc]:hover td, .procs-table tr.group:hover td { background: color-mix(in srgb, var(--accent) 8%, transparent); }
.procs-table tr.on td { background: color-mix(in srgb, var(--accent) 18%, transparent); }
.procs-table tr.group td:first-child { font-weight: 600; }
.tog { display: inline-block; width: 18px; border: 0; padding: 0; background: none; color: var(--muted); font: inherit; cursor: pointer; text-align: left; }
```

- [ ] **Step 4: `src/report/client.ts`를 고친다**

(a) 맨 위 import·declare를 이렇게 바꾼다.

```ts
import type { whyChain as WhyChain } from "../collect.ts";
import type { ReportData, ReportModule, ReportProcess } from "../types.ts";
import type { buildProcessTree as BuildProcessTree, ProcRow } from "./processes.ts";
import type { squarify as Squarify } from "./treemap.ts";

// html.ts가 같은 스크립트에 함께 넣는 함수들
declare const squarify: typeof Squarify;
declare const whyChain: typeof WhyChain;
declare const buildProcessTree: typeof BuildProcessTree;
```

(b) `argvSummary` 함수와 `processTreeOrder` 함수를 지운다(더 쓰지 않는다).

(c) `renderSummary`에서 `const options = …;` 블록과 `<label class="proc">…</label>` 줄, 끝의 `($("proc") as HTMLSelectElement).onchange = …;` 블록을 지운다. 나머지(stat 다섯 개와 measureError 경고)는 그대로 둔다.

(d) `endState` 함수 바로 다음에 넣는다.

```ts
  function mainFileOf(p: ReportProcess): string | null {
    const m = p.modules.find((x) => x.pkg === PROJECT && (x.format === "module" || x.format === "commonjs"));
    return m ? m.label : null;
  }

  const procTree: ProcRow[] = Array.isArray(data.processes)
    ? buildProcessTree(
        data.processes.map((p) => ({
          pid: p.pid,
          threadId: p.threadId,
          ppid: p.ppid,
          startedAt: p.startedAt,
          argv: p.argv,
          mainFile: mainFileOf(p),
        })),
      )
    : [];
  const openRows = new Set<string>();
  const STATUS = { ok: "", quiet: "종료 기록 없음", broken: "끊김" } as const;

  /** 선택된 프로세스까지 가는 행을 펼친다 */
  function openPathTo(index: number): void {
    const visit = (rows: ProcRow[], trail: string[]): boolean => {
      for (const r of rows) {
        if (r.kind === "group") {
          if (visit(r.members, [...trail, r.key])) return true;
        } else if (r.index === index) {
          for (const key of trail) openRows.add(key);
          return true;
        } else if (visit(r.children, [...trail, `p${r.index}`])) {
          return true;
        }
      }
      return false;
    };
    visit(procTree, []);
  }

  function selectProcess(index: number): void {
    state.proc = index;
    state.zoom = null;
    state.selection = null;
    state.range = null;
    if (state.metric === "heap" && !proc().hasHeap) state.metric = "size";
    renderAll();
  }

  function maxRss(p: ReportProcess): number {
    return p.memory.reduce((s, m) => Math.max(s, m.rss), 0);
  }

  function span(values: number[], fmt: (n: number) => string): string {
    const lo = Math.min(...values);
    const hi = Math.max(...values);
    return lo === hi ? fmt(lo) : `${fmt(lo)}–${fmt(hi)}`;
  }

  function renderProcesses(): void {
    const el = $("procs");
    if (data.processes.length < 2) {
      el.hidden = true;
      return;
    }
    el.hidden = false;
    const lines: string[] = [];
    const indent = (depth: number) => `style="padding-left:${8 + depth * 18}px"`;
    const toggle = (key: string, open: boolean) =>
      `<button type="button" class="tog" data-toggle="${esc(key)}" aria-expanded="${open}">${open ? "▾" : "▸"}</button>`;
    const walk = (rows: ProcRow[], depth: number): void => {
      for (const r of rows) {
        if (r.kind === "group") {
          const open = openRows.has(r.key);
          const ps = r.members.map((m) => data.processes[m.index] as ReportProcess);
          const states = ps.map(endState);
          const quiet = states.filter((s) => s === "quiet").length;
          const broken = states.filter((s) => s === "broken").length;
          const status = [quiet ? `${STATUS.quiet} ${quiet}` : "", broken ? `${STATUS.broken} ${broken}` : ""].filter(Boolean).join(" · ");
          lines.push(
            `<tr class="group" data-toggle="${esc(r.key)}"><td ${indent(depth)}>${toggle(r.key, open)}${esc(r.role)} ${r.members.length}개</td>` +
              `<td class="file">펼치면 하나씩 보인다</td><td class="num">${span(ps.map((p) => p.durationMs), fmtMs)}</td>` +
              `<td class="num">${span(ps.map(maxRss), fmtBytes)}</td><td class="num">${span(ps.map((p) => p.modules.length), String)}</td>` +
              `<td class="st">${esc(status)}</td></tr>`,
          );
          if (open) walk(r.members, depth + 1);
        } else {
          const p = data.processes[r.index] as ReportProcess;
          const key = `p${r.index}`;
          const hasChildren = r.children.length > 0;
          const open = openRows.has(key);
          const who = `pid ${p.pid}${p.threadId ? ` · worker ${p.threadId}` : ""}`;
          lines.push(
            `<tr data-proc="${r.index}"${r.index === state.proc ? ' class="on"' : ""} title="${esc(who)}"><td ${indent(depth)}>` +
              `${hasChildren ? toggle(key, open) : '<span class="tog"></span>'}${esc(r.role)}</td>` +
              `<td class="file" title="${esc(r.detail)}">${esc(r.detail)}</td><td class="num">${fmtMs(p.durationMs)}</td>` +
              `<td class="num">${fmtBytes(maxRss(p))}</td><td class="num">${p.modules.length}</td><td class="st">${STATUS[endState(p)]}</td></tr>`,
          );
          if (hasChildren && open) walk(r.children, depth + 1);
        }
      }
    };
    walk(procTree, 0);
    el.innerHTML =
      `<div class="panel-head"><h2>프로세스 ${data.processes.length}개</h2><span class="hint">행을 누르면 그 프로세스를 본다 · ▸를 누르면 펼친다</span></div>` +
      `<div class="procs-scroll"><table class="procs-table"><thead><tr><th>하는 일</th><th>대표 파일 · 인자</th><th class="num">시간</th><th class="num">최대 rss</th><th class="num">모듈</th><th>상태</th></tr></thead>` +
      `<tbody>${lines.join("")}</tbody></table></div>`;
    el.querySelectorAll<HTMLElement>("[data-toggle]").forEach((t) => {
      t.onclick = (ev) => {
        ev.stopPropagation();
        const key = t.dataset.toggle as string;
        if (openRows.has(key)) openRows.delete(key);
        else openRows.add(key);
        renderProcesses();
      };
    });
    el.querySelectorAll<HTMLTableRowElement>("tr[data-proc]").forEach((tr) => {
      tr.onclick = () => selectProcess(Number(tr.dataset.proc));
    });
  }
```

(e) `renderAll`에서 `renderSummary();` 다음 줄에 `renderProcesses();`를 넣는다.

(f) 맨 아래 시작 부분에서 `setupTimeline();` 바로 앞에 `openPathTo(state.proc);`를 넣는다.

- [ ] **Step 5: 테스트와 타입 검사**

Run: `pnpm test` 그다음 `pnpm typecheck`
Expected: 전부 PASS (59 + Task 1의 8 = 67개 안팎, 실제 수를 적는다), 타입 오류 없음

- [ ] **Step 6: 실제 데이터로 화면을 본다**

`reports/rerender.mjs`(git 제외)를 쓴다: 인자로 받은 리포트 HTML에서 `<script type="application/json" id="esm-viz-data">…</script>`의 JSON을 꺼내 `src/report/html.ts`의 `renderHtml`로 `<이름>-v3.html`을 쓴다. `reports/blog.html`(사용자가 방금 만든 next build 리포트)과 `reports/blog-vanilla.html`에 돌린다.

```bash
node reports/rerender.mjs reports/blog.html
"/c/Program Files/Google/Chrome/Application/chrome.exe" --headless=new --disable-gpu --hide-scrollbars --window-size=1400,1100 --virtual-time-budget=5000 --screenshot="C:/Users/oT26116/Desktop/my/esm-viz/reports/blog-v3.png" "file:///C:/Users/oT26116/Desktop/my/esm-viz/reports/blog-v3.html"
```

확인: 표가 요약 아래에 있다. 뿌리에 pnpm 실행기와 Next CLI가 있고, 그 아래 Next 빌드가 선택(강조)된 채 펼쳐져 있다. 그 아래에 타입 검사, Turbopack PostCSS 변환, "Next 빌드 워커 15개" 묶음 행이 있다. 묶음은 처음에 접혀 있다. 브라우저 콘솔 오류가 없다(`--dump-dom`으로 `#treemap`에 `<g class="cell`이 있는지도 본다). blog-vanilla도 같은 방법으로 확인한다.

- [ ] **Step 7: 작업 기록**

`docs/worklog/2026-11-26-esm-viz.md`의 "결정한 것"에 한 줄을 더한다: 프로세스 선택 상자를 역할 이름이 붙은 트리 표로 바꿨다(스펙 `2026-11-26-process-table-design.md`).

- [ ] **Step 8: 커밋한다**

```bash
git add src/report docs/worklog
git commit -m "✨ feat: 프로세스 선택 상자를 역할이 보이는 트리 표로 바꾼다"
```

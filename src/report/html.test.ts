import assert from "node:assert/strict";
import { test } from "node:test";
import type { ReportData } from "../types.ts";
import { clientScript, escapeJsonForHtml, renderHtml } from "./html.ts";

const DATA: ReportData = {
  generatedAt: "2026-11-26T00:00:00.000Z",
  cwd: "/proj",
  command: ["node", "main.js"],
  exitCode: 1,
  processes: [
    {
      pid: 1, threadId: 0, ppid: 0, argv: ["node", "/proj/main.js"], nodeVersion: "v24.18.0", startedAt: 0,
      durationMs: 10, exitedNormally: true, exitCode: 1, measureError: null, hasHeap: false,
      memory: [{ atMs: 1, heapUsed: 10, rss: 20, afterUrl: "file:///proj/</script><b>.js" }],
      modules: [
        {
          id: 0, url: "file:///proj/</script><b>.js", label: "</script><b>.js", pkg: "(project)", version: null,
          format: "module", sourceBytes: 12, heapBytes: null, loadStartMs: 0, loadEndMs: 1, parent: null,
          importCount: 0, importers: [], dynamic: false,
        },
      ],
    },
  ],
};

test("escapeJsonForHtml은 <와 줄 구분자를 이스케이프하고 값은 그대로 둔다", () => {
  const value = { url: "file:///a/</script><b>", line: "a b c" };
  const escaped = escapeJsonForHtml(JSON.stringify(value));
  assert.ok(!escaped.includes("<"));
  assert.ok(!escaped.includes(" ") && !escaped.includes(" "));
  assert.deepEqual(JSON.parse(escaped), value);
});

test("renderHtml에 넣은 데이터를 그대로 꺼낼 수 있다", () => {
  const html = renderHtml(DATA);
  const match = /<script type="application\/json" id="esm-viz-data">([\s\S]*?)<\/script>/.exec(html);
  assert.ok(match);
  assert.deepEqual(JSON.parse(match[1] as string), DATA);
  assert.equal(html.match(/<\/script>/g)?.length, 2, "데이터가 script 태그를 끊지 않는다");
});

test("renderHtml은 외부 자원 없이 한 파일로 열린다", () => {
  const html = renderHtml(DATA);
  assert.ok(html.startsWith("<!doctype html>"));
  assert.ok(!/<script[^>]+src=|<link[^>]+href=/.test(html));
  assert.ok(html.includes("prefers-color-scheme: dark"));
});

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

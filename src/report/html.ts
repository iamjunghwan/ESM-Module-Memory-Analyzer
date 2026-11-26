import { whyChain } from "../collect.ts";
import type { ReportData } from "../types.ts";
import { clientMain } from "./client.ts";
import { buildProcessTree, processRole } from "./processes.ts";
import { STYLE } from "./style.ts";
import { squarify } from "./treemap.ts";

export function escapeJsonForHtml(json: string): string {
  return json.replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

export function clientScript(): string {
  return [
    "const __name = (fn) => fn;", // tsx(esbuild)가 함수 안에 넣는 이름 도우미 대비
    squarify.toString(),
    whyChain.toString(),
    processRole.toString(),
    buildProcessTree.toString(),
    clientMain.toString(),
    "clientMain();",
  ].join("\n");
}

export function renderHtml(data: ReportData): string {
  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>esm-viz 리포트</title>
<style>${STYLE}</style>
</head>
<body>
<div id="banner" class="banner" hidden></div>
<div id="banner-info" class="banner info" hidden></div>
<header id="summary" class="summary"></header>
<section id="procs" class="panel" hidden></section>
<section class="panel">
  <div class="panel-head"><h2>로드 과정</h2><span class="keys"><span class="k-rss">━ rss</span> <span class="k-heap">━ heapUsed</span></span><span class="hint">드래그해서 구간을 고른다 · 클릭하면 해제 · 메모리 증가분은 GC 때문에 흔들리는 참고치다</span></div>
  <svg id="timeline" class="timeline" role="img" aria-label="메모리와 모듈 로드 시간축"></svg>
</section>
<main class="body">
  <section class="panel">
    <div class="panel-head"><nav id="crumbs" class="crumbs"></nav><div id="metric" class="metric" role="group" aria-label="크기 기준"></div></div>
    <svg id="treemap" class="treemap" role="img" aria-label="패키지 트리맵"></svg>
    <div id="legend" class="legend"></div>
  </section>
  <aside id="detail" class="panel detail"></aside>
</main>
<script type="application/json" id="esm-viz-data">${escapeJsonForHtml(JSON.stringify(data))}</script>
<script>
${clientScript()}
</script>
</body>
</html>
`;
}

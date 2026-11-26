import type { whyChain as WhyChain } from "../collect.ts";
import type { ReportData, ReportModule, ReportProcess } from "../types.ts";
import type { buildProcessTree as BuildProcessTree, ProcRow } from "./processes.ts";
import type { squarify as Squarify } from "./treemap.ts";

// html.ts가 같은 스크립트에 함께 넣는 함수들
declare const squarify: typeof Squarify;
declare const whyChain: typeof WhyChain;
declare const buildProcessTree: typeof BuildProcessTree;

/** 브라우저에서 돈다. toString()으로 HTML에 들어가므로 이 함수 밖을 참조하지 않는다 */
export function clientMain(): void {
  type Metric = "size" | "heap" | "count";
  type Selection = { kind: "module"; id: number } | { kind: "package"; name: string } | null;
  interface Cell {
    label: string;
    value: number;
    color: string;
    title: string;
    selected: boolean;
    onClick: () => void;
  }

  const SVG_NS = "http://www.w3.org/2000/svg";
  const FORMATS = ["module", "commonjs", "json", "builtin", "wasm", "other"] as const;
  const PROJECT = "(project)";
  const TL = { h: 170, padL: 56, padR: 12, padT: 10, tickH: 14, gap: 8, bottom: 16 };

  const data = JSON.parse(document.getElementById("esm-viz-data")?.textContent ?? "{}") as ReportData;
  const state = {
    proc: 0,
    metric: "size" as Metric,
    zoom: null as string | null,
    selection: null as Selection,
    range: null as [number, number] | null,
  };
  let tlScale = { left: TL.padL, plotW: 1, duration: 1 };

  const $ = (id: string) => document.getElementById(id) as HTMLElement;
  const proc = (): ReportProcess => data.processes[state.proc] as ReportProcess;

  function fmtBytes(n: number): string {
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / 1024 / 1024).toFixed(1)} MB`;
  }
  function fmtMs(n: number): string {
    return n < 1000 ? `${Math.round(n)} ms` : `${(n / 1000).toFixed(2)} s`;
  }
  function esc(s: string): string {
    return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  }
  function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>, parent: Element): SVGElementTagNameMap[K] {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    parent.appendChild(el);
    return el;
  }
  function metricValue(m: ReportModule): number {
    if (state.metric === "count") return 1;
    if (state.metric === "heap") return m.heapBytes ?? 0;
    return m.sourceBytes;
  }
  function fmtMetric(n: number): string {
    return state.metric === "count" ? `${n}개` : fmtBytes(n);
  }
  function inRange(m: ReportModule): boolean {
    return state.range === null || (m.loadStartMs >= state.range[0] && m.loadStartMs <= state.range[1]);
  }
  function hue(name: string): number {
    let h = 0;
    for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) % 360;
    return h;
  }
  function moduleName(m: ReportModule): string {
    return m.pkg === PROJECT ? m.label : `${m.pkg} › ${m.label}`;
  }
  function selectedModules(): ReportModule[] {
    const s = state.selection;
    const p = proc();
    if (s === null) return [];
    if (s.kind === "module") return p.modules[s.id] ? [p.modules[s.id] as ReportModule] : [];
    return p.modules.filter((m) => m.pkg === s.name);
  }

  // 종료 기록이 없는 프로세스: 부모가 정상 종료했고 대상이 성공했다면 부모가 끝낸 것(quiet)으로 본다
  function endState(p: ReportProcess): "ok" | "quiet" | "broken" {
    if (p.exitedNormally) return "ok";
    if (data.exitCode !== 0 || p.measureError) return "broken";
    const parent = data.processes.find((q) => q.pid === p.ppid && q.threadId === 0);
    return parent !== undefined && parent.exitedNormally ? "quiet" : "broken";
  }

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
          if (r.children.length > 0) openRows.add(`p${r.index}`);
          return true;
        } else if (visit(r.children, [...trail, `p${r.index}`])) {
          return true;
        }
      }
      return false;
    };
    visit(procTree, []);
  }

  function selectProcess(index: number, refocus = false): void {
    state.proc = index;
    state.zoom = null;
    state.selection = null;
    state.range = null;
    if (state.metric === "heap" && !proc().hasHeap) state.metric = "size";
    renderAll();
    if (refocus) renderProcesses({ proc: index });
  }

  function maxRss(p: ReportProcess): number {
    return p.memory.reduce((s, m) => Math.max(s, m.rss), 0);
  }

  function span(values: number[], fmt: (n: number) => string): string {
    const lo = Math.min(...values);
    const hi = Math.max(...values);
    return lo === hi ? fmt(lo) : `${fmt(lo)}–${fmt(hi)}`;
  }

  let procsRendered = false;

  function renderProcesses(focus?: { toggle?: string; proc?: number; groupRow?: string }): void {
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
            `<tr class="group" tabindex="0" data-toggle="${esc(r.key)}"><td ${indent(depth)}>${toggle(r.key, open)}${esc(r.role)} ${r.members.length}개</td>` +
              `<td class="file">${open ? "" : "펼치면 하나씩 보인다"}</td><td class="num">${span(ps.map((p) => p.durationMs), fmtMs)}</td>` +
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
            `<tr data-proc="${r.index}" tabindex="0"${r.index === state.proc ? ' class="on"' : ""} title="${esc(who)}"><td ${indent(depth)}>` +
              `${hasChildren ? toggle(key, open) : '<span class="tog"></span>'}${esc(r.role)}</td>` +
              `<td class="file" title="${esc(r.detail)}">${esc(r.detail)}</td><td class="num">${fmtMs(p.durationMs)}</td>` +
              `<td class="num">${fmtBytes(maxRss(p))}</td><td class="num">${p.modules.length}</td><td class="st">${STATUS[endState(p)]}</td></tr>`,
          );
          if (hasChildren && open) walk(r.children, depth + 1);
        }
      }
    };
    walk(procTree, 0);
    const prevScroll = el.querySelector<HTMLElement>(".procs-scroll")?.scrollTop ?? 0;
    el.innerHTML =
      `<div class="panel-head"><h2>프로세스 ${data.processes.length}개</h2><span class="hint">행을 누르면 그 프로세스를 본다 · ▸를 누르면 펼친다</span></div>` +
      `<div class="procs-scroll"><table class="procs-table"><thead><tr><th>하는 일</th><th>대표 파일 · 인자</th><th class="num">시간</th><th class="num">최대 rss</th><th class="num">모듈</th><th>상태</th></tr></thead>` +
      `<tbody>${lines.join("")}</tbody></table></div>`;
    const box = el.querySelector<HTMLElement>(".procs-scroll");
    const flip = (key: string): void => {
      if (openRows.has(key)) openRows.delete(key);
      else openRows.add(key);
    };
    el.querySelectorAll<HTMLElement>("button[data-toggle]").forEach((t) => {
      t.onclick = (ev) => {
        ev.stopPropagation();
        const key = t.dataset.toggle as string;
        flip(key);
        renderProcesses({ toggle: key });
      };
    });
    el.querySelectorAll<HTMLTableRowElement>("tr.group").forEach((tr) => {
      const key = tr.dataset.toggle as string;
      tr.onclick = () => {
        flip(key);
        renderProcesses({ toggle: key });
      };
      tr.onkeydown = (ev) => {
        if (ev.target !== tr || (ev.key !== "Enter" && ev.key !== " ")) return;
        ev.preventDefault();
        flip(key);
        renderProcesses({ groupRow: key });
      };
    });
    el.querySelectorAll<HTMLTableRowElement>("tr[data-proc]").forEach((tr) => {
      const index = Number(tr.dataset.proc);
      tr.onclick = () => selectProcess(index);
      tr.onkeydown = (ev) => {
        if (ev.target !== tr || (ev.key !== "Enter" && ev.key !== " ")) return;
        ev.preventDefault();
        selectProcess(index, true);
      };
    });
    if (box) {
      if (!procsRendered) {
        const on = box.querySelector<HTMLElement>("tr.on");
        if (on) {
          const head = box.querySelector<HTMLElement>("thead")?.offsetHeight ?? 0;
          const top = on.offsetTop;
          const bottom = top + on.offsetHeight;
          if (top - head < box.scrollTop) box.scrollTop = Math.max(0, top - head);
          else if (bottom > box.scrollTop + box.clientHeight) box.scrollTop = bottom - box.clientHeight;
        }
      } else {
        box.scrollTop = prevScroll;
      }
    }
    procsRendered = true;
    if (focus?.toggle !== undefined) {
      el.querySelectorAll<HTMLElement>("button[data-toggle]").forEach((btn) => {
        if (btn.dataset.toggle === focus.toggle) btn.focus({ preventScroll: true });
      });
    }
    if (focus?.groupRow !== undefined) {
      el.querySelectorAll<HTMLElement>("tr.group").forEach((r) => {
        if (r.dataset.toggle === focus.groupRow) r.focus({ preventScroll: true });
      });
    }
    if (focus?.proc !== undefined) {
      el.querySelectorAll<HTMLElement>("tr[data-proc]").forEach((r) => {
        if (Number(r.dataset.proc) === focus.proc) r.focus({ preventScroll: true });
      });
    }
  }

  function renderBanner(): void {
    const el = $("banner");
    const info = $("banner-info");
    const parts: string[] = [];
    if (data.exitCode !== null && data.exitCode !== 0) parts.push(`대상 명령이 exit code ${data.exitCode}로 끝났다.`);
    const broken = data.processes.filter((p) => endState(p) === "broken").length;
    if (broken > 0) parts.push(`정상 종료되지 않은 프로세스 ${broken}개 — 기록이 중간에 끊겼을 수 있다.`);
    el.hidden = parts.length === 0;
    el.textContent = parts.join(" ");
    const quiet = data.processes.filter((p) => endState(p) === "quiet").length;
    info.hidden = quiet === 0;
    info.textContent = quiet > 0 ? `종료 기록이 없는 프로세스 ${quiet}개 — 부모 프로세스가 일을 마친 뒤 끝냈을 수 있다.` : "";
  }

  function renderSummary(): void {
    const p = proc();
    const counts = FORMATS.map((f) => [f, p.modules.filter((m) => m.format === f).length] as const).filter(([, n]) => n > 0);
    const total = p.modules.reduce((s, m) => s + m.sourceBytes, 0);
    const maxHeap = p.memory.reduce((s, m) => Math.max(s, m.heapUsed), 0);
    const peakRss = p.memory.reduce((s, m) => Math.max(s, m.rss), 0);
    $("summary").innerHTML = `
      <div class="stat"><b>${p.modules.length}</b><span>모듈 (${counts.map(([f, n]) => `${f} ${n}`).join(" · ")})</span></div>
      <div class="stat"><b>${fmtBytes(total)}</b><span>소스 합계</span></div>
      <div class="stat"><b>${fmtBytes(maxHeap)}</b><span>최대 heapUsed</span></div>
      <div class="stat"><b>${fmtBytes(peakRss)}</b><span>최대 rss</span></div>
      <div class="stat"><b>${fmtMs(p.durationMs)}</b><span>시간</span></div>
      ${p.measureError ? `<p class="warn">측정이 중간에 꺼졌다: ${esc(p.measureError.split("\n")[0] ?? "")}</p>` : ""}`;
  }

  function fmtOf(f: string): string {
    return (FORMATS as readonly string[]).includes(f) ? f : "other";
  }

  function drawRange(el: Element, range: [number, number]): void {
    const memH = TL.h - TL.padT - TL.tickH - TL.gap - TL.bottom;
    const fullH = memH + TL.gap + TL.tickH;
    const x = (ms: number) => TL.padL + (ms / tlScale.duration) * tlScale.plotW;
    const rect = el.querySelector(".range") ?? svg("rect", { class: "range" }, el);
    rect.setAttribute("x", String(x(range[0])));
    rect.setAttribute("y", String(TL.padT));
    rect.setAttribute("width", String(Math.max(1, x(range[1]) - x(range[0]))));
    rect.setAttribute("height", String(fullH));
  }

  function renderTimeline(): void {
    const el = $("timeline");
    const p = proc();
    const width = Math.max(320, el.clientWidth || el.parentElement?.clientWidth || 800);
    el.setAttribute("viewBox", `0 0 ${width} ${TL.h}`);
    el.setAttribute("height", String(TL.h));
    el.replaceChildren();

    const plotW = width - TL.padL - TL.padR;
    const memH = TL.h - TL.padT - TL.tickH - TL.gap - TL.bottom;
    const tickY = TL.padT + memH + TL.gap;
    const duration = Math.max(1, p.durationMs);
    tlScale = { left: TL.padL, plotW, duration };
    const x = (ms: number) => TL.padL + (ms / duration) * plotW;
    const maxMem = Math.max(1, p.memory.reduce((s, m) => Math.max(s, m.rss, m.heapUsed), 0));
    const y = (bytes: number) => TL.padT + memH - (bytes / maxMem) * memH;
    const fullH = tickY + TL.tickH - TL.padT;

    svg("line", { x1: TL.padL, y1: TL.padT + memH, x2: width - TL.padR, y2: TL.padT + memH, class: "axis" }, el);
    svg("text", { x: TL.padL - 6, y: TL.padT + 10, class: "label end" }, el).textContent = fmtBytes(maxMem);
    svg("text", { x: TL.padL - 6, y: TL.padT + memH, class: "label end" }, el).textContent = "0";
    svg("text", { x: TL.padL, y: TL.h - 2, class: "label" }, el).textContent = "0";
    svg("text", { x: width - TL.padR, y: TL.h - 2, class: "label end" }, el).textContent = fmtMs(duration);

    const sel = selectedModules();
    if (sel.length > 0) {
      const a = sel.reduce((s, m) => Math.min(s, m.loadStartMs), Infinity);
      const b = sel.reduce((s, m) => Math.max(s, m.loadEndMs), 0);
      svg("rect", { x: x(a), y: TL.padT, width: Math.max(2, x(b) - x(a)), height: fullH, class: "shade" }, el);
    }
    for (const key of ["rss", "heapUsed"] as const) {
      const points = p.memory.map((s) => `${x(s.atMs).toFixed(1)},${y(s[key]).toFixed(1)}`).join(" ");
      if (points) svg("polyline", { points, class: `line ${key}` }, el);
    }
    const selIds = new Set(sel.map((m) => m.id));
    const drawTick = (m: ReportModule) =>
      svg("line", {
        x1: x(m.loadStartMs), x2: x(m.loadStartMs), y1: tickY, y2: tickY + TL.tickH,
        class: `tick f-${fmtOf(m.format)}${selIds.has(m.id) ? " on" : ""}${inRange(m) ? "" : " out"}`,
      }, el);
    for (const m of p.modules) if (!selIds.has(m.id)) drawTick(m);
    for (const m of p.modules) if (selIds.has(m.id)) drawTick(m);
    if (state.range) drawRange(el, state.range);
  }

  function msAt(ev: PointerEvent): number {
    const el = $("timeline");
    const box = el.getBoundingClientRect();
    const viewWidth = Number(el.getAttribute("viewBox")?.split(" ")[2] ?? box.width);
    const px = ((ev.clientX - box.left) / box.width) * viewWidth;
    return Math.min(tlScale.duration, Math.max(0, ((px - tlScale.left) / tlScale.plotW) * tlScale.duration));
  }

  function setupTimeline(): void {
    const el = $("timeline");
    let from: number | null = null;
    let committed: [number, number] | null = null;
    const cancel = (): void => {
      if (from === null) return;
      from = null;
      state.range = committed;
      renderTimeline();
    };
    el.addEventListener("pointerdown", (ev) => {
      if (ev.button !== 0) return;
      committed = state.range;
      from = msAt(ev);
      el.setPointerCapture(ev.pointerId);
    });
    el.addEventListener("pointermove", (ev) => {
      if (from === null) return;
      const to = msAt(ev);
      state.range = [Math.min(from, to), Math.max(from, to)];
      drawRange(el, state.range);
    });
    el.addEventListener("pointercancel", cancel);
    el.addEventListener("lostpointercapture", cancel);
    el.addEventListener("pointerup", (ev) => {
      if (from === null) return;
      const to = msAt(ev);
      const a = Math.min(from, to);
      const b = Math.max(from, to);
      from = null;
      state.range = b - a < tlScale.duration / 200 ? null : [a, b];
      renderTimeline();
      renderTreemap();
      renderDetail();
    });
  }

  function fit(s: string, px: number): string {
    const max = Math.floor(px / 7);
    return s.length <= max ? s : `${s.slice(0, Math.max(1, max - 1))}…`;
  }

  function renderTreemap(): void {
    const el = $("treemap");
    const width = Math.max(320, el.clientWidth || el.parentElement?.clientWidth || 800);
    const height = Math.round(Math.max(320, Math.min(640, width * 0.62)));
    el.setAttribute("viewBox", `0 0 ${width} ${height}`);
    el.setAttribute("height", String(height));
    el.replaceChildren();

    const mods = proc().modules.filter(inRange);
    const cells: Cell[] = [];
    if (state.zoom === null) {
      const groups = new Map<string, ReportModule[]>();
      for (const m of mods) {
        const g = groups.get(m.pkg);
        if (g) g.push(m);
        else groups.set(m.pkg, [m]);
      }
      for (const [name, list] of groups) {
        const value = list.reduce((s, m) => s + metricValue(m), 0);
        const version = list.find((m) => m.version)?.version;
        cells.push({
          label: name,
          value,
          color: `hsl(${hue(name)} 45% var(--cell-l))`,
          title: `${name}${version ? `@${version}` : ""}\n모듈 ${list.length}개 · ${fmtMetric(value)}`,
          selected: state.selection?.kind === "package" && state.selection.name === name,
          onClick: () => {
            state.zoom = name;
            state.selection = { kind: "package", name };
            renderAll();
          },
        });
      }
    } else {
      for (const m of mods.filter((m) => m.pkg === state.zoom)) {
        const value = metricValue(m);
        cells.push({
          label: m.label.split("/").pop() || m.label,
          value,
          color: `var(--f-${fmtOf(m.format)})`,
          title: `${m.label}\n${m.format} · ${fmtMetric(value)}`,
          selected: state.selection?.kind === "module" && state.selection.id === m.id,
          onClick: () => {
            state.selection = { kind: "module", id: m.id };
            renderTimeline();
            renderTreemap();
            renderDetail();
          },
        });
      }
    }
    cells.sort((a, b) => b.value - a.value);
    const rects = squarify(cells.map((c) => c.value), { x: 0, y: 0, w: width, h: height });
    cells.forEach((c, i) => {
      const r = rects[i];
      if (!r || r.w < 1 || r.h < 1) return;
      const g = svg("g", { class: `cell${c.selected ? " on" : ""}`, tabindex: 0 }, el);
      svg("rect", { x: r.x + 0.5, y: r.y + 0.5, width: Math.max(0, r.w - 1), height: Math.max(0, r.h - 1), style: `fill:${c.color}` }, g);
      svg("title", {}, g).textContent = c.title;
      if (r.w > 56 && r.h > 18) {
        svg("text", { x: r.x + 6, y: r.y + 16 }, g).textContent = fit(c.label, r.w - 12);
        if (r.h > 34) svg("text", { x: r.x + 6, y: r.y + 31, class: "sub" }, g).textContent = fmtMetric(c.value);
      }
      g.addEventListener("click", c.onClick);
      g.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter") c.onClick();
      });
    });
    if (cells.every((c) => c.value <= 0)) {
      svg("text", { x: width / 2, y: height / 2, class: "label mid" }, el).textContent = "이 기준으로 보일 모듈이 없다";
    }
    renderCrumbs();
    renderMetric();
    renderLegend();
  }

  function renderCrumbs(): void {
    const el = $("crumbs");
    el.innerHTML = state.zoom === null ? "<b>전체 패키지</b>" : `<a href="#" id="crumb-all">전체 패키지</a> / <b>${esc(state.zoom)}</b>`;
    const back = document.getElementById("crumb-all");
    if (back) {
      back.onclick = (ev) => {
        ev.preventDefault();
        state.zoom = null;
        renderAll();
      };
    }
  }

  function renderMetric(): void {
    const el = $("metric");
    const items: [Metric, string, boolean][] = [
      ["size", "소스 크기", true],
      ["heap", "heap 추정", proc().hasHeap],
      ["count", "모듈 수", true],
    ];
    el.innerHTML = items
      .map(([k, label, ok]) => `<button type="button" data-k="${k}" aria-pressed="${state.metric === k}"${ok ? "" : ' disabled title="--heap으로 실행하면 켜진다"'}>${label}</button>`)
      .join("");
    el.querySelectorAll("button").forEach((b) => {
      b.onclick = () => {
        state.metric = b.dataset.k as Metric;
        renderTreemap();
        renderDetail();
      };
    });
  }

  function renderLegend(): void {
    $("legend").innerHTML =
      state.zoom === null
        ? "<span>패키지를 누르면 안으로 들어간다. 크기는 고른 기준, 색은 패키지 구분이다.</span>"
        : FORMATS.map((f) => `<span><i style="background:var(--f-${f})"></i>${f}</span>`).join("");
  }

  function chainHtml(id: number): string {
    const p = proc();
    const items = whyChain(p.modules, id).map((i) => {
      const m = p.modules[i] as ReportModule;
      return `<li><a href="#" data-id="${i}">${esc(moduleName(m))}</a>${m.dynamic ? " <em>import()</em>" : ""}</li>`;
    });
    return `<ol class="chain">${items.join("")}</ol>`;
  }

  function renderDetail(): void {
    const el = $("detail");
    const p = proc();
    const s = state.selection;
    if (s === null) {
      const totals = new Map<string, number>();
      for (const m of p.modules.filter(inRange)) totals.set(m.pkg, (totals.get(m.pkg) ?? 0) + metricValue(m));
      const top = [...totals].sort((a, b) => b[1] - a[1]).slice(0, 10);
      el.innerHTML = `<h2>무거운 패키지</h2><p class="hint">트리맵에서 고르면 자세히 보인다.</p>
        <ol class="top">${top.map(([n, v]) => `<li><a href="#" data-pkg="${esc(n)}">${esc(n)}</a> <span>${fmtMetric(v)}</span></li>`).join("")}</ol>`;
    } else if (s.kind === "module") {
      const m = p.modules[s.id] as ReportModule;
      const others = m.importers.filter((i) => i !== m.parent);
      el.innerHTML = `<h2>${esc(m.label)}</h2>
        <p class="url">${esc(m.url)}</p>
        <dl>
          <dt>패키지</dt><dd>${esc(m.pkg)}${m.version ? `@${esc(m.version)}` : ""}</dd>
          <dt>형식</dt><dd>${esc(m.format)}</dd>
          <dt>소스 크기</dt><dd>${fmtBytes(m.sourceBytes)}</dd>
          <dt>heap 추정</dt><dd>${m.heapBytes === null ? "—" : fmtBytes(m.heapBytes)}</dd>
          <dt>로드 시각</dt><dd>${fmtMs(m.loadStartMs)} (${fmtMs(m.loadEndMs - m.loadStartMs)})</dd>
          <dt>import 횟수</dt><dd>${m.importCount}번 (첫 로드 뒤는 캐시)</dd>
        </dl>
        <h3>왜 로드됐나</h3>${chainHtml(m.id)}
        ${others.length > 0 ? `<details><summary>그 밖에 ${others.length}곳에서 import</summary><ul>${others.map((i) => `<li><a href="#" data-id="${i}">${esc(moduleName(p.modules[i] as ReportModule))}</a></li>`).join("")}</ul></details>` : ""}`;
    } else {
      const list = p.modules.filter((m) => m.pkg === s.name);
      const inside = new Set(list.map((m) => m.id));
      const pullers = new Map<number, number>();
      for (const m of list) for (const i of m.importers) if (!inside.has(i)) pullers.set(i, (pullers.get(i) ?? 0) + 1);
      const first = list.reduce<ReportModule | null>((a, m) => (a === null || m.loadStartMs < a.loadStartMs ? m : a), null);
      const sum = (f: (m: ReportModule) => number) => list.reduce((t, m) => t + f(m), 0);
      const pullerItems = [...pullers]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 20)
        .map(([i, n]) => `<li><a href="#" data-id="${i}">${esc(moduleName(p.modules[i] as ReportModule))}</a> <span>${n}</span></li>`)
        .join("");
      el.innerHTML = `<h2>${esc(s.name)}</h2>
        <dl>
          <dt>버전</dt><dd>${esc(list.find((m) => m.version)?.version ?? "—")}</dd>
          <dt>모듈 수</dt><dd>${list.length}개</dd>
          <dt>소스 크기</dt><dd>${fmtBytes(sum((m) => m.sourceBytes))}</dd>
          <dt>heap 추정</dt><dd>${p.hasHeap ? fmtBytes(sum((m) => m.heapBytes ?? 0)) : "—"}</dd>
          <dt>재사용</dt><dd>${sum((m) => m.importCount)}번 import</dd>
        </dl>
        <h3>누가 끌어오나</h3><ul>${pullerItems || "<li>진입점</li>"}</ul>
        ${first ? `<h3>왜 로드됐나 (처음 로드된 모듈)</h3>${chainHtml(first.id)}` : ""}`;
    }
    el.querySelectorAll<HTMLAnchorElement>("a[data-id]").forEach((a) => {
      a.onclick = (ev) => {
        ev.preventDefault();
        selectModule(Number(a.dataset.id));
      };
    });
    el.querySelectorAll<HTMLAnchorElement>("a[data-pkg]").forEach((a) => {
      a.onclick = (ev) => {
        ev.preventDefault();
        const name = a.dataset.pkg as string;
        state.zoom = name;
        state.selection = { kind: "package", name };
        renderAll();
      };
    });
  }

  function selectModule(id: number): void {
    const m = proc().modules[id];
    if (!m) return;
    state.zoom = m.pkg;
    state.selection = { kind: "module", id };
    if (!inRange(m)) state.range = null;
    renderAll();
  }

  function renderAll(): void {
    renderBanner();
    renderSummary();
    renderProcesses();
    renderTimeline();
    renderTreemap();
    renderDetail();
  }

  if (!Array.isArray(data.processes) || data.processes.length === 0) {
    $("summary").textContent = "기록된 프로세스가 없다.";
    return;
  }
  openPathTo(state.proc);
  setupTimeline();
  renderAll();
  let resizeTimer = 0;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => {
      renderTimeline();
      renderTreemap();
    }, 150);
  });
}

export const STYLE = `
:root {
  color-scheme: light dark;
  --bg: #fafaf9; --fg: #1c1917; --muted: #78716c; --line: #e7e5e4; --panel: #ffffff;
  --accent: #2563eb; --cell-l: 72%; --heap: #2563eb; --rss: #d97706;
  --f-module: #60a5fa; --f-commonjs: #fbbf24; --f-json: #34d399; --f-builtin: #d6d3d1; --f-wasm: #a78bfa; --f-other: #f472b6;
  --warn-bg: #fef2f2; --warn-fg: #991b1b;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #0c0a09; --fg: #f5f5f4; --muted: #a8a29e; --line: #292524; --panel: #1c1917;
    --accent: #60a5fa; --cell-l: 30%; --heap: #60a5fa; --rss: #fbbf24;
    --f-module: #1d4ed8; --f-commonjs: #b45309; --f-json: #047857; --f-builtin: #57534e; --f-wasm: #6d28d9; --f-other: #be185d;
    --warn-bg: #450a0a; --warn-fg: #fecaca;
  }
}
* { box-sizing: border-box; }
body { margin: 0; padding: 16px; background: var(--bg); color: var(--fg); font: 14px/1.5 system-ui, sans-serif; }
.banner { padding: 10px 14px; margin-bottom: 12px; border-radius: 8px; background: var(--warn-bg); color: var(--warn-fg); font-weight: 600; }
.banner.info { background: var(--panel); color: var(--muted); border: 1px solid var(--line); font-weight: 400; }
.summary { display: flex; flex-wrap: wrap; gap: 8px 24px; align-items: end; margin-bottom: 12px; }
.stat b { display: block; font-size: 20px; }
.stat span, .hint, .url { color: var(--muted); font-size: 12px; }
.warn { flex-basis: 100%; margin: 0; color: var(--warn-fg); }
.panel { background: var(--panel); border: 1px solid var(--line); border-radius: 8px; padding: 12px; margin-bottom: 12px; min-width: 0; }
.panel-head { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 8px; flex-wrap: wrap; }
h2 { font-size: 15px; margin: 0; }
h3 { font-size: 13px; margin: 16px 0 6px; }
svg { display: block; width: 100%; }
.timeline { touch-action: none; cursor: crosshair; user-select: none; }
.axis { stroke: var(--line); }
.label { fill: var(--muted); font-size: 11px; }
.label.end { text-anchor: end; }
.label.mid { text-anchor: middle; }
.line { fill: none; stroke-width: 1.5; }
.line.heapUsed { stroke: var(--heap); }
.line.rss { stroke: var(--rss); }
.keys { font-size: 12px; }
.k-heap { color: var(--heap); }
.k-rss { color: var(--rss); }
.tick { stroke-width: 1; opacity: .6; }
.tick.f-module { stroke: var(--f-module); }
.tick.f-commonjs { stroke: var(--f-commonjs); }
.tick.f-json { stroke: var(--f-json); }
.tick.f-builtin { stroke: var(--f-builtin); }
.tick.f-wasm { stroke: var(--f-wasm); }
.tick.f-other { stroke: var(--f-other); }
.tick.out { opacity: .15; }
.tick.on { stroke: var(--fg); stroke-width: 2; opacity: 1; }
.shade { fill: var(--accent); opacity: .12; }
.range { fill: var(--fg); fill-opacity: .06; stroke: var(--fg); stroke-dasharray: 3 3; }
.body { display: grid; grid-template-columns: minmax(0, 1fr) 340px; gap: 12px; }
@media (max-width: 900px) { .body { grid-template-columns: 1fr; } }
.cell { cursor: pointer; outline: none; }
.cell rect { stroke: var(--panel); }
.cell:hover rect, .cell:focus rect { opacity: .85; }
.cell.on rect { stroke: var(--fg); stroke-width: 2; }
.cell text { fill: var(--fg); font-size: 12px; pointer-events: none; }
.cell text.sub { opacity: .7; font-size: 11px; }
.crumbs a, .detail a { color: var(--accent); text-decoration: none; }
.metric { display: flex; gap: 6px; }
.metric button { font: inherit; font-size: 12px; padding: 3px 10px; border: 1px solid var(--line); background: transparent; color: var(--fg); border-radius: 999px; cursor: pointer; }
.metric button[aria-pressed="true"] { background: var(--fg); color: var(--bg); }
.metric button:disabled { opacity: .4; cursor: not-allowed; }
.legend { display: flex; flex-wrap: wrap; gap: 4px 12px; margin-top: 8px; font-size: 12px; color: var(--muted); }
.legend i { display: inline-block; width: 10px; height: 10px; border-radius: 2px; margin-right: 4px; vertical-align: -1px; }
.detail { align-self: start; position: sticky; top: 12px; max-height: calc(100vh - 24px); overflow: auto; }
.detail h2 { word-break: break-all; }
.detail dl { display: grid; grid-template-columns: auto 1fr; gap: 2px 12px; margin: 8px 0; }
.detail dt { color: var(--muted); }
.detail dd { margin: 0; }
.detail a { word-break: break-all; }
.url { word-break: break-all; margin: 4px 0 0; }
.chain, .top, .detail ul { padding-left: 20px; margin: 4px 0; }
.chain li { word-break: break-all; }
.top span, .detail ul span { color: var(--muted); }
.procs-scroll { max-height: 320px; overflow: auto; }
.procs-table { width: 100%; border-collapse: collapse; font-size: 13px; }
.procs-table th { text-align: left; font-weight: 600; color: var(--muted); font-size: 12px; padding: 4px 8px; border-bottom: 1px solid var(--line); position: sticky; top: 0; background: var(--panel); }
.procs-table td { padding: 4px 8px; border-bottom: 1px solid var(--line); white-space: nowrap; }
.procs-table .num { text-align: right; font-variant-numeric: tabular-nums; }
.procs-table .file { max-width: 420px; overflow: hidden; text-overflow: ellipsis; color: var(--muted); }
.procs-table .st { color: var(--muted); font-size: 12px; }
.procs-table tr[data-proc], .procs-table tr.group { cursor: pointer; }
.procs-table tr[data-proc]:hover td, .procs-table tr.group:hover td { background: color-mix(in srgb, var(--accent) 8%, transparent); }
.procs-table tr:focus-visible { outline: none; }
.procs-table tr:focus-visible td { box-shadow: inset 0 2px 0 var(--accent), inset 0 -2px 0 var(--accent); }
.procs-table tr.on td { background: color-mix(in srgb, var(--accent) 18%, transparent); }
.procs-table tr.group td:first-child { font-weight: 600; }
.tog { display: inline-block; width: 18px; border: 0; padding: 0; background: none; color: var(--muted); font: inherit; cursor: pointer; text-align: left; }
`;

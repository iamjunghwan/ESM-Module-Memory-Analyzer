import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { createRecorder, dynamicSpecifiers, sourceSize, toFormat, type LoadHook, type ResolveHook } from "./hooks.ts";
import type { RawEvent } from "./types.ts";

type ResolveContext = Parameters<ResolveHook>[1];
type LoadContext = Parameters<LoadHook>[1];

const resolveCtx = (parentURL?: string): ResolveContext => ({ conditions: [], importAttributes: {}, parentURL });
const loadCtx: LoadContext = { conditions: [], importAttributes: {}, format: undefined };

function setup(write?: (e: RawEvent) => void) {
  const events: RawEvent[] = [];
  let clock = 0;
  const recorder = createRecorder({
    write: write ?? ((e) => events.push(e)),
    now: () => ++clock,
    memory: () => ({ heapUsed: 100, rss: 200 }),
    ignorePrefix: "file:///tool/",
  });
  return { events, recorder };
}

test("toFormat은 Node 형식 이름을 여섯 가지로 줄인다", () => {
  assert.equal(toFormat("module", "file:///a.mjs"), "module");
  assert.equal(toFormat("module-typescript", "file:///a.ts"), "module");
  assert.equal(toFormat("commonjs", "file:///a.cjs"), "commonjs");
  assert.equal(toFormat("commonjs-typescript", "file:///a.cts"), "commonjs");
  assert.equal(toFormat("json", "file:///a.json"), "json");
  assert.equal(toFormat("builtin", "node:fs"), "builtin");
  assert.equal(toFormat(undefined, "node:path"), "builtin");
  assert.equal(toFormat("wasm", "file:///a.wasm"), "wasm");
  assert.equal(toFormat(undefined, "file:///a.mjs"), "module");
  assert.equal(toFormat(null, "file:///a.mts"), "module");
  assert.equal(toFormat(undefined, "file:///a.cjs"), "commonjs");
  assert.equal(toFormat(undefined, "file:///a.cts"), "commonjs");
  assert.equal(toFormat("addon", "file:///a.node"), "other");
  assert.equal(toFormat(null, "file:///a.js"), "commonjs");
  assert.equal(toFormat(undefined, "file:///lib/b.cjs"), "commonjs");
  assert.equal(toFormat(undefined, "file:///d.json"), "json");
  assert.equal(toFormat(undefined, "file:///m.wasm"), "wasm");
  assert.equal(toFormat(undefined, "file:///x.node"), "other");
  assert.equal(toFormat(undefined, "file:///a.js?v=1"), "commonjs");
});

test("sourceSize는 바이트 수를 센다", () => {
  assert.equal(sourceSize("가a", "file:///x.js"), 4);
  assert.equal(sourceSize(Buffer.from("abc"), "file:///x.js"), 3);
  assert.equal(sourceSize(new Uint8Array(5), "file:///x.js"), 5);
  assert.equal(sourceSize(new ArrayBuffer(6), "file:///x.js"), 6);
  assert.equal(sourceSize(undefined, "node:fs"), 0);
});

test("sourceSize는 소스가 비면 파일 크기로 대신한다", () => {
  const dir = mkdtempSync(join(tmpdir(), "esm-viz-hooks-"));
  const file = join(dir, "a.cjs");
  writeFileSync(file, "module.exports = 1;\n");
  assert.equal(sourceSize(null, pathToFileURL(file).href), 20);
  assert.equal(sourceSize(null, pathToFileURL(join(dir, "missing.js")).href), 0);
});

test("dynamicSpecifiers는 문자열 리터럴 import()만 모은다", () => {
  const src = [
    'const a = await import("./a.js");',
    "import('b').then(() => {});",
    "import(`./c.js`);",
    "import(`./${name}.js`);",
    "import(variable);",
    'import x from "./static.js";',
  ].join("\n");
  assert.deepEqual([...(dynamicSpecifiers(src) ?? [])].sort(), ["./a.js", "./c.js", "b"]);
  assert.deepEqual([...(dynamicSpecifiers(Buffer.from('import ( "./d.js" )')) ?? [])], ["./d.js"]);
  assert.equal(dynamicSpecifiers('import x from "./static.js";'), null);
  assert.equal(dynamicSpecifiers(undefined), null);
});

test("resolve는 다음 hook의 결과를 그대로 돌려주고 이벤트를 쓴다", () => {
  const { events, recorder } = setup();
  const result = { url: "file:///app/a.js", format: "module" };
  const out = recorder.resolve("./a.js", resolveCtx("file:///app/main.js"), () => result);
  assert.equal(out, result);
  assert.deepEqual(events, [
    { t: "resolve", from: "file:///app/main.js", to: "file:///app/a.js", spec: "./a.js", dyn: false, at: 1 },
  ]);
});

test("진입점의 resolve는 from이 null이다", () => {
  const { events, recorder } = setup();
  recorder.resolve("file:///app/main.js", resolveCtx(undefined), () => ({ url: "file:///app/main.js" }));
  assert.equal(events[0]?.t === "resolve" && events[0].from, null);
});

test("load는 URL마다 처음 한 번만 기록하고 메모리를 함께 잰다", () => {
  const { events, recorder } = setup();
  const next = () => ({ format: "module", source: Buffer.from("export {}") });
  recorder.load("file:///app/a.js", loadCtx, next);
  recorder.load("file:///app/a.js", loadCtx, next);
  assert.deepEqual(events, [
    { t: "load", url: "file:///app/a.js", format: "module", bytes: 9, start: 1, end: 2, heapUsed: 100, rss: 200 },
  ]);
});

test("부모 소스에 리터럴 import()가 있으면 그 resolve를 동적으로 표시한다", () => {
  const { events, recorder } = setup();
  recorder.load("file:///app/main.js", loadCtx, () => ({
    format: "module",
    source: 'import "./s.js"; await import("./d.js");',
  }));
  recorder.resolve("./d.js", resolveCtx("file:///app/main.js"), () => ({ url: "file:///app/d.js" }));
  recorder.resolve("./s.js", resolveCtx("file:///app/main.js"), () => ({ url: "file:///app/s.js" }));
  const resolves = events.filter((e) => e.t === "resolve");
  assert.deepEqual(resolves.map((e) => e.t === "resolve" && [e.spec, e.dyn]), [["./d.js", true], ["./s.js", false]]);
});

test("esm-viz 자신의 URL은 기록하지 않는다", () => {
  const { events, recorder } = setup();
  recorder.resolve("./hooks.ts", resolveCtx("file:///tool/register.ts"), () => ({ url: "file:///tool/hooks.ts" }));
  recorder.resolve("node:fs", resolveCtx("file:///tool/hooks.ts"), () => ({ url: "node:fs" }));
  recorder.load("file:///tool/hooks.ts", loadCtx, () => ({ format: "module", source: "" }));
  assert.deepEqual(events, []);
});

test("다음 hook이 던진 오류는 그대로 올라간다", () => {
  const { recorder } = setup();
  assert.throws(
    () => recorder.resolve("missing", resolveCtx("file:///app/main.js"), () => { throw new Error("not found"); }),
    /not found/,
  );
});

test("내부 오류가 나면 결과는 그대로 돌려주고 오류 한 줄을 남긴 뒤 측정을 끈다", () => {
  const events: RawEvent[] = [];
  const { recorder } = setup((e) => {
    if (e.t === "load") throw new Error("disk full");
    events.push(e);
  });
  const result = { format: "module", source: "" };
  assert.equal(recorder.load("file:///app/a.js", loadCtx, () => result), result);
  recorder.resolve("./b.js", resolveCtx("file:///app/a.js"), () => ({ url: "file:///app/b.js" }));
  assert.equal(events.length, 1);
  assert.equal(events[0]?.t, "error");
  assert.match(events[0]?.t === "error" ? events[0].message : "", /disk full/);
});

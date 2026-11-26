import assert from "node:assert/strict";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { aggregateHeap, scriptUrl, type HeapSnapshotJson } from "./heap.ts";

interface FakeNode {
  type: string;
  name: string;
  size: number;
  edges?: [edgeType: string, edgeName: string, to: number][];
}

/** 노드 목록으로 작은 V8 스냅샷 JSON을 만든다. edge의 to는 목록 인덱스 */
function snapshot(list: FakeNode[]): HeapSnapshotJson {
  const nodeTypes = ["hidden", "array", "string", "object", "code", "closure"];
  const edgeTypes = ["context", "element", "property", "internal", "hidden", "shortcut", "weak"];
  const nodeFields = ["type", "name", "id", "self_size", "edge_count"];
  const strings: string[] = [];
  const str = (s: string) => {
    let i = strings.indexOf(s);
    if (i === -1) i = strings.push(s) - 1;
    return i;
  };
  const nodes: number[] = [];
  const edges: number[] = [];
  list.forEach((n, i) => {
    nodes.push(nodeTypes.indexOf(n.type), str(n.name), i + 1, n.size, n.edges?.length ?? 0);
    for (const [type, name, to] of n.edges ?? []) edges.push(edgeTypes.indexOf(type), str(name), to * nodeFields.length);
  });
  return {
    snapshot: {
      meta: {
        node_fields: nodeFields,
        node_types: [nodeTypes],
        edge_fields: ["type", "name_or_index", "to_node"],
        edge_types: [edgeTypes],
      },
    },
    nodes,
    edges,
    strings,
  };
}

const CJS_PATH = process.platform === "win32" ? "C:\\proj\\lib\\b.cjs" : "/proj/lib/b.cjs";

test("스크립트·소스·함수 정보·바이트코드·클로저를 스크립트별로 더한다", () => {
  const result = aggregateHeap(
    snapshot([
      /* 0 */ { type: "code", name: "file:///proj/a.mjs", size: 100, edges: [["internal", "source", 1]] },
      /* 1 */ { type: "string", name: "export const a = 1;", size: 500 },
      /* 2 */ { type: "code", name: "fnA", size: 40, edges: [["internal", "script", 0], ["internal", "trusted_function_data", 3]] },
      /* 3 */ { type: "code", name: "system / BytecodeArray", size: 200 },
      /* 4 */ { type: "closure", name: "fnA", size: 32, edges: [["internal", "shared", 2]] },
      /* 5 */ { type: "object", name: "Object", size: 9999 },
    ]),
  );
  assert.deepEqual(result, [{ url: "file:///proj/a.mjs", bytes: 872 }]);
});

test("CJS 스크립트의 OS 경로 이름을 file URL로 바꾼다", () => {
  const result = aggregateHeap(
    snapshot([
      { type: "code", name: CJS_PATH, size: 10 },
      { type: "code", name: "fnB", size: 8, edges: [["internal", "script_or_debug_info", 0]] },
    ]),
  );
  assert.deepEqual(result, [{ url: pathToFileURL(CJS_PATH).href, bytes: 18 }]);
});

test("여러 함수가 함께 가리키는 노드는 한 번만 센다", () => {
  const result = aggregateHeap(
    snapshot([
      { type: "code", name: "file:///proj/a.mjs", size: 1 },
      { type: "code", name: "f1", size: 10, edges: [["internal", "script", 0], ["internal", "scope", 3]] },
      { type: "code", name: "f2", size: 10, edges: [["internal", "script", 0], ["internal", "scope", 3]] },
      { type: "code", name: "system / ScopeInfo", size: 100 },
    ]),
  );
  assert.deepEqual(result, [{ url: "file:///proj/a.mjs", bytes: 121 }]);
});

test("같은 URL의 스크립트는 합치고 큰 순으로 돌려준다", () => {
  const result = aggregateHeap(
    snapshot([
      { type: "code", name: "file:///proj/small.mjs", size: 5 },
      { type: "code", name: "s", size: 5, edges: [["internal", "script", 0]] },
      { type: "code", name: "file:///proj/big.mjs", size: 50 },
      { type: "code", name: "b1", size: 50, edges: [["internal", "script", 2]] },
      { type: "code", name: "file:///proj/big.mjs", size: 50 },
      { type: "code", name: "b2", size: 50, edges: [["internal", "script", 4]] },
    ]),
  );
  assert.deepEqual(result, [
    { url: "file:///proj/big.mjs", bytes: 200 },
    { url: "file:///proj/small.mjs", bytes: 10 },
  ]);
});

test("scriptUrl은 URL은 그대로, 절대 경로는 file URL로, 나머지는 null", () => {
  assert.equal(scriptUrl("file:///a.mjs"), "file:///a.mjs");
  assert.equal(scriptUrl("node:fs"), "node:fs");
  assert.equal(scriptUrl(CJS_PATH), pathToFileURL(CJS_PATH).href);
  assert.equal(scriptUrl(""), null);
  assert.equal(scriptUrl("(program)"), null);
  assert.equal(scriptUrl("evalmachine.<anonymous>"), null);
});

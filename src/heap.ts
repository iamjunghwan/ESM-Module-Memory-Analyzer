import { pathToFileURL } from "node:url";
import type { HeapByScript } from "./types.ts";

export interface HeapSnapshotJson {
  snapshot: {
    meta: {
      node_fields: string[];
      node_types: [string[], ...unknown[]];
      edge_fields: string[];
      edge_types: [string[], ...unknown[]];
    };
  };
  nodes: number[];
  edges: number[];
  strings: string[];
}

const SCRIPT_EDGE = /^script(_or_debug_info)?$/;

export function scriptUrl(name: string): string | null {
  if (name.startsWith("file:") || name.startsWith("node:")) return name;
  if (/^[A-Za-z]:[\\/]/.test(name) || name.startsWith("/")) return pathToFileURL(name).href;
  return null;
}

export function aggregateHeap(snap: HeapSnapshotJson): HeapByScript[] {
  const meta = snap.snapshot.meta;
  const nf = meta.node_fields.length;
  const ef = meta.edge_fields.length;
  const typeOff = meta.node_fields.indexOf("type");
  const nameOff = meta.node_fields.indexOf("name");
  const sizeOff = meta.node_fields.indexOf("self_size");
  const countOff = meta.node_fields.indexOf("edge_count");
  const edgeTypeOff = meta.edge_fields.indexOf("type");
  const edgeNameOff = meta.edge_fields.indexOf("name_or_index");
  const edgeToOff = meta.edge_fields.indexOf("to_node");
  const nodeTypes = meta.node_types[0];
  const edgeTypes = meta.edge_types[0];
  const { nodes, edges, strings } = snap;
  const nodeCount = nodes.length / nf;

  const firstEdge = new Float64Array(nodeCount + 1);
  for (let n = 0; n < nodeCount; n++) firstEdge[n + 1] = (firstEdge[n] as number) + (nodes[n * nf + countOff] as number) * ef;

  const typeOf = (n: number) => nodeTypes[nodes[n * nf + typeOff] as number];
  const nameOf = (n: number) => strings[nodes[n * nf + nameOff] as number] ?? "";
  const sizeOf = (n: number) => nodes[n * nf + sizeOff] as number;
  const edgeName = (e: number) => {
    const type = edgeTypes[edges[e + edgeTypeOff] as number];
    return type === "element" || type === "hidden" ? "" : (strings[edges[e + edgeNameOff] as number] ?? "");
  };
  const edgeTo = (e: number) => (edges[e + edgeToOff] as number) / nf;
  const edgesOf = function* (n: number) {
    for (let e = firstEdge[n] as number; e < (firstEdge[n + 1] as number); e += ef) yield e;
  };

  // SharedFunctionInfo → 스크립트
  const scriptOfSfi = new Map<number, number>();
  for (let n = 0; n < nodeCount; n++) {
    if (typeOf(n) !== "code") continue;
    for (const e of edgesOf(n)) {
      if (!SCRIPT_EDGE.test(edgeName(e))) continue;
      const script = edgeTo(e);
      if (typeOf(script) === "code") scriptOfSfi.set(n, script);
      break;
    }
  }

  const bytesByScript = new Map<number, number>();
  const counted = new Set<number>();
  const add = (script: number, node: number) => {
    if (counted.has(node)) return;
    counted.add(node);
    bytesByScript.set(script, (bytesByScript.get(script) ?? 0) + sizeOf(node));
  };

  for (const script of new Set(scriptOfSfi.values())) {
    add(script, script);
    for (const e of edgesOf(script)) if (edgeName(e) === "source") add(script, edgeTo(e));
  }
  for (const [sfi, script] of scriptOfSfi) {
    add(script, sfi);
    for (const e of edgesOf(sfi)) {
      const to = edgeTo(e);
      if (typeOf(to) === "code" && !SCRIPT_EDGE.test(edgeName(e)) && !scriptOfSfi.has(to)) add(script, to);
    }
  }
  for (let n = 0; n < nodeCount; n++) {
    if (typeOf(n) !== "closure") continue;
    for (const e of edgesOf(n)) {
      if (edgeName(e) !== "shared") continue;
      const script = scriptOfSfi.get(edgeTo(e));
      if (script !== undefined) add(script, n);
      break;
    }
  }

  const byUrl = new Map<string, number>();
  for (const [script, bytes] of bytesByScript) {
    const url = scriptUrl(nameOf(script));
    if (url !== null) byUrl.set(url, (byUrl.get(url) ?? 0) + bytes);
  }
  return [...byUrl].map(([url, bytes]) => ({ url, bytes })).sort((a, b) => b.bytes - a.bytes);
}

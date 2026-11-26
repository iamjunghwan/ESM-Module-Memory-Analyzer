export type ModuleFormat = "module" | "commonjs" | "json" | "builtin" | "wasm" | "other";

/** register가 NDJSON에 한 줄씩 쓰는 이벤트. 시각(at, start, end)은 프로세스 시작 기준 ms */
export type RawEvent =
  | {
      t: "start";
      pid: number;
      threadId: number;
      ppid: number;
      argv: string[];
      nodeVersion: string;
      startedAt: number; // epoch ms
    }
  | { t: "resolve"; from: string | null; to: string; spec: string; dyn: boolean; at: number }
  | {
      t: "load";
      url: string;
      format: ModuleFormat;
      bytes: number;
      start: number;
      end: number;
      heapUsed: number;
      rss: number;
    }
  | { t: "exit"; code: number; at: number }
  | { t: "error"; message: string; at: number };

export type EventOf<T extends RawEvent["t"]> = Extract<RawEvent, { t: T }>;

export interface ModuleRecord {
  url: string;
  format: ModuleFormat;
  sourceBytes: number;
  loadStartMs: number;
  loadEndMs: number;
  firstParent: string | null;
}

export interface ImportEdge {
  from: string;
  to: string;
  specifier: string;
  dynamic: boolean;
}

export interface MemorySample {
  atMs: number;
  heapUsed: number;
  rss: number;
  afterUrl: string | null;
}

export interface HeapByScript {
  url: string;
  bytes: number;
}

export interface ProcessRecord {
  pid: number;
  threadId: number;
  ppid: number;
  argv: string[];
  nodeVersion: string;
  startedAt: number;
  durationMs: number;
  exitedNormally: boolean;
  exitCode: number | null;
  measureError: string | null;
  modules: ModuleRecord[];
  edges: ImportEdge[];
  memory: MemorySample[];
  heap?: HeapByScript[];
}

/** 리포트에 들어가는 모듈. id는 ReportProcess.modules 안의 인덱스 */
export interface ReportModule {
  id: number;
  url: string;
  label: string; // 패키지 안 경로, 프로젝트 기준 경로, 또는 node:fs
  pkg: string; // "dep" | "@scope/name" | "(project)" | "(node)"
  version: string | null;
  format: ModuleFormat;
  sourceBytes: number;
  heapBytes: number | null; // --heap이 아니면 null
  loadStartMs: number;
  loadEndMs: number;
  parent: number | null; // firstParent의 id
  importCount: number; // 이 모듈로 오는 import 수 (중복 포함) = 재사용 횟수
  importers: number[]; // import한 모듈 id (중복 없음)
  dynamic: boolean; // parent에서 import()로 끌려왔나
}

export interface ReportProcess {
  pid: number;
  threadId: number;
  ppid: number;
  argv: string[];
  nodeVersion: string;
  startedAt: number;
  durationMs: number;
  exitedNormally: boolean;
  exitCode: number | null;
  measureError: string | null;
  hasHeap: boolean;
  modules: ReportModule[];
  memory: MemorySample[];
}

export interface ReportData {
  generatedAt: string;
  cwd: string;
  command: string[];
  exitCode: number | null; // 대상 명령의 exit code. report 하위 명령이면 null
  processes: ReportProcess[]; // 모듈 수가 많은 순
}

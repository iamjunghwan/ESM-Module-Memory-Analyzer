import { mkdirSync, openSync, writeSync } from "node:fs";
import * as nodeModule from "node:module";
import { join } from "node:path";
import { writeHeapSnapshot } from "node:v8";
import { threadId } from "node:worker_threads";
import { createRecorder } from "./hooks.ts";
import type { RawEvent } from "./types.ts";

const dir = process.env.ESM_VIZ_DIR || join(process.cwd(), ".esm-viz");
// PID는 재사용되므로 프로세스 시작 시각까지 붙여 파일 이름이 겹치지 않게 한다
const base = join(dir, `${process.pid}-${threadId}-${Math.round(performance.timeOrigin)}`);

let fd: number | null = null;
try {
  mkdirSync(dir, { recursive: true });
  fd = openSync(`${base}.ndjson`, "wx");
} catch {
  fd = null; // 기록할 곳이 없거나 같은 이름이 이미 있으면 아무것도 하지 않는다
}

function write(event: RawEvent): void {
  if (fd !== null) writeSync(fd, `${JSON.stringify(event)}\n`);
}

if (fd !== null && typeof nodeModule.registerHooks !== "function") {
  // NODE_OPTIONS는 모든 자손 프로세스에 닿는다. registerHooks가 없는 Node에서도 대상은 그대로 돈다
  try {
    write({ t: "error", message: `registerHooks가 없는 Node ${process.version}이라 기록하지 않는다`, at: performance.now() });
  } catch {
    // 대상 프로세스를 망가뜨리지 않는다
  }
} else if (fd !== null) {
  try {
    write({
      t: "start",
      pid: process.pid,
      threadId,
      ppid: process.ppid,
      argv: process.argv,
      nodeVersion: process.version,
      startedAt: performance.timeOrigin,
    });
    const recorder = createRecorder({
      write,
      now: () => performance.now(),
      memory: () => process.memoryUsage(),
      ignorePrefix: new URL("./", import.meta.url).href,
    });
    nodeModule.registerHooks({ resolve: recorder.resolve, load: recorder.load });
    process.on("exit", (code) => {
      try {
        write({ t: "exit", code, at: performance.now() });
      } catch (error) {
        recorder.fail(error);
        return;
      }
      if (process.env.ESM_VIZ_HEAP !== "1") return;
      // 스냅샷이 실패해도 exit는 이미 적었으니 비정상 종료로 보이지 않는다
      try {
        writeHeapSnapshot(`${base}.heapsnapshot`);
      } catch (error) {
        try {
          write({ t: "error", message: `힙 스냅샷 실패: ${String(error)}`, at: performance.now() });
        } catch {
          // 대상 프로세스를 망가뜨리지 않는다
        }
      }
    });
  } catch (error) {
    try {
      write({ t: "error", message: String(error), at: performance.now() });
    } catch {
      // 대상 프로세스를 망가뜨리지 않는다
    }
  }
}

import { mkdirSync, openSync, writeSync } from "node:fs";
import { registerHooks } from "node:module";
import { join } from "node:path";
import { writeHeapSnapshot } from "node:v8";
import { threadId } from "node:worker_threads";
import { createRecorder } from "./hooks.ts";
import type { RawEvent } from "./types.ts";

const dir = process.env.ESM_VIZ_DIR || join(process.cwd(), ".esm-viz");
const base = join(dir, `${process.pid}-${threadId}`);

let fd: number | null = null;
try {
  mkdirSync(dir, { recursive: true });
  fd = openSync(`${base}.ndjson`, "a");
} catch {
  fd = null; // 기록할 곳이 없으면 아무것도 하지 않는다
}

function write(event: RawEvent): void {
  if (fd !== null) writeSync(fd, `${JSON.stringify(event)}\n`);
}

if (fd !== null) {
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
    registerHooks({ resolve: recorder.resolve, load: recorder.load });
    process.on("exit", (code) => {
      try {
        if (process.env.ESM_VIZ_HEAP === "1") writeHeapSnapshot(`${base}.heapsnapshot`);
        write({ t: "exit", code, at: performance.now() });
      } catch (error) {
        recorder.fail(error);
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
